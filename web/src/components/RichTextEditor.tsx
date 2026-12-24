'use client';

import React, { useCallback, useEffect, useRef } from 'react';
import {
  LyricStyleConfig,
  TextSpan,
  applyPlainTextEditToSpans,
} from '../../../shared/schema';

export interface ActiveTextSelection {
  segmentId: string;
  start: number;
  end: number;
}

interface RichTextEditorProps {
  segmentId: string;
  spans: TextSpan[];
  baseStyle: LyricStyleConfig;
  defaultColorHex: string;
  activeSelection: ActiveTextSelection | null;
  onSelectionChange: (sel: ActiveTextSelection | null) => void;
  onChangeSpans: (nextSpans: TextSpan[]) => void;
}

function countCodePoints(str: string): number {
  return Array.from(str).length;
}

function utf16OffsetToCodePointIndex(str: string, utf16Offset: number): number {
  const clamped = Math.max(0, Math.min(str.length, utf16Offset));
  return Array.from(str.slice(0, clamped)).length;
}

function codePointIndexToUtf16Offset(str: string, cpIndex: number): number {
  if (cpIndex <= 0) return 0;
  const chars = Array.from(str);
  return chars.slice(0, cpIndex).join('').length;
}

function extractPlainTextFromContainer(container: HTMLElement): string {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let out = '';
  let node = walker.nextNode();
  while (node) {
    out += node.textContent || '';
    node = walker.nextNode();
  }
  return out.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function getSelectionCodePointRange(
  container: HTMLElement
): { start: number; end: number } | null {
  if (typeof window === 'undefined') return null;
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (
    !container.contains(range.startContainer) ||
    !container.contains(range.endContainer)
  ) {
    return null;
  }

  let startCp: number | null = null;
  let endCp: number | null = null;
  let runningCp = 0;

  const resolveContainerPoint = (
    targetNode: Node,
    targetOffset: number
  ): number | null => {
    if (targetNode === container) {
      let acc = 0;
      for (let i = 0; i < Math.min(targetOffset, container.childNodes.length); i++) {
        acc += countCodePoints(container.childNodes[i].textContent || '');
      }
      return acc;
    }
    if (
      targetNode.nodeType === Node.ELEMENT_NODE &&
      container.contains(targetNode)
    ) {
      let acc = 0;
      const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
      let t = walker.nextNode();
      while (t) {
        if (targetNode.contains(t)) {
          const idx = Array.from(targetNode.childNodes).findIndex(
            (cn) => cn === t || cn.contains(t)
          );
          if (idx >= targetOffset) {
            return acc;
          }
        }
        acc += countCodePoints(t.textContent || '');
        t = walker.nextNode();
      }
      return acc;
    }
    return null;
  };

  if (range.startContainer.nodeType !== Node.TEXT_NODE) {
    startCp = resolveContainerPoint(range.startContainer, range.startOffset);
  }
  if (range.endContainer.nodeType !== Node.TEXT_NODE) {
    endCp = resolveContainerPoint(range.endContainer, range.endOffset);
  }

  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    const text = node.textContent || '';
    if (node === range.startContainer) {
      startCp = runningCp + utf16OffsetToCodePointIndex(text, range.startOffset);
    }
    if (node === range.endContainer) {
      endCp = runningCp + utf16OffsetToCodePointIndex(text, range.endOffset);
    }
    runningCp += countCodePoints(text);
    node = walker.nextNode();
  }

  if (startCp === null || endCp === null) return null;
  return {
    start: Math.min(startCp, endCp),
    end: Math.max(startCp, endCp),
  };
}

export function restoreSelectionCodePointRange(
  container: HTMLElement,
  startCp: number,
  endCp: number
): void {
  if (typeof window === 'undefined') return;
  const sel = window.getSelection();
  if (!sel) return;

  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let runningCp = 0;
  let startNode: Node | null = null;
  let startOff = 0;
  let endNode: Node | null = null;
  let endOff = 0;
  let lastTextNode: Text | null = null;

  let node = walker.nextNode() as Text | null;
  while (node) {
    lastTextNode = node;
    const text = node.textContent || '';
    const lenCp = countCodePoints(text);

    if (!startNode && startCp <= runningCp + lenCp) {
      startNode = node;
      startOff = codePointIndexToUtf16Offset(text, Math.max(0, startCp - runningCp));
    }
    if (!endNode && endCp <= runningCp + lenCp) {
      endNode = node;
      endOff = codePointIndexToUtf16Offset(text, Math.max(0, endCp - runningCp));
    }

    runningCp += lenCp;
    node = walker.nextNode() as Text | null;
  }

  if (!startNode && lastTextNode) {
    startNode = lastTextNode;
    startOff = (lastTextNode.textContent || '').length;
  }
  if (!endNode && lastTextNode) {
    endNode = lastTextNode;
    endOff = (lastTextNode.textContent || '').length;
  }

  try {
    const range = document.createRange();
    if (startNode && endNode) {
      range.setStart(startNode, startOff);
      range.setEnd(endNode, endOff);
    } else {
      range.selectNodeContents(container);
      range.collapse(false);
    }
    sel.removeAllRanges();
    sel.addRange(range);
  } catch {
    // ignore DOM range edge errors
  }
}

function serializeSpansSignature(
  spans: TextSpan[],
  baseStyle: LyricStyleConfig,
  defaultColor: string
): string {
  return JSON.stringify({
    spans,
    f: baseStyle.fontFamily,
    s: baseStyle.fontSize,
    b: baseStyle.bold,
    i: baseStyle.italic,
    u: baseStyle.underline,
    c: baseStyle.textCase,
    a: baseStyle.align,
    dc: defaultColor,
  });
}

function populateEditorDom(
  container: HTMLElement,
  spans: TextSpan[],
  baseStyle: LyricStyleConfig,
  defaultColorHex: string
): void {
  container.innerHTML = '';
  if (!spans || spans.length === 0) {
    return;
  }

  const baseSize = Math.max(12, baseStyle.fontSize || 37);
  let fullPlain = '';

  for (const span of spans) {
    if (!span.text) continue;
    fullPlain += span.text;
    const el = document.createElement('span');
    const bold = span.bold ?? baseStyle.bold;
    const italic = span.italic ?? baseStyle.italic;
    const underline = span.underline ?? baseStyle.underline;
    const family = span.fontFamily || baseStyle.fontFamily || 'Montserrat';
    const color = span.color || baseStyle.color || defaultColorHex || '#FFFFFF';
    const spanSize = span.fontSize && span.fontSize > 0 ? span.fontSize : baseSize;
    const displayPx = Math.max(12, Math.min(22, Math.round(13.5 * (spanSize / 37))));

    el.style.fontWeight = bold ? '800' : '500';
    el.style.fontStyle = italic ? 'italic' : 'normal';
    el.style.textDecoration = underline ? 'underline' : 'none';
    el.style.color = color;
    el.style.fontFamily = `"${family}", var(--font-montserrat), sans-serif`;
    el.style.fontSize = `${displayPx}px`;
    if (span.alpha !== undefined && Number.isFinite(span.alpha)) {
      el.style.opacity = String(Math.max(0.15, Math.min(1, span.alpha)));
    }
    if (span.letterSpacing !== undefined && Number.isFinite(span.letterSpacing)) {
      el.style.letterSpacing = `${(span.letterSpacing * 0.35).toFixed(2)}px`;
    }
    if (span.baselineShift !== undefined && Number.isFinite(span.baselineShift) && Math.abs(span.baselineShift) > 0.1) {
      el.style.position = 'relative';
      el.style.top = `${Math.max(-8, Math.min(8, span.baselineShift * 0.35)).toFixed(1)}px`;
    }
    if (span.glowEnabled !== false && (span.glowColor || (span.glowIntensity && span.glowIntensity > 0))) {
      const gc = span.glowColor || color;
      el.style.textShadow = `0 0 8px ${gc}`;
    }
    if (baseStyle.textCase === 'uppercase') {
      el.style.textTransform = 'uppercase';
    } else if (baseStyle.textCase === 'lowercase') {
      el.style.textTransform = 'lowercase';
    } else {
      el.style.textTransform = 'none';
    }
    el.textContent = span.text;
    container.appendChild(el);
  }

  // Sentinel <br> ensures a trailing '\n' renders a visible blank line in pre-wrap contentEditable
  if (fullPlain.endsWith('\n')) {
    const br = document.createElement('br');
    br.setAttribute('data-trailing-sentinel', '1');
    container.appendChild(br);
  }
}

export default function RichTextEditor({
  segmentId,
  spans,
  baseStyle,
  defaultColorHex,
  activeSelection,
  onSelectionChange,
  onChangeSpans,
}: RichTextEditorProps) {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const isComposingRef = useRef<boolean>(false);
  const skipNextDomSyncSigRef = useRef<string>('');
  const lastRenderedSigRef = useRef<string>('');
  const lastSegmentIdRef = useRef<string>('');

  const currentSig = serializeSpansSignature(spans, baseStyle, defaultColorHex);

  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    if (isComposingRef.current) return;

    const segChanged = lastSegmentIdRef.current !== segmentId;
    lastSegmentIdRef.current = segmentId;

    if (!segChanged && skipNextDomSyncSigRef.current === currentSig) {
      lastRenderedSigRef.current = currentSig;
      return;
    }

    if (!segChanged && lastRenderedSigRef.current === currentSig) {
      return;
    }

    const hadFocus = document.activeElement === el;
    const prevSel = hadFocus
      ? getSelectionCodePointRange(el)
      : activeSelection && activeSelection.segmentId === segmentId
        ? { start: activeSelection.start, end: activeSelection.end }
        : null;

    populateEditorDom(el, spans, baseStyle, defaultColorHex);
    lastRenderedSigRef.current = currentSig;

    if (
      prevSel &&
      (hadFocus ||
        (activeSelection &&
          activeSelection.segmentId === segmentId &&
          prevSel.end > prevSel.start))
    ) {
      restoreSelectionCodePointRange(el, prevSel.start, prevSel.end);
    }
  }, [activeSelection, baseStyle, currentSig, defaultColorHex, segmentId, spans]);

  const emitCurrentSelection = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    const range = getSelectionCodePointRange(el);
    if (range) {
      onSelectionChange({
        segmentId,
        start: range.start,
        end: range.end,
      });
    }
  }, [onSelectionChange, segmentId]);

  const spliceTextAtSelection = useCallback(
    (insertedPlain: string) => {
      const el = editorRef.current;
      if (!el) return;
      const currPlain = spans.map((s) => s.text).join('');
      const chars = Array.from(currPlain);
      const range = getSelectionCodePointRange(el) ?? {
        start: chars.length,
        end: chars.length,
      };
      const lo = Math.max(0, Math.min(chars.length, range.start));
      const hi = Math.max(lo, Math.min(chars.length, range.end));
      const insertedChars = Array.from(insertedPlain);

      const nextPlain = [
        ...chars.slice(0, lo),
        ...insertedChars,
        ...chars.slice(hi),
      ].join('');
      const nextCaret = lo + insertedChars.length;

      const nextSpans = applyPlainTextEditToSpans(spans, nextPlain);
      const nextSig = serializeSpansSignature(nextSpans, baseStyle, defaultColorHex);
      populateEditorDom(el, nextSpans, baseStyle, defaultColorHex);
      skipNextDomSyncSigRef.current = nextSig;
      lastRenderedSigRef.current = nextSig;
      restoreSelectionCodePointRange(el, nextCaret, nextCaret);
      onChangeSpans(nextSpans);
      onSelectionChange({ segmentId, start: nextCaret, end: nextCaret });
    },
    [baseStyle, defaultColorHex, onChangeSpans, onSelectionChange, segmentId, spans]
  );

  const commitPlainTextFromDom = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    const caret = getSelectionCodePointRange(el);
    const rawText = extractPlainTextFromContainer(el);
    const nextSpans = applyPlainTextEditToSpans(spans, rawText);
    const nextSig = serializeSpansSignature(nextSpans, baseStyle, defaultColorHex);

    // Ensure trailing '\n' sentinel stays synced if user deleted back to a newline
    if (rawText.endsWith('\n') && !el.querySelector('br[data-trailing-sentinel="1"]')) {
      populateEditorDom(el, nextSpans, baseStyle, defaultColorHex);
      if (caret) {
        restoreSelectionCodePointRange(el, caret.start, caret.end);
      }
    }

    skipNextDomSyncSigRef.current = nextSig;
    lastRenderedSigRef.current = nextSig;
    onChangeSpans(nextSpans);
    emitCurrentSelection();
  }, [baseStyle, defaultColorHex, emitCurrentSelection, onChangeSpans, spans]);

  const isHighlighted =
    activeSelection !== null &&
    activeSelection.segmentId === segmentId &&
    activeSelection.end > activeSelection.start;

  return (
    <div className="relative">
      <div
        id="unified-rich-text-editor"
        ref={editorRef}
        role="textbox"
        aria-multiline="true"
        aria-label="Nội dung chữ (Enter để xuống dòng)"
        contentEditable
        suppressContentEditableWarning
        spellCheck={false}
        onFocus={emitCurrentSelection}
        onKeyUp={emitCurrentSelection}
        onMouseUp={emitCurrentSelection}
        onCompositionStart={() => {
          isComposingRef.current = true;
        }}
        onCompositionEnd={() => {
          isComposingRef.current = false;
          commitPlainTextFromDom();
        }}
        onInput={() => {
          if (isComposingRef.current) return;
          commitPlainTextFromDom();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !isComposingRef.current) {
            e.preventDefault();
            spliceTextAtSelection('\n');
          }
        }}
        onPaste={(e) => {
          e.preventDefault();
          const plain = e.clipboardData
            .getData('text/plain')
            .replace(/\r\n/g, '\n')
            .replace(/\r/g, '\n');
          if (!plain) return;
          spliceTextAtSelection(plain);
        }}
        style={{
          textAlign: baseStyle.align,
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
        }}
        data-placeholder="Nhập nội dung chữ (Enter để xuống dòng)..."
        className={`min-h-[62px] max-h-[120px] overflow-y-auto w-full rounded-[10px] bg-[#111114] border px-3 py-2 leading-[1.45] shadow-[inset_0_1px_2px_rgba(0,0,0,0.45)] focus:outline-none transition-[border-color,box-shadow] duration-150 empty:before:content-[attr(data-placeholder)] empty:before:text-white/25 empty:before:text-xs ${
          isHighlighted
            ? 'border-[#0A84FF] shadow-[0_0_0_3px_rgba(10,132,255,0.32)]'
            : 'border-white/[0.08] hover:border-white/[0.15] focus:border-[#0A84FF] focus:shadow-[0_0_0_3px_rgba(10,132,255,0.32)]'
        }`}
      />

      {isHighlighted && activeSelection && (
        <span className="pointer-events-none absolute right-2 bottom-1.5 px-1.5 py-[1px] rounded-full bg-[#0A84FF] text-white text-[9.5px] font-mono tabular-nums shadow-apple-sm">
          {activeSelection.end - activeSelection.start} ký tự
        </span>
      )}
    </div>
  );
}
