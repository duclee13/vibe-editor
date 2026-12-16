import {
  LyricSegment,
  ProjectConfig,
  getEffectiveBgmDuration,
  getEffectiveVideoDuration,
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
    includePlayheadTime?: number | null;
    excludeV2Activate?: boolean;
    excludeV2End?: boolean;
    excludeV1End?: boolean;
    excludeBgmEnd?: boolean;
  }
): number[] {
  const targets = new Set<number>([0]);

  if (!options?.excludeV2Activate) {
    targets.add(Number(config.activeBar.activateAt.toFixed(4)));
  }
  if (!options?.excludeV2End) {
    const v2End =
      Math.max(0, config.activeBar.activateAt || 0) +
      getEffectiveVideoDuration(config.video02);
    targets.add(Number(v2End.toFixed(4)));
  }
  if (!options?.excludeV1End) {
    targets.add(Number(getEffectiveVideoDuration(config.video01).toFixed(4)));
  }
  if (!options?.excludeBgmEnd) {
    targets.add(Number(getEffectiveBgmDuration(config.bgm).toFixed(4)));
  }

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
  newLaneIndex: number
): LyricSegment {
  const duration = Math.max(0.3, source.endTime - source.startTime);
  const shift = newStartTime - source.startTime;

  return {
    ...source,
    id: newId,
    laneIndex: newLaneIndex,
    startTime: Number(newStartTime.toFixed(3)),
    endTime: Number((newStartTime + duration).toFixed(3)),
    style: source.style
      ? {
          ...source.style,
          animIn: { ...source.style.animIn },
          animOut: { ...source.style.animOut },
        }
      : undefined,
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
