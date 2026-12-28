import { FULL_RACK_MASK, type PlayerState, type ThrowResultKind } from "./types.js";

// Standard 10-pin triangle indices:
// row 0: [0]
// row 1: [1, 2]
// row 2: [3, 4, 5]
// row 3: [6, 7, 8, 9]
const PIN_ADJACENCY: number[][] = [
  [1, 2, 4], // 0 (1-pin / headpin)
  [0, 2, 3, 4], // 1 (2-pin)
  [0, 1, 4, 5], // 2 (3-pin)
  [1, 4, 6, 7], // 3 (4-pin)
  [0, 1, 2, 3, 5, 7, 8], // 4 (5-pin)
  [2, 4, 8, 9], // 5 (6-pin)
  [3, 7], // 6 (7-pin)
  [3, 4, 6, 8], // 7 (8-pin)
  [4, 5, 7, 9], // 8 (9-pin)
  [5, 8], // 9 (10-pin)
];

export function countStanding(mask: number): number {
  let count = 0;
  let m = mask & FULL_RACK_MASK;
  while (m > 0) {
    count += m & 1;
    m >>= 1;
  }
  return count;
}

/**
 * Returns true if the standing pin configuration is a split:
 * headpin (0) is down, at least 2 pins remain, and the standing pins
 * are NOT all connected via immediate adjacency.
 */
export function isSplitMask(standingMask: number): boolean {
  const m = standingMask & FULL_RACK_MASK;
  if ((m & 1) !== 0) return false; // headpin standing => not a split
  const standing: number[] = [];
  for (let i = 0; i < 10; i++) {
    if ((m & (1 << i)) !== 0) standing.push(i);
  }
  if (standing.length < 2) return false;

  // BFS over standing pins using adjacency graph
  const visited = new Set<number>([standing[0]]);
  const queue = [standing[0]];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const next of PIN_ADJACENCY[cur]) {
      if ((m & (1 << next)) !== 0 && !visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
  return visited.size < standing.length;
}

export function scoreFrames(frames: number[][]): (number | null)[] {
  const rolls: number[] = [];
  frames.forEach((fr) => fr.forEach((r) => rolls.push(r)));
  const out: (number | null)[] = [];
  let i = 0;
  let tot = 0;
  for (let f = 0; f < 10; f++) {
    const fr = frames[f] || [];
    if (!fr.length) {
      out.push(null);
      continue;
    }
    if (f === 9) {
      const need = fr[0] === 10 || (fr.length >= 2 && fr[0] + fr[1] === 10) ? 3 : 2;
      if (fr.length < need) {
        out.push(null);
        continue;
      }
      tot += fr.reduce((a, b) => a + b, 0);
      out.push(tot);
      continue;
    }
    if (fr[0] === 10) {
      if (rolls.length > i + 2) {
        tot += 10 + rolls[i + 1] + rolls[i + 2];
        out.push(tot);
      } else {
        out.push(null);
      }
      i += 1;
      continue;
    }
    if (fr.length < 2) {
      out.push(null);
      i += fr.length;
      continue;
    }
    if (fr[0] + fr[1] === 10) {
      if (rolls.length > i + 2) {
        tot += 10 + rolls[i + 2];
        out.push(tot);
      } else {
        out.push(null);
      }
    } else {
      tot += fr[0] + fr[1];
      out.push(tot);
    }
    i += 2;
  }
  for (let k = 0; k < 10; k++) {
    if (out[k] == null) {
      for (let j = k + 1; j < 10; j++) out[j] = null;
      break;
    }
  }
  return out;
}

export function totalOf(frames: number[][]): number {
  const s = scoreFrames(frames).filter((x): x is number => x != null);
  return s.length ? s[s.length - 1] : 0;
}

export function frameMarks(fr: number[], isTenth: boolean): string[] {
  const m: string[] = [];
  const n = (v: number) => (v === 0 ? "–" : String(v));
  if (!isTenth) {
    if (fr[0] === 10) return ["", "X"];
    if (fr.length > 0) m.push(n(fr[0]));
    if (fr.length > 1) m.push(fr[0] + fr[1] === 10 ? "/" : n(fr[1]));
    return m;
  }
  const a = fr[0];
  const b = fr[1];
  const c = fr[2];
  if (a != null) m.push(a === 10 ? "X" : n(a));
  if (b != null) {
    m.push(a === 10 ? (b === 10 ? "X" : n(b)) : a + b === 10 ? "/" : n(b));
  }
  if (c != null) {
    m.push(
      a === 10 && b < 10
        ? b + c === 10
          ? "/"
          : c === 10
            ? "X"
            : n(c)
        : c === 10
          ? "X"
          : a !== 10 && a + b === 10
            ? n(c)
            : b === 10 && c === 10
              ? "X"
              : n(c),
    );
  }
  return m;
}

export function countStrikeStreak(frames: number[][], upToFrame: number): number {
  let streak = 0;
  for (let f = upToFrame; f >= 0; f--) {
    const fr = frames[f];
    if (!fr || fr.length === 0) break;
    if (f === 9) {
      // Count trailing strikes inside 10th frame
      let tenthStrikes = 0;
      for (let i = fr.length - 1; i >= 0; i--) {
        if (fr[i] === 10) tenthStrikes++;
        else break;
      }
      if (tenthStrikes === 0) return 0;
      streak += tenthStrikes;
      if (tenthStrikes < fr.length) return streak;
    } else if (fr[0] === 10) {
      streak++;
    } else {
      break;
    }
  }
  return streak;
}

export interface RollOutcome {
  nextCur: number;
  nextStandingMask: number;
  nextIsSplit: boolean;
  gameOver: boolean;
  resultKind: ThrowResultKind;
  leftSplit: boolean;
  streakCount: number;
}

/**
 * Applies a completed roll directly to `players[cur]` and returns the next game state.
 */
export function applyRollToGame(
  players: PlayerState[],
  cur: number,
  standingMaskBefore: number,
  knockedRaw: number,
  standingMaskAfter: number,
  wasSplit: boolean,
  wasGutter = false,
): RollOutcome {
  const P = players[cur];
  const f = P.frame;
  const fr = P.frames[f];
  const standingBeforeCount = countStanding(standingMaskBefore);
  const k = Math.max(0, Math.min(standingBeforeCount, knockedRaw));
  const cleanAfterMask = standingMaskAfter & FULL_RACK_MASK;
  const allDown = k === standingBeforeCount || cleanAfterMask === 0;
  const isFreshRack = standingBeforeCount === 10;

  fr.push(k);
  if (k > P.stats.bestRoll) P.stats.bestRoll = k;

  let resultKind: ThrowResultKind = "normal";
  if (allDown && isFreshRack) {
    resultKind = "strike";
    P.stats.strikes += 1;
  } else if (allDown) {
    resultKind = wasSplit ? "split_spare" : "spare";
    P.stats.spares += 1;
    if (wasSplit) P.stats.splitsConverted += 1;
  } else if (k === 0) {
    resultKind = wasGutter ? "gutter" : "miss";
    if (wasGutter) P.stats.gutters += 1;
  }

  let next = "rack";
  let done = false;
  if (f < 9) {
    if (fr.length === 1 && fr[0] === 10) done = true;
    else if (fr.length === 2) done = true;
    else next = "keep";
  } else {
    const a = fr[0];
    const b = fr[1];
    if (fr.length === 1) {
      next = a === 10 ? "rack" : "keep";
    } else if (fr.length === 2) {
      if (a === 10 || a + b === 10) {
        next = a === 10 && b < 10 ? "keep" : "rack";
      } else {
        done = true;
      }
    } else {
      done = true;
    }
  }

  const leftSplit = next === "keep" && isSplitMask(cleanAfterMask);
  const streakCount = resultKind === "strike" ? countStrikeStreak(P.frames, f) : 0;

  let nextCur = cur;
  let nextStandingMask = next === "rack" ? FULL_RACK_MASK : cleanAfterMask;
  let nextIsSplit = next === "keep" ? leftSplit : false;
  let gameOver = false;

  if (done) {
    if (P.frame >= 9) {
      P.done = true;
    } else {
      P.frame += 1;
    }
    // Advance to next unfinished player
    const n = players.length;
    let found = -1;
    for (let step = 1; step <= n; step++) {
      const idx = (cur + step) % n;
      if (!players[idx].done) {
        found = idx;
        break;
      }
    }
    if (found === -1) {
      gameOver = true;
    } else {
      nextCur = found;
    }
    nextStandingMask = FULL_RACK_MASK;
    nextIsSplit = false;
  }

  return {
    nextCur,
    nextStandingMask,
    nextIsSplit,
    gameOver,
    resultKind,
    leftSplit,
    streakCount,
  };
}
