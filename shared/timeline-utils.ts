import {
  LyricSegment,
  ProjectConfig,
  getEffectiveBgmDuration,
  getEffectiveVideoDuration,
} from './schema';
import { clamp } from './easing';

const OVERLAP_EPSILON = 0.008;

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
  excludeSegmentId?: string
): boolean {
  return segments.some(
    (seg) =>
      seg.id !== excludeSegmentId &&
      (seg.laneIndex ?? 0) === laneIndex &&
      intervalsOverlap(startTime, endTime, seg.startTime, seg.endTime)
  );
}

/**
 * Resolves a non-overlapping lane for a segment at [startTime, endTime].
 * - Tries preferredLane first (unless forceNewBelow is true, e.g. Ctrl+D duplicate).
 * - If preferredLane collides, checks subsequent lanes (preferredLane + 1, ...),
 *   then higher free lanes if any, and otherwise creates a new persistent lane at the bottom.
 * - Never shrinks currentLaneCount (persistent lanes rule).
 */
export function resolveNonOverlappingLane(params: {
  segments: LyricSegment[];
  startTime: number;
  endTime: number;
  preferredLane: number;
  currentLaneCount: number;
  excludeSegmentId?: string;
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

  // Search lanes below preferredLane first (visual drop to a new/lower lane)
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

  // If not forcing strictly below, also check lanes above preferredLane before allocating a brand new lane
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

  // Allocate a brand-new persistent depth lane
  const newLane = Math.max(baseLaneCount, startCandidate);
  return {
    laneIndex: newLane,
    nextLaneCount: newLane + 1,
    bumped: true,
  };
}

/**
 * Collects all magnetic snap timestamps (start/end edges of all timeline objects)
 * optionally including the playhead (when dragging objects) and excluding the dragged object itself.
 */
export function collectTimelineSnapTargets(
  config: ProjectConfig,
  options?: {
    excludeSegmentId?: string;
    includePlayheadTime?: number | null;
  }
): number[] {
  const targets = new Set<number>([0]);

  targets.add(Number(config.activeBar.activateAt.toFixed(4)));
  targets.add(Number(getEffectiveVideoDuration(config.video01).toFixed(4)));
  targets.add(Number(getEffectiveBgmDuration(config.bgm).toFixed(4)));

  for (const seg of config.lyrics) {
    if (seg.id === options?.excludeSegmentId) continue;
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

/**
 * Computes magnetic snap for a single timestamp (e.g. playhead or single trim edge).
 */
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

/**
 * Computes magnetic snap for a moving interval [rawStart, rawStart + duration],
 * checking both start and end edges against all snap targets.
 */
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
  let bestGuide: number | null = null;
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

/**
 * Clones a LyricSegment and shifts all internal manual/tapped timestamps to a new startTime.
 */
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
    lines: source.lines.map((ln, idx) => ({
      ...ln,
      id: `${newId}-l${idx + 1}`,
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
