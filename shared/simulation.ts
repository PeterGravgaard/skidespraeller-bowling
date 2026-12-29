import { countStanding, isSplitMask } from "./scoring.js";
import {
  FULL_RACK_MASK,
  type AiLevel,
  type BallSnap,
  type PinSnap,
  type SimEvent,
  type ThrowInput,
  type ThrowReplay,
  type ThrowResultKind,
} from "./types.js";

export const LANE_HW = 0.68;
export const GUT_HW = 0.96;
export const GUT_CENTER = (LANE_HW + GUT_HW) / 2;
export const GUT_R = (GUT_HW - LANE_HW) / 2;
export const PIN_Z = 11;
export const DECK_END = PIN_Z + 1.25;
export const BALL_R = 0.13;
export const PIN_R = 0.075;
export const PIN_H = 0.86;
export const BALL_M = 6;
export const PIN_M = 1.4;
export const OIL_END_Z = 7.2;

export const PIN_SPOTS: { x: number; z: number }[] = [];
for (let r = 0; r < 4; r++) {
  for (let i = 0; i <= r; i++) {
    PIN_SPOTS.push({ x: (i - r / 2) * 0.325, z: PIN_Z + r * 0.268 });
  }
}

export function clamp(v: number, a: number, b: number): number {
  return Math.max(a, Math.min(b, v));
}

export function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface SimPin {
  i: number;
  x: number;
  z: number;
  y: number;
  vx: number;
  vz: number;
  vy: number;
  yaw: number;
  vyaw: number;
  st: number;
  tilt: number;
  fx: number;
  fz: number;
  out: boolean;
  wob: number;
}

interface SimBall {
  x: number;
  z: number;
  vx: number;
  vz: number;
  spin: number;
  rot: number;
  gut: boolean;
  gone: boolean;
  hit: boolean;
}

interface Circ {
  x: number;
  z: number;
  r: number;
  vx: number;
  vz: number;
}

export function pinsFromMask(mask: number): SimPin[] {
  const pins: SimPin[] = [];
  for (let i = 0; i < PIN_SPOTS.length; i++) {
    if ((mask & (1 << i)) === 0) continue;
    const p = PIN_SPOTS[i];
    pins.push({
      i,
      x: p.x,
      z: p.z,
      y: 0,
      vx: 0,
      vz: 0,
      vy: 0,
      yaw: 0,
      vyaw: 0,
      st: 0,
      tilt: 0,
      fx: 0,
      fz: 1,
      out: false,
      wob: 0,
    });
  }
  return pins;
}

export function maskFromPins(pins: { i: number; st: number; out: boolean }[]): number {
  let mask = 0;
  for (const p of pins) {
    if (p.st === 0 && !p.out) {
      mask |= 1 << p.i;
    }
  }
  return mask & FULL_RACK_MASK;
}

export function pinSnapsFromMask(mask: number): PinSnap[] {
  return pinsFromMask(mask).map((p) => ({
    i: p.i,
    x: p.x,
    z: p.z,
    y: 0,
    yaw: 0,
    st: 0,
    tilt: 0,
    fx: 0,
    fz: 1,
    out: false,
    wob: 0,
  }));
}

function pinCircle(p: SimPin): Circ {
  if (p.st === 0) return { x: p.x, z: p.z, r: PIN_R, vx: p.vx, vz: p.vz };
  const k = Math.sin(p.tilt) * 0.22;
  return { x: p.x + p.fx * k, z: p.z + p.fz * k, r: 0.088, vx: p.vx, vz: p.vz };
}

function collide(a: Circ, ma: number, b: Circ, mb: number, isBall: boolean): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const d = Math.hypot(dx, dz);
  const min = a.r + b.r;
  if (d >= min || d < 1e-6) return 0;
  const nx = dx / d;
  const nz = dz / d;
  const over = min - d;
  const im = 1 / ma + 1 / mb;
  a.x -= (nx * over * (1 / ma)) / im;
  a.z -= (nz * over * (1 / ma)) / im;
  b.x += (nx * over * (1 / mb)) / im;
  b.z += (nz * over * (1 / mb)) / im;
  const rv = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz;
  if (rv > 0) return 0;
  const e = isBall ? 0.58 : 0.68;
  const j = (-(1 + e) * rv) / im;
  a.vx -= (j * nx) / ma;
  a.vz -= (j * nz) / ma;
  b.vx += (j * nx) / mb;
  b.vz += (j * nz) / mb;
  return -rv;
}

export function sanitizeThrowInput(input: ThrowInput): ThrowInput {
  const x = Number.isFinite(input.x) ? clamp(input.x, -0.54, 0.54) : 0;
  const ang = Number.isFinite(input.ang) ? clamp(input.ang, -0.2, 0.2) : 0;
  const power = Number.isFinite(input.power) ? clamp(input.power, 3.8, 11.5) : 7.5;
  const spin = Number.isFinite(input.spin) ? clamp(input.spin, -1, 1) : 0;
  return { x, ang, power, spin, bumpers: Boolean(input.bumpers) };
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export function simulateThrow(
  rawInput: ThrowInput,
  standingMask: number,
  playerIndex: number,
  seed: number,
  wasSplitBefore = false,
): ThrowReplay {
  const input = sanitizeThrowInput(rawInput);
  const rng = mulberry32(seed);
  const FIXED_DT = 1 / 120;
  const SAMPLE_EVERY = 4; // 30 Hz playback snapshots
  const SAMPLE_DT = FIXED_DT * SAMPLE_EVERY;
  const MAX_T = 7.0;

  const pins = pinsFromMask(standingMask & FULL_RACK_MASK);
  const standingBefore = pins.length;
  const b: SimBall = {
    x: input.x,
    z: 0,
    vx: Math.sin(input.ang) * input.power,
    vz: Math.cos(input.ang) * input.power,
    spin: input.spin * 0.52,
    rot: 0,
    gut: false,
    gone: false,
    hit: false,
  };

  const ballFrames: BallSnap[] = [];
  const pinFrames: PinSnap[][] = [];
  const events: SimEvent[] = [];
  let firstImpactTime: number | null = null;
  let lastClackT = -1;
  let lastBoingT = -1;

  const pushFrame = () => {
    ballFrames.push({
      x: round3(b.x),
      z: round3(b.z),
      rot: round3(b.rot),
      gut: b.gut,
      gone: b.gone,
    });
    pinFrames.push(
      pins.map((p) => ({
        i: p.i,
        x: round3(p.x),
        z: round3(p.z),
        y: round3(p.y),
        yaw: round3(p.yaw),
        st: p.st,
        tilt: round3(p.tilt),
        fx: round3(p.fx),
        fz: round3(p.fz),
        out: p.out,
        wob: round3(p.wob),
      })),
    );
  };

  const topple = (p: SimPin, dx: number, dz: number, t: number, hitStrength = 0.7) => {
    if (p.st !== 0) return;
    const l = Math.hypot(dx, dz) || 1;
    p.st = 1;
    p.fx = dx / l + (rng() - 0.5) * 0.42;
    p.fz = dz / l + (rng() - 0.3) * 0.32;
    const l2 = Math.hypot(p.fx, p.fz) || 1;
    p.fx /= l2;
    p.fz /= l2;
    p.tilt = 0.05;
    p.vy = Math.max(p.vy, clamp(hitStrength * 0.28, 0.28, 1.55));
    p.vyaw = (rng() - 0.5) * 11;
    events.push({ t: round3(t), kind: "topple", power: 0.7, x: round3(p.x), z: round3(p.z), pinIndex: p.i });
    if (rng() < 0.5) {
      events.push({ t: round3(t), kind: "clink", power: 0.65, x: round3(p.x), z: round3(p.z) });
    }
  };

  let t = 0;
  let step = 0;
  let settleTimer = 0;

  pushFrame();

  while (t < MAX_T) {
    step++;
    t = step * FIXED_DT;

    // Ball motion with two-zone oil pattern: slick front, grippy backend hook
    if (!b.gone) {
      const hookMult = b.z < OIL_END_Z ? 0.45 : 1.85;
      if (!b.gut) {
        b.vx += b.spin * hookMult * FIXED_DT;
      }
      const sp = Math.hypot(b.vx, b.vz);
      if (sp > 0.01) {
        const drag = b.z < OIL_END_Z ? 0.14 : 0.24;
        const ns = Math.max(0, sp - drag * FIXED_DT);
        b.vx *= ns / sp;
        b.vz *= ns / sp;
      }
      b.x += b.vx * FIXED_DT;
      b.z += b.vz * FIXED_DT;
      b.rot += (sp * FIXED_DT) / BALL_R;

      if (input.bumpers && b.z < PIN_Z - 0.35) {
        const edge = LANE_HW - BALL_R * 0.55;
        if (Math.abs(b.x) > edge) {
          const sign = Math.sign(b.x);
          b.x = sign * edge;
          if (Math.sign(b.vx) === sign || Math.abs(b.vx) < 0.05) {
            b.vx = -b.vx * 0.84;
            if (Math.abs(b.vx) < 0.35) b.vx = -sign * 0.45;
          }
          b.spin *= -0.4;
          if (t - lastBoingT > 0.15) {
            lastBoingT = t;
            events.push({ t: round3(t), kind: "boing", power: 0.9, x: round3(b.x), z: round3(b.z) });
          }
        }
      } else if (!b.gut && Math.abs(b.x) > LANE_HW - 0.015 && b.z < PIN_Z - 0.4) {
        b.gut = true;
        events.push({ t: round3(t), kind: "gutter", power: 1, x: round3(b.x), z: round3(b.z) });
      }
      if (b.gut) {
        const targetX = Math.sign(b.x || 1) * GUT_CENTER;
        b.x += (targetX - b.x) * Math.min(1, 20 * FIXED_DT);
        b.vx *= 0.85;
      } else if (Math.abs(b.x) > GUT_HW - BALL_R) {
        b.x = Math.sign(b.x) * (GUT_HW - BALL_R);
        b.vx *= -0.25;
      }

      if (b.z > DECK_END + 0.35 || (sp < 0.35 && b.z > 1)) {
        b.gone = true;
      }

      // Ball vs pin collisions
      if (!b.gut) {
        const cb: Circ = { x: b.x, z: b.z, r: BALL_R, vx: b.vx, vz: b.vz };
        for (const p of pins) {
          if (p.out) continue;
          const cp = pinCircle(p);
          const cx0 = cp.x;
          const cz0 = cp.z;
          const hit = collide(cb, BALL_M, cp, PIN_M, true);
          if (hit > 0) {
            p.x += cp.x - cx0;
            p.z += cp.z - cz0;
            p.vx = cp.vx;
            p.vz = cp.vz;
            b.x = cb.x;
            b.z = cb.z;
            b.vx = cb.vx;
            b.vz = cb.vz;
            if (!b.hit) {
              b.hit = true;
              firstImpactTime = round3(t);
            }
            if (t - lastClackT > 0.028) {
              lastClackT = t;
              events.push({
                t: round3(t),
                kind: "clack",
                power: round3(clamp(hit / 6, 0.2, 1)),
                x: round3(p.x),
                z: round3(p.z),
                pinIndex: p.i,
              });
            }
            if (p.st === 0) {
              topple(p, p.vx, p.vz, t, hit);
            } else {
              p.vy = Math.max(p.vy, clamp(hit * 0.22, 0.2, 1.35));
              p.vyaw += (rng() - 0.5) * 8;
            }
          }
        }
      }
    }

    // Pin vs pin collisions (chain reactions!)
    for (let i = 0; i < pins.length; i++) {
      for (let j = i + 1; j < pins.length; j++) {
        const a = pins[i];
        const c = pins[j];
        if (a.out || c.out) continue;
        if (
          a.st === 0 &&
          c.st === 0 &&
          Math.hypot(a.vx, a.vz) + Math.hypot(c.vx, c.vz) < 0.04
        ) {
          continue;
        }
        const ca = pinCircle(a);
        const cc = pinCircle(c);
        const ax = ca.x;
        const az = ca.z;
        const cx = cc.x;
        const cz = cc.z;
        const hit = collide(ca, PIN_M, cc, PIN_M, false);
        if (hit > 0) {
          a.x += ca.x - ax;
          a.z += ca.z - az;
          c.x += cc.x - cx;
          c.z += cc.z - cz;
          a.vx = ca.vx;
          a.vz = ca.vz;
          c.vx = cc.vx;
          c.vz = cc.vz;
          if (hit > 0.32) {
            if (t - lastClackT > 0.032) {
              lastClackT = t;
              events.push({
                t: round3(t),
                kind: "clack",
                power: round3(clamp(hit / 4, 0.18, 1)),
                x: round3((a.x + c.x) / 2),
                z: round3((a.z + c.z) / 2),
              });
            }
            if (a.st === 0) topple(a, a.vx, a.vz, t, hit);
            if (c.st === 0) topple(c, c.vx, c.vz, t, hit);
          } else {
            a.wob = Math.max(a.wob, 0.55);
            c.wob = Math.max(c.wob, 0.55);
          }
        }
      }
    }

    // Update pin states & friction
    for (const p of pins) {
      if (p.out) continue;
      if (p.st === 1) {
        p.tilt += (2.7 + p.tilt * 9.5) * FIXED_DT;
        p.vx += p.fx * 0.95 * FIXED_DT;
        p.vz += p.fz * 0.95 * FIXED_DT;
        if (p.tilt >= Math.PI / 2) {
          p.tilt = Math.PI / 2;
          p.st = 2;
          events.push({
            t: round3(t),
            kind: "thud",
            power: 0.75,
            x: round3(p.x + p.fx * 0.35),
            z: round3(p.z + p.fz * 0.35),
            pinIndex: p.i,
          });
        }
      }
      const sp = Math.hypot(p.vx, p.vz);
      const fr = p.st === 0 ? 2.9 : 2.1;
      if (sp > 0) {
        const ns = Math.max(0, sp - fr * FIXED_DT);
        p.vx *= ns / sp;
        p.vz *= ns / sp;
      }
      p.x += p.vx * FIXED_DT;
      p.z += p.vz * FIXED_DT;
      // Vertical 3D hop + floor bounce & spin
      if (p.y > 0 || p.vy > 0) {
        p.vy -= 9.8 * FIXED_DT;
        p.y += p.vy * FIXED_DT;
        if (p.y <= 0) {
          p.y = 0;
          if (Math.abs(p.vy) > 0.65) {
            p.vy *= -0.26;
          } else {
            p.vy = 0;
          }
        }
      }
      if (Math.abs(p.vyaw) > 0.05) {
        p.yaw += p.vyaw * FIXED_DT;
        p.vyaw *= p.st === 2 ? 0.96 : 0.99;
      }
      if (p.wob > 0) p.wob = Math.max(0, p.wob - FIXED_DT * 1.2);

      if (Math.abs(p.x) > LANE_HW + 0.04) {
        if (p.st === 0) topple(p, Math.sign(p.x), 0.3, t);
        if (Math.abs(p.x) > GUT_HW) {
          p.x = Math.sign(p.x) * GUT_HW;
          p.vx = 0;
        }
      }
      if (p.z > DECK_END + 0.15) {
        if (p.st === 0) topple(p, p.vx, 1, t);
        if (p.z > DECK_END + 0.6) p.out = true;
      }
      if (p.z < PIN_Z - 2.5) {
        p.z = PIN_Z - 2.5;
        p.vz = 0;
      }
    }

    if (step % SAMPLE_EVERY === 0) {
      pushFrame();
    }

    const calm = pins.every(
      (p) => p.out || (p.st !== 1 && Math.hypot(p.vx, p.vz) < 0.045),
    );
    if (b.gone && calm && t > 0.9) {
      settleTimer += FIXED_DT;
      if (settleTimer >= 0.35) {
        if (step % SAMPLE_EVERY !== 0) pushFrame();
        break;
      }
    } else {
      settleTimer = 0;
    }
  }

  const standingAfterMask = maskFromPins(pins);
  const standingAfter = countStanding(standingAfterMask);
  const knocked = Math.max(0, standingBefore - standingAfter);
  const allDown = standingAfter === 0;
  const isFresh = standingBefore === 10;

  let resultKind: ThrowResultKind = "normal";
  if (allDown && isFresh) resultKind = "strike";
  else if (allDown) resultKind = wasSplitBefore ? "split_spare" : "spare";
  else if (knocked === 0) resultKind = b.gut ? "gutter" : "miss";

  const leftSplit = !allDown && isSplitMask(standingAfterMask);

  return {
    playerIndex,
    input,
    seed,
    dt: SAMPLE_DT,
    duration: round3(t),
    ballFrames,
    pinFrames,
    events,
    knocked,
    standingAfterMask,
    resultKind,
    leftSplit,
    strikeImpactTime: resultKind === "strike" ? firstImpactTime : null,
  };
}

export function computeAiThrow(
  standingMask: number,
  level: AiLevel,
  rng: () => number,
): ThrowInput {
  const standing: { x: number; z: number }[] = [];
  for (let i = 0; i < 10; i++) {
    if ((standingMask & (1 << i)) !== 0) standing.push(PIN_SPOTS[i]);
  }

  const spread = level === "easy" ? 0.2 : level === "normal" ? 0.085 : 0.025;
  const angSpread = level === "easy" ? 0.055 : level === "normal" ? 0.022 : 0.008;

  // Target the 1-3 or 1-2 pocket on full rack, else average of remaining pins
  let targetX = rng() < 0.5 ? 0.11 : -0.11;
  if (standing.length > 0 && standing.length < 10) {
    let sx = 0;
    for (const p of standing) sx += p.x;
    targetX = sx / standing.length;
  }

  const startX = clamp(
    (level === "pro" ? 0.18 * -Math.sign(targetX || 1) : targetX * 0.45) +
      (rng() - 0.5) * spread,
    -0.48,
    0.48,
  );
  const directAng = Math.atan2(targetX - startX, PIN_Z);
  const useHook = level !== "easy" && standing.length === 10 && rng() < 0.65;
  const spin = useHook ? clamp(-Math.sign(startX || 1) * (0.28 + rng() * 0.25), -0.6, 0.6) : (rng() - 0.5) * 0.18;
  const ang = clamp(
    directAng + (useHook ? -spin * 0.085 : 0) + (rng() - 0.5) * angSpread,
    -0.14,
    0.14,
  );
  const power =
    level === "easy"
      ? 6.2 + rng() * 2.8
      : level === "normal"
        ? 7.8 + rng() * 2.0
        : 8.8 + rng() * 1.4;

  return sanitizeThrowInput({ x: startX, ang, power, spin });
}
