'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowUpRight,
  Bold,
  Check,
  ChevronRight,
  Copy,
  CopyCheck,
  Crop,
  FileAudio,
  Film,
  Italic,
  Layers,
  Mic2,
  Moon,
  Music,
  Pipette,
  RotateCcw,
  Scissors,
  Sparkles,
  Square,
  Star,
  Sun,
  Trash2,
  Type,
  Underline,
  Upload,
  Video,
} from 'lucide-react';
import {
  BUILT_IN_FONTS,
  DEFAULT_BGM_FADE_IN,
  DEFAULT_BGM_FADE_OUT,
  DEFAULT_CUSTOM_TEXT_FADE_IN,
  DEFAULT_CUSTOM_TEXT_FADE_OUT,
  DEFAULT_END_FADE_OUT,
  DEFAULT_HEADER_CREDIT_FADE_IN,
  DEFAULT_HEADER_CREDIT_FADE_OUT,
  DEFAULT_HEADER_CREDIT_SIZE,
  DEFAULT_HEADER_GLOW_INTENSITY,
  DEFAULT_HEADER_LETTER_SPACING,
  DEFAULT_HEADER_STAR_FADE_IN,
  DEFAULT_HEADER_STAR_FADE_OUT,
  DEFAULT_HEADER_STAR_SIZE,
  DEFAULT_HEADER_SUBTITLE_FADE_IN,
  DEFAULT_HEADER_SUBTITLE_FADE_OUT,
  DEFAULT_HEADER_SUBTITLE_SIZE,
  DEFAULT_HEADER_TITLE_FADE_IN,
  DEFAULT_HEADER_TITLE_FADE_OUT,
  DEFAULT_HEADER_TITLE_SIZE,
  DEFAULT_MUSIC_BAR_FADE_IN,
  DEFAULT_MUSIC_BAR_FADE_OUT,
  DEFAULT_STAR_ROTATION_SPEED,
  DEFAULT_VIDEO01_FADE_IN,
  DEFAULT_VIDEO01_FADE_OUT,
  EasingPreset,
  EntryDirection,
  LyricSegment,
  LyricStyleConfig,
  MediaTrackKind,
  ProjectConfig,
  TextAlignMode,
  TextAnimationParams,
  TextAnimationPreset,
  TextCaseMode,
  TextLoopPreset,
  TextSpan,
  TimelineMediaClip,
  applySpanPatchToRange,
  createDefaultLyricStyle,
  ensureLineSpans,
  getEffectiveBgmDuration,
  getEffectiveVideoDuration,
  getOutputDimensions,
  getResolvedHeaderClips,
  getResolvedTrackClips,
  getTrackClipById,
  joinLinesToUnifiedSpans,
  resolveBgmFade,
  resolveEndFadeOut,
  resolveHeaderConfig,
  resolveMusicBarFade,
  resolveVideo01Fade,
  splitUnifiedSpansToLines,
  syncLegacyTrackFieldsFromClips,
  syncLineTextAndWordsFromSpans,
} from '../../../shared/schema';
import {
  computeHeaderStaggerOffsets,
  resolveSegmentAnimTiming,
  resolveSegmentWordStartTimes,
} from '../../../shared/overlay-engine';
import { clamp } from '../../../shared/easing';
import {
  moveMediaTrackClip,
  sanitizeAllLyricLaneCollisions,
  trimMediaTrackClipLeft,
  trimMediaTrackClipRight,
} from '../../../shared/timeline-utils';
import {
  CropWorkspaceTarget,
  LoadedMediaStatus,
  SelectedTimelineItem,
} from '@/lib/studio-types';
import RichTextEditor, { ActiveTextSelection } from './RichTextEditor';
import VideoPolishControls from './VideoPolishControls';
import AnimationDurationBar from './ui/AnimationDurationBar';
import AppleSlider from './ui/AppleSlider';
import AppleSwitch from './ui/AppleSwitch';
import SegmentedControl from './ui/SegmentedControl';
import { LYED_COLOR_PRESETS, computeLyricsBundleSpan } from './lyed/lyed-helpers';

interface RightInspectorProps {
  config: ProjectConfig;
  mediaStatus: LoadedMediaStatus;
  selectedItem: SelectedTimelineItem;
  selectedSegmentIds: string[];
  selectedClipCount?: number;
  currentTime: number;
  programDuration: number;
  timelineLimit?: number;
  onOpenCropWorkspace: (target: CropWorkspaceTarget) => void;
  onDeleteSelected: () => void;
  onSplitAtPlayhead?: () => void;
  onDuplicateSelected?: () => void;
  onSelectItem: (item: SelectedTimelineItem) => void;
  onOpenTapSync: () => void;
  onOpenLyEd?: () => void;
  onUploadBgm: (file: File) => void;
  onUploadVideo01: (file: File) => void;
  onUploadVideo02: (file: File) => void;
  onUploadCustomFont: (file: File) => Promise<string | null>;
  onUpdateConfig: (updater: (prev: ProjectConfig) => ProjectConfig) => void;
}

type LyricInspectorTab = 'text' | 'effects' | 'rhythm';
type EyeDropperWindow = Window & {
  EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> };
};

const QUICK_SWATCHES = ['#FFFFFF', '#D93838', '#FFD60A', '#0A84FF', '#30D158'];

function normalizeHexInput(raw: string, fallback = '#FFFFFF'): string {
  const cleaned = raw.trim().replace(/[^#0-9a-fA-F]/g, '');
  const hex = cleaned.startsWith('#') ? cleaned.slice(1) : cleaned;
  if (hex.length === 3) {
    return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`.toUpperCase();
  }
  if (hex.length === 6) {
    return `#${hex}`.toUpperCase();
  }
  return fallback.toUpperCase();
}

function inspectSelectionStyle(
  spans: TextSpan[],
  sel: { start: number; end: number } | null,
  baseStyle: LyricStyleConfig,
  fallbackColor: string
): {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  color: string;
  fontFamily: string;
  fontSize: number;
  glowAuto: boolean;
  glowColor: string;
} {
  if (!sel || sel.end <= sel.start || spans.length === 0) {
    const firstColored = spans.find((s) => s.text !== '\n' && s.color)?.color;
    return {
      bold: baseStyle.bold,
      italic: baseStyle.italic,
      underline: baseStyle.underline,
      color: (baseStyle.color || firstColored || fallbackColor).toUpperCase(),
      fontFamily: baseStyle.fontFamily,
      fontSize: baseStyle.fontSize,
      glowAuto: baseStyle.autoGlow,
      glowColor: (baseStyle.glowColor || '#FFFFFF').toUpperCase(),
    };
  }

  let cursor = 0;
  for (const sp of spans) {
    const len = Array.from(sp.text).length;
    if (cursor + len > sel.start && sp.text !== '\n') {
      return {
        bold: sp.bold ?? baseStyle.bold,
        italic: sp.italic ?? baseStyle.italic,
        underline: sp.underline ?? baseStyle.underline,
        color: (sp.color || baseStyle.color || fallbackColor).toUpperCase(),
        fontFamily: sp.fontFamily || baseStyle.fontFamily,
        fontSize: sp.fontSize || baseStyle.fontSize,
        glowAuto: sp.glowAuto ?? baseStyle.autoGlow,
        glowColor: (sp.glowColor || baseStyle.glowColor || '#FFFFFF').toUpperCase(),
      };
    }
    cursor += len;
  }

  return {
    bold: baseStyle.bold,
    italic: baseStyle.italic,
    underline: baseStyle.underline,
    color: (baseStyle.color || fallbackColor).toUpperCase(),
    fontFamily: baseStyle.fontFamily,
    fontSize: baseStyle.fontSize,
    glowAuto: baseStyle.autoGlow,
    glowColor: (baseStyle.glowColor || '#FFFFFF').toUpperCase(),
  };
}

interface CompactToggleRowProps {
  title: string;
  icon: React.ReactNode;
  enabled: boolean;
  expanded: boolean;
  summaryText?: string;
  onToggleExpand: () => void;
  onToggleEnabled: (next: boolean) => void;
  children: React.ReactNode;
}

/**
 * 1-line compact Apple toggle disclosure row:
 * - Collapsed = 1 clean 34px line with chevron, title, optional micro-summary, and AppleSwitch
 * - Toggling switch ON from OFF automatically expands sliders
 */
function CompactToggleRow({
  title,
  icon,
  enabled,
  expanded,
  summaryText,
  onToggleExpand,
  onToggleEnabled,
  children,
}: CompactToggleRowProps) {
  return (
    <div className="rounded-[10px] bg-[#16161A] border border-white/[0.07] overflow-hidden">
      <div className="h-[34px] px-2.5 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onToggleExpand}
          aria-expanded={expanded}
          className="flex-1 min-w-0 h-full flex items-center gap-1.5 text-left hover:text-white transition-colors"
        >
          <ChevronRight
            className={`w-3.5 h-3.5 text-white/40 shrink-0 transition-transform duration-150 ${
              expanded ? 'rotate-90 text-white/75' : ''
            }`}
          />
          <span className={enabled ? 'text-[#0A84FF] shrink-0' : 'text-white/40 shrink-0'}>
            {icon}
          </span>
          <span
            className={`text-[12px] font-medium truncate ${
              enabled ? 'text-white/95' : 'text-white/65'
            }`}
          >
            {title}
          </span>
          {summaryText && (
            <span className="text-[10.5px] font-mono tabular-nums text-white/40 shrink-0 ml-auto pr-1">
              {summaryText}
            </span>
          )}
        </button>

        <div onClick={(e) => e.stopPropagation()} className="shrink-0 flex items-center">
          <AppleSwitch checked={enabled} onChange={onToggleEnabled} />
        </div>
      </div>

      {expanded && (
        <div className="px-2.5 pb-2.5 pt-2 border-t border-white/[0.06] space-y-2.5">
          {children}
        </div>
      )}
    </div>
  );
}

export default function RightInspector({
  config,
  mediaStatus,
  selectedItem,
  selectedSegmentIds,
  selectedClipCount = 0,
  currentTime,
  programDuration,
  timelineLimit,
  onOpenCropWorkspace,
  onDeleteSelected,
  onSplitAtPlayhead,
  onDuplicateSelected,
  onSelectItem,
  onOpenTapSync,
  onOpenLyEd,
  onUploadBgm,
  onUploadVideo01,
  onUploadVideo02,
  onUploadCustomFont,
  onUpdateConfig,
}: RightInspectorProps) {
  const [lyricTab, setLyricTab] = useState<LyricInspectorTab>('text');
  const [activeSelection, setActiveSelection] = useState<ActiveTextSelection | null>(null);
  const [isUploadingFont, setIsUploadingFont] = useState(false);
  const [appliedAllFlash, setAppliedAllFlash] = useState(false);
  const [hexDraft, setHexDraft] = useState<string>('#FFFFFF');
  const [supportsEyeDropper, setSupportsEyeDropper] = useState(false);
  const [mediaDrawerOpen, setMediaDrawerOpen] = useState(false);
  const [t0LockedFlash, setT0LockedFlash] = useState(false);

  // Compact accordion states for Tab 1 (each row collapsed to 1 clean line by default)
  const [openEffectRow, setOpenEffectRow] = useState<
    'glow' | 'shadow' | 'stroke' | 'bg' | 'coords' | null
  >(null);
  const [advAnimOpen, setAdvAnimOpen] = useState(false);
  const [wordGridOpen, setWordGridOpen] = useState(false);
  const [headerAnimOpen, setHeaderAnimOpen] = useState(true);

  const fontInputRef = useRef<HTMLInputElement | null>(null);
  const bgmQuickInputRef = useRef<HTMLInputElement | null>(null);
  const v1QuickInputRef = useRef<HTMLInputElement | null>(null);
  const v2QuickInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (typeof window !== 'undefined' && 'EyeDropper' in window) {
      setSupportsEyeDropper(true);
    }
  }, []);

  const effectiveBgmDur = getEffectiveBgmDuration(config.bgm);
  const effectiveV1Dur = getEffectiveVideoDuration(config.video01);
  const effectiveV2Dur = getEffectiveVideoDuration(config.video02);
  const outputDims = getOutputDimensions(config.render);

  const activeSegment: LyricSegment | null = useMemo(() => {
    if (selectedItem.kind === 'lyric') {
      return config.lyrics.find((s) => s.id === selectedItem.segmentId) ?? null;
    }
    return null;
  }, [config.lyrics, selectedItem]);

  useEffect(() => {
    setActiveSelection(null);
    setAppliedAllFlash(false);
  }, [activeSegment?.id]);

  const updateSegment = (
    segId: string,
    patcher: (seg: LyricSegment) => LyricSegment,
    enforceCollisionCheck = false
  ) => {
    onUpdateConfig((prev) => {
      const mapped = prev.lyrics.map((s) => (s.id === segId ? patcher(s) : s));
      if (!enforceCollisionCheck) {
        return { ...prev, lyrics: mapped };
      }
      const clean = sanitizeAllLyricLaneCollisions(mapped, {
        priorityIds: new Set([segId]),
        compactEmptyLanes: true,
        minLaneCount: prev.lyricLaneCount ?? 1,
      });
      return {
        ...prev,
        lyricLaneCount: clean.laneCount,
        lyrics: clean.lyrics,
      };
    });
  };

  const updateSegmentStyle = (
    segId: string,
    patcher: (style: LyricStyleConfig, seg: LyricSegment) => LyricStyleConfig
  ) => {
    updateSegment(segId, (seg) => {
      const currentStyle = createDefaultLyricStyle(seg.style, seg);
      const nextStyle = patcher(currentStyle, seg);
      return {
        ...seg,
        yNormalized: nextStyle.yNormalized,
        glowMode: nextStyle.autoGlow ? 'auto' : 'custom',
        customGlowColor: nextStyle.glowColor,
        glowIntensity: nextStyle.glowIntensity / 100,
        style: nextStyle,
        lines: seg.lines.map((ln) => ({
          ...ln,
          revealMode:
            nextStyle.animIn.preset === 'kinetic-word' ? 'word-by-word' : 'line-by-line',
          entryDuration: nextStyle.perWordInDuration,
          entryDirection: nextStyle.animIn.direction,
          entryDistance: nextStyle.animIn.distance,
          exitDuration: nextStyle.totalOutDuration,
        })),
      };
    });
  };

  const inspectKind:
    | 'none'
    | 'header'
    | 'bgm'
    | 'video01'
    | 'video02'
    | 'lyric'
    | 'lyric-bundle' =
    selectedItem.kind === 'lyric'
      ? activeSegment
        ? 'lyric'
        : 'none'
      : selectedItem.kind === 'lyric-bundle'
        ? config.lyrics.length > 0
          ? 'lyric-bundle'
          : 'none'
        : selectedItem.kind;

  const lyricsBundleSpan = useMemo(() => computeLyricsBundleSpan(config), [config]);

  const activeStyle = useMemo(
    () =>
      activeSegment
        ? createDefaultLyricStyle(activeSegment.style, activeSegment)
        : null,
    [activeSegment]
  );

  const lineDefaultHex = (seg: LyricSegment, idx: number): string => {
    if (seg.style?.color) return seg.style.color;
    if (seg.colorMode === 'accent-all') return seg.accentColor || '#D93838';
    if (seg.colorMode === 'white-accent' && idx > 0) return seg.accentColor || '#D93838';
    return '#FFFFFF';
  };

  const unifiedSpans = useMemo(() => {
    if (!activeSegment) return [];
    return joinLinesToUnifiedSpans(activeSegment.lines, (idx) =>
      lineDefaultHex(activeSegment, idx)
    );
  }, [activeSegment]);

  const hasSubstringHighlight = Boolean(
    activeSegment &&
      activeSelection &&
      activeSelection.segmentId === activeSegment.id &&
      activeSelection.end > activeSelection.start
  );

  const selectionFormatting = useMemo(
    () =>
      activeSegment && activeStyle
        ? inspectSelectionStyle(
            unifiedSpans,
            hasSubstringHighlight && activeSelection
              ? { start: activeSelection.start, end: activeSelection.end }
              : null,
            activeStyle,
            lineDefaultHex(activeSegment, 0)
          )
        : null,
    [activeSegment, activeSelection, activeStyle, hasSubstringHighlight, unifiedSpans]
  );

  useEffect(() => {
    if (selectionFormatting?.color) {
      setHexDraft(selectionFormatting.color.toUpperCase());
    }
  }, [selectionFormatting?.color]);

  const commitUnifiedSpans = (nextUnifiedSpans: TextSpan[]) => {
    if (!activeSegment) return;
    updateSegment(activeSegment.id, (seg) => {
      const currStyle = createDefaultLyricStyle(seg.style, seg);
      return {
        ...seg,
        lines: splitUnifiedSpansToLines(
          nextUnifiedSpans,
          seg.lines,
          seg.startTime,
          currStyle
        ),
      };
    });
  };

  const applySelectionAwareFormat = (
    spanPatch: Partial<Omit<TextSpan, 'text'>>,
    wholeObjectStylePatch?: Partial<LyricStyleConfig>
  ) => {
    if (!activeSegment) return;

    if (hasSubstringHighlight && activeSelection) {
      const patched = applySpanPatchToRange(
        unifiedSpans,
        activeSelection.start,
        activeSelection.end,
        spanPatch
      );
      commitUnifiedSpans(patched);
      return;
    }

    updateSegment(activeSegment.id, (seg) => {
      const currStyle = createDefaultLyricStyle(seg.style, seg);
      const nextStyle: LyricStyleConfig = {
        ...currStyle,
        ...(wholeObjectStylePatch ?? {}),
      };
      const clearOrApplyPatch: Partial<Omit<TextSpan, 'text'>> = { ...spanPatch };
      if (wholeObjectStylePatch?.bold !== undefined) clearOrApplyPatch.bold = undefined;
      if (wholeObjectStylePatch?.italic !== undefined) clearOrApplyPatch.italic = undefined;
      if (wholeObjectStylePatch?.underline !== undefined) clearOrApplyPatch.underline = undefined;
      if (wholeObjectStylePatch?.fontFamily !== undefined) clearOrApplyPatch.fontFamily = undefined;
      if (wholeObjectStylePatch?.fontSize !== undefined) clearOrApplyPatch.fontSize = undefined;
      if (wholeObjectStylePatch?.autoGlow !== undefined) clearOrApplyPatch.glowAuto = undefined;
      if (wholeObjectStylePatch?.glowColor !== undefined) clearOrApplyPatch.glowColor = undefined;

      const joined = joinLinesToUnifiedSpans(seg.lines, (idx) =>
        lineDefaultHex(seg, idx)
      );
      const patchedUnified = applySpanPatchToRange(joined, 0, 0, clearOrApplyPatch);

      return {
        ...seg,
        colorMode: wholeObjectStylePatch?.color ? 'white-all' : seg.colorMode,
        yNormalized: nextStyle.yNormalized,
        glowMode: nextStyle.autoGlow ? 'auto' : 'custom',
        customGlowColor: nextStyle.glowColor,
        glowIntensity: nextStyle.glowIntensity / 100,
        style: nextStyle,
        lines: splitUnifiedSpansToLines(
          patchedUnified,
          seg.lines,
          seg.startTime,
          nextStyle
        ),
      };
    });
  };

  const applyColorChoice = (rawHex: string) => {
    const hex = normalizeHexInput(rawHex, selectionFormatting?.color || '#FFFFFF');
    setHexDraft(hex);
    if (hasSubstringHighlight) {
      applySelectionAwareFormat({ color: hex });
    } else {
      applySelectionAwareFormat({ color: hex }, { color: hex });
    }
  };

  const handlePickEyedropperColor = async () => {
    if (typeof window === 'undefined') return;
    const Ctor = (window as EyeDropperWindow).EyeDropper;
    if (!Ctor) return;
    try {
      const dropper = new Ctor();
      const result = await dropper.open();
      if (result?.sRGBHex) {
        applyColorChoice(result.sRGBHex);
      }
    } catch {
      // user cancelled eyedropper
    }
  };

  // Copy typography / glow / shadow / stroke / background / animation style to ALL lyric segments
  // without overwriting any other segment's text content or timeline start/end/word timings!
  const handleApplyStyleToAll = () => {
    if (!activeSegment || !activeStyle) return;
    const templateStyle: LyricStyleConfig = JSON.parse(JSON.stringify(activeStyle));
    const uniformColor =
      templateStyle.color || selectionFormatting?.color || undefined;

    onUpdateConfig((prev) => ({
      ...prev,
      lyrics: prev.lyrics.map((seg) => {
        if (seg.id === activeSegment.id) return seg;
        const clonedStyle: LyricStyleConfig = JSON.parse(JSON.stringify(templateStyle));
        const segDur = Math.max(0.2, seg.endTime - seg.startTime);
        clonedStyle.totalInDuration = Math.min(clonedStyle.totalInDuration, segDur);
        clonedStyle.totalOutDuration = Math.min(
          clonedStyle.totalOutDuration,
          Math.max(0, segDur - clonedStyle.totalInDuration)
        );
        clonedStyle.perWordInDuration = Math.min(
          clonedStyle.perWordInDuration,
          Math.max(0.05, clonedStyle.totalInDuration)
        );

        return {
          ...seg,
          colorMode: uniformColor ? 'white-all' : seg.colorMode,
          yNormalized: clonedStyle.yNormalized,
          glowMode: clonedStyle.autoGlow ? 'auto' : 'custom',
          customGlowColor: clonedStyle.glowColor,
          glowIntensity: clonedStyle.glowIntensity / 100,
          style: clonedStyle,
          lines: seg.lines.map((ln) => {
            const resetSpans = applySpanPatchToRange(ensureLineSpans(ln), 0, 0, {
              bold: undefined,
              italic: undefined,
              underline: undefined,
              fontFamily: undefined,
              fontSize: undefined,
              glowAuto: undefined,
              glowColor: undefined,
              glowIntensity: undefined,
              glowSpread: undefined,
              ...(uniformColor ? { color: uniformColor } : {}),
            });
            return {
              ...syncLineTextAndWordsFromSpans(ln, resetSpans),
              revealMode:
                clonedStyle.animIn.preset === 'kinetic-word'
                  ? 'word-by-word'
                  : 'line-by-line',
              entryDuration: clonedStyle.perWordInDuration,
              entryDirection: clonedStyle.animIn.direction,
              entryDistance: clonedStyle.animIn.distance,
              exitDuration: clonedStyle.totalOutDuration,
            };
          }),
        };
      }),
    }));

    setAppliedAllFlash(true);
    window.setTimeout(() => setAppliedAllFlash(false), 1800);
  };

  const allFontOptions = [
    ...BUILT_IN_FONTS.map((f) => ({
      family: f.family,
      label: f.family === 'Montserrat' ? 'Montserrat' : f.family,
    })),
    ...(config.customFonts || []).map((cf) => ({
      family: cf.family,
      label: `★ ${cf.displayName}`,
    })),
  ];

  const handleFontFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setIsUploadingFont(true);
    try {
      const uploadedFamily = await onUploadCustomFont(file);
      if (uploadedFamily) {
        if (inspectKind === 'lyric' && activeSegment) {
          applySelectionAwareFormat(
            { fontFamily: uploadedFamily },
            { fontFamily: uploadedFamily }
          );
        } else {
            onUpdateConfig((prev) => ({
              ...prev,
              header: {
                ...prev.header,
                fontFamily: uploadedFamily,
                titleFontFamily: uploadedFamily,
                creditFontFamily: uploadedFamily,
              },
            }));
        }
      }
    } finally {
      setIsUploadingFont(false);
    }
  };

  const resolvedHeader = resolveHeaderConfig(config.header);
  const cleanHeaderSub = resolvedHeader.subtitle
    .replace(/^[\[\]『』「」\s]+|[\[\]『』「」\s]+$/g, '')
    .trim();
  const isThreeLineHeader = cleanHeaderSub.length > 0;
  const autoHeaderYNorm = isThreeLineHeader ? 0.442 : 0.452;
  const resolvedFadeOut = resolveEndFadeOut(config.fadeOut);
  const resolvedMusicBarFade = resolveMusicBarFade(
    config.video02,
    config.activeBar,
    config.blurRampDuration
  );
  const headerClips = getResolvedHeaderClips(config);
  const primaryHeaderClip = headerClips[0] ?? null;
  const headerClipDuration = Math.max(
    0.5,
    primaryHeaderClip
      ? primaryHeaderClip.timelineEnd - primaryHeaderClip.timelineStart
      : Math.max(0.5, programDuration - Math.max(0, config.activeBar.activateAt || 0))
  );
  const headerStagger = computeHeaderStaggerOffsets({
    hasTitle: (resolvedHeader.songTitle || '').trim().length > 0,
    hasSubtitle: isThreeLineHeader,
    hasCredit:
      (resolvedHeader.artistName || '')
        .replace(/^[-–—\s]+|[-–—\s]+$/g, '')
        .trim().length > 0,
    showStar: resolvedHeader.showStar,
  });
  const musicBarTotalDuration = Math.max(
    0.5,
    programDuration - Math.max(0, config.activeBar.activateAt || 0)
  );
  const effectiveTimelineLimit = timelineLimit ?? Math.max(programDuration + 30, 30);

  const selectedMediaTrack: MediaTrackKind | null =
    inspectKind === 'header' ||
    inspectKind === 'bgm' ||
    inspectKind === 'video01' ||
    inspectKind === 'video02'
      ? inspectKind
      : null;

  const selectedClipId =
    selectedItem.kind === 'header' ||
    selectedItem.kind === 'bgm' ||
    selectedItem.kind === 'video01' ||
    selectedItem.kind === 'video02'
      ? selectedItem.clipId
      : undefined;

  const activeMediaClip: TimelineMediaClip | null = useMemo(
    () =>
      selectedMediaTrack
        ? getTrackClipById(config, selectedMediaTrack, selectedClipId)
        : null,
    [config, selectedClipId, selectedMediaTrack]
  );

  const updateSelectedMediaClip = (
    track: MediaTrackKind,
    patcher: (clip: TimelineMediaClip, prev: ProjectConfig) => TimelineMediaClip
  ) => {
    onUpdateConfig((prev) => {
      const clips = getResolvedTrackClips(prev, track);
      const target = getTrackClipById(prev, track, selectedClipId);
      if (!target) return prev;
      const nextClips = clips.map((c) => (c.id === target.id ? patcher(c, prev) : c));
      return syncLegacyTrackFieldsFromClips(prev, track, nextClips);
    });
  };

  const restoreTrackFullClip = (track: MediaTrackKind) => {
    onUpdateConfig((prev) => {
      if (track === 'bgm') {
        return {
          ...prev,
          bgm: {
            ...prev.bgm,
            trimStart: 0,
            trimEnd: prev.bgm.duration,
            clips: undefined,
          },
        };
      }
      if (track === 'video01') {
        return {
          ...prev,
          video01: {
            ...prev.video01,
            trimStart: 0,
            trimEnd: prev.video01.duration,
            clips: undefined,
          },
        };
      }
      if (track === 'video02') {
        return {
          ...prev,
          video02: {
            ...prev.video02,
            trimStart: 0,
            trimEnd: prev.video02.duration,
            clips: undefined,
          },
        };
      }
      return {
        ...prev,
        header: {
          ...prev.header,
          enabled: true,
          clips: undefined,
        },
      };
    });
  };

  const renderMediaClipBar = (track: MediaTrackKind, accentColor: string) => {
    const clips = getResolvedTrackClips(config, track);
    const clip = getTrackClipById(config, track, selectedClipId);
    const clipIdx = clip ? clips.findIndex((c) => c.id === clip.id) : -1;

    if (!clip) {
      return (
        <div className="rounded-xl bg-[#16161A] border border-white/[0.08] p-3 flex items-center justify-between gap-2">
          <div className="text-[11.5px] text-white/60">
            Track này hiện không có đoạn clip nào.
          </div>
          <button
            type="button"
            onClick={() => restoreTrackFullClip(track)}
            className="h-7 px-2.5 rounded-lg bg-[#0A84FF] hover:bg-[#2994FF] text-white text-[11px] font-medium shrink-0 transition-colors"
          >
            Khôi phục gốc
          </button>
        </div>
      );
    }

    const clipDur = Math.max(0.2, clip.timelineEnd - clip.timelineStart);
    const canSplitNow =
      currentTime > clip.timelineStart + 0.2 && currentTime < clip.timelineEnd - 0.2;

    return (
      <div className="rounded-xl bg-[#16161A] border border-white/[0.08] p-2.5 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: accentColor }}
            />
            <span className="text-[11.5px] font-semibold text-white truncate">
              Đoạn {clipIdx >= 0 ? `${clipIdx + 1}/${clips.length}` : '1/1'}
            </span>
            <span className="text-[10.5px] font-mono tabular-nums text-white/45 shrink-0">
              {clipDur.toFixed(2)}s
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {onSplitAtPlayhead && (
              <button
                type="button"
                onClick={onSplitAtPlayhead}
                disabled={!canSplitNow}
                title="Tách đoạn tại Playhead (Ctrl+B)"
                className="h-6 px-2 rounded-md bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-35 text-[10.5px] font-medium text-white/85 flex items-center gap-1 transition-colors"
              >
                <Scissors className="w-3 h-3" />
                <span>Tách</span>
              </button>
            )}
            {onDuplicateSelected && (
              <button
                type="button"
                onClick={onDuplicateSelected}
                title="Nhân bản đoạn (Ctrl+D)"
                className="h-6 w-6 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-white/80 flex items-center justify-center transition-colors"
              >
                <Copy className="w-3 h-3" />
              </button>
            )}
            <button
              type="button"
              onClick={onDeleteSelected}
              title="Xóa đoạn đang chọn (Delete)"
              className="h-6 w-6 rounded-md bg-white/[0.06] hover:bg-[#FF453A]/20 text-white/60 hover:text-[#FF453A] flex items-center justify-center transition-colors"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        </div>

        {clips.length > 1 && (
          <div className="flex items-center gap-1 flex-wrap">
            {clips.map((c, idx) => {
              const active = c.id === clip.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onSelectItem({ kind: track, clipId: c.id })}
                  className={`h-5 px-2 rounded-full text-[10px] font-mono tabular-nums transition-colors ${
                    active
                      ? 'bg-[#0A84FF] text-white font-semibold'
                      : 'bg-white/[0.05] text-white/60 hover:text-white hover:bg-white/[0.1]'
                  }`}
                >
                  #{idx + 1} ({c.timelineStart.toFixed(1)}s)
                </button>
              );
            })}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-[10px] text-white/45 mb-0.5">
              Vị trí đầu trên Timeline (s)
            </label>
            <input
              type="number"
              step={0.05}
              min={0}
              max={Number(Math.max(0, effectiveTimelineLimit - 0.2).toFixed(2))}
              value={Number(clip.timelineStart.toFixed(2))}
              onChange={(e) => {
                const raw = Number(e.target.value);
                if (!Number.isFinite(raw)) return;
                onUpdateConfig((prev) =>
                  moveMediaTrackClip(prev, track, clip.id, raw, effectiveTimelineLimit)
                );
              }}
              className="w-full h-7.5 px-2 text-[11.5px] font-mono tabular-nums apple-input"
            />
          </div>
          <div>
            <label className="block text-[10px] text-white/45 mb-0.5">
              Vị trí cuối trên Timeline (s)
            </label>
            <input
              type="number"
              step={0.05}
              min={Number((clip.timelineStart + 0.2).toFixed(2))}
              max={Number(effectiveTimelineLimit.toFixed(2))}
              value={Number(clip.timelineEnd.toFixed(2))}
              onChange={(e) => {
                const raw = Number(e.target.value);
                if (!Number.isFinite(raw)) return;
                onUpdateConfig((prev) =>
                  trimMediaTrackClipRight(prev, track, clip.id, raw, effectiveTimelineLimit)
                );
              }}
              className="w-full h-7.5 px-2 text-[11.5px] font-mono tabular-nums apple-input"
            />
          </div>
        </div>
      </div>
    );
  };

  const applyActivateAtChange = (nextT0: number, alsoShiftAlignedHeader: boolean) => {
    onUpdateConfig((prev) => {
      let next: ProjectConfig = {
        ...prev,
        activeBar: {
          ...prev.activeBar,
          activateAt: nextT0,
        },
      };
      if (prev.video02.clips && prev.video02.clips.length > 0) {
        const delta = nextT0 - prev.video02.clips[0].timelineStart;
        if (Math.abs(delta) > 1e-4) {
          const shiftedV2 = prev.video02.clips.map((c) => {
            const dur = Math.max(0.2, c.timelineEnd - c.timelineStart);
            const s = Number(Math.max(0, c.timelineStart + delta).toFixed(3));
            return { ...c, timelineStart: s, timelineEnd: Number((s + dur).toFixed(3)) };
          });
          next = syncLegacyTrackFieldsFromClips(next, 'video02', shiftedV2);
        }
      }
      if (
        alsoShiftAlignedHeader &&
        prev.header.clips &&
        prev.header.clips.length > 0 &&
        Math.abs(prev.header.clips[0].timelineStart - prev.activeBar.activateAt) < 0.08
      ) {
        const delta = nextT0 - prev.header.clips[0].timelineStart;
        if (Math.abs(delta) > 1e-4) {
          const shiftedHdr = prev.header.clips.map((c) => {
            const dur = Math.max(0.2, c.timelineEnd - c.timelineStart);
            const s = Number(Math.max(0, c.timelineStart + delta).toFixed(3));
            return { ...c, timelineStart: s, timelineEnd: Number((s + dur).toFixed(3)) };
          });
          next = syncLegacyTrackFieldsFromClips(next, 'header', shiftedHdr);
        }
      }
      return next;
    });
  };

  const handleLockBeatDropAtPlayhead = () => {
    const lockedT0 = Number(
      clamp(currentTime, 0, Math.max(0.2, programDuration - 0.3)).toFixed(2)
    );
    applyActivateAtChange(lockedT0, true);
    setT0LockedFlash(true);
    window.setTimeout(() => setT0LockedFlash(false), 1400);
  };

  return (
    <aside
      id="studio-right-inspector"
      className="w-full shrink-0 bg-[#16161A] flex flex-col min-h-0 h-full select-none"
    >
      {/* Hidden Uploaders */}
      <input
        ref={fontInputRef}
        type="file"
        accept=".ttf,.otf,font/ttf,font/otf,application/x-font-ttf,application/x-font-opentype"
        onChange={(e) => void handleFontFileChange(e)}
        className="hidden"
      />
      <input
        ref={bgmQuickInputRef}
        type="file"
        accept="audio/*,video/mp4,video/quicktime,video/webm,.mp3,.wav,.m4a,.aac,.ogg,.flac,.mp4,.mov,.webm"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onUploadBgm(f);
          e.target.value = '';
        }}
        className="hidden"
      />
      <input
        ref={v1QuickInputRef}
        type="file"
        accept="video/*,.mp4,.mov,.webm"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onUploadVideo01(f);
          e.target.value = '';
        }}
        className="hidden"
      />
      <input
        ref={v2QuickInputRef}
        type="file"
        accept="video/*,.mp4,.mov,.webm"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onUploadVideo02(f);
          e.target.value = '';
        }}
        className="hidden"
      />

      {/* Sticky Context Header */}
      <div className="h-10 px-3 border-b border-white/[0.08] bg-[#16161A] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          {(inspectKind === 'lyric' || inspectKind === 'lyric-bundle') && (
            <Type className="w-3.5 h-3.5 text-[#0A84FF] shrink-0" strokeWidth={1.75} />
          )}
          {inspectKind === 'video01' && (
            <Video className="w-3.5 h-3.5 text-[#0A84FF] shrink-0" strokeWidth={1.75} />
          )}
          {inspectKind === 'video02' && (
            <Video className="w-3.5 h-3.5 text-[#30D158] shrink-0" strokeWidth={1.75} />
          )}
          {inspectKind === 'bgm' && (
            <Music className="w-3.5 h-3.5 text-[#0A84FF] shrink-0" strokeWidth={1.75} />
          )}
          {(inspectKind === 'none' || inspectKind === 'header') && (
            <Star className="w-3.5 h-3.5 text-[#FF9F0A] shrink-0" strokeWidth={1.75} />
          )}
          <span className="text-[12.5px] font-semibold text-white truncate tracking-[-0.015em] tabular-nums">
            {selectedClipCount > 1 && inspectKind !== 'lyric-bundle'
              ? `Đang chọn ${selectedClipCount} object`
              : inspectKind === 'lyric-bundle'
                ? 'Text (Lyrics Editor)'
                : inspectKind === 'lyric'
                  ? selectedSegmentIds.length > 1
                    ? `Đang chọn ${selectedSegmentIds.length} object`
                    : 'Thuộc tính Text'
                  : inspectKind === 'video01'
                    ? 'Video 01 (Nền 145:108)'
                    : inspectKind === 'video02'
                      ? 'Video 02 (Hàng 2/5)'
                      : inspectKind === 'bgm'
                        ? 'Nhạc nền (BGM)'
                        : 'Tiêu đề & Mốc Lên Nhạc'}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {inspectKind === 'none' && (
            <span className="px-2 py-0.5 rounded-[6px] bg-[#1F1F24] border border-white/[0.07] text-[10px] font-mono tabular-nums text-[rgba(235,235,245,0.62)]">
              {outputDims.width}×{outputDims.height}
            </span>
          )}

          {inspectKind !== 'none' && (
            <button
              type="button"
              onClick={onDeleteSelected}
              title="Xóa đối tượng đang chọn (Delete)"
              className="w-7 h-7 rounded-[7px] hover:bg-[#FF453A]/15 active:scale-[0.94] text-white/45 hover:text-[#FF453A] flex items-center justify-center transition-[transform,background-color,color] duration-150"
            >
              <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
          )}

          {inspectKind !== 'none' && inspectKind !== 'header' && (
            <button
              type="button"
              onClick={() => onSelectItem({ kind: 'none' })}
              title="Về bảng Tiêu đề & Mốc Lên Nhạc (Esc)"
              className="text-[11px] font-medium text-[#0A84FF] hover:text-[#2094FF] transition-colors whitespace-nowrap"
            >
              ← Bảng chính
            </button>
          )}
        </div>
      </div>

      {/* Fixed Top 3-Tab Sliding Glass Segmented Control when inspecting Text/Lyrics */}
      {inspectKind === 'lyric' && activeSegment && (
        <div className="px-3 py-2 border-b border-white/[0.08] bg-[#16161A] shrink-0">
          <SegmentedControl<LyricInspectorTab>
            ariaLabel="Chế độ chỉnh văn bản"
            fullWidth
            size="xs"
            value={lyricTab}
            onChange={setLyricTab}
            options={[
              {
                value: 'text',
                id: 'inspector-tab-text',
                label: 'Nội dung',
                icon: <Type className="w-3 h-3" strokeWidth={1.75} />,
              },
              {
                value: 'effects',
                id: 'inspector-tab-effects',
                label: 'Hiệu ứng',
                icon: <Sparkles className="w-3 h-3" strokeWidth={1.75} />,
              },
              {
                value: 'rhythm',
                id: 'inspector-tab-rhythm',
                label: 'Nhịp',
                icon: <Mic2 className="w-3 h-3" strokeWidth={1.75} />,
              },
            ]}
          />
        </div>
      )}

      {/* Inspector Body */}
      <div className="flex-1 min-h-0 overflow-y-auto apple-scroll p-3 space-y-3">
        {/* ================= LYRIC BUNDLE SUMMARY CARD (MAIN WORKSPACE "Text" BAR) ================= */}
        {inspectKind === 'lyric-bundle' && (
          <div className="space-y-2.5">
            <div
              id="inspector-card-lyric-bundle"
              className="rounded-[12px] bg-[#1F1F24] border border-white/[0.08] shadow-apple-card p-3.5 space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-8 h-8 rounded-[9px] bg-[#0A84FF]/16 border border-[#0A84FF]/30 flex items-center justify-center shrink-0">
                    <Type className="w-4 h-4 text-[#0A84FF]" strokeWidth={1.9} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[13px] font-semibold tracking-[-0.015em] text-white truncate">
                      Text · Lyrics Editor
                    </p>
                    <p className="text-[11px] text-[rgba(235,235,245,0.58)] tabular-nums">
                      {lyricsBundleSpan.count} câu · {lyricsBundleSpan.totalWords} từ
                    </p>
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded-full bg-white/[0.06] border border-white/[0.07] text-[10px] font-mono tabular-nums text-[rgba(235,235,245,0.72)] shrink-0">
                  {lyricsBundleSpan.start.toFixed(1)}s–{lyricsBundleSpan.end.toFixed(1)}s
                </span>
              </div>

              <div className="rounded-[9px] bg-[#141418] border border-white/[0.06] p-2.5 space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[rgba(235,235,245,0.55)]">Chế độ màu mặc định</span>
                  <span className="font-medium text-white/90">
                    {(() => {
                      const firstPreset = config.lyrics[0]?.colorPreset;
                      const meta = LYED_COLOR_PRESETS.find((p) => p.id === firstPreset);
                      if (meta) return meta.label;
                      return config.lyrics[0]?.colorMode === 'accent-all'
                        ? 'Đỏ toàn bộ'
                        : config.lyrics[0]?.colorMode === 'white-accent'
                          ? 'Trắng + Nhấn Đỏ'
                          : 'Trắng toàn bộ';
                    })()}
                  </span>
                </div>
                {config.lyrics[0] && (
                  <p className="text-[11px] text-[rgba(235,235,245,0.68)] truncate">
                    “{config.lyrics[0].lines.map((l) => l.text).join(' / ')}”
                  </p>
                )}
              </div>

              {onOpenLyEd && (
                <button
                  id="inspector-open-lyed-btn"
                  type="button"
                  onClick={onOpenLyEd}
                  className="w-full h-9 rounded-[9px] bg-gradient-to-b from-[#2094FF] to-[#0A84FF] hover:from-[#36A0FF] hover:to-[#1C8FFF] active:scale-[0.98] text-white font-semibold text-[12.5px] tracking-[-0.01em] flex items-center justify-center gap-1.5 shadow-[0_3px_12px_rgba(10,132,255,0.32),inset_0_1px_0_rgba(255,255,255,0.22)] transition-[transform,background-color,box-shadow] duration-150"
                >
                  <span>Mở LyEd →</span>
                  <ArrowUpRight className="w-3.5 h-3.5 opacity-90" strokeWidth={2} />
                </button>
              )}

              <button
                type="button"
                onClick={onDeleteSelected}
                className="w-full h-8 rounded-[8px] bg-[#FF453A]/10 hover:bg-[#FF453A]/18 active:scale-[0.98] border border-[#FF453A]/25 text-[#FF6961] text-[11.5px] font-medium flex items-center justify-center gap-1.5 transition-[transform,background-color,border-color] duration-150"
              >
                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>Xóa toàn bộ Text</span>
              </button>
            </div>
            <p className="px-1 text-[10.5px] leading-relaxed text-[rgba(235,235,245,0.48)]">
              Nhấp đúp vào thanh <span className="text-white/80 font-medium">Text</span> trên
              Timeline hoặc nhấn <span className="text-white/80 font-medium">Mở LyEd →</span> để
              chỉnh từng câu, gõ nhịp Tap-Sync và định dạng từng ký tự.
            </p>
          </div>
        )}

        {/* ================= DEFAULT NON-LYRICS MASTER WORKSPACE: 3-CARD APPLE INSPECTOR ================= */}
        {(inspectKind === 'none' || inspectKind === 'header') && (
          <>
            {inspectKind === 'header' && renderMediaClipBar('header', '#FF9F0A')}

            {/* CARD 1: TIÊU ĐỀ BÀI NHẠC (2 HOẶC 3 DÒNG) & NGÔI SAO XOAY */}
            <div
              id="inspector-card-editorial-header"
              className="rounded-[12px] bg-[#1F1F24] border border-white/[0.08] shadow-apple-card p-3 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Star className="w-3.5 h-3.5 text-[#FF9F0A] shrink-0" strokeWidth={1.75} />
                  <span className="text-[12.5px] font-semibold tracking-[-0.015em] text-white truncate">
                    Tiêu đề bài nhạc
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={`px-1.5 py-[1px] rounded text-[10px] font-mono tabular-nums ${
                      resolvedHeader.enabled
                        ? isThreeLineHeader
                          ? 'bg-[#0A84FF]/15 text-[#0A84FF]'
                          : 'bg-white/[0.06] text-white/60'
                        : 'bg-white/[0.04] text-white/35'
                    }`}
                  >
                    {resolvedHeader.enabled
                      ? isThreeLineHeader
                        ? '3 dòng · 『 ... 』'
                        : '2 dòng'
                      : 'Đang tắt'}
                  </span>
                  <AppleSwitch
                    checked={resolvedHeader.enabled}
                    onChange={(next) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        header: { ...prev.header, enabled: next },
                      }))
                    }
                    title="Bật/tắt cụm Tiêu đề 2–3 dòng & Ngôi sao xoay"
                  />
                </div>
              </div>

              <div
                className={`space-y-2.5 ${
                  resolvedHeader.enabled ? '' : 'opacity-45 pointer-events-none'
                }`}
              >
                {/* 1. Tiêu đề chính + Per-Line Font Picker (Default: UTM Neutra) */}
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="text-[11px] text-white/60 shrink-0">Tiêu đề chính</label>
                    <select
                      id="header-title-font-select"
                      aria-label="Phông chữ Tiêu đề chính"
                      value={resolvedHeader.titleFontFamily}
                      onChange={(e) =>
                        onUpdateConfig((prev) => ({
                          ...prev,
                          header: {
                            ...prev.header,
                            fontFamily: e.target.value,
                            titleFontFamily: e.target.value,
                          },
                        }))
                      }
                      className="max-w-[138px] h-6 px-1.5 text-[10.5px] apple-input"
                    >
                      {allFontOptions.map((opt) => (
                        <option key={opt.family} value={opt.family} className="bg-[#18181C]">
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <input
                    id="header-song-title-input"
                    type="text"
                    value={resolvedHeader.songTitle}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        header: { ...prev.header, songTitle: e.target.value },
                      }))
                    }
                    placeholder="VD: THÀNH ĐÔ"
                    className="w-full h-8 px-2.5 text-xs font-medium apple-input"
                  />
                </div>

                {/* 2. Phụ đề (Remix / Mashup / Cover) + Per-Line Font Picker (Default: Arno Pro) */}
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="text-[11px] text-white/60 truncate">
                      Phụ đề <span className="text-white/35">(Remix / Cover)</span>
                    </label>
                    <select
                      id="header-subtitle-font-select"
                      aria-label="Phông chữ Phụ đề"
                      value={resolvedHeader.subtitleFontFamily}
                      onChange={(e) =>
                        onUpdateConfig((prev) => ({
                          ...prev,
                          header: {
                            ...prev.header,
                            subtitleFontFamily: e.target.value,
                          },
                        }))
                      }
                      className="max-w-[138px] h-6 px-1.5 text-[10.5px] apple-input shrink-0"
                    >
                      {allFontOptions.map((opt) => (
                        <option key={opt.family} value={opt.family} className="bg-[#18181C]">
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <input
                    id="header-subtitle-input"
                    type="text"
                    value={resolvedHeader.subtitle}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        header: { ...prev.header, subtitle: e.target.value },
                      }))
                    }
                    placeholder="Để trống = 2 dòng · Nhập = 『 duyviet remix 』"
                    className="w-full h-8 px-2.5 text-xs apple-input"
                  />
                </div>

                {/* 3. Credit / Kênh + Per-Line Font Picker (Default: UTM Neutra) + Flanking Dashes */}
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="text-[11px] text-white/60 shrink-0">Credit / Kênh</label>
                    <select
                      id="header-credit-font-select"
                      aria-label="Phông chữ Credit"
                      value={resolvedHeader.creditFontFamily}
                      onChange={(e) =>
                        onUpdateConfig((prev) => ({
                          ...prev,
                          header: {
                            ...prev.header,
                            creditFontFamily: e.target.value,
                          },
                        }))
                      }
                      className="max-w-[138px] h-6 px-1.5 text-[10.5px] apple-input"
                    >
                      {allFontOptions.map((opt) => (
                        <option key={opt.family} value={opt.family} className="bg-[#18181C]">
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      id="header-credit-input"
                      type="text"
                      value={resolvedHeader.artistName}
                      onChange={(e) =>
                        onUpdateConfig((prev) => ({
                          ...prev,
                          header: { ...prev.header, artistName: e.target.value },
                        }))
                      }
                      placeholder="VD: GURBANE"
                      className="flex-1 min-w-0 h-8 px-2.5 text-xs apple-input"
                    />
                    <div className="shrink-0 rounded-lg bg-white/[0.035] border border-white/[0.06] h-8 px-2 flex items-center">
                      <AppleSwitch
                        label="— —"
                        color="blue"
                        checked={resolvedHeader.flankingDashes}
                        onChange={(next) =>
                          onUpdateConfig((prev) => ({
                            ...prev,
                            header: { ...prev.header, flankingDashes: next },
                          }))
                        }
                        title="Thêm dấu gạch dài hai bên dòng Credit (—  GURBANE  —)"
                      />
                    </div>
                  </div>
                </div>

                {/* 4. Custom .ttf/.otf Font Uploader + Quick Reset to CapCut Font Pairing */}
                <div className="pt-1 border-t border-white/[0.06] space-y-2">
                  <div className="flex items-center justify-between gap-1.5">
                    <button
                      type="button"
                      disabled={isUploadingFont}
                      onClick={() => fontInputRef.current?.click()}
                      title="Tải thêm phông chữ .ttf / .otf từ máy tính"
                      className="h-7 px-2.5 rounded-lg bg-white/[0.055] hover:bg-white/[0.11] border border-white/[0.08] text-[11px] font-medium text-white/85 flex items-center gap-1 transition-colors"
                    >
                      <Upload className="w-3 h-3 text-[#0A84FF]" />
                      <span>{isUploadingFont ? 'Đang tải...' : '+ Tải font (.ttf/.otf)'}</span>
                    </button>

                    {(resolvedHeader.titleFontFamily !== 'UTM Neutra' ||
                      resolvedHeader.subtitleFontFamily !== 'Arno Pro' ||
                      resolvedHeader.creditFontFamily !== 'UTM Neutra') && (
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateConfig((prev) => ({
                            ...prev,
                            header: {
                              ...prev.header,
                              fontFamily: 'UTM Neutra',
                              titleFontFamily: 'UTM Neutra',
                              subtitleFontFamily: 'Arno Pro',
                              creditFontFamily: 'UTM Neutra',
                            },
                          }))
                        }
                        className="text-[10.5px] text-[#0A84FF] hover:underline"
                      >
                        Chuẩn UTM Neutra + Arno Pro
                      </button>
                    )}
                  </div>

                  {/* 5. Compact 4-Column Font & Star Sizes */}
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-[10.5px] text-white/50">
                        Cỡ chữ (Tiêu đề · Phụ đề · Credit · ★)
                      </span>
                      {(resolvedHeader.titleSize !== DEFAULT_HEADER_TITLE_SIZE ||
                        resolvedHeader.subtitleSize !== DEFAULT_HEADER_SUBTITLE_SIZE ||
                        resolvedHeader.creditSize !== DEFAULT_HEADER_CREDIT_SIZE ||
                        resolvedHeader.starSize !== DEFAULT_HEADER_STAR_SIZE) && (
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateConfig((prev) => ({
                              ...prev,
                              header: {
                                ...prev.header,
                                titleSize: DEFAULT_HEADER_TITLE_SIZE,
                                subtitleSize: DEFAULT_HEADER_SUBTITLE_SIZE,
                                creditSize: DEFAULT_HEADER_CREDIT_SIZE,
                                starSize: DEFAULT_HEADER_STAR_SIZE,
                              },
                            }))
                          }
                          className="text-[10px] text-[#0A84FF] hover:underline"
                        >
                          Mặc định
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-4 gap-1.5">
                      <div>
                        <span className="block text-[9.5px] text-white/40 mb-0.5 text-center">
                          Chính
                        </span>
                        <input
                          type="number"
                          step={0.5}
                          min={14}
                          max={96}
                          value={resolvedHeader.titleSize}
                          onChange={(e) =>
                            onUpdateConfig((prev) => ({
                              ...prev,
                              header: {
                                ...prev.header,
                                titleSize: clamp(Number(e.target.value), 14, 96),
                              },
                            }))
                          }
                          className="w-full h-7 px-1 text-center text-[11px] font-mono tabular-nums apple-input"
                        />
                      </div>
                      <div>
                        <span className="block text-[9.5px] text-white/40 mb-0.5 text-center">
                          Phụ đề
                        </span>
                        <input
                          type="number"
                          step={0.5}
                          min={8}
                          max={40}
                          value={resolvedHeader.subtitleSize}
                          onChange={(e) =>
                            onUpdateConfig((prev) => ({
                              ...prev,
                              header: {
                                ...prev.header,
                                subtitleSize: clamp(Number(e.target.value), 8, 40),
                              },
                            }))
                          }
                          className="w-full h-7 px-1 text-center text-[11px] font-mono tabular-nums apple-input"
                        />
                      </div>
                      <div>
                        <span className="block text-[9.5px] text-white/40 mb-0.5 text-center">
                          Credit
                        </span>
                        <input
                          type="number"
                          step={0.5}
                          min={8}
                          max={48}
                          value={resolvedHeader.creditSize}
                          onChange={(e) =>
                            onUpdateConfig((prev) => ({
                              ...prev,
                              header: {
                                ...prev.header,
                                creditSize: clamp(Number(e.target.value), 8, 48),
                              },
                            }))
                          }
                          className="w-full h-7 px-1 text-center text-[11px] font-mono tabular-nums apple-input"
                        />
                      </div>
                      <div>
                        <span className="block text-[9.5px] text-white/40 mb-0.5 text-center">
                          Sao ★
                        </span>
                        <input
                          type="number"
                          step={0.5}
                          min={4}
                          max={36}
                          value={resolvedHeader.starSize}
                          onChange={(e) =>
                            onUpdateConfig((prev) => ({
                              ...prev,
                              header: {
                                ...prev.header,
                                starSize: clamp(Number(e.target.value), 4, 36),
                              },
                            }))
                          }
                          className="w-full h-7 px-1 text-center text-[11px] font-mono tabular-nums apple-input"
                        />
                      </div>
                    </div>
                  </div>

                  {/* 6. Letter Spacing & Glow Intensity */}
                  <AppleSlider
                    label="Giãn chữ (Letter Spacing)"
                    min={0}
                    max={24}
                    step={0.2}
                    defaultValue={DEFAULT_HEADER_LETTER_SPACING}
                    value={resolvedHeader.letterSpacing}
                    formatValue={(v) => `${v.toFixed(1)}px`}
                    onChange={(val) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        header: {
                          ...prev.header,
                          letterSpacing: Number(val.toFixed(1)),
                        },
                      }))
                    }
                  />

                  <AppleSlider
                    label="Độ sáng Glow"
                    min={0}
                    max={100}
                    step={1}
                    defaultValue={DEFAULT_HEADER_GLOW_INTENSITY}
                    value={resolvedHeader.glowIntensity}
                    formatValue={(v) => `${Math.round(v)}%`}
                    onChange={(val) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        header: {
                          ...prev.header,
                          glowIntensity: Math.round(val),
                        },
                      }))
                    }
                  />

                  {/* 7. Vertical Y Position (+ Direct Canvas Drag Hint) */}
                  <div className="space-y-1">
                    <AppleSlider
                      label="Vị trí Y (kéo dọc trên Preview)"
                      min={0.34}
                      max={0.74}
                      step={0.005}
                      defaultValue={autoHeaderYNorm}
                      value={resolvedHeader.yNormalized ?? autoHeaderYNorm}
                      formatValue={(v) =>
                        resolvedHeader.yNormalized === null
                          ? `Tự động (${Math.round(v * 100)}%)`
                          : `${Math.round(v * 100)}%`
                      }
                      onChange={(yVal) =>
                        onUpdateConfig((prev) => ({
                          ...prev,
                          header: {
                            ...prev.header,
                            yNormalized: Number(yVal.toFixed(3)),
                          },
                        }))
                      }
                    />
                    {resolvedHeader.yNormalized !== null && (
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateConfig((prev) => ({
                              ...prev,
                              header: { ...prev.header, yNormalized: null },
                            }))
                          }
                          className="text-[10.5px] text-[#0A84FF] hover:underline"
                        >
                          Đặt về vị trí tự động (Hàng 3–4)
                        </button>
                      </div>
                    )}
                  </div>

                  {/* 8. Star Visibility & -36°/s Rotation Speed */}
                  <div className="pt-1 border-t border-white/[0.05] space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-white/55">Ngôi sao 5 cánh ★</span>
                      <AppleSwitch
                        label="Hiện ★"
                        color="blue"
                        checked={resolvedHeader.showStar}
                        onChange={(next) =>
                          onUpdateConfig((prev) => ({
                            ...prev,
                            header: { ...prev.header, showStar: next },
                          }))
                        }
                      />
                    </div>
                    <AppleSlider
                      label="Tốc độ xoay ★"
                      disabled={!resolvedHeader.showStar}
                      min={-120}
                      max={120}
                      step={2}
                      defaultValue={DEFAULT_STAR_ROTATION_SPEED}
                      value={resolvedHeader.starRotationSpeed}
                      formatValue={(v) =>
                        v < 0
                          ? `↺ ${Math.abs(Math.round(v))}°/s`
                          : v > 0
                            ? `↻ ${Math.round(v)}°/s`
                            : '0°/s'
                      }
                      onChange={(spd) =>
                        onUpdateConfig((prev) => ({
                          ...prev,
                          header: {
                            ...prev.header,
                            starRotationSpeed: Math.round(spd),
                          },
                        }))
                      }
                    />
                  </div>
                </div>

                {/* CapCut-Style Per-Element Fade-In / Fade-Out Controls (Title · Subtitle · Credit · Star) */}
                <div className="pt-2 border-t border-white/[0.06] space-y-2">
                  <button
                    type="button"
                    onClick={() => setHeaderAnimOpen((v) => !v)}
                    className="w-full flex items-center justify-between text-[11.5px] font-semibold text-white/85 hover:text-white transition-colors"
                  >
                    <span className="flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-[#0A84FF]" />
                      <span>Hiệu ứng Vào / Ra từng thành phần</span>
                    </span>
                    <ChevronRight
                      className={`w-3.5 h-3.5 text-white/45 transition-transform ${
                        headerAnimOpen ? 'rotate-90' : ''
                      }`}
                    />
                  </button>

                  {headerAnimOpen && (
                    <div className="space-y-2">
                      <AnimationDurationBar
                        compact
                        label="Tiêu đề chính"
                        clipDuration={Math.max(
                          0.5,
                          headerClipDuration - headerStagger.titleOffset
                        )}
                        fadeIn={resolvedHeader.titleFadeIn}
                        fadeOut={resolvedHeader.titleFadeOut}
                        defaultFadeIn={DEFAULT_HEADER_TITLE_FADE_IN}
                        defaultFadeOut={DEFAULT_HEADER_TITLE_FADE_OUT}
                        onChange={({ fadeIn, fadeOut }) =>
                          onUpdateConfig((prev) => ({
                            ...prev,
                            header: {
                              ...prev.header,
                              titleFadeIn: fadeIn,
                              titleFadeOut: fadeOut,
                            },
                          }))
                        }
                      />

                      <AnimationDurationBar
                        compact
                        label="Phụ đề 『 ... 』"
                        clipDuration={Math.max(
                          0.5,
                          headerClipDuration - headerStagger.subtitleOffset
                        )}
                        fadeIn={resolvedHeader.subtitleFadeIn}
                        fadeOut={resolvedHeader.subtitleFadeOut}
                        defaultFadeIn={DEFAULT_HEADER_SUBTITLE_FADE_IN}
                        defaultFadeOut={DEFAULT_HEADER_SUBTITLE_FADE_OUT}
                        onChange={({ fadeIn, fadeOut }) =>
                          onUpdateConfig((prev) => ({
                            ...prev,
                            header: {
                              ...prev.header,
                              subtitleFadeIn: fadeIn,
                              subtitleFadeOut: fadeOut,
                            },
                          }))
                        }
                      />

                      <AnimationDurationBar
                        compact
                        label="Credit — ... —"
                        clipDuration={Math.max(
                          0.5,
                          headerClipDuration - headerStagger.creditOffset
                        )}
                        fadeIn={resolvedHeader.creditFadeIn}
                        fadeOut={resolvedHeader.creditFadeOut}
                        defaultFadeIn={DEFAULT_HEADER_CREDIT_FADE_IN}
                        defaultFadeOut={DEFAULT_HEADER_CREDIT_FADE_OUT}
                        onChange={({ fadeIn, fadeOut }) =>
                          onUpdateConfig((prev) => ({
                            ...prev,
                            header: {
                              ...prev.header,
                              creditFadeIn: fadeIn,
                              creditFadeOut: fadeOut,
                            },
                          }))
                        }
                      />

                      <AnimationDurationBar
                        compact
                        label="Ngôi sao ★"
                        clipDuration={Math.max(
                          0.5,
                          headerClipDuration - headerStagger.starOffset
                        )}
                        fadeIn={resolvedHeader.starFadeIn}
                        fadeOut={resolvedHeader.starFadeOut}
                        defaultFadeIn={DEFAULT_HEADER_STAR_FADE_IN}
                        defaultFadeOut={DEFAULT_HEADER_STAR_FADE_OUT}
                        onChange={({ fadeIn, fadeOut }) =>
                          onUpdateConfig((prev) => ({
                            ...prev,
                            header: {
                              ...prev.header,
                              starFadeIn: fadeIn,
                              starFadeOut: fadeOut,
                            },
                          }))
                        }
                      />
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* CARD 2: MỐC LÊN NHẠC (T0) & HIỆU ỨNG NỀN */}
            <div
              id="inspector-card-beat-drop-t0"
              className="rounded-[12px] bg-[#1F1F24] border border-white/[0.08] shadow-apple-card p-3 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Sparkles className="w-3.5 h-3.5 text-[#30D158] shrink-0" strokeWidth={1.75} />
                  <span className="text-[12.5px] font-semibold tracking-[-0.015em] text-white truncate">
                    Mốc Lên Nhạc (T0) & Hiệu Ứng Nền
                  </span>
                </div>
                <span className="px-1.5 py-[1px] rounded bg-[#30D158]/15 text-[#30D158] font-mono tabular-nums text-[10.5px] font-semibold shrink-0">
                  T0 = {config.activeBar.activateAt.toFixed(2)}s
                </span>
              </div>

              {/* 1-Click Lock T0 at Playhead + Numeric T0(s) Input */}
              <div className="space-y-1.5">
                <button
                  id="inspector-lock-t0-playhead-btn"
                  type="button"
                  onClick={handleLockBeatDropAtPlayhead}
                  className={`w-full h-8.5 py-1.5 px-3 rounded-[8px] font-semibold text-[12px] active:scale-[0.98] flex items-center justify-center gap-1.5 shadow-[0_3px_12px_rgba(10,132,255,0.28),inset_0_1px_0_rgba(255,255,255,0.20)] transition-[transform,background-color,color] duration-150 ${
                    t0LockedFlash
                      ? 'bg-[#30D158] text-black'
                      : 'bg-[#0A84FF] hover:bg-[#2094FF] text-white'
                  }`}
                >
                  {t0LockedFlash ? (
                    <>
                      <Check className="w-3.5 h-3.5" strokeWidth={2} />
                      <span>Đã khóa T0 = {config.activeBar.activateAt.toFixed(2)}s!</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" strokeWidth={1.85} />
                      <span className="tabular-nums">
                        Đặt mốc lên nhạc tại Playhead ({currentTime.toFixed(2)}s)
                      </span>
                    </>
                  )}
                </button>

                <div className="flex items-center justify-between gap-2 rounded-[8px] bg-[#16161A]/85 border border-white/[0.07] px-2.5 py-1.5">
                  <span className="text-[11px] text-[rgba(235,235,245,0.62)]">
                    Mốc T0 chính xác (giây)
                  </span>
                  <input
                    id="inspector-t0-numeric-input"
                    type="number"
                    step={0.01}
                    min={0}
                    max={Math.max(0.2, Number((programDuration - 0.3).toFixed(2)))}
                    value={config.activeBar.activateAt}
                    onChange={(e) => {
                      const nextT0 = Number(
                        clamp(
                          Number(e.target.value),
                          0,
                          Math.max(0.2, programDuration - 0.3)
                        ).toFixed(2)
                      );
                      applyActivateAtChange(nextT0, true);
                    }}
                    className="w-20 h-7 px-2 text-right text-xs font-mono tabular-nums apple-input"
                  />
                </div>
              </div>

              {/* Blur, Dim & Music Bar Fade-In / Fade-Out */}
              <div className="pt-1 border-t border-white/[0.07] space-y-2.5">
                <AppleSlider
                  label="Độ mờ nền (Blur)"
                  min={4}
                  max={64}
                  step={1}
                  defaultValue={26}
                  value={config.activeBar.blurStrength}
                  formatValue={(v) => `σ=${Math.round(v)}`}
                  onChange={(val) =>
                    onUpdateConfig((prev) => ({
                      ...prev,
                      activeBar: { ...prev.activeBar, blurStrength: Math.round(val) },
                    }))
                  }
                />

                <AppleSlider
                  label="Độ tối nền (Dim)"
                  min={0}
                  max={0.75}
                  step={0.02}
                  defaultValue={0.28}
                  value={config.activeBar.dimOpacity}
                  formatValue={(v) => `${Math.round(v * 100)}%`}
                  onChange={(val) =>
                    onUpdateConfig((prev) => ({
                      ...prev,
                      activeBar: { ...prev.activeBar, dimOpacity: Number(val.toFixed(2)) },
                    }))
                  }
                />

                <AnimationDurationBar
                  compact
                  label="Thanh nhạc & Mờ nền"
                  clipDuration={musicBarTotalDuration}
                  fadeIn={resolvedMusicBarFade.fadeIn}
                  fadeOut={resolvedMusicBarFade.fadeOut}
                  defaultFadeIn={DEFAULT_MUSIC_BAR_FADE_IN}
                  defaultFadeOut={DEFAULT_MUSIC_BAR_FADE_OUT}
                  onChange={({ fadeIn, fadeOut }) =>
                    onUpdateConfig((prev) => ({
                      ...prev,
                      blurRampDuration: fadeIn,
                      video02: {
                        ...prev.video02,
                        fadeIn,
                        fadeOut,
                      },
                      activeBar: {
                        ...prev.activeBar,
                        blurRampDuration: fadeIn,
                        blurTransitionDuration: fadeIn,
                        fadeInDuration: fadeIn,
                        fadeOutDuration: fadeOut,
                      },
                    }))
                  }
                />
              </div>

              {/* Color Grade + Music Bar Shadow + Backlit Rim Glow Sub-Disclosures */}
              <div className="pt-1 border-t border-white/[0.07]">
                <VideoPolishControls
                  config={config}
                  onUpdateConfig={onUpdateConfig}
                  showEditorialAndFade={false}
                />
              </div>
            </div>

            {/* CARD 3: KẾT THÚC (FADE OUT) */}
            <div
              id="inspector-card-fade-out"
              className="rounded-[12px] bg-[#1F1F24] border border-white/[0.08] shadow-apple-card p-3 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Moon className="w-3.5 h-3.5 text-[#FF9F0A] shrink-0" strokeWidth={1.75} />
                  <span className="text-[12.5px] font-semibold tracking-[-0.015em] text-white truncate">
                    Kết thúc (Fade Out)
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="text-[10.5px] font-mono tabular-nums text-[rgba(235,235,245,0.48)]">
                    {resolvedFadeOut.enabled ? `${resolvedFadeOut.duration.toFixed(1)}s` : 'Tắt'}
                  </span>
                  <AppleSwitch
                    checked={resolvedFadeOut.enabled}
                    onChange={(next) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        fadeOut: {
                          ...resolveEndFadeOut(prev.fadeOut),
                          enabled: next,
                        },
                      }))
                    }
                    title="Bật/tắt tối dần hình ảnh và giảm dần âm thanh cuối video"
                  />
                </div>
              </div>

              <div
                className={`space-y-2.5 ${
                  resolvedFadeOut.enabled ? '' : 'opacity-45 pointer-events-none'
                }`}
              >
                <AppleSlider
                  label="Fade hình (Về đen +0.1s)"
                  min={0.1}
                  max={5.0}
                  step={0.1}
                  defaultValue={DEFAULT_END_FADE_OUT.duration}
                  value={resolvedFadeOut.duration}
                  formatValue={(v) => `${v.toFixed(1)}s`}
                  onChange={(dur) =>
                    onUpdateConfig((prev) => ({
                      ...prev,
                      fadeOut: {
                        ...resolveEndFadeOut(prev.fadeOut),
                        duration: Number(dur.toFixed(2)),
                      },
                    }))
                  }
                />

                <AppleSlider
                  label="Fade nhạc (BGM)"
                  min={0.1}
                  max={5.0}
                  step={0.1}
                  defaultValue={DEFAULT_END_FADE_OUT.audioDuration}
                  value={resolvedFadeOut.audioDuration}
                  formatValue={(v) => `${v.toFixed(1)}s`}
                  onChange={(dur) =>
                    onUpdateConfig((prev) => ({
                      ...prev,
                      fadeOut: {
                        ...resolveEndFadeOut(prev.fadeOut),
                        audioDuration: Number(dur.toFixed(2)),
                      },
                    }))
                  }
                />

                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-lg bg-white/[0.035] border border-white/[0.06] px-2.5 py-1.5 flex items-center justify-between">
                    <span className="text-[11.5px] text-white/80">Hình</span>
                    <AppleSwitch
                      color="blue"
                      checked={resolvedFadeOut.fadeVideo}
                      onChange={(next) =>
                        onUpdateConfig((prev) => ({
                          ...prev,
                          fadeOut: {
                            ...resolveEndFadeOut(prev.fadeOut),
                            fadeVideo: next,
                          },
                        }))
                      }
                    />
                  </div>
                  <div className="rounded-lg bg-white/[0.035] border border-white/[0.06] px-2.5 py-1.5 flex items-center justify-between">
                    <span className="text-[11.5px] text-white/80">Nhạc</span>
                    <AppleSwitch
                      color="blue"
                      checked={resolvedFadeOut.fadeAudio}
                      onChange={(next) =>
                        onUpdateConfig((prev) => ({
                          ...prev,
                          fadeOut: {
                            ...resolveEndFadeOut(prev.fadeOut),
                            fadeAudio: next,
                          },
                        }))
                      }
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* COMPACT COLLAPSIBLE FOOTER: QUICK MEDIA & 145:108 CROP */}
            <div className="rounded-xl bg-[#16161A] border border-white/[0.07] overflow-hidden">
              <button
                type="button"
                onClick={() => setMediaDrawerOpen((v) => !v)}
                className="w-full h-9 px-3 flex items-center justify-between text-left hover:bg-white/[0.03] transition-colors"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <ChevronRight
                    className={`w-3.5 h-3.5 text-white/40 transition-transform duration-150 ${
                      mediaDrawerOpen ? 'rotate-90 text-white/75' : ''
                    }`}
                  />
                  <Film className="w-3.5 h-3.5 text-[#0A84FF] shrink-0" />
                  <span className="text-[12px] font-medium text-white/85 truncate">
                    Nguồn Media & Khung 145:108
                  </span>
                </div>
                <span className="text-[10.5px] font-mono tabular-nums text-white/45">
                  {programDuration.toFixed(1)}s
                </span>
              </button>

              {mediaDrawerOpen && (
                <div className="px-3 pb-3 pt-2 border-t border-white/[0.06] bg-black/[0.14] space-y-2">
                  <button
                    type="button"
                    onClick={() => onOpenCropWorkspace('video01')}
                    className="w-full h-8 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.08] text-[11.5px] font-medium text-white/90 flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Crop className="w-3.5 h-3.5 text-[#0A84FF]" />
                    <span>Căn khung 145:108 & Hàng 2/5</span>
                  </button>

                  <div
                    onClick={() => onSelectItem({ kind: 'bgm' })}
                    className="rounded-lg bg-white/[0.035] hover:bg-white/[0.065] border border-white/[0.06] p-2 flex items-center justify-between gap-2 cursor-pointer transition-colors"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <FileAudio className="w-3.5 h-3.5 text-[#0A84FF] shrink-0" />
                      <div className="min-w-0">
                        <div className="text-[11.5px] font-medium text-white truncate">Nhạc nền</div>
                        <div className="text-[10px] text-white/45 truncate">
                          {mediaStatus.bgmLoaded ? config.bgm.fileName : 'Bản mẫu Synth'}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        bgmQuickInputRef.current?.click();
                      }}
                      className="h-6 px-2 rounded-md bg-white/[0.07] hover:bg-white/[0.13] text-[10.5px] text-white/85 shrink-0 transition-colors"
                    >
                      Thay
                    </button>
                  </div>

                  <div
                    onClick={() => onSelectItem({ kind: 'video01' })}
                    className="rounded-lg bg-white/[0.035] hover:bg-white/[0.065] border border-white/[0.06] p-2 flex items-center justify-between gap-2 cursor-pointer transition-colors"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Video className="w-3.5 h-3.5 text-[#0A84FF] shrink-0" />
                      <div className="min-w-0">
                        <div className="text-[11.5px] font-medium text-white truncate">Video 01</div>
                        <div className="text-[10px] text-white/45 truncate">
                          {mediaStatus.video01Loaded ? config.video01.fileName : 'Mô phỏng Spotify'}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        v1QuickInputRef.current?.click();
                      }}
                      className="h-6 px-2 rounded-md bg-white/[0.07] hover:bg-white/[0.13] text-[10.5px] text-white/85 shrink-0 transition-colors"
                    >
                      Thay
                    </button>
                  </div>

                  <div
                    onClick={() => onSelectItem({ kind: 'video02' })}
                    className="rounded-lg bg-white/[0.035] hover:bg-white/[0.065] border border-white/[0.06] p-2 flex items-center justify-between gap-2 cursor-pointer transition-colors"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Video className="w-3.5 h-3.5 text-[#30D158] shrink-0" />
                      <div className="min-w-0">
                        <div className="text-[11.5px] font-medium text-white truncate">
                          Video 02 (Hàng 2/5)
                        </div>
                        <div className="text-[10px] text-white/45 truncate">
                          {mediaStatus.video02Loaded ? config.video02.fileName : 'Dải nhạc đang phát'}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        v2QuickInputRef.current?.click();
                      }}
                      className="h-6 px-2 rounded-md bg-white/[0.07] hover:bg-white/[0.13] text-[10.5px] text-white/85 shrink-0 transition-colors"
                    >
                      Thay
                    </button>
                  </div>

                  {config.lyrics.length > 0 && (
                    <div className="space-y-1.5 pt-1">
                      {onOpenLyEd && (
                        <button
                          type="button"
                          onClick={onOpenLyEd}
                          className="w-full h-8 rounded-lg bg-gradient-to-b from-[#2094FF] to-[#0A84FF] hover:from-[#36A0FF] hover:to-[#1C8FFF] text-white text-[11.5px] font-semibold flex items-center justify-center gap-1.5 shadow-[0_2px_8px_rgba(10,132,255,0.28)] transition-colors"
                        >
                          <Type className="w-3 h-3" />
                          <span>Mở LyEd →</span>
                        </button>
                      )}
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={onOpenTapSync}
                          className="h-7.5 rounded-lg bg-[#0A84FF]/15 hover:bg-[#0A84FF]/25 border border-[#0A84FF]/30 text-[#64D2FF] text-[11.5px] font-medium flex items-center justify-center gap-1 transition-colors"
                        >
                          <Mic2 className="w-3 h-3" />
                          <span>Tap-Sync</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (onOpenLyEd) {
                              onOpenLyEd();
                            } else if (config.lyrics[0]) {
                              onSelectItem({ kind: 'lyric', segmentId: config.lyrics[0].id });
                            }
                          }}
                          className="h-7.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.08] text-[11.5px] font-medium text-white/90 flex items-center justify-center gap-1 transition-colors"
                        >
                          <Type className="w-3 h-3 text-[#0A84FF]" />
                          <span>Chỉnh Lyrics</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </>
        )}

        {/* ================= CONTEXT 1: BGM INSPECTOR ================= */}
        {inspectKind === 'bgm' && (
          <div className="space-y-2.5">
            {renderMediaClipBar('bgm', '#0A84FF')}

            <div className="rounded-xl bg-[#16161A] border border-white/[0.07] p-3.5 space-y-3.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-white/55">Thời lượng phát</span>
                <div className="flex items-center gap-2">
                  {(config.bgm.clips !== undefined ||
                    config.bgm.trimStart > 0.01 ||
                    config.bgm.trimEnd < config.bgm.duration - 0.01) && (
                    <button
                      type="button"
                      onClick={() => restoreTrackFullClip('bgm')}
                      className="text-[10.5px] text-[#0A84FF] hover:underline"
                    >
                      Khôi phục gốc
                    </button>
                  )}
                  <span className="font-mono tabular-nums text-white font-medium">
                    {(activeMediaClip
                      ? Math.max(0.2, activeMediaClip.timelineEnd - activeMediaClip.timelineStart)
                      : effectiveBgmDur
                    ).toFixed(2)}
                    s
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-white/50 mb-1">Cắt đầu nguồn (s)</label>
                  <input
                    type="number"
                    step={0.05}
                    min={0}
                    max={Number(
                      Math.max(
                        0,
                        (activeMediaClip?.sourceEnd ?? config.bgm.trimEnd) - 0.2
                      ).toFixed(2)
                    )}
                    value={Number((activeMediaClip?.sourceStart ?? config.bgm.trimStart).toFixed(2))}
                    onChange={(e) => {
                      const raw = Number(e.target.value);
                      if (!Number.isFinite(raw)) return;
                      updateSelectedMediaClip('bgm', (clip, prev) => {
                        const speed = clip.speed ?? prev.bgm.speed;
                        const nextSrcStart = Number(
                          clamp(raw, 0, Math.max(0, clip.sourceEnd - 0.2)).toFixed(3)
                        );
                        const nextTlDur = Math.max(0.2, (clip.sourceEnd - nextSrcStart) / speed);
                        return {
                          ...clip,
                          sourceStart: nextSrcStart,
                          timelineEnd: Number((clip.timelineStart + nextTlDur).toFixed(3)),
                        };
                      });
                    }}
                    className="w-full h-8 px-2.5 text-xs font-mono tabular-nums apple-input"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-white/50 mb-1">Cắt cuối nguồn (s)</label>
                  <input
                    type="number"
                    step={0.05}
                    min={Number(
                      ((activeMediaClip?.sourceStart ?? config.bgm.trimStart) + 0.2).toFixed(2)
                    )}
                    max={Number(config.bgm.duration.toFixed(2))}
                    value={Number((activeMediaClip?.sourceEnd ?? config.bgm.trimEnd).toFixed(2))}
                    onChange={(e) => {
                      const raw = Number(e.target.value);
                      if (!Number.isFinite(raw)) return;
                      updateSelectedMediaClip('bgm', (clip, prev) => {
                        const speed = clip.speed ?? prev.bgm.speed;
                        const nextSrcEnd = Number(
                          clamp(raw, clip.sourceStart + 0.2, prev.bgm.duration).toFixed(3)
                        );
                        const nextTlDur = Math.max(0.2, (nextSrcEnd - clip.sourceStart) / speed);
                        return {
                          ...clip,
                          sourceEnd: nextSrcEnd,
                          timelineEnd: Number((clip.timelineStart + nextTlDur).toFixed(3)),
                        };
                      });
                    }}
                    className="w-full h-8 px-2.5 text-xs font-mono tabular-nums apple-input"
                  />
                </div>
              </div>

              {activeMediaClip && (
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateConfig((prev) =>
                        trimMediaTrackClipLeft(
                          prev,
                          'bgm',
                          activeMediaClip.id,
                          currentTime,
                          effectiveTimelineLimit
                        )
                      )
                    }
                    className="h-7.5 py-1 px-2 rounded-lg bg-white/[0.055] hover:bg-white/[0.11] border border-white/[0.08] text-[11px] font-medium text-white/85 hover:text-white transition-colors"
                  >
                    Cắt đầu tại Playhead (Q)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateConfig((prev) =>
                        trimMediaTrackClipRight(
                          prev,
                          'bgm',
                          activeMediaClip.id,
                          currentTime,
                          effectiveTimelineLimit
                        )
                      )
                    }
                    className="h-7.5 py-1 px-2 rounded-lg bg-white/[0.055] hover:bg-white/[0.11] border border-white/[0.08] text-[11px] font-medium text-white/85 hover:text-white transition-colors"
                  >
                    Cắt cuối tại Playhead (W)
                  </button>
                </div>
              )}

              <AppleSlider
                label="Tốc độ nhạc"
                min={0.5}
                max={2}
                step={0.05}
                defaultValue={1}
                value={activeMediaClip?.speed ?? config.bgm.speed}
                formatValue={(v) => `${v.toFixed(2)}×`}
                onChange={(val) => {
                  const nextSpeed = Number(clamp(val, 0.5, 2).toFixed(2));
                  if (activeMediaClip) {
                    updateSelectedMediaClip('bgm', (clip) => {
                      const nextTlDur = Math.max(
                        0.2,
                        (clip.sourceEnd - clip.sourceStart) / nextSpeed
                      );
                      return {
                        ...clip,
                        speed: nextSpeed,
                        timelineEnd: Number((clip.timelineStart + nextTlDur).toFixed(3)),
                      };
                    });
                  } else {
                    onUpdateConfig((prev) => ({
                      ...prev,
                      bgm: { ...prev.bgm, speed: nextSpeed },
                    }));
                  }
                }}
              />

              <AppleSlider
                label="Âm lượng"
                min={0}
                max={2}
                step={0.05}
                defaultValue={1}
                value={activeMediaClip?.volume ?? config.bgm.volume}
                formatValue={(v) => `${Math.round(v * 100)}%`}
                onChange={(val) => {
                  const nextVol = Number(clamp(val, 0, 2).toFixed(2));
                  if (activeMediaClip) {
                    updateSelectedMediaClip('bgm', (clip) => ({
                      ...clip,
                      volume: nextVol,
                    }));
                  } else {
                    onUpdateConfig((prev) => ({
                      ...prev,
                      bgm: { ...prev.bgm, volume: nextVol },
                    }));
                  }
                }}
              />

              {(() => {
                const bgmFade = resolveBgmFade(config.bgm, activeMediaClip);
                const bgmClipDur = Math.max(
                  0.2,
                  activeMediaClip
                    ? activeMediaClip.timelineEnd - activeMediaClip.timelineStart
                    : effectiveBgmDur
                );
                return (
                  <AnimationDurationBar
                    label="Hiệu ứng Vào / Ra (BGM)"
                    clipDuration={bgmClipDur}
                    fadeIn={bgmFade.fadeIn}
                    fadeOut={bgmFade.fadeOut}
                    defaultFadeIn={DEFAULT_BGM_FADE_IN}
                    defaultFadeOut={DEFAULT_BGM_FADE_OUT}
                    onChange={({ fadeIn, fadeOut }) => {
                      if (activeMediaClip && Array.isArray(config.bgm.clips)) {
                        updateSelectedMediaClip('bgm', (clip) => ({
                          ...clip,
                          fadeIn,
                          fadeOut,
                        }));
                      }
                      onUpdateConfig((prev) => ({
                        ...prev,
                        bgm: { ...prev.bgm, fadeIn, fadeOut },
                      }));
                    }}
                  />
                );
              })()}
            </div>
          </div>
        )}

        {/* ================= CONTEXT 2: VIDEO 01 INSPECTOR (TRIM + CROP + FADE + POLISH) ================= */}
        {inspectKind === 'video01' && (
          <div className="space-y-2.5">
            {renderMediaClipBar('video01', '#0A84FF')}

            <div className="rounded-xl bg-[#16161A] border border-white/[0.07] p-3.5 space-y-3.5">
              <div className="rounded-xl bg-black/[0.22] border border-white/[0.06] p-3 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-1.5">
                    <Scissors className="w-3.5 h-3.5 text-[#0A84FF]" />
                    <span className="font-semibold text-white">Cắt đoạn Video 01</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {(config.video01.clips !== undefined ||
                      config.video01.trimStart > 0.01 ||
                      config.video01.trimEnd < config.video01.duration - 0.01) && (
                      <button
                        type="button"
                        onClick={() => restoreTrackFullClip('video01')}
                        className="text-[10.5px] text-[#0A84FF] hover:underline"
                      >
                        Khôi phục gốc
                      </button>
                    )}
                    <span className="px-2 py-0.5 rounded-full bg-[#0A84FF]/15 text-[#5AC8FA] font-mono tabular-nums text-[11px] font-semibold">
                      {(activeMediaClip
                        ? Math.max(0.2, activeMediaClip.timelineEnd - activeMediaClip.timelineStart)
                        : effectiveV1Dur
                      ).toFixed(2)}
                      s
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between text-[11px] text-white/50">
                  <span>Độ dài hiệu dụng</span>
                  <span className="font-mono tabular-nums">
                    {(activeMediaClip
                      ? Math.max(0.2, activeMediaClip.timelineEnd - activeMediaClip.timelineStart)
                      : effectiveV1Dur
                    ).toFixed(2)}
                    s / gốc {config.video01.duration.toFixed(2)}s
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[10.5px] text-white/55 mb-1">Cắt đầu (s)</label>
                    <input
                      id="v1-trim-start-input"
                      type="number"
                      step={0.05}
                      min={0}
                      max={Math.max(
                        0,
                        Number(
                          ((activeMediaClip?.sourceEnd ?? config.video01.trimEnd) - 0.2).toFixed(2)
                        )
                      )}
                      value={Number(
                        (activeMediaClip?.sourceStart ?? config.video01.trimStart).toFixed(2)
                      )}
                      onChange={(e) => {
                        const raw = Number(e.target.value);
                        if (!Number.isFinite(raw)) return;
                        updateSelectedMediaClip('video01', (clip, prev) => {
                          const speed = clip.speed ?? prev.video01.speed;
                          const nextSrcStart = Number(
                            clamp(raw, 0, Math.max(0, clip.sourceEnd - 0.2)).toFixed(3)
                          );
                          const nextTlDur = Math.max(0.2, (clip.sourceEnd - nextSrcStart) / speed);
                          return {
                            ...clip,
                            sourceStart: nextSrcStart,
                            timelineEnd: Number((clip.timelineStart + nextTlDur).toFixed(3)),
                          };
                        });
                      }}
                      className="w-full h-8 px-2 text-xs font-mono tabular-nums apple-input"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] text-white/55 mb-1">Cắt cuối (s)</label>
                    <input
                      id="v1-trim-end-input"
                      type="number"
                      step={0.05}
                      min={Number(
                        ((activeMediaClip?.sourceStart ?? config.video01.trimStart) + 0.2).toFixed(
                          2
                        )
                      )}
                      max={Number(config.video01.duration.toFixed(2))}
                      value={Number(
                        (activeMediaClip?.sourceEnd ?? config.video01.trimEnd).toFixed(2)
                      )}
                      onChange={(e) => {
                        const raw = Number(e.target.value);
                        if (!Number.isFinite(raw)) return;
                        updateSelectedMediaClip('video01', (clip, prev) => {
                          const speed = clip.speed ?? prev.video01.speed;
                          const nextSrcEnd = Number(
                            clamp(raw, clip.sourceStart + 0.2, prev.video01.duration).toFixed(3)
                          );
                          const nextTlDur = Math.max(0.2, (nextSrcEnd - clip.sourceStart) / speed);
                          return {
                            ...clip,
                            sourceEnd: nextSrcEnd,
                            timelineEnd: Number((clip.timelineStart + nextTlDur).toFixed(3)),
                          };
                        });
                      }}
                      className="w-full h-8 px-2 text-xs font-mono tabular-nums apple-input"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] text-white/55 mb-1">Tốc độ</label>
                    <input
                      type="number"
                      step={0.05}
                      min={0.25}
                      max={4}
                      value={Number((activeMediaClip?.speed ?? config.video01.speed).toFixed(2))}
                      onChange={(e) => {
                        const raw = Number(e.target.value);
                        if (!Number.isFinite(raw)) return;
                        const nextSpeed = Number(clamp(raw, 0.25, 4).toFixed(2));
                        updateSelectedMediaClip('video01', (clip) => {
                          const nextTlDur = Math.max(
                            0.2,
                            (clip.sourceEnd - clip.sourceStart) / nextSpeed
                          );
                          return {
                            ...clip,
                            speed: nextSpeed,
                            timelineEnd: Number((clip.timelineStart + nextTlDur).toFixed(3)),
                          };
                        });
                      }}
                      className="w-full h-8 px-2 text-xs font-mono tabular-nums apple-input"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                  <button
                    id="v1-set-start-playhead-btn"
                    type="button"
                    onClick={() => {
                      if (!activeMediaClip) return;
                      onUpdateConfig((prev) =>
                        trimMediaTrackClipLeft(
                          prev,
                          'video01',
                          activeMediaClip.id,
                          currentTime,
                          effectiveTimelineLimit
                        )
                      );
                    }}
                    className="h-7.5 py-1 px-2 rounded-lg bg-white/[0.055] hover:bg-white/[0.11] border border-white/[0.08] text-[11px] font-medium text-white/85 hover:text-white transition-colors"
                  >
                    Đặt đầu tại Playhead (Q)
                  </button>
                  <button
                    id="v1-set-end-playhead-btn"
                    type="button"
                    onClick={() => {
                      if (!activeMediaClip) return;
                      onUpdateConfig((prev) =>
                        trimMediaTrackClipRight(
                          prev,
                          'video01',
                          activeMediaClip.id,
                          currentTime,
                          effectiveTimelineLimit
                        )
                      );
                    }}
                    className="h-7.5 py-1 px-2 rounded-lg bg-white/[0.055] hover:bg-white/[0.11] border border-white/[0.08] text-[11px] font-medium text-white/85 hover:text-white transition-colors"
                  >
                    Đặt cuối tại Playhead (W)
                  </button>
                </div>
              </div>

              {(() => {
                const v1Fade = resolveVideo01Fade(config.video01, activeMediaClip);
                const v1ClipDur = Math.max(
                  0.2,
                  activeMediaClip
                    ? activeMediaClip.timelineEnd - activeMediaClip.timelineStart
                    : effectiveV1Dur
                );
                return (
                  <AnimationDurationBar
                    label="Hiệu ứng Vào / Ra (Video 01)"
                    clipDuration={v1ClipDur}
                    fadeIn={v1Fade.fadeIn}
                    fadeOut={v1Fade.fadeOut}
                    defaultFadeIn={DEFAULT_VIDEO01_FADE_IN}
                    defaultFadeOut={DEFAULT_VIDEO01_FADE_OUT}
                    onChange={({ fadeIn, fadeOut }) => {
                      if (activeMediaClip && Array.isArray(config.video01.clips)) {
                        updateSelectedMediaClip('video01', (clip) => ({
                          ...clip,
                          fadeIn,
                          fadeOut,
                        }));
                      }
                      onUpdateConfig((prev) => ({
                        ...prev,
                        video01: { ...prev.video01, fadeIn, fadeOut },
                      }));
                    }}
                  />
                );
              })()}

              <button
                type="button"
                onClick={() => onOpenCropWorkspace('video01')}
                className="w-full h-9 rounded-lg bg-[#0A84FF] hover:bg-[#2994FF] text-white font-semibold text-[12px] flex items-center justify-center gap-1.5 shadow-apple-sm transition-colors"
              >
                <Crop className="w-3.5 h-3.5" />
                <span>
                  Căn khung 145:108 ({config.video01.crop.width}×{config.video01.crop.height})
                </span>
              </button>

              <div className="pt-2 border-t border-white/[0.06]">
                <VideoPolishControls
                  config={config}
                  onUpdateConfig={onUpdateConfig}
                  showEditorialAndFade={false}
                />
              </div>
            </div>
          </div>
        )}

        {/* ================= CONTEXT 3: VIDEO 02 TRIM & RED SAFETY LOCK INSPECTOR ================= */}
        {inspectKind === 'video02' && (
          <div className="space-y-2.5">
            {renderMediaClipBar('video02', '#30D158')}

            <div className="rounded-xl bg-[#16161A] border border-white/[0.07] p-3.5 space-y-3.5">
              {/* VIDEO 02 TRIM CARD */}
              <div className="rounded-xl bg-black/[0.22] border border-white/[0.06] p-3 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-1.5">
                    <Scissors className="w-3.5 h-3.5 text-[#30D158]" />
                    <span className="font-semibold text-white">Cắt đoạn Video 02</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {(config.video02.clips !== undefined ||
                      config.video02.trimStart > 0.01 ||
                      config.video02.trimEnd < config.video02.duration - 0.01) && (
                      <button
                        type="button"
                        onClick={() => restoreTrackFullClip('video02')}
                        className="text-[10.5px] text-[#30D158] hover:underline"
                      >
                        Khôi phục gốc
                      </button>
                    )}
                    <span className="px-2 py-0.5 rounded-full bg-[#30D158]/15 text-[#30D158] font-mono tabular-nums text-[11px] font-semibold">
                      {(activeMediaClip
                        ? Math.max(0.2, activeMediaClip.timelineEnd - activeMediaClip.timelineStart)
                        : effectiveV2Dur
                      ).toFixed(2)}
                      s
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between text-[11px] text-white/50">
                  <span>Độ dài vòng nguồn</span>
                  <span className="font-mono tabular-nums">
                    {(activeMediaClip
                      ? Math.max(
                          0.2,
                          (activeMediaClip.sourceEnd - activeMediaClip.sourceStart) /
                            (activeMediaClip.speed ?? config.video02.speed)
                        )
                      : effectiveV2Dur
                    ).toFixed(2)}
                    s / gốc {config.video02.duration.toFixed(2)}s
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[10.5px] text-white/55 mb-1">Cắt đầu (s)</label>
                    <input
                      id="v2-trim-start-input"
                      type="number"
                      step={0.05}
                      min={0}
                      max={Math.max(
                        0,
                        Number(
                          ((activeMediaClip?.sourceEnd ?? config.video02.trimEnd) - 0.2).toFixed(2)
                        )
                      )}
                      value={Number(
                        (activeMediaClip?.sourceStart ?? config.video02.trimStart).toFixed(2)
                      )}
                      onChange={(e) => {
                        const raw = Number(e.target.value);
                        if (!Number.isFinite(raw)) return;
                        updateSelectedMediaClip('video02', (clip) => ({
                          ...clip,
                          sourceStart: Number(
                            clamp(raw, 0, Math.max(0, clip.sourceEnd - 0.2)).toFixed(3)
                          ),
                        }));
                      }}
                      className="w-full h-8 px-2 text-xs font-mono tabular-nums apple-input"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] text-white/55 mb-1">Cắt cuối (s)</label>
                    <input
                      id="v2-trim-end-input"
                      type="number"
                      step={0.05}
                      min={Number(
                        ((activeMediaClip?.sourceStart ?? config.video02.trimStart) + 0.2).toFixed(
                          2
                        )
                      )}
                      max={Number(config.video02.duration.toFixed(2))}
                      value={Number(
                        (activeMediaClip?.sourceEnd ?? config.video02.trimEnd).toFixed(2)
                      )}
                      onChange={(e) => {
                        const raw = Number(e.target.value);
                        if (!Number.isFinite(raw)) return;
                        updateSelectedMediaClip('video02', (clip, prev) => ({
                          ...clip,
                          sourceEnd: Number(
                            clamp(raw, clip.sourceStart + 0.2, prev.video02.duration).toFixed(3)
                          ),
                        }));
                      }}
                      className="w-full h-8 px-2 text-xs font-mono tabular-nums apple-input"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] text-white/55 mb-1">Tốc độ</label>
                    <input
                      type="number"
                      step={0.05}
                      min={0.25}
                      max={4}
                      value={Number((activeMediaClip?.speed ?? config.video02.speed).toFixed(2))}
                      onChange={(e) => {
                        const raw = Number(e.target.value);
                        if (!Number.isFinite(raw)) return;
                        const nextSpeed = Number(clamp(raw, 0.25, 4).toFixed(2));
                        updateSelectedMediaClip('video02', (clip) => ({
                          ...clip,
                          speed: nextSpeed,
                        }));
                      }}
                      className="w-full h-8 px-2 text-xs font-mono tabular-nums apple-input"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                  <button
                    id="v2-set-start-playhead-btn"
                    type="button"
                    onClick={() => {
                      if (!activeMediaClip) return;
                      onUpdateConfig((prev) =>
                        trimMediaTrackClipLeft(
                          prev,
                          'video02',
                          activeMediaClip.id,
                          currentTime,
                          effectiveTimelineLimit
                        )
                      );
                    }}
                    className="h-7.5 py-1 px-2 rounded-lg bg-white/[0.055] hover:bg-white/[0.11] border border-white/[0.08] text-[11px] font-medium text-white/85 hover:text-white transition-colors"
                  >
                    Đặt đầu tại Playhead (Q)
                  </button>
                  <button
                    id="v2-set-end-playhead-btn"
                    type="button"
                    onClick={() => {
                      if (!activeMediaClip) return;
                      onUpdateConfig((prev) =>
                        trimMediaTrackClipRight(
                          prev,
                          'video02',
                          activeMediaClip.id,
                          currentTime,
                          effectiveTimelineLimit
                        )
                      );
                    }}
                    className="h-7.5 py-1 px-2 rounded-lg bg-white/[0.055] hover:bg-white/[0.11] border border-white/[0.08] text-[11px] font-medium text-white/85 hover:text-white transition-colors"
                  >
                    Đặt cuối tại Playhead (W)
                  </button>
                </div>
              </div>

              <AppleSlider
                label="Mốc kích hoạt Hàng 2/5 & Mờ nền"
                accentColor="green"
                min={0}
                max={Math.max(1, programDuration - 0.4)}
                step={0.05}
                defaultValue={3.2}
                value={config.activeBar.activateAt}
                formatValue={(v) => `${v.toFixed(2)}s`}
                onChange={(val) => applyActivateAtChange(Number(val.toFixed(2)), false)}
              />

              {(() => {
                const v2Fade = resolveMusicBarFade(
                  config.video02,
                  config.activeBar,
                  config.blurRampDuration,
                  activeMediaClip
                );
                const v2ClipDur = Math.max(
                  0.2,
                  activeMediaClip
                    ? activeMediaClip.timelineEnd - activeMediaClip.timelineStart
                    : musicBarTotalDuration
                );
                return (
                  <AnimationDurationBar
                    label="Hiệu ứng Vào / Ra (Thanh nhạc & Mờ nền)"
                    clipDuration={v2ClipDur}
                    fadeIn={v2Fade.fadeIn}
                    fadeOut={v2Fade.fadeOut}
                    defaultFadeIn={DEFAULT_MUSIC_BAR_FADE_IN}
                    defaultFadeOut={DEFAULT_MUSIC_BAR_FADE_OUT}
                    onChange={({ fadeIn, fadeOut }) => {
                      if (activeMediaClip && Array.isArray(config.video02.clips)) {
                        updateSelectedMediaClip('video02', (clip) => ({
                          ...clip,
                          fadeIn,
                          fadeOut,
                        }));
                      }
                      onUpdateConfig((prev) => ({
                        ...prev,
                        blurRampDuration: fadeIn,
                        video02: {
                          ...prev.video02,
                          fadeIn,
                          fadeOut,
                        },
                        activeBar: {
                          ...prev.activeBar,
                          blurRampDuration: fadeIn,
                          blurTransitionDuration: fadeIn,
                          fadeInDuration: fadeIn,
                          fadeOutDuration: fadeOut,
                        },
                      }));
                    }}
                  />
                );
              })()}

            <AppleSlider
              label="Độ mờ nền (Gaussian σ)"
              min={4}
              max={64}
              step={1}
              defaultValue={26}
              value={config.activeBar.blurStrength}
              formatValue={(v) => `σ=${Math.round(v)}`}
              onChange={(val) =>
                onUpdateConfig((prev) => ({
                  ...prev,
                  activeBar: { ...prev.activeBar, blurStrength: val },
                }))
              }
            />

            <AppleSlider
              label="Độ tối nền (Dim)"
              min={0}
              max={0.75}
              step={0.02}
              defaultValue={0.28}
              value={config.activeBar.dimOpacity}
              formatValue={(v) => `${Math.round(v * 100)}%`}
              onChange={(val) =>
                onUpdateConfig((prev) => ({
                  ...prev,
                  activeBar: { ...prev.activeBar, dimOpacity: val },
                }))
              }
            />

            <div className="pt-2.5 border-t border-white/[0.06] space-y-3">
              <AppleSlider
                label="Khung hình bắt đầu V2"
                accentColor="green"
                min={activeMediaClip?.sourceStart ?? config.video02.trimStart}
                max={Math.max(
                  (activeMediaClip?.sourceStart ?? config.video02.trimStart) + 0.1,
                  activeMediaClip?.sourceEnd ?? config.video02.trimEnd
                )}
                step={0.05}
                defaultValue={activeMediaClip?.sourceStart ?? config.video02.trimStart}
                value={clamp(
                  config.activeBar.video2StartTime,
                  activeMediaClip?.sourceStart ?? config.video02.trimStart,
                  Math.max(
                    activeMediaClip?.sourceStart ?? config.video02.trimStart,
                    activeMediaClip?.sourceEnd ?? config.video02.trimEnd
                  )
                )}
                formatValue={(v) => `${v.toFixed(2)}s`}
                onChange={(val) =>
                  onUpdateConfig((prev) => ({
                    ...prev,
                    activeBar: {
                      ...prev.activeBar,
                      video2StartTime: clamp(
                        val,
                        prev.video02.trimStart,
                        Math.max(prev.video02.trimStart, prev.video02.trimEnd)
                      ),
                    },
                  }))
                }
              />
            </div>

            <div className="pt-2 border-t border-white/[0.06]">
              <VideoPolishControls
                config={config}
                onUpdateConfig={onUpdateConfig}
                showEditorialAndFade={false}
              />
            </div>
            </div>
          </div>
        )}

        {/* ================= CONTEXT 4: ULTRA-COMPACT 3-TAB APPLE TEXT INSPECTOR ================= */}
        {inspectKind === 'lyric' && activeSegment && activeStyle && selectionFormatting && (
          <>
            {/* ==================== TAB 1: CHỮ ==================== */}
            {lyricTab === 'text' && (
              <div className="space-y-1.5">
                {/* 1. Unified Multi-Line WYSIWYG Box + Compact 2-Row Format Bar */}
                <div className="rounded-[12px] bg-[#16161A] border border-white/[0.07] p-2.5 space-y-2">
                  <RichTextEditor
                    segmentId={activeSegment.id}
                    spans={unifiedSpans}
                    baseStyle={activeStyle}
                    defaultColorHex={lineDefaultHex(activeSegment, 0)}
                    activeSelection={activeSelection}
                    onSelectionChange={setActiveSelection}
                    onChangeSpans={commitUnifiedSpans}
                  />

                  {/* Format Row 1: [Font Dropdown] [+ .ttf/.otf] [Size] */}
                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label="Phông chữ"
                      value={selectionFormatting.fontFamily}
                      onChange={(e) => {
                        const fam = e.target.value;
                        applySelectionAwareFormat({ fontFamily: fam }, { fontFamily: fam });
                      }}
                      className="flex-1 min-w-0 h-7 px-2 text-[11.5px] apple-input"
                    >
                      {allFontOptions.map((f) => (
                        <option key={f.family} value={f.family} className="bg-[#18181C]">
                          {f.label}
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      disabled={isUploadingFont}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => fontInputRef.current?.click()}
                      title="Tải lên phông chữ (.ttf / .otf)"
                      className="h-7 px-2 rounded-lg bg-white/[0.055] hover:bg-white/[0.11] border border-white/[0.08] text-[11px] font-medium text-white/90 flex items-center gap-1 shrink-0 transition-colors"
                    >
                      <Upload className="w-3 h-3 text-[#0A84FF]" />
                      <span>{isUploadingFont ? '...' : '+ .ttf/.otf'}</span>
                    </button>

                    <input
                      type="number"
                      aria-label="Cỡ chữ"
                      title="Cỡ chữ (px)"
                      min={12}
                      max={160}
                      step={1}
                      value={Math.round(selectionFormatting.fontSize)}
                      onChange={(e) => {
                        const sz = clamp(Number(e.target.value) || 37, 12, 160);
                        applySelectionAwareFormat({ fontSize: sz }, { fontSize: sz });
                      }}
                      className="w-[52px] h-7 px-1.5 text-[11.5px] font-mono tabular-nums apple-input text-center shrink-0"
                    />
                  </div>

                  {/* Format Row 2: [B|I|U] · [Align L|C|R] · [Aa|AA|aa] + [Swatch + HEX + Eyedropper] */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-1">
                      {/* B / I / U */}
                      <div className="flex items-center rounded-lg bg-white/[0.045] border border-white/[0.07] p-[2px] gap-[1px]">
                        <button
                          type="button"
                          title="In đậm (Bold)"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            const next = !selectionFormatting.bold;
                            applySelectionAwareFormat({ bold: next }, { bold: next });
                          }}
                          className={`w-6 h-6 rounded-[5px] flex items-center justify-center transition-colors ${
                            selectionFormatting.bold
                              ? 'bg-[#0A84FF] text-white'
                              : 'text-white/60 hover:text-white'
                          }`}
                        >
                          <Bold className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          title="In nghiêng (Italic)"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            const next = !selectionFormatting.italic;
                            applySelectionAwareFormat({ italic: next }, { italic: next });
                          }}
                          className={`w-6 h-6 rounded-[5px] flex items-center justify-center transition-colors ${
                            selectionFormatting.italic
                              ? 'bg-[#0A84FF] text-white'
                              : 'text-white/60 hover:text-white'
                          }`}
                        >
                          <Italic className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          title="Gạch chân (Underline)"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            const next = !selectionFormatting.underline;
                            applySelectionAwareFormat(
                              { underline: next },
                              { underline: next }
                            );
                          }}
                          className={`w-6 h-6 rounded-[5px] flex items-center justify-center transition-colors ${
                            selectionFormatting.underline
                              ? 'bg-[#0A84FF] text-white'
                              : 'text-white/60 hover:text-white'
                          }`}
                        >
                          <Underline className="w-3 h-3" />
                        </button>
                      </div>

                      {/* Align: Left | Center (default) | Right */}
                      <div className="flex items-center rounded-lg bg-white/[0.045] border border-white/[0.07] p-[2px] gap-[1px]">
                        {(
                          [
                            ['left', 'Căn trái', <AlignLeft key="l" className="w-3 h-3" />],
                            [
                              'center',
                              'Căn giữa (Mặc định)',
                              <AlignCenter key="c" className="w-3 h-3" />,
                            ],
                            ['right', 'Căn phải', <AlignRight key="r" className="w-3 h-3" />],
                          ] as Array<[TextAlignMode, string, React.ReactNode]>
                        ).map(([mode, tip, icon]) => (
                          <button
                            key={mode}
                            type="button"
                            title={tip}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() =>
                              updateSegmentStyle(activeSegment.id, (st) => ({
                                ...st,
                                align: mode,
                              }))
                            }
                            className={`w-6 h-6 rounded-[5px] flex items-center justify-center transition-colors ${
                              activeStyle.align === mode
                                ? 'bg-[#2C2C33] text-white shadow-apple-pill'
                                : 'text-white/55 hover:text-white'
                            }`}
                          >
                            {icon}
                          </button>
                        ))}
                      </div>

                      {/* Case: Aa | AA | aa */}
                      <div className="flex items-center rounded-lg bg-white/[0.045] border border-white/[0.07] p-[2px] gap-[1px]">
                        {(
                          [
                            ['normal', 'Aa', 'Giữ nguyên chữ hoa/thường'],
                            ['uppercase', 'AA', 'IN HOA TOÀN BỘ'],
                            ['lowercase', 'aa', 'in thường toàn bộ'],
                          ] as Array<[TextCaseMode, string, string]>
                        ).map(([cm, lbl, tip]) => (
                          <button
                            key={cm}
                            type="button"
                            title={tip}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() =>
                              updateSegmentStyle(activeSegment.id, (st) => ({
                                ...st,
                                textCase: cm,
                              }))
                            }
                            className={`h-6 px-2 rounded-[5px] text-[10.5px] font-semibold transition-colors ${
                              activeStyle.textCase === cm
                                ? 'bg-[#2C2C33] text-white shadow-apple-pill'
                                : 'text-white/55 hover:text-white'
                            }`}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Color Swatch + HEX Input + Eyedropper + Quick Dots */}
                    <div className="flex items-center gap-1.5">
                      <label
                        title={
                          hasSubstringHighlight
                            ? 'Đổi màu vùng chữ đang bôi đen'
                            : 'Đổi màu toàn bộ đối tượng chữ'
                        }
                        className="relative w-7 h-7 rounded-lg border border-white/20 overflow-hidden cursor-pointer shrink-0 shadow-apple-sm"
                        style={{ backgroundColor: selectionFormatting.color }}
                      >
                        <input
                          type="color"
                          value={normalizeHexInput(selectionFormatting.color)}
                          onChange={(e) => applyColorChoice(e.target.value)}
                          className="opacity-0 absolute inset-0 w-full h-full cursor-pointer"
                        />
                      </label>

                      <input
                        type="text"
                        aria-label="Mã màu HEX"
                        value={hexDraft}
                        onChange={(e) => {
                          const v = e.target.value.toUpperCase();
                          setHexDraft(v);
                          if (/^#[0-9A-F]{6}$/.test(v)) {
                            applyColorChoice(v);
                          }
                        }}
                        onBlur={() => {
                          const norm = normalizeHexInput(hexDraft, selectionFormatting.color);
                          applyColorChoice(norm);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            e.currentTarget.blur();
                          }
                        }}
                        className="w-[74px] h-7 px-2 text-[11px] font-mono tabular-nums apple-input shrink-0"
                      />

                      {supportsEyeDropper && (
                        <button
                          type="button"
                          title="Chấm màu trực tiếp từ màn hình (Eyedropper)"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => void handlePickEyedropperColor()}
                          className="w-7 h-7 rounded-lg bg-white/[0.055] hover:bg-white/[0.11] border border-white/[0.08] flex items-center justify-center text-white/75 hover:text-white shrink-0 transition-colors"
                        >
                          <Pipette className="w-3.5 h-3.5" />
                        </button>
                      )}

                      <div className="flex items-center gap-1 ml-auto">
                        {QUICK_SWATCHES.map((sw) => (
                          <button
                            key={sw}
                            type="button"
                            title={sw}
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => applyColorChoice(sw)}
                            style={{ backgroundColor: sw }}
                            className={`w-4 h-4 rounded-full border transition-transform hover:scale-115 ${
                              selectionFormatting.color.toUpperCase() === sw
                                ? 'border-white ring-1 ring-[#0A84FF] scale-110'
                                : 'border-white/25'
                            }`}
                          />
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                {/* 2. FOUR COMPACT 1-LINE COLLAPSIBLE TOGGLE ROWS */}
                {/* Row 1: Phát sáng (Glow — Auto ON, strictly 30 / 80 defaults) */}
                <CompactToggleRow
                  title="Phát sáng"
                  icon={<Sun className="w-3.5 h-3.5" />}
                  enabled={activeStyle.glowEnabled !== false}
                  expanded={openEffectRow === 'glow'}
                  summaryText={
                    activeStyle.glowEnabled !== false
                      ? `${selectionFormatting.glowAuto ? 'Auto' : 'Tay'} · ${Math.round(
                          activeStyle.glowIntensity
                        )}/${Math.round(activeStyle.glowSpread)}`
                      : undefined
                  }
                  onToggleExpand={() =>
                    setOpenEffectRow((curr) => (curr === 'glow' ? null : 'glow'))
                  }
                  onToggleEnabled={(next) => {
                    updateSegmentStyle(activeSegment.id, (st) => ({
                      ...st,
                      glowEnabled: next,
                    }));
                    if (next) setOpenEffectRow('glow');
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11.5px] text-white/75">
                      Tự động theo màu ký tự
                    </span>
                    <AppleSwitch
                      checked={selectionFormatting.glowAuto}
                      onChange={(nextAuto) =>
                        applySelectionAwareFormat(
                          { glowAuto: nextAuto },
                          { autoGlow: nextAuto }
                        )
                      }
                    />
                  </div>

                  {!selectionFormatting.glowAuto && (
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span className="text-[11px] text-white/55">
                        {hasSubstringHighlight ? 'Màu vùng chọn' : 'Màu phát sáng'}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <label
                          className="relative w-6 h-6 rounded-md border border-white/20 overflow-hidden cursor-pointer shrink-0"
                          style={{ backgroundColor: selectionFormatting.glowColor }}
                        >
                          <input
                            type="color"
                            value={normalizeHexInput(selectionFormatting.glowColor)}
                            onChange={(e) => {
                              const hex = e.target.value.toUpperCase();
                              applySelectionAwareFormat(
                                { glowAuto: false, glowColor: hex },
                                { autoGlow: false, glowColor: hex }
                              );
                            }}
                            className="opacity-0 absolute inset-0 w-full h-full cursor-pointer"
                          />
                        </label>
                        <input
                          type="text"
                          value={selectionFormatting.glowColor}
                          onChange={(e) => {
                            const hex = e.target.value.toUpperCase();
                            applySelectionAwareFormat(
                              { glowAuto: false, glowColor: hex },
                              { autoGlow: false, glowColor: hex }
                            );
                          }}
                          className="w-[74px] h-6 px-1.5 text-[11px] font-mono apple-input"
                        />
                      </div>
                    </div>
                  )}

                  <AppleSlider
                    label="Cường độ"
                    min={0}
                    max={100}
                    step={1}
                    defaultValue={30}
                    value={activeStyle.glowIntensity}
                    onChange={(val) =>
                      updateSegmentStyle(activeSegment.id, (st) => ({
                        ...st,
                        glowEnabled: true,
                        glowIntensity: val,
                      }))
                    }
                  />

                  <AppleSlider
                    label="Khoảng lan"
                    min={0}
                    max={100}
                    step={1}
                    defaultValue={80}
                    value={activeStyle.glowSpread}
                    onChange={(val) =>
                      updateSegmentStyle(activeSegment.id, (st) => ({
                        ...st,
                        glowEnabled: true,
                        glowSpread: val,
                      }))
                    }
                  />
                </CompactToggleRow>

                {/* Row 2: Đổ bóng (Drop Shadow — dedicated pass rendered in Preview & 4K Skia) */}
                <CompactToggleRow
                  title="Đổ bóng (Shadow)"
                  icon={<Layers className="w-3.5 h-3.5" />}
                  enabled={activeStyle.shadowEnabled}
                  expanded={openEffectRow === 'shadow'}
                  summaryText={
                    activeStyle.shadowEnabled
                      ? `${Math.round(activeStyle.shadowOpacity)}% · ${Math.round(
                          activeStyle.shadowBlur
                        )}px`
                      : undefined
                  }
                  onToggleExpand={() =>
                    setOpenEffectRow((curr) => (curr === 'shadow' ? null : 'shadow'))
                  }
                  onToggleEnabled={(next) => {
                    updateSegmentStyle(activeSegment.id, (st) => ({
                      ...st,
                      shadowEnabled: next,
                    }));
                    if (next) setOpenEffectRow('shadow');
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11.5px] text-white/70">Màu bóng</span>
                    <div className="flex items-center gap-1.5">
                      <label
                        className="relative w-6 h-6 rounded-md border border-white/20 overflow-hidden cursor-pointer shrink-0"
                        style={{ backgroundColor: activeStyle.shadowColor || '#000000' }}
                      >
                        <input
                          type="color"
                          value={normalizeHexInput(activeStyle.shadowColor || '#000000', '#000000')}
                          onChange={(e) =>
                            updateSegmentStyle(activeSegment.id, (st) => ({
                              ...st,
                              shadowEnabled: true,
                              shadowColor: e.target.value.toUpperCase(),
                            }))
                          }
                          className="opacity-0 absolute inset-0 w-full h-full cursor-pointer"
                        />
                      </label>
                      <input
                        type="text"
                        value={(activeStyle.shadowColor || '#000000').toUpperCase()}
                        onChange={(e) =>
                          updateSegmentStyle(activeSegment.id, (st) => ({
                            ...st,
                            shadowEnabled: true,
                            shadowColor: e.target.value.toUpperCase(),
                          }))
                        }
                        className="w-[74px] h-6 px-1.5 text-[11px] font-mono apple-input"
                      />
                    </div>
                  </div>

                  <AppleSlider
                    label="Độ đậm"
                    min={0}
                    max={100}
                    step={1}
                    defaultValue={75}
                    value={activeStyle.shadowOpacity}
                    formatValue={(v) => `${Math.round(v)}%`}
                    onChange={(val) =>
                      updateSegmentStyle(activeSegment.id, (st) => ({
                        ...st,
                        shadowEnabled: true,
                        shadowOpacity: val,
                      }))
                    }
                  />

                  <AppleSlider
                    label="Độ nhòe (Blur)"
                    min={0}
                    max={60}
                    step={1}
                    defaultValue={14}
                    value={activeStyle.shadowBlur}
                    formatValue={(v) => `${Math.round(v)}px`}
                    onChange={(val) =>
                      updateSegmentStyle(activeSegment.id, (st) => ({
                        ...st,
                        shadowEnabled: true,
                        shadowBlur: val,
                      }))
                    }
                  />

                  <div className="grid grid-cols-2 gap-2.5">
                    <AppleSlider
                      label="Lệch X"
                      min={-40}
                      max={40}
                      step={0.5}
                      defaultValue={0}
                      value={activeStyle.shadowOffsetX}
                      formatValue={(v) => `${v > 0 ? '+' : ''}${v}px`}
                      onChange={(val) =>
                        updateSegmentStyle(activeSegment.id, (st) => ({
                          ...st,
                          shadowEnabled: true,
                          shadowOffsetX: val,
                        }))
                      }
                    />
                    <AppleSlider
                      label="Lệch Y"
                      min={-40}
                      max={40}
                      step={0.5}
                      defaultValue={5}
                      value={activeStyle.shadowOffsetY}
                      formatValue={(v) => `${v > 0 ? '+' : ''}${v}px`}
                      onChange={(val) =>
                        updateSegmentStyle(activeSegment.id, (st) => ({
                          ...st,
                          shadowEnabled: true,
                          shadowOffsetY: val,
                        }))
                      }
                    />
                  </div>
                </CompactToggleRow>

                {/* Row 3: Viền chữ (Stroke — OFF by default) */}
                <CompactToggleRow
                  title="Viền chữ (Stroke)"
                  icon={<Type className="w-3.5 h-3.5" />}
                  enabled={activeStyle.strokeEnabled}
                  expanded={openEffectRow === 'stroke'}
                  summaryText={
                    activeStyle.strokeEnabled ? `${activeStyle.strokeWidth}px` : undefined
                  }
                  onToggleExpand={() =>
                    setOpenEffectRow((curr) => (curr === 'stroke' ? null : 'stroke'))
                  }
                  onToggleEnabled={(next) => {
                    updateSegmentStyle(activeSegment.id, (st) => ({
                      ...st,
                      strokeEnabled: next,
                    }));
                    if (next) setOpenEffectRow('stroke');
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11.5px] text-white/70">Màu viền</span>
                    <div className="flex items-center gap-1.5">
                      <label
                        className="relative w-6 h-6 rounded-md border border-white/20 overflow-hidden cursor-pointer shrink-0"
                        style={{ backgroundColor: activeStyle.strokeColor }}
                      >
                        <input
                          type="color"
                          value={normalizeHexInput(activeStyle.strokeColor, '#000000')}
                          onChange={(e) =>
                            updateSegmentStyle(activeSegment.id, (st) => ({
                              ...st,
                              strokeEnabled: true,
                              strokeColor: e.target.value.toUpperCase(),
                            }))
                          }
                          className="opacity-0 absolute inset-0 w-full h-full cursor-pointer"
                        />
                      </label>
                      <input
                        type="text"
                        value={activeStyle.strokeColor.toUpperCase()}
                        onChange={(e) =>
                          updateSegmentStyle(activeSegment.id, (st) => ({
                            ...st,
                            strokeEnabled: true,
                            strokeColor: e.target.value.toUpperCase(),
                          }))
                        }
                        className="w-[74px] h-6 px-1.5 text-[11px] font-mono apple-input"
                      />
                    </div>
                  </div>

                  <AppleSlider
                    label="Độ dày viền"
                    min={0.5}
                    max={12}
                    step={0.5}
                    defaultValue={2}
                    value={activeStyle.strokeWidth}
                    formatValue={(v) => `${v.toFixed(1)}px`}
                    onChange={(val) =>
                      updateSegmentStyle(activeSegment.id, (st) => ({
                        ...st,
                        strokeEnabled: true,
                        strokeWidth: val,
                      }))
                    }
                  />
                </CompactToggleRow>

                {/* Row 4: Nền chữ (Background Box — OFF by default) */}
                <CompactToggleRow
                  title="Nền chữ (Khung nền)"
                  icon={<Square className="w-3.5 h-3.5" />}
                  enabled={activeStyle.bgEnabled}
                  expanded={openEffectRow === 'bg'}
                  summaryText={
                    activeStyle.bgEnabled
                      ? `${Math.round(activeStyle.bgOpacity)}%`
                      : undefined
                  }
                  onToggleExpand={() =>
                    setOpenEffectRow((curr) => (curr === 'bg' ? null : 'bg'))
                  }
                  onToggleEnabled={(next) => {
                    updateSegmentStyle(activeSegment.id, (st) => ({
                      ...st,
                      bgEnabled: next,
                    }));
                    if (next) setOpenEffectRow('bg');
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11.5px] text-white/70">Màu nền</span>
                    <div className="flex items-center gap-1.5">
                      <label
                        className="relative w-6 h-6 rounded-md border border-white/20 overflow-hidden cursor-pointer shrink-0"
                        style={{ backgroundColor: activeStyle.bgColor || '#000000' }}
                      >
                        <input
                          type="color"
                          value={normalizeHexInput(activeStyle.bgColor || '#000000', '#000000')}
                          onChange={(e) =>
                            updateSegmentStyle(activeSegment.id, (st) => ({
                              ...st,
                              bgEnabled: true,
                              bgColor: e.target.value.toUpperCase(),
                            }))
                          }
                          className="opacity-0 absolute inset-0 w-full h-full cursor-pointer"
                        />
                      </label>
                      <input
                        type="text"
                        value={(activeStyle.bgColor || '#000000').toUpperCase()}
                        onChange={(e) =>
                          updateSegmentStyle(activeSegment.id, (st) => ({
                            ...st,
                            bgEnabled: true,
                            bgColor: e.target.value.toUpperCase(),
                          }))
                        }
                        className="w-[74px] h-6 px-1.5 text-[11px] font-mono apple-input"
                      />
                    </div>
                  </div>

                  <AppleSlider
                    label="Độ mờ nền"
                    min={5}
                    max={100}
                    step={1}
                    defaultValue={55}
                    value={activeStyle.bgOpacity}
                    formatValue={(v) => `${Math.round(v)}%`}
                    onChange={(val) =>
                      updateSegmentStyle(activeSegment.id, (st) => ({
                        ...st,
                        bgEnabled: true,
                        bgOpacity: val,
                      }))
                    }
                  />

                  <div className="grid grid-cols-2 gap-2.5">
                    <AppleSlider
                      label="Đệm (Padding)"
                      min={0}
                      max={48}
                      step={1}
                      defaultValue={16}
                      value={activeStyle.bgPadding}
                      formatValue={(v) => `${Math.round(v)}px`}
                      onChange={(val) =>
                        updateSegmentStyle(activeSegment.id, (st) => ({
                          ...st,
                          bgEnabled: true,
                          bgPadding: val,
                        }))
                      }
                    />
                    <AppleSlider
                      label="Bo góc"
                      min={0}
                      max={36}
                      step={1}
                      defaultValue={12}
                      value={activeStyle.bgRadius}
                      formatValue={(v) => `${Math.round(v)}px`}
                      onChange={(val) =>
                        updateSegmentStyle(activeSegment.id, (st) => ({
                          ...st,
                          bgEnabled: true,
                          bgRadius: val,
                        }))
                      }
                    />
                  </div>
                </CompactToggleRow>

                {/* 3. COMPACT FOOTER: Collapsed Kiểu chữ & Tọa độ ▸ + Áp dụng kiểu cho tất cả */}
                <div className="rounded-[10px] bg-[#16161A] border border-white/[0.07] overflow-hidden">
                  <button
                    type="button"
                    onClick={() =>
                      setOpenEffectRow((curr) => (curr === 'coords' ? null : 'coords'))
                    }
                    className="w-full h-[34px] px-2.5 flex items-center justify-between text-[12px] font-medium text-white/80 hover:text-white transition-colors"
                  >
                    <span className="flex items-center gap-1.5">
                      <ChevronRight
                        className={`w-3.5 h-3.5 text-white/40 transition-transform duration-150 ${
                          openEffectRow === 'coords' ? 'rotate-90 text-white/80' : ''
                        }`}
                      />
                      <span>Kiểu chữ & Tọa độ</span>
                    </span>
                    <span className="text-[10.5px] font-mono tabular-nums text-white/40">
                      {Math.round(activeStyle.xNormalized * 100)}% ·{' '}
                      {Math.round(activeStyle.yNormalized * 100)}% ·{' '}
                      {Math.round(activeStyle.rotationDeg)}°
                    </span>
                  </button>

                  {openEffectRow === 'coords' && (
                    <div className="px-2.5 pb-2.5 pt-2 border-t border-white/[0.06] space-y-2.5">
                      <div className="grid grid-cols-2 gap-2.5">
                        <AppleSlider
                          label="Giãn chữ"
                          min={-4}
                          max={24}
                          step={0.5}
                          defaultValue={0}
                          value={activeStyle.letterSpacing}
                          formatValue={(v) => `${v}px`}
                          onChange={(val) =>
                            updateSegmentStyle(activeSegment.id, (st) => ({
                              ...st,
                              letterSpacing: val,
                            }))
                          }
                        />
                        <AppleSlider
                          label="Giãn dòng"
                          min={0.9}
                          max={2.4}
                          step={0.04}
                          defaultValue={1.48}
                          value={activeStyle.lineHeight}
                          formatValue={(v) => `${v.toFixed(2)}×`}
                          onChange={(val) =>
                            updateSegmentStyle(activeSegment.id, (st) => ({
                              ...st,
                              lineHeight: val,
                            }))
                          }
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2.5">
                        <AppleSlider
                          label="Vị trí X"
                          min={5}
                          max={95}
                          step={0.5}
                          defaultValue={50}
                          value={Number((activeStyle.xNormalized * 100).toFixed(1))}
                          formatValue={(v) => `${v.toFixed(0)}%`}
                          onChange={(val) =>
                            updateSegmentStyle(activeSegment.id, (st) => ({
                              ...st,
                              xNormalized: clamp(val / 100, 0.05, 0.95),
                            }))
                          }
                        />
                        <AppleSlider
                          label="Vị trí Y"
                          min={8}
                          max={94}
                          step={0.5}
                          defaultValue={78}
                          value={Number((activeStyle.yNormalized * 100).toFixed(1))}
                          formatValue={(v) => `${v.toFixed(0)}%`}
                          onChange={(val) =>
                            updateSegmentStyle(activeSegment.id, (st) => ({
                              ...st,
                              yNormalized: clamp(val / 100, 0.08, 0.94),
                            }))
                          }
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2.5">
                        <AppleSlider
                          label="Góc xoay"
                          min={-180}
                          max={180}
                          step={1}
                          defaultValue={0}
                          value={activeStyle.rotationDeg}
                          formatValue={(v) => `${Math.round(v)}°`}
                          onChange={(val) =>
                            updateSegmentStyle(activeSegment.id, (st) => ({
                              ...st,
                              rotationDeg: val,
                            }))
                          }
                        />
                        <AppleSlider
                          label="Độ hiển thị"
                          min={0}
                          max={100}
                          step={1}
                          defaultValue={100}
                          value={activeStyle.opacity}
                          formatValue={(v) => `${Math.round(v)}%`}
                          onChange={(val) =>
                            updateSegmentStyle(activeSegment.id, (st) => ({
                              ...st,
                              opacity: val,
                            }))
                          }
                        />
                      </div>
                    </div>
                  )}
                </div>

                <button
                  id="apply-style-to-all-lyrics-btn"
                  type="button"
                  disabled={config.lyrics.length <= 1}
                  onClick={handleApplyStyleToAll}
                  title="Sao chép kiểu chữ, màu, Glow, Shadow, Viền và Hiệu ứng sang toàn bộ các đoạn lời khác (giữ nguyên nội dung và thời gian)"
                  className={`w-full h-8 rounded-[10px] border text-[11.5px] font-medium flex items-center justify-center gap-1.5 transition-all disabled:opacity-40 disabled:pointer-events-none ${
                    appliedAllFlash
                      ? 'bg-[#30D158]/20 border-[#30D158]/50 text-[#30D158]'
                      : 'bg-white/[0.045] hover:bg-white/[0.09] border-white/[0.08] text-white/85 hover:text-white'
                  }`}
                >
                  {appliedAllFlash ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>Đã áp dụng cho {config.lyrics.length} đoạn</span>
                    </>
                  ) : (
                    <>
                      <CopyCheck className="w-3.5 h-3.5 text-[#0A84FF]" />
                      <span>Áp dụng kiểu cho tất cả</span>
                    </>
                  )}
                </button>
              </div>
            )}

            {/* ==================== TAB 2: HIỆU ỨNG ==================== */}
            {lyricTab === 'effects' &&
              (() => {
                const timing = resolveSegmentAnimTiming(activeSegment, activeStyle);
                const maxPerWord = Math.max(0.05, timing.totalIn || 0.05);
                const motionBlurOn = (activeStyle.animIn.motionBlur ?? 0) > 0;

                const patchIn = (patch: Partial<TextAnimationParams>) => {
                  updateSegmentStyle(activeSegment.id, (st) => ({
                    ...st,
                    animIn: { ...st.animIn, ...patch },
                  }));
                };

                const patchOut = (patch: Partial<TextAnimationParams>) => {
                  updateSegmentStyle(activeSegment.id, (st) => ({
                    ...st,
                    animOut: { ...st.animOut, ...patch },
                  }));
                };

                return (
                  <div className="space-y-2">
                    {/* 1. CapCut-Style Dual-Thumb Clip Timing Bar + Paired Numeric Inputs */}
                    <div className="rounded-[12px] bg-[#16161A] border border-white/[0.07] p-3 space-y-3">
                      <AnimationDurationBar
                        label="Thời lượng Vào / Ra"
                        clipDuration={timing.clipDur}
                        fadeIn={timing.totalIn}
                        fadeOut={timing.totalOut}
                        defaultFadeIn={Math.min(DEFAULT_CUSTOM_TEXT_FADE_IN, timing.clipDur * 0.45)}
                        defaultFadeOut={Math.min(DEFAULT_CUSTOM_TEXT_FADE_OUT, timing.clipDur * 0.45)}
                        disabledIn={activeStyle.animIn.preset === 'none'}
                        disabledOut={activeStyle.animOut.preset === 'none'}
                        onChange={({ fadeIn, fadeOut }) => {
                          updateSegmentStyle(activeSegment.id, (st) => {
                            const clampedPerWord =
                              fadeIn > 0
                                ? Math.min(st.perWordInDuration, Math.max(0.05, fadeIn))
                                : st.perWordInDuration;
                            return {
                              ...st,
                              totalInDuration: fadeIn,
                              perWordInDuration:
                                st.animIn.preset === 'fade' ? Math.max(0.05, fadeIn) : clampedPerWord,
                              totalOutDuration: fadeOut,
                              animIn: {
                                ...st.animIn,
                                duration:
                                  st.animIn.preset === 'fade' ? fadeIn : clampedPerWord,
                              },
                              animOut: { ...st.animOut, duration: fadeOut },
                            };
                          });
                        }}
                      />

                      {activeStyle.animIn.preset !== 'none' &&
                        activeStyle.animIn.preset !== 'fade' && (
                          <div className="pt-2 border-t border-white/[0.06]">
                            <AppleSlider
                              label="Thời lượng vào từng từ"
                              min={0.05}
                              max={maxPerWord}
                              step={0.01}
                              defaultValue={Math.min(DEFAULT_CUSTOM_TEXT_FADE_IN, maxPerWord)}
                              value={clamp(timing.perWord, 0.05, maxPerWord)}
                              formatValue={(v) => `${v.toFixed(2)}s`}
                              onChange={(val) =>
                                updateSegmentStyle(activeSegment.id, (st) => {
                                  const pw = clamp(val, 0.05, Math.max(0.05, st.totalInDuration));
                                  return {
                                    ...st,
                                    perWordInDuration: pw,
                                    animIn: { ...st.animIn, duration: pw },
                                  };
                                })
                              }
                            />
                          </div>
                        )}
                    </div>

                    {/* 2. Vào (In) Compact Effect Card */}
                    <div className="rounded-[12px] bg-[#16161A] border border-white/[0.07] p-2.5 space-y-2">
                      <div className="flex items-center justify-between text-[11.5px]">
                        <span className="font-semibold text-white flex items-center gap-1.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#0A84FF]" />
                          Vào (In)
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5">
                        <select
                          aria-label="Hiệu ứng Vào"
                          value={activeStyle.animIn.preset}
                          onChange={(e) => {
                            const preset = e.target.value as TextAnimationPreset;
                            updateSegmentStyle(activeSegment.id, (st) => ({
                              ...st,
                              totalInDuration:
                                preset !== 'none' && st.totalInDuration <= 0.01
                                  ? Math.min(1.2, Math.max(0.2, timing.clipDur - timing.totalOut))
                                  : st.totalInDuration,
                              animIn: {
                                ...st.animIn,
                                preset,
                                ...(preset === 'pop' && st.animIn.startScale === 1
                                  ? { startScale: 0.72, endScale: 1, easing: 'back-out' }
                                  : {}),
                              },
                            }));
                          }}
                          className="w-full h-7 px-2 text-[11.5px] apple-input"
                        >
                          <option value="kinetic-word" className="bg-[#18181C]">
                            Kinetic Word
                          </option>
                          <option value="slide" className="bg-[#18181C]">
                            Trượt
                          </option>
                          <option value="fade" className="bg-[#18181C]">
                            Mờ
                          </option>
                          <option value="pop" className="bg-[#18181C]">
                            Pop
                          </option>
                          <option value="none" className="bg-[#18181C]">
                            Không
                          </option>
                        </select>

                        <select
                          aria-label="Hướng Vào"
                          disabled={
                            activeStyle.animIn.preset === 'none' ||
                            activeStyle.animIn.preset === 'fade' ||
                            activeStyle.animIn.preset === 'pop'
                          }
                          value={activeStyle.animIn.direction}
                          onChange={(e) =>
                            patchIn({ direction: e.target.value as EntryDirection })
                          }
                          className="w-full h-7 px-2 text-[11.5px] apple-input disabled:opacity-40"
                        >
                          <option value="left" className="bg-[#18181C]">
                            Từ trái
                          </option>
                          <option value="right" className="bg-[#18181C]">
                            Từ phải
                          </option>
                          <option value="top" className="bg-[#18181C]">
                            Từ trên
                          </option>
                          <option value="bottom" className="bg-[#18181C]">
                            Từ dưới
                          </option>
                          <option value="none" className="bg-[#18181C]">
                            Tại chỗ
                          </option>
                        </select>
                      </div>

                      {activeStyle.animIn.preset !== 'none' && (
                        <div className="pt-1 border-t border-white/[0.06] space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-[11.5px] text-white/75">
                              Motion Blur ngang
                            </span>
                            <AppleSwitch
                              checked={motionBlurOn}
                              onChange={(on) =>
                                patchIn({
                                  motionBlur: on
                                    ? Math.max(45, activeStyle.animIn.motionBlur || 0)
                                    : 0,
                                })
                              }
                            />
                          </div>

                          {motionBlurOn && (
                            <AppleSlider
                              label="Độ nhòe chuyển động"
                              min={5}
                              max={100}
                              step={1}
                              defaultValue={45}
                              value={activeStyle.animIn.motionBlur ?? 45}
                              formatValue={(v) => `${Math.round(v)}%`}
                              onChange={(val) => patchIn({ motionBlur: val })}
                            />
                          )}
                        </div>
                      )}
                    </div>

                    {/* 3. Lặp (Loop) Compact Effect Card */}
                    <div className="rounded-[12px] bg-[#16161A] border border-white/[0.07] p-2.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11.5px] font-semibold text-white flex items-center gap-1.5 shrink-0">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#30D158]" />
                          Lặp (Loop)
                        </span>

                        <select
                          aria-label="Hiệu ứng Lặp"
                          value={activeStyle.loopPreset}
                          onChange={(e) =>
                            updateSegmentStyle(activeSegment.id, (st) => ({
                              ...st,
                              loopPreset: e.target.value as TextLoopPreset,
                            }))
                          }
                          className="w-[148px] h-7 px-2 text-[11.5px] apple-input"
                        >
                          <option value="none" className="bg-[#18181C]">
                            Không
                          </option>
                          <option value="float" className="bg-[#18181C]">
                            Trôi nhẹ
                          </option>
                          <option value="wobble" className="bg-[#18181C]">
                            Rung nhẹ
                          </option>
                          <option value="pulse" className="bg-[#18181C]">
                            Nhịp đập
                          </option>
                        </select>
                      </div>

                      {activeStyle.loopPreset !== 'none' && (
                        <AppleSlider
                          label="Biên độ lặp"
                          accentColor="green"
                          min={5}
                          max={100}
                          step={1}
                          defaultValue={40}
                          value={activeStyle.loopIntensity}
                          formatValue={(v) => `${Math.round(v)}%`}
                          onChange={(val) =>
                            updateSegmentStyle(activeSegment.id, (st) => ({
                              ...st,
                              loopIntensity: val,
                            }))
                          }
                        />
                      )}
                    </div>

                    {/* 4. Ra (Out) Compact Effect Card */}
                    <div className="rounded-[12px] bg-[#1F1F24] border border-white/[0.08] shadow-apple-card p-2.5 space-y-2">
                      <span className="text-[11.5px] font-semibold text-white flex items-center gap-1.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#FF9F0A]" />
                        Ra (Out)
                      </span>

                      <div className="grid grid-cols-2 gap-1.5">
                        <select
                          aria-label="Hiệu ứng Ra"
                          value={
                            activeStyle.animOut.preset === 'pop'
                              ? 'shrink'
                              : activeStyle.animOut.preset
                          }
                          onChange={(e) => {
                            const preset = e.target.value as TextAnimationPreset;
                            updateSegmentStyle(activeSegment.id, (st) => ({
                              ...st,
                              totalOutDuration:
                                preset !== 'none' && st.totalOutDuration <= 0.01
                                  ? Math.min(0.35, Math.max(0.1, timing.clipDur - timing.totalIn))
                                  : st.totalOutDuration,
                              animOut: {
                                ...st.animOut,
                                preset,
                              },
                            }));
                          }}
                          className="w-full h-7 px-2 text-[11.5px] apple-input"
                        >
                          <option value="fade" className="bg-[#18181C]">
                            Mờ
                          </option>
                          <option value="slide" className="bg-[#18181C]">
                            Trượt
                          </option>
                          <option value="shrink" className="bg-[#18181C]">
                            Thu nhỏ
                          </option>
                          <option value="none" className="bg-[#18181C]">
                            Không
                          </option>
                        </select>

                        <select
                          aria-label="Hướng Ra"
                          disabled={activeStyle.animOut.preset !== 'slide'}
                          value={activeStyle.animOut.direction}
                          onChange={(e) =>
                            patchOut({ direction: e.target.value as EntryDirection })
                          }
                          className="w-full h-7 px-2 text-[11.5px] apple-input disabled:opacity-40"
                        >
                          <option value="none" className="bg-[#18181C]">
                            Tại chỗ
                          </option>
                          <option value="left" className="bg-[#18181C]">
                            Sang trái
                          </option>
                          <option value="right" className="bg-[#18181C]">
                            Sang phải
                          </option>
                          <option value="top" className="bg-[#18181C]">
                            Lên trên
                          </option>
                          <option value="bottom" className="bg-[#18181C]">
                            Xuống dưới
                          </option>
                        </select>
                      </div>
                    </div>

                    {/* 5. Collapsed Tham số nâng cao ▸ */}
                    <div className="rounded-[10px] bg-[#16161A] border border-white/[0.07] overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setAdvAnimOpen((v) => !v)}
                        className="w-full h-[34px] px-2.5 flex items-center justify-between text-[12px] font-medium text-white/80 hover:text-white transition-colors"
                      >
                        <span className="flex items-center gap-1.5">
                          <ChevronRight
                            className={`w-3.5 h-3.5 text-white/40 transition-transform duration-150 ${
                              advAnimOpen ? 'rotate-90 text-white/80' : ''
                            }`}
                          />
                          <span>Tham số nâng cao</span>
                        </span>
                        <span className="text-[10.5px] font-mono tabular-nums text-white/40">
                          {activeStyle.animIn.distance}px · {activeStyle.animIn.easing}
                        </span>
                      </button>

                      {advAnimOpen && (
                        <div className="px-2.5 pb-2.5 pt-2 border-t border-white/[0.06] space-y-2.5">
                          <AppleSlider
                            label="Khoảng dịch (px)"
                            min={0}
                            max={180}
                            step={2}
                            defaultValue={24}
                            value={activeStyle.animIn.distance}
                            formatValue={(v) => `${Math.round(v)}px`}
                            onChange={(val) => patchIn({ distance: val })}
                          />

                          <div className="grid grid-cols-2 gap-2.5">
                            <AppleSlider
                              label="Scale đầu"
                              min={0.3}
                              max={2}
                              step={0.05}
                              defaultValue={1}
                              value={activeStyle.animIn.startScale}
                              formatValue={(v) => `${v.toFixed(2)}×`}
                              onChange={(val) => patchIn({ startScale: val })}
                            />
                            <AppleSlider
                              label="Scale cuối"
                              min={0.3}
                              max={2}
                              step={0.05}
                              defaultValue={1}
                              value={activeStyle.animIn.endScale}
                              formatValue={(v) => `${v.toFixed(2)}×`}
                              onChange={(val) => patchIn({ endScale: val })}
                            />
                          </div>

                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] text-white/55">Đường cong Easing</span>
                            <select
                              value={activeStyle.animIn.easing}
                              onChange={(e) =>
                                patchIn({ easing: e.target.value as EasingPreset })
                              }
                              className="w-[148px] h-7 px-2 text-[11.5px] apple-input"
                            >
                              <option value="expo-out" className="bg-[#18181C]">
                                Expo Out
                              </option>
                              <option value="cubic-out" className="bg-[#18181C]">
                                Cubic Out
                              </option>
                              <option value="back-out" className="bg-[#18181C]">
                                Back Out (Nảy)
                              </option>
                              <option value="smooth" className="bg-[#18181C]">
                                Smooth S-Curve
                              </option>
                              <option value="linear" className="bg-[#18181C]">
                                Linear
                              </option>
                            </select>
                          </div>

                          <AppleSlider
                            label="Độ cong Easing"
                            min={0}
                            max={100}
                            step={5}
                            defaultValue={85}
                            value={activeStyle.animIn.easingIntensity}
                            formatValue={(v) => `${Math.round(v)}%`}
                            onChange={(val) => patchIn({ easingIntensity: val })}
                          />
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}

            {/* ==================== TAB 3: NHỊP ==================== */}
            {lyricTab === 'rhythm' &&
              (() => {
                const flatWords: Array<{
                  lineId: string;
                  lineIdx: number;
                  wordIdx: number;
                  text: string;
                  explicitStart: number | null;
                }> = [];

                activeSegment.lines.forEach((ln, lIdx) => {
                  ln.words.forEach((w, wIdx) => {
                    flatWords.push({
                      lineId: ln.id,
                      lineIdx: lIdx,
                      wordIdx: wIdx,
                      text: w.text,
                      explicitStart: w.startTime,
                    });
                  });
                });

                const hasManualTapSync = flatWords.some((w) => w.explicitStart !== null);
                const resolved = resolveSegmentWordStartTimes(
                  activeSegment,
                  activeStyle,
                  flatWords.map((w) => ({
                    lineIndex: w.lineIdx,
                    explicitStart: w.explicitStart,
                  }))
                );

                return (
                  <div className="space-y-2">
                    <div className="rounded-[12px] bg-[#16161A] border border-white/[0.07] p-3 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-[12px] font-semibold text-white">
                          Đồng bộ nhịp từng từ
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10.5px] font-medium ${
                            hasManualTapSync
                              ? 'bg-[#30D158]/15 text-[#30D158]'
                              : 'bg-[#0A84FF]/15 text-[#4DA3FF]'
                          }`}
                        >
                          {hasManualTapSync ? 'Đã gõ Tap-Sync' : 'Chia đều tự động'}
                        </span>
                      </div>

                      <p className="text-[11px] text-white/55 leading-relaxed">
                        {hasManualTapSync
                          ? 'Đang dùng mốc thời gian gõ tay từng từ. Nhấn Chia đều nếu muốn quay về công thức Tổng thời lượng Vào ở tab Hiệu ứng.'
                          : `Đang tự trải đều ${flatWords.length} từ trong ${resolved.timing.totalIn.toFixed(
                              2
                            )}s (mỗi từ ${resolved.effWordDur.toFixed(2)}s).`}
                      </p>

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          id="rhythm-open-tapsync-btn"
                          type="button"
                          onClick={onOpenTapSync}
                          className="h-9 rounded-lg bg-[#0A84FF] hover:bg-[#2994FF] text-white text-[12px] font-semibold flex items-center justify-center gap-1.5 shadow-apple-sm transition-colors"
                        >
                          <Mic2 className="w-3.5 h-3.5" />
                          <span>Mở Tap-Sync</span>
                        </button>

                        <button
                          id="rhythm-distribute-evenly-btn"
                          type="button"
                          onClick={() =>
                            updateSegment(activeSegment.id, (seg) => ({
                              ...seg,
                              lines: seg.lines.map((ln) => ({
                                ...ln,
                                words: ln.words.map((w) => ({ ...w, startTime: null })),
                              })),
                            }))
                          }
                          className="h-9 rounded-lg bg-white/[0.055] hover:bg-white/[0.11] border border-white/[0.08] text-[12px] font-medium text-white/90 flex items-center justify-center gap-1.5 transition-colors"
                        >
                          <RotateCcw className="w-3.5 h-3.5 text-[#0A84FF]" />
                          <span>Chia đều</span>
                        </button>
                      </div>
                    </div>

                    {/* Collapsed Per-Word Timestamp Grid */}
                    <div className="rounded-[10px] bg-[#16161A] border border-white/[0.07] overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setWordGridOpen((v) => !v)}
                        className="w-full h-[34px] px-2.5 flex items-center justify-between text-[12px] font-medium text-white/80 hover:text-white transition-colors"
                      >
                        <span className="flex items-center gap-1.5">
                          <ChevronRight
                            className={`w-3.5 h-3.5 text-white/40 transition-transform duration-150 ${
                              wordGridOpen ? 'rotate-90 text-white/80' : ''
                            }`}
                          />
                          <span>Mốc thời gian từng từ (s)</span>
                        </span>
                        <span className="text-[10.5px] font-mono tabular-nums text-white/45">
                          {flatWords.length} từ
                        </span>
                      </button>

                      {wordGridOpen && (
                        <div className="p-2.5 border-t border-white/[0.06] grid grid-cols-3 gap-1.5">
                          {flatWords.map((fw, idx) => {
                            const shownVal = Number(
                              (fw.explicitStart ?? resolved.starts[idx] ?? activeSegment.startTime).toFixed(
                                2
                              )
                            );
                            return (
                              <div
                                key={`${fw.lineId}-${fw.wordIdx}`}
                                className="rounded-lg bg-black/35 border border-white/[0.07] px-2 py-1"
                              >
                                <div className="text-[10px] text-white/65 truncate font-medium">
                                  {fw.text}
                                </div>
                                <input
                                  type="number"
                                  step={0.05}
                                  min={0}
                                  value={shownVal}
                                  onChange={(e) => {
                                    const val = Math.max(0, Number(e.target.value));
                                    updateSegment(activeSegment.id, (seg) => ({
                                      ...seg,
                                      lines: seg.lines.map((ln) =>
                                        ln.id === fw.lineId
                                          ? {
                                              ...ln,
                                              words: ln.words.map((item, wI) =>
                                                wI === fw.wordIdx
                                                  ? { ...item, startTime: val }
                                                  : item
                                              ),
                                            }
                                          : ln
                                      ),
                                    }));
                                  }}
                                  className={`w-full bg-transparent text-[11px] font-mono tabular-nums focus:outline-none ${
                                    fw.explicitStart !== null
                                      ? 'text-[#30D158]'
                                      : 'text-[#4DA3FF]'
                                  }`}
                                />
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}
          </>
        )}
      </div>
    </aside>
  );
}
