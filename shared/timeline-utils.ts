import {
  LyricSegment,
  MediaTrackKind,
  ProjectConfig,
  TimelineMediaClip,
  getResolvedBgmClips,
  getResolvedHeaderClips,
  getResolvedTrackClips,
  getResolvedVideo01Clips,
  getResolvedVideo02Clips,
  syncLegacyTrackFieldsFromClips,
} from './schema';
import { clamp } from './easing';

const OVERLAP_EPSILON = 0.001;

export function intervalsOverlap(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number
): boolean {
  return aStart < bEnd - OVERLAP_EPSILON && aEnd > bStart + OVERLAP_EPSILON;
}

export function hasLaneCollision(
  segments: LyricSegment[],
  laneIndex: number,
  startTime: number,
  endTime: number,
  excludeSegmentIds?: string | Set<string>
): boolean {
  return segments.some((seg) => {
    if (typeof excludeSegmentIds === 'string' && seg.id === excludeSegmentIds) return false;
    if (excludeSegmentIds instanceof Set && excludeSegmentIds.has(seg.id)) return false;
    return (
      (seg.laneIndex ?? 0) === laneIndex &&
      intervalsOverlap(startTime, endTime, seg.startTime, seg.endTime)
    );
  });
}

/**
 * Computes hard non-overlapping [minStart, maxEnd] bounds for resizing an object
 * on its current lane so left/right edge handles NEVER overlap neighbors on the same lane.
 */
export function getSameLaneResizeBounds(
  segments: LyricSegment[],
  segmentId: string,
  laneIndex: number,
  timelineLimit: number
): { minStart: number; maxEnd: number } {
  const target = segments.find((s) => s.id === segmentId);
  if (!target) {
    return { minStart: 0, maxEnd: timelineLimit };
  }

  let minStart = 0;
  let maxEnd = timelineLimit;

  for (const other of segments) {
    if (other.id === segmentId) continue;
    if ((other.laneIndex ?? 0) !== laneIndex) continue;

    if (other.endTime <= target.startTime + 0.005) {
      minStart = Math.max(minStart, other.endTime);
    } else if (other.startTime >= target.endTime - 0.005) {
      maxEnd = Math.min(maxEnd, other.startTime);
    } else if (other.startTime < target.startTime) {
      minStart = Math.max(minStart, other.endTime);
    } else {
      maxEnd = Math.min(maxEnd, other.startTime);
    }
  }

  return {
    minStart: Number(Math.max(0, minStart).toFixed(3)),
    maxEnd: Number(Math.max(minStart + 0.3, maxEnd).toFixed(3)),
  };
}

/**
 * Resolves a non-overlapping lane for a segment at [startTime, endTime].
 */
export function resolveNonOverlappingLane(params: {
  segments: LyricSegment[];
  startTime: number;
  endTime: number;
  preferredLane: number;
  currentLaneCount: number;
  excludeSegmentId?: string | Set<string>;
  forceBelowPreferred?: boolean;
}): { laneIndex: number; nextLaneCount: number; bumped: boolean } {
  const {
    segments,
    startTime,
    endTime,
    preferredLane,
    currentLaneCount,
    excludeSegmentId,
    forceBelowPreferred = false,
  } = params;

  const maxSegLane = segments.reduce((m, s) => Math.max(m, s.laneIndex ?? 0), 0);
  const baseLaneCount = Math.max(1, currentLaneCount || 1, maxSegLane + 1);
  const safePreferred = Math.max(0, Math.floor(preferredLane || 0));

  if (
    !forceBelowPreferred &&
    !hasLaneCollision(segments, safePreferred, startTime, endTime, excludeSegmentId)
  ) {
    return {
      laneIndex: safePreferred,
      nextLaneCount: Math.max(baseLaneCount, safePreferred + 1),
      bumped: false,
    };
  }

  const startCandidate = safePreferred + 1;
  for (let lane = startCandidate; lane < baseLaneCount; lane++) {
    if (!hasLaneCollision(segments, lane, startTime, endTime, excludeSegmentId)) {
      return {
        laneIndex: lane,
        nextLaneCount: Math.max(baseLaneCount, lane + 1),
        bumped: true,
      };
    }
  }

  if (!forceBelowPreferred) {
    for (let lane = 0; lane < safePreferred; lane++) {
      if (!hasLaneCollision(segments, lane, startTime, endTime, excludeSegmentId)) {
        return {
          laneIndex: lane,
          nextLaneCount: baseLaneCount,
          bumped: true,
        };
      }
    }
  }

  const newLane = Math.max(baseLaneCount, startCandidate);
  return {
    laneIndex: newLane,
    nextLaneCount: newLane + 1,
    bumped: true,
  };
}

/**
 * Inserts a brand-new empty layer directly ABOVE `occupiedLaneIndex` (at `newLaneIndex = occupiedLaneIndex`),
 * shifting the occupied lane and all stationary segments on `>= occupiedLaneIndex` down by +1.
 * Because smaller laneIndex (0 = L1) renders LAST / ON TOP in both Browser Canvas and 4K Skia,
 * placing the moved or edge-extended object at `insertedLaneIndex` renders it ON TOP.
 */
export function insertEmptyLyricLaneAbove(
  lyrics: LyricSegment[],
  currentLaneCount: number,
  occupiedLaneIndex: number,
  excludeIds?: Set<string>
): { lyrics: LyricSegment[]; laneCount: number; insertedLaneIndex: number } {
  const insertedLaneIndex = Math.max(0, Math.floor(occupiedLaneIndex));
  const updated = lyrics.map((seg) => {
    if (excludeIds?.has(seg.id)) {
      return seg;
    }
    const lane = seg.laneIndex ?? 0;
    if (lane >= insertedLaneIndex) {
      return { ...seg, laneIndex: lane + 1 };
    }
    return seg;
  });

  const maxSegLane = updated.reduce((m, s) => Math.max(m, s.laneIndex ?? 0), 0);
  const laneCount = Math.max(currentLaneCount + 1, insertedLaneIndex + 1, maxSegLane + 1, 1);

  return {
    lyrics: updated,
    laneCount,
    insertedLaneIndex,
  };
}

/**
 * Legacy helper kept for compatibility: inserts an empty layer directly BELOW `occupiedLaneIndex`.
 */
export function insertEmptyLyricLaneBelow(
  lyrics: LyricSegment[],
  currentLaneCount: number,
  occupiedLaneIndex: number,
  excludeIds?: Set<string>
): { lyrics: LyricSegment[]; laneCount: number; insertedLaneIndex: number } {
  const insertedLaneIndex = Math.max(0, Math.floor(occupiedLaneIndex)) + 1;
  const updated = lyrics.map((seg) => {
    if (excludeIds?.has(seg.id)) {
      return seg;
    }
    const lane = seg.laneIndex ?? 0;
    if (lane >= insertedLaneIndex) {
      return { ...seg, laneIndex: lane + 1 };
    }
    return seg;
  });

  const maxSegLane = updated.reduce((m, s) => Math.max(m, s.laneIndex ?? 0), 0);
  const laneCount = Math.max(currentLaneCount + 1, insertedLaneIndex + 1, maxSegLane + 1, 1);

  return {
    lyrics: updated,
    laneCount,
    insertedLaneIndex,
  };
}

/**
 * Auto-Delete Empty Layers:
 * Removes any completely empty lyric lane and densely re-indexes remaining occupied lanes
 * into 0, 1, 2, ... (L1, L2, L3, ...). When `lyrics` is empty, returns `laneCount = minLaneCount` (default 0)
 * so non-lyrics projects display the clean 4-track master timeline with zero empty lyric rows.
 */
export function compactLyricLanes(
  lyrics: LyricSegment[],
  minLaneCount = 0
): {
  lyrics: LyricSegment[];
  laneCount: number;
} {
  const safeMin = Math.max(0, Math.floor(minLaneCount));
  if (!lyrics || lyrics.length === 0) {
    return { lyrics: [], laneCount: safeMin };
  }

  const occupied = Array.from(
    new Set(lyrics.map((s) => Math.max(0, Math.floor(s.laneIndex ?? 0))))
  ).sort((a, b) => a - b);

  const laneMap = new Map<number, number>();
  occupied.forEach((oldLane, idx) => {
    laneMap.set(oldLane, idx);
  });

  const remapped = lyrics.map((seg) => ({
    ...seg,
    laneIndex: laneMap.get(Math.max(0, Math.floor(seg.laneIndex ?? 0))) ?? 0,
  }));

  return {
    lyrics: remapped,
    laneCount: Math.max(1, safeMin, occupied.length),
  };
}

/**
 * Strictly enforces ZERO same-lane overlaps across all segments (used after any edit,
 * edge-extend, numeric start/end change, Q/W trim, import, paste, duplicate, or drop).
 * When `priorityIds` is provided and a user-moved/extended clip collides with an occupied lane,
 * inserts a brand-new layer directly ABOVE `prefLane` (shifting `>= prefLane` down by +1)
 * so the moved/extended object renders ON TOP with higher depth priority.
 */
export function sanitizeAllLyricLaneCollisions(
  lyrics: LyricSegment[],
  options?: {
    priorityIds?: Set<string>;
    compactEmptyLanes?: boolean;
    minLaneCount?: number;
  }
): { lyrics: LyricSegment[]; laneCount: number } {
  if (!lyrics || lyrics.length === 0) {
    return { lyrics: [], laneCount: Math.max(0, Math.floor(options?.minLaneCount ?? 0)) };
  }

  const priority = options?.priorityIds;
  // Place stationary segments first, then priority/edited segments; if a priority segment collides,
  // shift stationary segments on `>= prefLane` down by +1 so the priority segment lands ABOVE (ON TOP)!
  const ordered = priority
    ? [
        ...lyrics.filter((s) => !priority.has(s.id)),
        ...lyrics.filter((s) => priority.has(s.id)),
      ]
    : [...lyrics];

  const placedById = new Map<string, LyricSegment>();
  let placedList: LyricSegment[] = [];
  let runningLaneCount = Math.max(
    1,
    options?.minLaneCount ?? 1,
    lyrics.reduce((m, s) => Math.max(m, (s.laneIndex ?? 0) + 1), 1)
  );

  for (const rawSeg of ordered) {
    const safeStart = Number(Math.max(0, rawSeg.startTime).toFixed(3));
    const safeEnd = Number(Math.max(safeStart + 0.2, rawSeg.endTime).toFixed(3));
    const prefLane = Math.max(0, Math.floor(rawSeg.laneIndex ?? 0));
    const isPrioritySeg = Boolean(priority?.has(rawSeg.id));

    let targetLane = prefLane;

    if (
      isPrioritySeg &&
      hasLaneCollision(placedList, prefLane, safeStart, safeEnd)
    ) {
      // Insert a new layer directly ABOVE prefLane: shift all placed segments on >= prefLane down by +1
      placedList = placedList.map((existing) => {
        const existingLane = existing.laneIndex ?? 0;
        if (existingLane >= prefLane) {
          const shifted = { ...existing, laneIndex: existingLane + 1 };
          placedById.set(shifted.id, shifted);
          return shifted;
        }
        return existing;
      });
      runningLaneCount = Math.max(runningLaneCount + 1, prefLane + 2);
      targetLane = prefLane;
    } else {
      const resolved = resolveNonOverlappingLane({
        segments: placedList,
        startTime: safeStart,
        endTime: safeEnd,
        preferredLane: prefLane,
        currentLaneCount: runningLaneCount,
      });
      runningLaneCount = resolved.nextLaneCount;
      targetLane = resolved.laneIndex;
    }

    const cleanSeg: LyricSegment =
      targetLane === rawSeg.laneIndex &&
      safeStart === rawSeg.startTime &&
      safeEnd === rawSeg.endTime
        ? rawSeg
        : {
            ...rawSeg,
            startTime: safeStart,
            endTime: safeEnd,
            laneIndex: targetLane,
          };

    placedList.push(cleanSeg);
    placedById.set(cleanSeg.id, cleanSeg);
  }

  // Preserve original array ordering while updating resolved laneIndex/times
  const restoredOrder = lyrics.map((s) => placedById.get(s.id) ?? s);

  if (options?.compactEmptyLanes !== false) {
    return compactLyricLanes(restoredOrder, options?.minLaneCount ?? 0);
  }

  const maxLane = restoredOrder.reduce((m, s) => Math.max(m, s.laneIndex ?? 0), 0);
  return {
    lyrics: restoredOrder,
    laneCount: Math.max(runningLaneCount, maxLane + 1, 1),
  };
}

/**
 * Reorders a lyric layer from `fromLane` to `toLane`, shifting intermediate lanes cleanly.
 * Lower laneIndex (0 = L1) renders ON TOP in both Browser Canvas preview and 4K Skia.
 */
export function reorderLyricLayer(
  lyrics: LyricSegment[],
  laneCount: number,
  fromLane: number,
  toLane: number
): { lyrics: LyricSegment[]; laneCount: number } {
  const safeCount = Math.max(
    1,
    laneCount,
    lyrics.reduce((m, s) => Math.max(m, (s.laneIndex ?? 0) + 1), 1)
  );
  const src = clamp(Math.floor(fromLane), 0, safeCount - 1);
  const dst = clamp(Math.floor(toLane), 0, safeCount - 1);
  if (src === dst) {
    return { lyrics, laneCount: safeCount };
  }

  const order = Array.from({ length: safeCount }, (_, i) => i);
  const [moved] = order.splice(src, 1);
  order.splice(dst, 0, moved);

  const remap = new Map<number, number>();
  order.forEach((origLane, newIndex) => {
    remap.set(origLane, newIndex);
  });

  const updated = lyrics.map((seg) => ({
    ...seg,
    laneIndex: remap.get(seg.laneIndex ?? 0) ?? 0,
  }));

  return compactLyricLanes(updated);
}

/**
 * Deletes an entire lyric layer along with all objects inside it,
 * then compacts remaining lanes cleanly (always preserving at least 1 base L1 layer).
 */
export function deleteLyricLayer(
  lyrics: LyricSegment[],
  laneToDelete: number
): { lyrics: LyricSegment[]; laneCount: number; deletedIds: Set<string> } {
  const deletedIds = new Set<string>();
  const kept: LyricSegment[] = [];

  for (const seg of lyrics) {
    if ((seg.laneIndex ?? 0) === laneToDelete) {
      deletedIds.add(seg.id);
    } else {
      kept.push(seg);
    }
  }

  const compacted = compactLyricLanes(kept);
  return {
    ...compacted,
    deletedIds,
  };
}

/**
 * Collects all magnetic snap timestamps (start/end edges of all timeline objects)
 * optionally including the playhead and excluding dragged object ID(s).
 */
export function collectTimelineSnapTargets(
  config: ProjectConfig,
  options?: {
    excludeSegmentIds?: string | Set<string>;
    excludeMediaClip?: { track: MediaTrackKind; clipId: string };
    excludeMediaClipKeys?: Set<string>;
    includePlayheadTime?: number | null;
    excludeV2Activate?: boolean;
    excludeV2End?: boolean;
    excludeV1End?: boolean;
    excludeBgmEnd?: boolean;
  }
): number[] {
  const targets = new Set<number>([0]);
  const exMedia = options?.excludeMediaClip;
  const exMediaKeys = options?.excludeMediaClipKeys;

  const hasExcludedV2 =
    exMedia?.track === 'video02' ||
    Boolean(exMediaKeys && Array.from(exMediaKeys).some((k) => k.startsWith('video02:')));

  if (!options?.excludeV2Activate && !hasExcludedV2 && Number.isFinite(config.activeBar.activateAt)) {
    targets.add(Number(Math.max(0, config.activeBar.activateAt).toFixed(4)));
  }

  const addClips = (track: MediaTrackKind, clips: TimelineMediaClip[]) => {
    for (const c of clips) {
      if (exMedia && exMedia.track === track && exMedia.clipId === c.id) continue;
      if (exMediaKeys && exMediaKeys.has(`${track}:${c.id}`)) continue;
      if (track === 'video02' && options?.excludeV2End) continue;
      if (track === 'video01' && options?.excludeV1End) continue;
      if (track === 'bgm' && options?.excludeBgmEnd) continue;
      targets.add(Number(Math.max(0, c.timelineStart).toFixed(4)));
      targets.add(Number(Math.max(0, c.timelineEnd).toFixed(4)));
    }
  };

  addClips('header', getResolvedHeaderClips(config));
  addClips('video02', getResolvedVideo02Clips(config));
  addClips('video01', getResolvedVideo01Clips(config));
  addClips('bgm', getResolvedBgmClips(config));

  const excl = options?.excludeSegmentIds;
  for (const seg of config.lyrics) {
    if (typeof excl === 'string' && seg.id === excl) continue;
    if (excl instanceof Set && excl.has(seg.id)) continue;
    targets.add(Number(seg.startTime.toFixed(4)));
    targets.add(Number(seg.endTime.toFixed(4)));
  }

  if (
    options?.includePlayheadTime !== null &&
    options?.includePlayheadTime !== undefined &&
    Number.isFinite(options.includePlayheadTime)
  ) {
    targets.add(Number(options.includePlayheadTime.toFixed(4)));
  }

  return Array.from(targets).sort((a, b) => a - b);
}

export function snapSingleTimestamp(params: {
  rawTime: number;
  targets: number[];
  pxPerSec: number;
  thresholdPx?: number;
  disableSnap?: boolean;
  minTime?: number;
  maxTime?: number;
}): { time: number; snapGuideTime: number | null } {
  const {
    rawTime,
    targets,
    pxPerSec,
    thresholdPx = 10,
    disableSnap = false,
    minTime = 0,
    maxTime = Number.POSITIVE_INFINITY,
  } = params;

  const clampedRaw = clamp(rawTime, minTime, maxTime);
  if (disableSnap || pxPerSec <= 0 || targets.length === 0) {
    return { time: clampedRaw, snapGuideTime: null };
  }

  const thresholdSec = thresholdPx / pxPerSec;
  let bestTarget: number | null = null;
  let bestDist = thresholdSec;

  for (const t of targets) {
    if (t < minTime - 1e-4 || t > maxTime + 1e-4) continue;
    const dist = Math.abs(clampedRaw - t);
    if (dist <= bestDist) {
      bestDist = dist;
      bestTarget = t;
    }
  }

  if (bestTarget !== null) {
    return {
      time: clamp(bestTarget, minTime, maxTime),
      snapGuideTime: bestTarget,
    };
  }

  return { time: clampedRaw, snapGuideTime: null };
}

export function snapIntervalEdges(params: {
  rawStart: number;
  duration: number;
  targets: number[];
  pxPerSec: number;
  thresholdPx?: number;
  disableSnap?: boolean;
  maxLimit: number;
}): { startTime: number; endTime: number; snapGuideTime: number | null } {
  const {
    rawStart,
    duration,
    targets,
    pxPerSec,
    thresholdPx = 10,
    disableSnap = false,
    maxLimit,
  } = params;

  const safeStart = clamp(rawStart, 0, Math.max(0, maxLimit - duration));
  if (disableSnap || pxPerSec <= 0 || targets.length === 0) {
    return {
      startTime: safeStart,
      endTime: safeStart + duration,
      snapGuideTime: null,
    };
  }

  const thresholdSec = thresholdPx / pxPerSec;
  let bestShift = 0;
  let bestGuide: number | null;
  bestGuide = null;
  let bestDist = thresholdSec;

  const rawEnd = safeStart + duration;

  for (const t of targets) {
    const distStart = Math.abs(safeStart - t);
    if (distStart <= bestDist && t >= 0 && t + duration <= maxLimit + 1e-4) {
      bestDist = distStart;
      bestShift = t - safeStart;
      bestGuide = t;
    }
    const distEnd = Math.abs(rawEnd - t);
    if (distEnd <= bestDist && t - duration >= -1e-4 && t <= maxLimit + 1e-4) {
      bestDist = distEnd;
      bestShift = t - rawEnd;
      bestGuide = t;
    }
  }

  if (bestGuide !== null) {
    const snappedStart = clamp(safeStart + bestShift, 0, Math.max(0, maxLimit - duration));
    return {
      startTime: Number(snappedStart.toFixed(3)),
      endTime: Number((snappedStart + duration).toFixed(3)),
      snapGuideTime: bestGuide,
    };
  }

  return {
    startTime: Number(safeStart.toFixed(3)),
    endTime: Number((safeStart + duration).toFixed(3)),
    snapGuideTime: null,
  };
}

export function cloneSegmentAtTime(
  source: LyricSegment,
  newId: string,
  newStartTime: number,
  newLaneIndex: number,
  nextGroupId?: string | null
): LyricSegment {
  const duration = Math.max(0.3, source.endTime - source.startTime);
  const shift = newStartTime - source.startTime;
  const nextStart = Number(newStartTime.toFixed(3));
  const nextEnd = Number((newStartTime + duration).toFixed(3));

  const cloned: LyricSegment = {
    ...source,
    id: newId,
    laneIndex: newLaneIndex,
    startTime: nextStart,
    endTime: nextEnd,
    lineEndTime: nextEnd,
    style: source.style
      ? {
          ...source.style,
          animIn: { ...source.style.animIn },
          animOut: { ...source.style.animOut },
        }
      : undefined,
    animation: source.animation
      ? { ...source.animation, easing: [...source.animation.easing] as [number, number, number, number] }
      : undefined,
    styleSpans: source.styleSpans ? source.styleSpans.map((sp) => ({ ...sp })) : undefined,
    lines: source.lines.map((ln, idx) => ({
      ...ln,
      id: `${newId}-l${idx + 1}`,
      spans: ln.spans ? ln.spans.map((sp) => ({ ...sp })) : undefined,
      manualStartTime: Number(Math.max(0, ln.manualStartTime + shift).toFixed(3)),
      words: ln.words.map((w) => ({
        ...w,
        startTime:
          w.startTime !== null && Number.isFinite(w.startTime)
            ? Number(Math.max(0, w.startTime + shift).toFixed(3))
            : null,
      })),
    })),
  };

  if (nextGroupId) {
    cloned.groupId = nextGroupId;
  } else {
    delete cloned.groupId;
  }

  return cloned;
}

export function trimLyricSegmentLeft(
  segment: LyricSegment,
  newStartTime: number
): LyricSegment {
  const safeStart = Number(
    clamp(newStartTime, 0, Math.max(0, segment.endTime - 0.25)).toFixed(3)
  );
  const delta = safeStart - segment.startTime;
  if (Math.abs(delta) < 1e-4) {
    return { ...segment, startTime: safeStart };
  }

  return {
    ...segment,
    startTime: safeStart,
    lines: segment.lines.map((ln) => {
      const shiftedManual = Number(
        clamp(
          ln.manualStartTime + delta,
          safeStart,
          Math.max(safeStart, segment.endTime - 0.1)
        ).toFixed(3)
      );
      const maxDur = Math.max(0.1, segment.endTime - shiftedManual);
      const nextManualDur = Number(
        Math.max(0.1, Math.min(ln.manualDuration, maxDur)).toFixed(3)
      );
      return {
        ...ln,
        manualStartTime: shiftedManual,
        manualDuration: nextManualDur,
        words: ln.words.map((w) =>
          w.startTime !== null && Number.isFinite(w.startTime)
            ? {
                ...w,
                startTime: Number(
                  clamp(
                    w.startTime + delta,
                    safeStart,
                    Math.max(safeStart, segment.endTime - 0.05)
                  ).toFixed(3)
                ),
              }
            : w
        ),
      };
    }),
  };
}

// ================= UNIVERSAL MEDIA & HEADER CLIP OPERATIONS =================

const MIN_MEDIA_CLIP_DUR = 0.2;

function getTrackMeta(config: ProjectConfig, track: MediaTrackKind): {
  defaultSpeed: number;
  maxSourceDur: number | null;
  allowsLoopExtend: boolean;
} {
  if (track === 'bgm') {
    return {
      defaultSpeed: Math.max(0.25, Math.min(4, config.bgm.speed || 1)),
      maxSourceDur: Math.max(0.2, config.bgm.duration || 10),
      allowsLoopExtend: false,
    };
  }
  if (track === 'video01') {
    return {
      defaultSpeed: Math.max(0.25, Math.min(4, config.video01.speed || 1)),
      maxSourceDur: Math.max(0.2, config.video01.duration || 10),
      allowsLoopExtend: false,
    };
  }
  if (track === 'video02') {
    return {
      defaultSpeed: Math.max(0.25, Math.min(4, config.video02.speed || 1)),
      maxSourceDur: Math.max(0.2, config.video02.duration || 10),
      allowsLoopExtend: true,
    };
  }
  return {
    defaultSpeed: 1,
    maxSourceDur: null,
    allowsLoopExtend: true,
  };
}

/**
 * Resolves single-row track overlaps by keeping `priorityClipId` strictly at its dropped
 * `[timelineStart, timelineEnd]` position and gently pushing colliding clips to the right.
 */
export function resolveMediaTrackOverlap(
  clips: TimelineMediaClip[],
  priorityClipId?: string
): TimelineMediaClip[] {
  if (clips.length <= 1) {
    return clips.map((c) => ({ ...c }));
  }

  const priority = priorityClipId ? clips.find((c) => c.id === priorityClipId) : undefined;
  const others = clips
    .filter((c) => !priority || c.id !== priority.id)
    .map((c) => ({ ...c }))
    .sort((a, b) => a.timelineStart - b.timelineStart);

  if (!priority) {
    const out: TimelineMediaClip[] = [];
    for (const c of others) {
      const prev = out[out.length - 1];
      const dur = Math.max(MIN_MEDIA_CLIP_DUR, c.timelineEnd - c.timelineStart);
      if (prev && c.timelineStart < prev.timelineEnd - OVERLAP_EPSILON) {
        const nextStart = Number(prev.timelineEnd.toFixed(3));
        out.push({
          ...c,
          timelineStart: nextStart,
          timelineEnd: Number((nextStart + dur).toFixed(3)),
        });
      } else {
        out.push(c);
      }
    }
    return out;
  }

  const placed: TimelineMediaClip[] = [{ ...priority }];
  const sortedAll = [...others].sort((a, b) => a.timelineStart - b.timelineStart);

  for (const clip of sortedAll) {
    const dur = Math.max(MIN_MEDIA_CLIP_DUR, clip.timelineEnd - clip.timelineStart);
    let candStart = Math.max(0, clip.timelineStart);
    let candEnd = candStart + dur;

    // Push past any already-placed clip it overlaps with (cascading cleanly rightward)
    let adjusted = true;
    let guard = 0;
    while (adjusted && guard < placed.length + 4) {
      adjusted = false;
      guard++;
      const sortedPlaced = [...placed].sort((a, b) => a.timelineStart - b.timelineStart);
      for (const existing of sortedPlaced) {
        if (intervalsOverlap(candStart, candEnd, existing.timelineStart, existing.timelineEnd)) {
          candStart = Number(existing.timelineEnd.toFixed(3));
          candEnd = Number((candStart + dur).toFixed(3));
          adjusted = true;
          break;
        }
      }
    }

    placed.push({
      ...clip,
      timelineStart: Number(candStart.toFixed(3)),
      timelineEnd: Number(candEnd.toFixed(3)),
    });
  }

  return placed.sort((a, b) => a.timelineStart - b.timelineStart || a.timelineEnd - b.timelineEnd);
}

/**
 * Computes hard non-overlapping `[minStart, maxEnd]` neighbor bounds for resizing a media/header clip.
 */
export function getMediaClipSameTrackBounds(
  clips: TimelineMediaClip[],
  clipId: string,
  timelineLimit: number
): { minStart: number; maxEnd: number } {
  const target = clips.find((c) => c.id === clipId);
  if (!target) {
    return { minStart: 0, maxEnd: timelineLimit };
  }

  let minStart = 0;
  let maxEnd = timelineLimit;
  for (const other of clips) {
    if (other.id === clipId) continue;
    if (other.timelineEnd <= target.timelineStart + 0.005) {
      minStart = Math.max(minStart, other.timelineEnd);
    } else if (other.timelineStart >= target.timelineEnd - 0.005) {
      maxEnd = Math.min(maxEnd, other.timelineStart);
    }
  }

  return {
    minStart: Number(Math.max(0, minStart).toFixed(3)),
    maxEnd: Number(Math.max(minStart + MIN_MEDIA_CLIP_DUR, maxEnd).toFixed(3)),
  };
}

export function moveMediaTrackClip(
  config: ProjectConfig,
  track: MediaTrackKind,
  clipId: string,
  newTimelineStart: number,
  timelineLimit: number
): ProjectConfig {
  const clips = getResolvedTrackClips(config, track);
  const target = clips.find((c) => c.id === clipId);
  if (!target) return config;

  const dur = Math.max(MIN_MEDIA_CLIP_DUR, target.timelineEnd - target.timelineStart);
  const clampedStart = Number(
    clamp(newTimelineStart, 0, Math.max(0, timelineLimit - dur)).toFixed(3)
  );
  const clampedEnd = Number((clampedStart + dur).toFixed(3));

  const nextClips = resolveMediaTrackOverlap(
    clips.map((c) =>
      c.id === clipId
        ? { ...c, timelineStart: clampedStart, timelineEnd: clampedEnd }
        : c
    ),
    clipId
  );

  return syncLegacyTrackFieldsFromClips(config, track, nextClips);
}

export function trimMediaTrackClipLeft(
  config: ProjectConfig,
  track: MediaTrackKind,
  clipId: string,
  newTimelineStart: number,
  timelineLimit: number
): ProjectConfig {
  const clips = getResolvedTrackClips(config, track);
  const target = clips.find((c) => c.id === clipId);
  if (!target) return config;

  const meta = getTrackMeta(config, track);
  const speed = Math.max(0.25, Math.min(4, target.speed ?? meta.defaultSpeed));
  const bounds = getMediaClipSameTrackBounds(clips, clipId, timelineLimit);

  const origTlDur = Math.max(MIN_MEDIA_CLIP_DUR, target.timelineEnd - target.timelineStart);
  const origSrcSpan = Math.max(0.05, target.sourceEnd - target.sourceStart);
  const maxStart = Math.max(bounds.minStart, target.timelineEnd - MIN_MEDIA_CLIP_DUR);

  let minAllowedStart = bounds.minStart;
  if (!meta.allowsLoopExtend) {
    // Cannot extend left past sourceStart = 0
    const maxExtendLeftSec = target.sourceStart / speed;
    minAllowedStart = Math.max(bounds.minStart, target.timelineStart - maxExtendLeftSec);
  }

  const clampedStart = Number(clamp(newTimelineStart, minAllowedStart, maxStart).toFixed(3));
  const delta = clampedStart - target.timelineStart;

  let nextSourceStart = target.sourceStart;
  let nextSourceEnd = target.sourceEnd;

  if (track === 'header') {
    nextSourceStart = Number(Math.max(0, target.sourceStart + delta).toFixed(3));
    nextSourceEnd = Number(
      Math.max(nextSourceStart + MIN_MEDIA_CLIP_DUR, nextSourceStart + (target.timelineEnd - clampedStart)).toFixed(3)
    );
  } else if (!meta.allowsLoopExtend) {
    nextSourceStart = Number(
      clamp(target.sourceStart + delta * speed, 0, Math.max(0, target.sourceEnd - 0.1)).toFixed(3)
    );
  } else {
    // Video 02: update sourceStart when inside non-looping range; otherwise keep valid loop window
    const isNonLooped = origTlDur <= origSrcSpan / speed + 0.08;
    if (isNonLooped) {
      const candSrcStart = target.sourceStart + delta * speed;
      if (candSrcStart >= 0 && candSrcStart <= target.sourceEnd - 0.1) {
        nextSourceStart = Number(candSrcStart.toFixed(3));
      }
    }
  }

  const nextClips = clips.map((c) =>
    c.id === clipId
      ? {
          ...c,
          timelineStart: clampedStart,
          sourceStart: nextSourceStart,
          sourceEnd: nextSourceEnd,
        }
      : c
  );

  return syncLegacyTrackFieldsFromClips(config, track, nextClips);
}

export function trimMediaTrackClipRight(
  config: ProjectConfig,
  track: MediaTrackKind,
  clipId: string,
  newTimelineEnd: number,
  timelineLimit: number
): ProjectConfig {
  const clips = getResolvedTrackClips(config, track);
  const target = clips.find((c) => c.id === clipId);
  if (!target) return config;

  const meta = getTrackMeta(config, track);
  const speed = Math.max(0.25, Math.min(4, target.speed ?? meta.defaultSpeed));
  const bounds = getMediaClipSameTrackBounds(clips, clipId, timelineLimit);

  const minEnd = Math.min(bounds.maxEnd, target.timelineStart + MIN_MEDIA_CLIP_DUR);
  let maxAllowedEnd = bounds.maxEnd;
  if (!meta.allowsLoopExtend && meta.maxSourceDur !== null) {
    const maxEffDur = Math.max(MIN_MEDIA_CLIP_DUR, (meta.maxSourceDur - target.sourceStart) / speed);
    maxAllowedEnd = Math.min(bounds.maxEnd, target.timelineStart + maxEffDur);
  }

  const clampedEnd = Number(clamp(newTimelineEnd, minEnd, Math.max(minEnd, maxAllowedEnd)).toFixed(3));
  const nextTlDur = Math.max(MIN_MEDIA_CLIP_DUR, clampedEnd - target.timelineStart);

  let nextSourceEnd = target.sourceEnd;
  if (track === 'header') {
    nextSourceEnd = Number((target.sourceStart + nextTlDur).toFixed(3));
  } else if (!meta.allowsLoopExtend && meta.maxSourceDur !== null) {
    nextSourceEnd = Number(
      clamp(target.sourceStart + nextTlDur * speed, target.sourceStart + 0.1, meta.maxSourceDur).toFixed(3)
    );
  } else if (meta.maxSourceDur !== null) {
    // Video 02: if shortened inside source range, keep sourceEnd matched; if extended beyond source, keep full sourceEnd & loop seamlessly
    const origTlDur = Math.max(MIN_MEDIA_CLIP_DUR, target.timelineEnd - target.timelineStart);
    const origSrcSpan = Math.max(0.05, target.sourceEnd - target.sourceStart);
    const wasNonLooped = origTlDur <= origSrcSpan / speed + 0.08;
    const neededSrcEnd = target.sourceStart + nextTlDur * speed;
    if (wasNonLooped && neededSrcEnd <= meta.maxSourceDur + 0.01) {
      nextSourceEnd = Number(
        clamp(neededSrcEnd, target.sourceStart + 0.1, meta.maxSourceDur).toFixed(3)
      );
    }
  }

  const nextClips = clips.map((c) =>
    c.id === clipId
      ? {
          ...c,
          timelineEnd: clampedEnd,
          sourceEnd: nextSourceEnd,
        }
      : c
  );

  return syncLegacyTrackFieldsFromClips(config, track, nextClips);
}

export function splitMediaTrackClipAtTime(
  config: ProjectConfig,
  track: MediaTrackKind,
  clipId: string,
  splitTime: number
): { config: ProjectConfig; rightClipId: string | null } {
  const clips = getResolvedTrackClips(config, track);
  const target = clips.find((c) => c.id === clipId);
  if (!target) {
    return { config, rightClipId: null };
  }

  const safeSplit = Number(splitTime.toFixed(3));
  if (
    safeSplit <= target.timelineStart + 0.15 ||
    safeSplit >= target.timelineEnd - 0.15
  ) {
    return { config, rightClipId: null };
  }

  const meta = getTrackMeta(config, track);
  const speed = Math.max(0.25, Math.min(4, target.speed ?? meta.defaultSpeed));
  const leftDur = safeSplit - target.timelineStart;
  const totalDur = target.timelineEnd - target.timelineStart;
  const srcSpan = Math.max(0.05, target.sourceEnd - target.sourceStart);

  const rightId = `${track}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;

  let leftClip: TimelineMediaClip;
  let rightClip: TimelineMediaClip;

  if (track === 'header') {
    const midSrc = Number((target.sourceStart + leftDur).toFixed(3));
    leftClip = {
      ...target,
      timelineEnd: safeSplit,
      sourceEnd: midSrc,
    };
    rightClip = {
      ...target,
      id: rightId,
      timelineStart: safeSplit,
      sourceStart: midSrc,
      sourceEnd: Number((target.sourceStart + totalDur).toFixed(3)),
    };
  } else if (!meta.allowsLoopExtend) {
    const midSrc = Number(
      clamp(
        target.sourceStart + leftDur * speed,
        target.sourceStart + 0.05,
        Math.max(target.sourceStart + 0.05, target.sourceEnd - 0.05)
      ).toFixed(3)
    );
    leftClip = {
      ...target,
      timelineEnd: safeSplit,
      sourceEnd: midSrc,
    };
    rightClip = {
      ...target,
      id: rightId,
      timelineStart: safeSplit,
      sourceStart: midSrc,
    };
  } else {
    // Video 02: partition source cleanly when non-looped; keep loop window when looped
    const isNonLooped = totalDur * speed <= srcSpan + 0.08;
    if (isNonLooped && target.sourceEnd - target.sourceStart > 0.12) {
      const midSrc = Number(
        clamp(
          target.sourceStart + leftDur * speed,
          target.sourceStart + 0.05,
          Math.max(target.sourceStart + 0.05, target.sourceEnd - 0.05)
        ).toFixed(3)
      );
      leftClip = {
        ...target,
        timelineEnd: safeSplit,
        sourceEnd: midSrc,
      };
      rightClip = {
        ...target,
        id: rightId,
        timelineStart: safeSplit,
        sourceStart: midSrc,
      };
    } else {
      leftClip = {
        ...target,
        timelineEnd: safeSplit,
      };
      rightClip = {
        ...target,
        id: rightId,
        timelineStart: safeSplit,
      };
    }
  }

  // Keep outer fades intact while ensuring the new interior split seam stays seamless (0s fade)
  leftClip = { ...leftClip, fadeOut: 0 };
  rightClip = { ...rightClip, fadeIn: 0 };

  const nextClips = clips.flatMap((c) => (c.id === clipId ? [leftClip, rightClip] : [c]));
  return {
    config: syncLegacyTrackFieldsFromClips(config, track, nextClips),
    rightClipId: rightId,
  };
}

export function duplicateMediaTrackClip(
  config: ProjectConfig,
  track: MediaTrackKind,
  clipId: string,
  timelineLimit: number
): { config: ProjectConfig; newClipId: string | null } {
  const clips = getResolvedTrackClips(config, track);
  const target = clips.find((c) => c.id === clipId);
  if (!target) return { config, newClipId: null };

  const dur = Math.max(MIN_MEDIA_CLIP_DUR, target.timelineEnd - target.timelineStart);
  const newId = `${track}-dup-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
  const startCand =
    target.timelineEnd + dur <= timelineLimit
      ? target.timelineEnd
      : Math.max(0, target.timelineEnd);

  const cloned: TimelineMediaClip = {
    ...target,
    id: newId,
    timelineStart: Number(startCand.toFixed(3)),
    timelineEnd: Number((startCand + dur).toFixed(3)),
  };
  delete cloned.groupId;

  const nextClips = resolveMediaTrackOverlap([...clips, cloned], newId);
  return {
    config: syncLegacyTrackFieldsFromClips(config, track, nextClips),
    newClipId: newId,
  };
}

export function duplicateMediaTrackClipBatch(
  config: ProjectConfig,
  track: MediaTrackKind,
  clipIds: readonly string[],
  timelineLimit: number
): { config: ProjectConfig; newClipIds: string[] } {
  const clips = getResolvedTrackClips(config, track);
  const idSet = new Set(clipIds);
  const sources = clips
    .filter((c) => idSet.has(c.id))
    .sort((a, b) => a.timelineStart - b.timelineStart);
  if (sources.length === 0) return { config, newClipIds: [] };
  if (sources.length === 1) {
    const single = duplicateMediaTrackClip(config, track, sources[0].id, timelineLimit);
    return {
      config: single.config,
      newClipIds: single.newClipId ? [single.newClipId] : [],
    };
  }

  const minStart = sources[0].timelineStart;
  const maxEnd = Math.max(...sources.map((s) => s.timelineEnd));
  const span = Math.max(MIN_MEDIA_CLIP_DUR, maxEnd - minStart);
  const baseStart = maxEnd + span <= timelineLimit ? maxEnd : maxEnd;
  const stamp = Date.now().toString(36);

  const groupIdMap = new Map<string, string>();
  const newClipIds: string[] = [];
  const clones: TimelineMediaClip[] = sources.map((src, idx) => {
    const dur = Math.max(MIN_MEDIA_CLIP_DUR, src.timelineEnd - src.timelineStart);
    const rel = src.timelineStart - minStart;
    const newId = `${track}-dup-${stamp}-${idx}-${Math.random().toString(36).slice(2, 4)}`;
    newClipIds.push(newId);
    const cloned: TimelineMediaClip = {
      ...src,
      id: newId,
      timelineStart: Number((baseStart + rel).toFixed(3)),
      timelineEnd: Number((baseStart + rel + dur).toFixed(3)),
    };
    if (src.groupId) {
      let remapped = groupIdMap.get(src.groupId);
      if (!remapped) {
        remapped = `grp-${stamp}-${idx}-${Math.random().toString(36).slice(2, 5)}`;
        groupIdMap.set(src.groupId, remapped);
      }
      cloned.groupId = remapped;
    } else {
      delete cloned.groupId;
    }
    return cloned;
  });

  const nextClips = resolveMediaTrackMultiOverlap(
    [...clips, ...clones],
    new Set(newClipIds)
  );
  return {
    config: syncLegacyTrackFieldsFromClips(config, track, cleanupSingletonMediaGroups(nextClips)),
    newClipIds,
  };
}

export function pasteMediaTrackClipAtTime(
  config: ProjectConfig,
  track: MediaTrackKind,
  sourceClip: TimelineMediaClip,
  playheadTime: number,
  timelineLimit: number
): { config: ProjectConfig; newClipId: string } {
  const clips = getResolvedTrackClips(config, track);
  const dur = Math.max(MIN_MEDIA_CLIP_DUR, sourceClip.timelineEnd - sourceClip.timelineStart);
  const anchorStart =
    playheadTime + dur > timelineLimit
      ? Math.max(0, playheadTime - dur)
      : Math.max(0, playheadTime);
  const newId = `${track}-paste-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;

  const cloned: TimelineMediaClip = {
    ...sourceClip,
    id: newId,
    timelineStart: Number(anchorStart.toFixed(3)),
    timelineEnd: Number((anchorStart + dur).toFixed(3)),
  };
  delete cloned.groupId;

  const nextClips = resolveMediaTrackOverlap([...clips, cloned], newId);
  return {
    config: syncLegacyTrackFieldsFromClips(config, track, nextClips),
    newClipId: newId,
  };
}

export function deleteMediaTrackClip(
  config: ProjectConfig,
  track: MediaTrackKind,
  clipId: string
): { config: ProjectConfig; nextSelectedClipId: string | null } {
  const clips = getResolvedTrackClips(config, track);
  const idx = clips.findIndex((c) => c.id === clipId);
  if (idx === -1) {
    return { config, nextSelectedClipId: clips[0]?.id ?? null };
  }

  const remaining = cleanupSingletonMediaGroups(clips.filter((c) => c.id !== clipId));
  const nextSel = remaining[Math.min(idx, remaining.length - 1)]?.id ?? null;

  return {
    config: syncLegacyTrackFieldsFromClips(config, track, remaining),
    nextSelectedClipId: nextSel,
  };
}

// ================= UNIVERSAL CROSS-TYPE & CROSS-LAYER GROUP OPERATIONS =================

export type UnifiedClipKind = 'lyric' | MediaTrackKind;

export interface UnifiedGroupMoveItem {
  kind: UnifiedClipKind;
  id: string;
  origStart: number;
  origEnd: number;
  origLane?: number;
}

/**
 * Resolves single-row overlaps when a set of priority clips are shifted together,
 * keeping all priority clips locked at their shifted timestamps while gently pushing
 * only colliding unselected clips rightward.
 */
export function resolveMediaTrackMultiOverlap(
  clips: TimelineMediaClip[],
  priorityClipIds: Set<string>
): TimelineMediaClip[] {
  if (clips.length <= 1) {
    return clips.map((c) => ({ ...c }));
  }

  const placed: TimelineMediaClip[] = clips
    .filter((c) => priorityClipIds.has(c.id))
    .map((c) => ({ ...c }))
    .sort((a, b) => a.timelineStart - b.timelineStart);

  // Ensure priority clips themselves never overlap due to floating point drift
  for (let i = 1; i < placed.length; i++) {
    const prev = placed[i - 1];
    const curr = placed[i];
    if (curr.timelineStart < prev.timelineEnd - OVERLAP_EPSILON) {
      const dur = Math.max(MIN_MEDIA_CLIP_DUR, curr.timelineEnd - curr.timelineStart);
      curr.timelineStart = Number(prev.timelineEnd.toFixed(3));
      curr.timelineEnd = Number((curr.timelineStart + dur).toFixed(3));
    }
  }

  const others = clips
    .filter((c) => !priorityClipIds.has(c.id))
    .map((c) => ({ ...c }))
    .sort((a, b) => a.timelineStart - b.timelineStart);

  for (const clip of others) {
    const dur = Math.max(MIN_MEDIA_CLIP_DUR, clip.timelineEnd - clip.timelineStart);
    let candStart = Math.max(0, clip.timelineStart);
    let candEnd = candStart + dur;

    let adjusted = true;
    let guard = 0;
    while (adjusted && guard < placed.length + 4) {
      adjusted = false;
      guard++;
      const sortedPlaced = [...placed].sort((a, b) => a.timelineStart - b.timelineStart);
      for (const existing of sortedPlaced) {
        if (intervalsOverlap(candStart, candEnd, existing.timelineStart, existing.timelineEnd)) {
          candStart = Number(existing.timelineEnd.toFixed(3));
          candEnd = Number((candStart + dur).toFixed(3));
          adjusted = true;
          break;
        }
      }
    }

    placed.push({
      ...clip,
      timelineStart: Number(candStart.toFixed(3)),
      timelineEnd: Number(candEnd.toFixed(3)),
    });
  }

  return placed.sort((a, b) => a.timelineStart - b.timelineStart || a.timelineEnd - b.timelineEnd);
}

/**
 * Atomically moves ANY combination of selected clips across all tracks (`lyric`, `header`,
 * `video02`, `video01`, `bgm`) by the exact same clamped horizontal `deltaSec`, ensuring NO clip
 * goes below `t = 0` or past `timelineLimit`, while keeping every clip on its own track/layer.
 * (Vertical `deltaLane` is applied ONLY when every item in the group is a lyric segment.)
 */
export function moveUnifiedClipGroup(
  config: ProjectConfig,
  items: UnifiedGroupMoveItem[],
  rawDeltaSec: number,
  deltaLane: number,
  timelineLimit: number
): ProjectConfig {
  if (items.length === 0) return config;

  const minOrigStart = Math.min(...items.map((it) => it.origStart));
  const maxOrigEnd = Math.max(...items.map((it) => it.origEnd));
  const minDelta = -minOrigStart;
  const maxDelta = Math.max(minDelta, timelineLimit - maxOrigEnd);
  const clampedDelta = Number(clamp(rawDeltaSec, minDelta, maxDelta).toFixed(3));

  const lyricItems = items.filter((it) => it.kind === 'lyric');
  const mediaItems = items.filter((it) => it.kind !== 'lyric');
  const effectiveDeltaLane = mediaItems.length === 0 ? deltaLane : 0;

  if (Math.abs(clampedDelta) < 1e-4 && effectiveDeltaLane === 0) {
    return config;
  }

  let nextConfig = config;

  // 1. Shift selected lyric segments (keeping exact relative timing)
  if (lyricItems.length > 0) {
    const movedLyricIds = new Set(lyricItems.map((it) => it.id));
    const lyricOriginById = new Map(lyricItems.map((it) => [it.id, it]));

    const updatedLyrics = nextConfig.lyrics.map((seg) => {
      if (!movedLyricIds.has(seg.id)) return seg;
      const orig = lyricOriginById.get(seg.id)!;
      const nextStart = Number(Math.max(0, orig.origStart + clampedDelta).toFixed(3));
      const dur = Math.max(0.25, orig.origEnd - orig.origStart);
      const nextEnd = Number((nextStart + dur).toFixed(3));
      const prefLane = Math.max(0, (orig.origLane ?? seg.laneIndex ?? 0) + effectiveDeltaLane);
      const shift = nextStart - seg.startTime;

      return {
        ...seg,
        startTime: nextStart,
        endTime: nextEnd,
        laneIndex: prefLane,
        lines: seg.lines.map((ln) => ({
          ...ln,
          manualStartTime: Number(Math.max(0, ln.manualStartTime + shift).toFixed(3)),
          words: ln.words.map((w) => ({
            ...w,
            startTime:
              w.startTime !== null
                ? Number(Math.max(0, w.startTime + shift).toFixed(3))
                : null,
          })),
        })),
      };
    });

    const sanitized = sanitizeAllLyricLaneCollisions(updatedLyrics, {
      priorityIds: movedLyricIds,
      compactEmptyLanes: true,
    });
    nextConfig = {
      ...nextConfig,
      lyricLaneCount: sanitized.laneCount,
      lyrics: sanitized.lyrics,
    };
  }

  // 2. Shift selected media/header clips per track synchronously by the exact same clampedDelta
  const mediaTracks: MediaTrackKind[] = ['header', 'video02', 'video01', 'bgm'];
  for (const track of mediaTracks) {
    const trackItems = mediaItems.filter((it) => it.kind === track);
    if (trackItems.length === 0) continue;

    const clips = getResolvedTrackClips(nextConfig, track);
    const originById = new Map(trackItems.map((it) => [it.id, it]));
    const movedIds = new Set(trackItems.map((it) => it.id));

    const shifted = clips.map((c) => {
      const orig = originById.get(c.id);
      if (!orig) return c;
      const dur = Math.max(MIN_MEDIA_CLIP_DUR, orig.origEnd - orig.origStart);
      const nextStart = Number(Math.max(0, orig.origStart + clampedDelta).toFixed(3));
      const nextEnd = Number((nextStart + dur).toFixed(3));
      return {
        ...c,
        timelineStart: nextStart,
        timelineEnd: nextEnd,
      };
    });

    const resolved = resolveMediaTrackMultiOverlap(shifted, movedIds);
    nextConfig = syncLegacyTrackFieldsFromClips(nextConfig, track, resolved);
  }

  return nextConfig;
}

/**
 * Atomically deletes ANY mix of selected clip keys (`${kind}:${id}`) across all timeline tracks
 * in a single immutable update (1 Undo/Redo entry).
 */
export function deleteUnifiedClipGroup(
  config: ProjectConfig,
  selectionKeys: readonly string[] | Set<string>
): ProjectConfig {
  const lyricDelIds = new Set<string>();
  const mediaDelByTrack: Record<MediaTrackKind, Set<string>> = {
    header: new Set<string>(),
    video02: new Set<string>(),
    video01: new Set<string>(),
    bgm: new Set<string>(),
  };

  for (const rawKey of Array.from(selectionKeys)) {
    const colonIdx = rawKey.indexOf(':');
    if (colonIdx <= 0) continue;
    const kind = rawKey.slice(0, colonIdx);
    const id = rawKey.slice(colonIdx + 1);
    if (!id) continue;
    if (kind === 'lyric') {
      lyricDelIds.add(id);
    } else if (
      kind === 'header' ||
      kind === 'video02' ||
      kind === 'video01' ||
      kind === 'bgm'
    ) {
      mediaDelByTrack[kind].add(id);
    }
  }

  let nextConfig = config;

  if (lyricDelIds.size > 0) {
    const remaining = nextConfig.lyrics.filter((s) => !lyricDelIds.has(s.id));
    const compacted = compactLyricLanes(remaining);
    nextConfig = {
      ...nextConfig,
      lyricLaneCount: compacted.laneCount,
      lyrics: cleanupSingletonLyricGroups(compacted.lyrics),
    };
  }

  for (const track of ['header', 'video02', 'video01', 'bgm'] as MediaTrackKind[]) {
    const delIds = mediaDelByTrack[track];
    if (delIds.size === 0) continue;
    const clips = getResolvedTrackClips(nextConfig, track);
    const remaining = cleanupSingletonMediaGroups(clips.filter((c) => !delIds.has(c.id)));
    nextConfig = syncLegacyTrackFieldsFromClips(nextConfig, track, remaining);
  }

  return nextConfig;
}

// ================= PERSISTENT SAME-TYPE GROUPING (Ctrl+G / Ctrl+Shift+G) =================

export function cleanupSingletonLyricGroups(lyrics: LyricSegment[]): LyricSegment[] {
  const counts = new Map<string, number>();
  for (const seg of lyrics) {
    if (seg.groupId) {
      counts.set(seg.groupId, (counts.get(seg.groupId) ?? 0) + 1);
    }
  }
  let changed = false;
  const out = lyrics.map((seg) => {
    if (seg.groupId && (counts.get(seg.groupId) ?? 0) < 2) {
      changed = true;
      const copy: LyricSegment = { ...seg };
      delete copy.groupId;
      return copy;
    }
    return seg;
  });
  return changed ? out : lyrics;
}

export function cleanupSingletonMediaGroups(
  clips: TimelineMediaClip[]
): TimelineMediaClip[] {
  const counts = new Map<string, number>();
  for (const c of clips) {
    if (c.groupId) {
      counts.set(c.groupId, (counts.get(c.groupId) ?? 0) + 1);
    }
  }
  let changed = false;
  const out = clips.map((c) => {
    if (c.groupId && (counts.get(c.groupId) ?? 0) < 2) {
      changed = true;
      const copy: TimelineMediaClip = { ...c };
      delete copy.groupId;
      return copy;
    }
    return c;
  });
  return changed ? out : clips;
}

function parseUnifiedKey(key: string): { kind: UnifiedClipKind; id: string } | null {
  const idx = key.indexOf(':');
  if (idx <= 0) return null;
  const kind = key.slice(0, idx);
  const id = key.slice(idx + 1);
  if (!id) return null;
  if (
    kind === 'lyric' ||
    kind === 'header' ||
    kind === 'video02' ||
    kind === 'video01' ||
    kind === 'bgm'
  ) {
    return { kind, id };
  }
  return null;
}

export function getClipGroupId(
  config: ProjectConfig,
  kind: UnifiedClipKind,
  id: string
): string | null {
  if (kind === 'lyric') {
    return config.lyrics.find((s) => s.id === id)?.groupId ?? null;
  }
  const clips = getResolvedTrackClips(config, kind);
  return clips.find((c) => c.id === id)?.groupId ?? null;
}

export function getGroupMemberKeys(
  config: ProjectConfig,
  kind: UnifiedClipKind,
  groupId: string
): string[] {
  if (!groupId) return [];
  if (kind === 'lyric') {
    return config.lyrics
      .filter((s) => s.groupId === groupId)
      .map((s) => `lyric:${s.id}`);
  }
  return getResolvedTrackClips(config, kind)
    .filter((c) => c.groupId === groupId)
    .map((c) => `${kind}:${c.id}`);
}

/**
 * Expands a list of clip selection keys so that whenever any member of a persistent
 * `groupId` is included, ALL siblings sharing that `groupId` are included seamlessly.
 */
export function expandSelectionKeysWithGroups(
  config: ProjectConfig,
  keys: readonly string[]
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();

  for (const rawKey of keys) {
    const parsed = parseUnifiedKey(rawKey);
    if (!parsed) continue;
    const gid = getClipGroupId(config, parsed.kind, parsed.id);
    const expanded = gid ? getGroupMemberKeys(config, parsed.kind, gid) : [rawKey];
    for (const k of expanded) {
      if (!seen.has(k)) {
        seen.add(k);
        out.push(k);
      }
    }
  }
  return out;
}

export type GroupSelectionResult =
  | {
      ok: true;
      groupId: string;
      kind: UnifiedClipKind;
      count: number;
      memberKeys: string[];
      config: ProjectConfig;
    }
  | {
      ok: false;
      reason: 'too-few' | 'mixed-types';
      message: string;
      config: ProjectConfig;
    };

/**
 * Persistent Same-Type Grouping (`Ctrl + G` / `Cmd + G`):
 * - If selected objects span mixed clip types, refuses cleanly with `"Chỉ nhóm được các object cùng loại"`.
 * - If >= 2 objects share the same type, assigns a shared `groupId` to all of them (atomic Undo/Redo).
 */
export function groupSelectedClips(
  config: ProjectConfig,
  selectionKeys: readonly string[]
): GroupSelectionResult {
  const expanded = expandSelectionKeysWithGroups(config, selectionKeys);
  const resolved: Array<{ kind: UnifiedClipKind; id: string; key: string }> = [];
  const lyricIds = new Set(config.lyrics.map((s) => s.id));
  const mediaIds: Record<MediaTrackKind, Set<string>> = {
    header: new Set(getResolvedHeaderClips(config).map((c) => c.id)),
    video02: new Set(getResolvedVideo02Clips(config).map((c) => c.id)),
    video01: new Set(getResolvedVideo01Clips(config).map((c) => c.id)),
    bgm: new Set(getResolvedBgmClips(config).map((c) => c.id)),
  };

  for (const key of expanded) {
    const parsed = parseUnifiedKey(key);
    if (!parsed) continue;
    const exists =
      parsed.kind === 'lyric'
        ? lyricIds.has(parsed.id)
        : mediaIds[parsed.kind].has(parsed.id);
    if (exists) {
      resolved.push({ ...parsed, key });
    }
  }

  if (resolved.length < 2) {
    return {
      ok: false,
      reason: 'too-few',
      message: 'Chọn ít nhất 2 object cùng loại để nhóm',
      config,
    };
  }

  const kinds = new Set(resolved.map((r) => r.kind));
  if (kinds.size > 1) {
    return {
      ok: false,
      reason: 'mixed-types',
      message: 'Chỉ nhóm được các object cùng loại',
      config,
    };
  }

  const kind = resolved[0].kind;
  const targetIds = new Set(resolved.map((r) => r.id));
  const groupId = `grp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  let nextConfig = config;
  if (kind === 'lyric') {
    const updated = cleanupSingletonLyricGroups(
      config.lyrics.map((seg) =>
        targetIds.has(seg.id) ? { ...seg, groupId } : seg
      )
    );
    nextConfig = { ...config, lyrics: updated };
  } else {
    const clips = getResolvedTrackClips(config, kind);
    const updated = cleanupSingletonMediaGroups(
      clips.map((c) => (targetIds.has(c.id) ? { ...c, groupId } : c))
    );
    nextConfig = syncLegacyTrackFieldsFromClips(config, kind, updated);
  }

  return {
    ok: true,
    groupId,
    kind,
    count: resolved.length,
    memberKeys: resolved.map((r) => r.key),
    config: nextConfig,
  };
}

/**
 * Ungroups any selected grouped clips (`Ctrl + Shift + G` / `Cmd + Shift + G`) back into
 * standalone objects while keeping them selected.
 */
export function ungroupSelectedClips(
  config: ProjectConfig,
  selectionKeys: readonly string[]
): { ok: boolean; ungroupedCount: number; config: ProjectConfig } {
  const expanded = expandSelectionKeysWithGroups(config, selectionKeys);
  const lyricGroupIds = new Set<string>();
  const mediaGroupIds: Record<MediaTrackKind, Set<string>> = {
    header: new Set<string>(),
    video02: new Set<string>(),
    video01: new Set<string>(),
    bgm: new Set<string>(),
  };

  for (const key of expanded) {
    const parsed = parseUnifiedKey(key);
    if (!parsed) continue;
    const gid = getClipGroupId(config, parsed.kind, parsed.id);
    if (!gid) continue;
    if (parsed.kind === 'lyric') {
      lyricGroupIds.add(gid);
    } else {
      mediaGroupIds[parsed.kind].add(gid);
    }
  }

  let ungroupedCount = 0;
  let nextConfig = config;

  if (lyricGroupIds.size > 0) {
    const updated = config.lyrics.map((seg) => {
      if (seg.groupId && lyricGroupIds.has(seg.groupId)) {
        ungroupedCount += 1;
        const copy: LyricSegment = { ...seg };
        delete copy.groupId;
        return copy;
      }
      return seg;
    });
    nextConfig = { ...nextConfig, lyrics: updated };
  }

  for (const track of ['header', 'video02', 'video01', 'bgm'] as MediaTrackKind[]) {
    if (mediaGroupIds[track].size === 0) continue;
    const clips = getResolvedTrackClips(nextConfig, track);
    const updated = clips.map((c) => {
      if (c.groupId && mediaGroupIds[track].has(c.groupId)) {
        ungroupedCount += 1;
        const copy: TimelineMediaClip = { ...c };
        delete copy.groupId;
        return copy;
      }
      return c;
    });
    nextConfig = syncLegacyTrackFieldsFromClips(nextConfig, track, updated);
  }

  return {
    ok: ungroupedCount > 0,
    ungroupedCount,
    config: nextConfig,
  };
}



