'use client';

import React, { useCallback, useEffect, useRef } from 'react';
import {
  LyricStyleConfig,
  TextSpan,
  applyPlainTextEditToSpans,
} from '../../../shared/schema';

export interface ActiveTextSelection {
  lineId: string;
  start: number;
  end: number;
}

interface RichTextEditorProps {
  lineId: string;
  lineIndex: number;
  spans: TextSpan[];
  baseStyle: LyricStyleConfig;
  defaultLineColorHex: string;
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

function getSelectionCodePointRange(
  container: HTMLElement
): { start: number; end: number } | null {
  if (typeof window === 'undefined') return null;
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!container.contains(range.startContainer) || !container.contains(range.endContainer)) {
    return null;
  }

  let startCp: number | null = null;
  let endCp: number | null = null;
  let runningCp = 0;

  const resolveContainerPoint = (targetNode: Node, targetOffset: number): number | null => {
    if (targetNode === container) {
      let acc = 0;
      for (let i = 0; i < Math.min(targetOffset, container.childNodes.length); i++) {
        acc += countCodePoints(container.childNodes[i].textContent || '');
      }
      return acc;
    }
    if (targetNode.nodeType === Node.ELEMENT_NODE && container.contains(targetNode)) {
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
  defaultLineColorHex: string
): void {
  container.innerHTML = '';
  if (!spans || spans.length === 0) {
    return;
  }

  const baseSize = Math.max(12, baseStyle.fontSize || 37);

  for (const span of spans) {
    if (!span.text) continue;
    const el = document.createElement('span');
    const bold = span.bold ?? baseStyle.bold;
    const italic = span.italic ?? baseStyle.italic;
    const underline = span.underline ?? baseStyle.underline;
    const family = span.fontFamily || baseStyle.fontFamily || 'Montserrat';
    const color = span.color || defaultLineColorHex || '#FFFFFF';
    const spanSize = span.fontSize && span.fontSize > 0 ? span.fontSize : baseSize;
    // Scale relative font size gently inside compact inspector input (12px..22px)
    const displayPx = Math.max(11, Math.min(24, Math.round(14 * (spanSize / 37))));

    el.style.fontWeight = bold ? '800' : '500';
    el.style.fontStyle = italic ? 'italic' : 'normal';
    el.style.textDecoration = underline ? 'underline' : 'none';
    el.style.color = color;
    el.style.fontFamily = `"${family}", var(--font-montserrat), sans-serif`;
    el.style.fontSize = `${displayPx}px`;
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
}

/**
 * WYSIWYG Rich Content Input Box with live Bold/Italic/Underline, per-character Color,
 * mixed Font Families, Vietnamese IME composition protection, and zero caret-jump.
 */
export default function RichTextEditor({
  lineId,
  lineIndex,
  spans,
  baseStyle,
  defaultLineColorHex,
  activeSelection,
  onSelectionChange,
  onChangeSpans,
}: RichTextEditorProps) {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const isComposingRef = useRef<boolean>(false);
  const skipNextDomSyncSigRef = useRef<string>('');
  const lastRenderedSigRef = useRef<string>('');
  const lastLineIdRef = useRef<string>('');

  const currentSig = serializeSpansSignature(spans, baseStyle, defaultLineColorHex);

  // Sync external span/style changes into DOM without disturbing active typing/IME caret
  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    if (isComposingRef.current) return;

    const lineChanged = lastLineIdRef.current !== lineId;
    lastLineIdRef.current = lineId;

    if (!lineChanged && skipNextDomSyncSigRef.current === currentSig) {
      lastRenderedSigRef.current = currentSig;
      return;
    }

    if (!lineChanged && lastRenderedSigRef.current === currentSig) {
      return;
    }

    const hadFocus = document.activeElement === el;
    const prevSel =
      hadFocus
        ? getSelectionCodePointRange(el)
        : activeSelection && activeSelection.lineId === lineId
          ? { start: activeSelection.start, end: activeSelection.end }
          : null;

    populateEditorDom(el, spans, baseStyle, defaultLineColorHex);
    lastRenderedSigRef.current = currentSig;

    if (prevSel && (hadFocus || (activeSelection && activeSelection.lineId === lineId && prevSel.end > prevSel.start))) {
      restoreSelectionCodePointRange(el, prevSel.start, prevSel.end);
    }
  }, [activeSelection, baseStyle, currentSig, defaultLineColorHex, lineId, spans]);

  const emitCurrentSelection = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    const range = getSelectionCodePointRange(el);
    if (range) {
      onSelectionChange({
        lineId,
        start: range.start,
        end: range.end,
      });
    }
  }, [lineId, onSelectionChange]);

  const commitPlainTextFromDom = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    const rawText = (el.textContent || '').replace(/\r?\n/g, ' ');
    const nextSpans = applyPlainTextEditToSpans(spans, rawText);
    const nextSig = serializeSpansSignature(nextSpans, baseStyle, defaultLineColorHex);
    skipNextDomSyncSigRef.current = nextSig;
    lastRenderedSigRef.current = nextSig;
    onChangeSpans(nextSpans);
    emitCurrentSelection();
  }, [baseStyle, defaultLineColorHex, emitCurrentSelection, onChangeSpans, spans]);

  const isThisLineHighlighted =
    activeSelection !== null &&
    activeSelection.lineId === lineId &&
    activeSelection.end > activeSelection.start;

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[10px]">
        <span className="text-slate-400 font-medium">
          Dòng {lineIndex + 1}
        </span>
        {isThisLineHighlighted ? (
          <span className="px-1.5 py-0.2 rounded bg-studio-cyan/20 border border-studio-cyan/40 text-studio-cyan font-mono">
            Đang chọn {activeSelection.end - activeSelection.start} ký tự
          </span>
        ) : (
          <span className="text-slate-500">Bôi đen chữ để chỉnh riêng từng ký tự</span>
        )}
      </div>

      <div
        ref={editorRef}
        role="textbox"
        aria-label={`Nội dung dòng ${lineIndex + 1}`}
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
          if (e.key === 'Enter') {
            e.preventDefault();
          }
        }}
        onPaste={(e) => {
          e.preventDefault();
          const plain = e.clipboardData.getData('text/plain').replace(/\r?\n/g, ' ');
          if (!plain) return;
          document.execCommand('insertText', false, plain);
        }}
        style={{
          textAlign: baseStyle.align,
        }}
        data-placeholder={`Nhập nội dung dòng ${lineIndex + 1}...`}
        className={`min-h-[38px] w-full rounded-lg bg-[#0b0c10] border px-2.5 py-2 leading-snug focus:outline-none transition-colors empty:before:content-[attr(data-placeholder)] empty:before:text-slate-600 empty:before:text-xs ${
          isThisLineHighlighted
            ? 'border-studio-cyan ring-1 ring-studio-cyan/40'
            : 'border-studio-border focus:border-studio-cyan'
        }`}
      />
    </div>
  );
}
