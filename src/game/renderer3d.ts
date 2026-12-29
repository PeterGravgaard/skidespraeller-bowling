import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import {
  BALL_R,
  DECK_END,
  GUT_CENTER,
  GUT_HW,
  GUT_R,
  LANE_HW,
  OIL_END_Z,
  PIN_H,
  PIN_SPOTS,
  PIN_Z,
  clamp,
} from "../../shared/simulation";
import {
  AVATAR_META,
  type AvatarId,
  type BallSnap,
  type PinSnap,
  type ThrowReplay,
} from "../../shared/types";

export interface ActiveDrag {
  mode: "aim" | "position";
  sx: number;
  sy: number;
  pts: { x: number; y: number; t: number }[];
}

export interface BannerState {
  title: string;
  subtitle: string;
  t: number;
  duration: number;
}

export interface RenderInputState {
  mode: "menu" | "aim" | "replay" | "sweep" | "over";
  activePlayerName: string;
  activePlayerAvatar: AvatarId;
  activePlayerColor: string;
  activeIsAi: boolean;
  activeFrame: number;
  activeRoll: number;
  aimX: number;
  canInteract: boolean;
  ball: BallSnap;
  pins: PinSnap[];
  drag: ActiveDrag | null;
  sweepProgress: number;
  banner: BannerState | null;
  slowMoActive: boolean;
  kidsMode: boolean;
}

interface Spark3D {
  active: boolean;
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  t: number;
}

interface Confetti {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  vr: number;
  w: number;
  h: number;
  c: string;
  life: number;
  shape: "rect" | "star";
}

interface RisingBalloon {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  color: string;
  swayPhase: number;
  swayAmp: number;
  life: number;
}

const CONF_COL = ["#ff4f7a", "#ffd23f", "#4fc3ff", "#7cff6b", "#ff9a3f", "#c27bff", "#ffffff"];
const BALLOON_COL = ["#ff3f7f", "#ffd43b", "#39b8ff", "#52f088", "#c26eff", "#ff8e30", "#ff6ac1"];

function drawStar2D(c: CanvasRenderingContext2D, r: number) {
  c.beginPath();
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 === 0 ? r : r * 0.45;
    const a = (i * Math.PI) / 5 - Math.PI / 2;
    if (i === 0) c.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
    else c.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
  }
  c.closePath();
  c.fill();
}

function roundRect2D(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r?: number,
) {
  const rr = Math.min(r == null ? h / 2 : r, w / 2, h / 2);
  c.beginPath();
  c.moveTo(x + rr, y);
  c.arcTo(x + w, y, x + w, y + h, rr);
  c.arcTo(x + w, y + h, x, y + h, rr);
  c.arcTo(x, y + h, x, y, rr);
  c.arcTo(x, y, x + w, y, rr);
  c.closePath();
}

export function previewFromDrag(
  drag: ActiveDrag | null,
): { ang: number; pow: number; spin: number } | null {
  if (!drag || drag.mode !== "aim" || drag.pts.length < 2) return null;
  const last = drag.pts[drag.pts.length - 1];
  const tdx = last.x - drag.sx;
  const tdy = last.y - drag.sy;
  const tlen = Math.hypot(tdx, tdy);
  if (tdy > -12 || tlen < 16) return null;
  const mid = drag.pts[Math.floor(drag.pts.length / 2)];
  const a1 = Math.atan2(mid.x - drag.sx, -(mid.y - drag.sy) || 1);
  const a2 = Math.atan2(last.x - mid.x, -(last.y - mid.y) || 1);
  const spin = drag.pts.length > 4 ? clamp((a2 - a1) * 0.9, -1, 1) : 0;
  return {
    ang: clamp(Math.atan2(tdx, -tdy) * 0.22, -0.15, 0.15),
    pow: clamp(tlen / 230, 0.18, 1),
    spin,
  };
}

export function computeSwipeThrow(
  drag: ActiveDrag,
  startX: number,
): { x: number; ang: number; power: number; spin: number } | null {
  if (drag.mode !== "aim") return null;
  const P = drag.pts;
  const last = P[P.length - 1];
  let k = P.length - 1;
  while (k > 0 && last.t - P[k - 1].t < 150) k--;
  const p0 = P[Math.max(0, Math.min(k, P.length - 2))];
  const dx = last.x - p0.x;
  const dy = last.y - p0.y;
  const dt = Math.max(16, last.t - p0.t) / 1000;
  const tdx = last.x - drag.sx;
  const tdy = last.y - drag.sy;
  const tlen = Math.hypot(tdx, tdy);
  if (tdy > -28 || tlen < 34) return null;
  const v = Math.hypot(dx, dy) / dt;
  const power = clamp(4.6 + v * 0.0044 + Math.min(tlen, 300) * 0.0042, 4.6, 11.4);
  const ang = clamp(Math.atan2(tdx, -tdy) * 0.22, -0.15, 0.15);
  const mid = P[Math.floor(P.length / 2)];
  const a1 = Math.atan2(mid.x - drag.sx, -(mid.y - drag.sy) || 1);
  const a2 = Math.atan2(last.x - mid.x, -(last.y - mid.y) || 1);
  const spin = P.length > 5 ? clamp((a2 - a1) * 0.9, -1, 1) : 0;
  return { x: clamp(startX, -0.4, 0.4), ang, power, spin };
}

export function interpolateReplayFrame(
  replay: ThrowReplay,
  simTime: number,
): { ball: BallSnap; pins: PinSnap[] } {
  const maxIdx = Math.max(0, replay.ballFrames.length - 1);
  const pos = clamp(simTime / replay.dt, 0, maxIdx);
  const i0 = Math.floor(pos);
  const i1 = Math.min(maxIdx, i0 + 1);
  const frac = pos - i0;

  const b0 = replay.ballFrames[i0];
  const b1 = replay.ballFrames[i1];
  const ball: BallSnap = {
    x: b0.x + (b1.x - b0.x) * frac,
    z: b0.z + (b1.z - b0.z) * frac,
    rot: b0.rot + (b1.rot - b0.rot) * frac,
    gut: b0.gut || b1.gut,
    gone: frac > 0.5 ? b1.gone : b0.gone,
  };

  const p0List = replay.pinFrames[i0];
  const p1List = replay.pinFrames[i1];
  const pins: PinSnap[] = p0List.map((p0, idx) => {
    const p1 = p1List[idx] ?? p0;
    const y0 = p0.y ?? 0;
    const y1 = p1.y ?? 0;
    const yaw0 = p0.yaw ?? 0;
    const yaw1 = p1.yaw ?? 0;
    return {
      i: p0.i,
      x: p0.x + (p1.x - p0.x) * frac,
      z: p0.z + (p1.z - p0.z) * frac,
      y: y0 + (y1 - y0) * frac,
      yaw: yaw0 + (yaw1 - yaw0) * frac,
      st: frac > 0.5 ? p1.st : p0.st,
      tilt: p0.tilt + (p1.tilt - p0.tilt) * frac,
      fx: p0.fx + (p1.fx - p0.fx) * frac,
      fz: p0.fz + (p1.fz - p0.fz) * frac,
      out: p0.out || p1.out,
      wob: p0.wob + (p1.wob - p0.wob) * frac,
    };
  });

  return { ball, pins };
}

// ---------- Procedural PBR textures ----------

function makeLaneTextures(anisotropy: number): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const W = 512;
  const H = 1024;
  // Color map
  const colCv = document.createElement("canvas");
  colCv.width = W;
  colCv.height = H;
  const c = colCv.getContext("2d")!;

  // Roughness map (darker = glossier oiled surface, lighter = drier backend)
  const rghCv = document.createElement("canvas");
  rghCv.width = W;
  rghCv.height = H;
  const rc = rghCv.getContext("2d")!;

  // World Z range covered by the lane mesh: z from -3.5 (bottom of texture, y=H) to DECK_END (top, y=0)
  const zMin = -3.5;
  const zMax = DECK_END;
  const yFromZ = (z: number) => ((zMax - z) / (zMax - zMin)) * H;

  // Warm rich honey-amber maple boards (high contrast against white pins & glowing aim!)
  const boards = 39;
  const bw = W / boards;
  for (let i = 0; i < boards; i++) {
    const seed = Math.sin(i * 12.9898) * 43758.5453;
    const f = seed - Math.floor(seed);
    const hue = 27 + (f - 0.5) * 5;
    const sat = 66 + (f - 0.5) * 14;
    const light = 31 + (f - 0.5) * 12;
    c.fillStyle = `hsl(${hue}, ${sat}%, ${light}%)`;
    c.fillRect(i * bw, 0, bw + 0.6, H);

    // Longitudinal wood grain & plank butt joints
    c.fillStyle = `hsla(${hue - 3}, ${sat + 6}%, ${light - 12}%, 0.28)`;
    for (let g = 0; g < 4; g++) {
      const gx = i * bw + ((g + f) / 4) * bw;
      c.fillRect(gx, 0, 1.4, H);
    }
    const joints = 3;
    for (let j = 0; j < joints; j++) {
      const jy = ((f * 731 + j * 517) % H);
      c.fillStyle = "rgba(40,18,4,0.45)";
      c.fillRect(i * bw, jy, bw, 2.4);
      const shift = j % 2 === 0 ? 4 : -4;
      c.fillStyle = `hsla(${hue}, ${sat}%, ${light + shift}%, 0.16)`;
      c.fillRect(i * bw, jy, bw, 360);
    }
    // Dark board seam
    c.fillStyle = "rgba(38,16,4,0.34)";
    c.fillRect(i * bw, 0, 1.4, H);

    // Oil sheen roughness variation per board
    const rv = Math.round(34 + f * 22);
    rc.fillStyle = `rgb(${rv},${rv},${rv})`;
    rc.fillRect(i * bw, 0, bw + 0.6, H);
  }

  // Subtle warm darker approach shading
  const appGrad = c.createLinearGradient(0, yFromZ(0), 0, H);
  appGrad.addColorStop(0, "rgba(40,16,4,0)");
  appGrad.addColorStop(1, "rgba(25,10,2,0.35)");
  c.fillStyle = appGrad;
  c.fillRect(0, yFromZ(0), W, H - yFromZ(0));

  // Drier backend oil transition zone (visible gloss break in roughness map!)
  const oilY = yFromZ(OIL_END_Z);
  const dryGrad = rc.createLinearGradient(0, oilY + 120, 0, oilY - 220);
  dryGrad.addColorStop(0, "rgba(40,40,40,0)");
  dryGrad.addColorStop(1, "rgba(135,135,135,0.85)");
  rc.fillStyle = dryGrad;
  rc.fillRect(0, 0, W, oilY + 120);

  // Subtle oil sheen highlight along the center track
  const trackGrad = c.createLinearGradient(0, 0, W, 0);
  trackGrad.addColorStop(0, "rgba(255,215,150,0)");
  trackGrad.addColorStop(0.5, "rgba(255,235,190,0.16)");
  trackGrad.addColorStop(1, "rgba(255,215,150,0)");
  c.fillStyle = trackGrad;
  c.fillRect(0, 0, W, yFromZ(0));

  // Pin deck slightly brighter warm maple
  const deckY = yFromZ(PIN_Z - 0.45);
  c.fillStyle = "rgba(255,232,190,0.16)";
  c.fillRect(0, 0, W, deckY);

  // Approach guide dots
  c.fillStyle = "#331608";
  for (let i = -3; i <= 3; i++) {
    const x = W / 2 + (i * 0.135 / (LANE_HW * 2)) * W;
    const y = yFromZ(-0.6);
    c.beginPath();
    c.arc(x, y, i === 0 ? 11 : 7.5, 0, Math.PI * 2);
    c.fill();
  }

  // Bold glowing rangefinder aiming chevrons (gold center, vivid crimson flanks)
  for (let i = -3; i <= 3; i++) {
    const x = W / 2 + (i * 0.13 / (LANE_HW * 2)) * W;
    const zArrow = 4.2 + Math.abs(i) * 0.34;
    const yTip = yFromZ(zArrow + 0.54);
    const yBase = yFromZ(zArrow);
    c.fillStyle = i === 0 ? "#ffd23f" : "#ff2e4c";
    c.beginPath();
    c.moveTo(x, yTip);
    c.lineTo(x + 22, yBase);
    c.lineTo(x, yBase - 16);
    c.lineTo(x - 22, yBase);
    c.closePath();
    c.fill();
    c.strokeStyle = "#fff4d4";
    c.lineWidth = 3;
    c.stroke();
  }

  // Pin spot circles
  c.fillStyle = "rgba(70,32,8,0.65)";
  for (const spot of PIN_SPOTS) {
    const x = W / 2 + (spot.x / (LANE_HW * 2)) * W;
    const y = yFromZ(spot.z);
    c.beginPath();
    c.ellipse(x, y, 22, 11, 0, 0, Math.PI * 2);
    c.fill();
  }

  // Crisp glowing red foul line
  const foulY = yFromZ(0);
  c.fillStyle = "#1a0406";
  c.fillRect(0, foulY - 5, W, 10);
  c.fillStyle = "#ff2b3a";
  c.fillRect(0, foulY - 3, W, 6);

  const map = new THREE.CanvasTexture(colCv);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = anisotropy;

  const roughnessMap = new THREE.CanvasTexture(rghCv);
  roughnessMap.anisotropy = anisotropy;

  return { map, roughnessMap };
}

function makePinTexture(anisotropy: number): THREE.CanvasTexture {
  const W = 256;
  const H = 256;
  const cv = document.createElement("canvas");
  cv.width = W;
  cv.height = H;
  const c = cv.getContext("2d")!;

  // Warm ivory lacquered maple base
  const g = c.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, "#fdfbf6");
  g.addColorStop(0.75, "#f5efe3");
  g.addColorStop(1, "#dfd3be");
  c.fillStyle = g;
  c.fillRect(0, 0, W, H);

  // Note: LatheGeometry UV v=0 is bottom (y=0), v=1 is top (y=PIN_H)
  // Canvas y=0 is top, y=H is bottom.
  const stripe = (vBottom: number, vTop: number, color: string) => {
    const yTop = (1 - vTop) * H;
    const h = (vTop - vBottom) * H;
    c.fillStyle = color;
    c.fillRect(0, yTop, W, h);
  };

  // Classic dual crimson neck bands + thin gold pinstripe
  stripe(0.665, 0.715, "#d81928");
  stripe(0.722, 0.73, "#ffb627");
  stripe(0.738, 0.788, "#d81928");

  // Dark base protection ring
  stripe(0, 0.032, "#4a3320");

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  return tex;
}

function makeFlamingBallTexture(anisotropy: number): THREE.CanvasTexture {
  const W = 512;
  const H = 256;
  const cv = document.createElement("canvas");
  cv.width = W;
  cv.height = H;
  const c = cv.getContext("2d")!;

  // Glossy obsidian-black base
  c.fillStyle = "#060609";
  c.fillRect(0, 0, W, H);

  // Subtle metallic deep amber glow core wrapping around one side of the ball
  const core = c.createRadialGradient(W * 0.36, H * 0.5, 20, W * 0.36, H * 0.5, W * 0.42);
  core.addColorStop(0, "rgba(255,140,20,0.45)");
  core.addColorStop(0.55, "rgba(180,45,8,0.18)");
  core.addColorStop(1, "rgba(0,0,0,0)");
  c.fillStyle = core;
  c.fillRect(0, 0, W, H);

  // Lush filled tapered flame tongues (matching kugle.png's rich gold flames!)
  const flameTongue = (x0: number, y0: number, len: number, thick: number, curl: number, c1: string, c2: string) => {
    const g = c.createLinearGradient(x0, y0, x0 + len, y0);
    g.addColorStop(0, c1);
    g.addColorStop(0.55, c2);
    g.addColorStop(1, "rgba(255,90,0,0)");
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(x0, y0 - thick);
    c.bezierCurveTo(
      x0 + len * 0.3,
      y0 - thick * 1.1 + curl,
      x0 + len * 0.72,
      y0 - thick * 0.25 - curl,
      x0 + len,
      y0 + curl * 0.2,
    );
    c.bezierCurveTo(
      x0 + len * 0.68,
      y0 + thick * 0.35 - curl,
      x0 + len * 0.28,
      y0 + thick * 1.15 + curl,
      x0,
      y0 + thick,
    );
    c.closePath();
    c.fill();
  };

  for (let i = 0; i < 14; i++) {
    const angle = (i / 14) * Math.PI * 2;
    const y0 = H * 0.5 + Math.sin(angle) * (H * 0.34);
    const x0 = ((i * 79) % W) - 60;
    const len = 290 + (i % 4) * 95;
    const thick = 20 + (i % 3) * 10;
    const curl = (i % 2 === 0 ? 1 : -1) * (32 + (i % 3) * 16);
    flameTongue(x0, y0, len, thick, curl, "#ff4a0e", "#ff9e14");
    flameTongue(x0 + 18, y0, len * 0.78, thick * 0.56, curl * 0.85, "#ffae24", "#fff49e");
  }

  // Three dark recessed finger holes with faint gold bevel
  const drawHole = (hx: number, hy: number, r: number) => {
    c.fillStyle = "rgba(255,215,140,0.35)";
    c.beginPath();
    c.arc(hx, hy, r + 4, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = "#020203";
    c.beginPath();
    c.arc(hx, hy, r, 0, Math.PI * 2);
    c.fill();
  };
  drawHole(W * 0.56, H * 0.3, 17);
  drawHole(W * 0.61, H * 0.31, 17);
  drawHole(W * 0.585, H * 0.44, 21);

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  return tex;
}

function makeBrickWallTexture(anisotropy: number): THREE.CanvasTexture {
  const W = 512;
  const H = 512;
  const cv = document.createElement("canvas");
  cv.width = W;
  cv.height = H;
  const c = cv.getContext("2d")!;

  c.fillStyle = "#160c08";
  c.fillRect(0, 0, W, H);

  const rows = 12;
  const cols = 6;
  const bh = H / rows;
  const bw = W / cols;

  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * (bw * 0.5);
    for (let col = -1; col <= cols; col++) {
      const f = Math.sin(r * 41.3 + col * 19.7) * 43758.54;
      const frac = f - Math.floor(f);
      const l = Math.round(13 + frac * 11);
      const s = Math.round(32 + frac * 16);
      c.fillStyle = `hsl(18, ${s}%, ${l}%)`;
      c.fillRect(col * bw + off + 3, r * bh + 3, bw - 6, bh - 6);
    }
  }

  // Dark walnut wainscot strip near floor
  const wain = c.createLinearGradient(0, H * 0.72, 0, H);
  wain.addColorStop(0, "#1c0e07");
  wain.addColorStop(1, "#0d0603");
  c.fillStyle = wain;
  c.fillRect(0, H * 0.72, W, H * 0.28);

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 1.4);
  tex.anisotropy = anisotropy;
  return tex;
}

function makeNeonSignTexture(text: string, color: string, bgGlow: string): THREE.CanvasTexture {
  const cv = document.createElement("canvas");
  cv.width = 1024;
  cv.height = 192;
  const c = cv.getContext("2d")!;
  c.fillStyle = "#160805";
  c.fillRect(0, 0, cv.width, cv.height);

  // Subtle marquee border
  c.strokeStyle = color;
  c.lineWidth = 8;
  c.shadowColor = bgGlow;
  c.shadowBlur = 24;
  roundRect2D(c, 18, 18, cv.width - 36, cv.height - 36, 28);
  c.stroke();

  c.font = '900 84px ui-rounded, "SF Pro Rounded", system-ui, sans-serif';
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillStyle = color;
  c.shadowBlur = 32;
  c.fillText(text, cv.width / 2, cv.height / 2 + 4);
  c.shadowBlur = 8;
  c.fillStyle = "#fff7df";
  c.fillText(text, cv.width / 2, cv.height / 2 + 2);

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeSideWallNeon(kind: "heart" | "beer"): THREE.CanvasTexture {
  const cv = document.createElement("canvas");
  cv.width = 256;
  cv.height = 256;
  const c = cv.getContext("2d")!;
  c.clearRect(0, 0, 256, 256);

  if (kind === "heart") {
    c.strokeStyle = "#ff4aa8";
    c.shadowColor = "#ff2b8f";
    c.shadowBlur = 24;
    c.lineWidth = 12;
    c.beginPath();
    c.moveTo(128, 200);
    c.bezierCurveTo(30, 130, 36, 52, 96, 62);
    c.bezierCurveTo(116, 65, 128, 86, 128, 92);
    c.bezierCurveTo(128, 86, 140, 65, 160, 62);
    c.bezierCurveTo(220, 52, 226, 130, 128, 200);
    c.stroke();
  } else {
    c.strokeStyle = "#ffc43d";
    c.shadowColor = "#ff9618";
    c.shadowBlur = 24;
    c.lineWidth = 11;
    roundRect2D(c, 68, 84, 96, 118, 16);
    c.stroke();
    c.beginPath();
    c.arc(164, 142, 30, -Math.PI / 2, Math.PI / 2);
    c.stroke();
    c.beginPath();
    c.arc(92, 72, 22, Math.PI, 0);
    c.arc(124, 66, 24, Math.PI, 0);
    c.arc(150, 74, 18, Math.PI, 0);
    c.stroke();
  }

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeShadowTexture(): THREE.CanvasTexture {
  const cv = document.createElement("canvas");
  cv.width = 64;
  cv.height = 64;
  const c = cv.getContext("2d")!;
  const g = c.createRadialGradient(32, 32, 4, 32, 32, 30);
  g.addColorStop(0, "rgba(18,7,2,0.52)");
  g.addColorStop(0.55, "rgba(18,7,2,0.22)");
  g.addColorStop(1, "rgba(18,7,2,0)");
  c.fillStyle = g;
  c.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(cv);
  return tex;
}

function makePinGeometry(): THREE.LatheGeometry {
  // Authentic 10-pin bowling profile (Y from 0 to PIN_H = 0.86)
  const pts: [number, number][] = [
    [0.0, 0.0],
    [0.044, 0.0],
    [0.056, 0.03],
    [0.072, 0.09],
    [0.088, 0.17],
    [0.094, 0.25],
    [0.092, 0.34],
    [0.082, 0.43],
    [0.064, 0.51],
    [0.046, 0.57],
    [0.038, 0.62],
    [0.039, 0.665],
    [0.046, 0.705],
    [0.055, 0.745],
    [0.057, 0.79],
    [0.048, 0.828],
    [0.03, 0.85],
    [0.0, 0.86],
  ];
  const vectors = pts.map(([r, y]) => new THREE.Vector2(r, y));
  return new THREE.LatheGeometry(vectors, 18);
}

function makeBumperTexture(): THREE.CanvasTexture {
  const cv = document.createElement("canvas");
  cv.width = 512;
  cv.height = 64;
  const c = cv.getContext("2d")!;
  const stripes = ["#ff4b6e", "#ff9c2a", "#ffe033", "#4ce88a", "#44b8ff", "#b66bff"];
  const sw = 32;
  for (let x = 0; x < cv.width; x += sw) {
    c.fillStyle = stripes[(x / sw) % stripes.length];
    c.fillRect(x, 0, sw, cv.height);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 1);
  return tex;
}

function makeBunnyMesh(coatColor: string, innerEarColor: string): {
  group: THREE.Group;
  earL: THREE.Group;
  earR: THREE.Group;
} {
  const group = new THREE.Group();
  const coat = new THREE.MeshStandardMaterial({
    color: coatColor,
    roughness: 0.46,
    metalness: 0.04,
  });
  const pink = new THREE.MeshStandardMaterial({ color: innerEarColor, roughness: 0.55 });
  const eyeMat = new THREE.MeshStandardMaterial({ color: "#151114", roughness: 0.1, metalness: 0.2 });
  const whiteMat = new THREE.MeshStandardMaterial({ color: "#fffdf9", roughness: 0.7 });

  // Plump body
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.145, 12, 10), coat);
  body.scale.set(0.95, 1.12, 0.92);
  body.position.set(0, 0.155, 0);
  group.add(body);

  // Cute fluffy tail
  const tail = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), whiteMat);
  tail.position.set(0, 0.11, -0.135);
  group.add(tail);

  // Little feet paws
  for (const s of [-1, 1]) {
    const paw = new THREE.Mesh(new THREE.SphereGeometry(0.048, 8, 8), whiteMat);
    paw.scale.set(0.9, 0.65, 1.35);
    paw.position.set(s * 0.072, 0.03, 0.08);
    group.add(paw);
  }

  // Round head
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.118, 12, 10), coat);
  head.position.set(0, 0.34, 0.02);
  group.add(head);

  // Glossy black eyes + tiny pink nose
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.017, 6, 6), eyeMat);
    eye.position.set(s * 0.044, 0.355, 0.125);
    group.add(eye);
  }
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.016, 6, 6), pink);
  nose.scale.set(1.2, 0.85, 0.9);
  nose.position.set(0, 0.325, 0.136);
  group.add(nose);

  // Tall ears with pastel pink inner ears (in pivot groups so they wiggle!)
  const makeEar = (side: number) => {
    const ear = new THREE.Group();
    ear.position.set(side * 0.052, 0.43, 0.01);
    const outer = new THREE.Mesh(new THREE.CapsuleGeometry(0.029, 0.155, 4, 8), coat);
    outer.position.set(0, 0.095, 0);
    ear.add(outer);
    const inner = new THREE.Mesh(new THREE.CapsuleGeometry(0.016, 0.115, 3, 6), pink);
    inner.position.set(0, 0.095, 0.017);
    ear.add(inner);
    ear.rotation.z = -side * 0.16;
    ear.rotation.x = 0.06;
    group.add(ear);
    return ear;
  };
  const earL = makeEar(-1);
  const earR = makeEar(1);

  return { group, earL, earR };
}

function makePinBunnyEars(coatColor: string, innerColor: string): THREE.Group {
  const g = new THREE.Group();
  const coat = new THREE.MeshStandardMaterial({ color: coatColor, roughness: 0.32, metalness: 0.05 });
  const pink = new THREE.MeshStandardMaterial({ color: innerColor, roughness: 0.45 });
  for (const side of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.CapsuleGeometry(0.02, 0.13, 4, 6), coat);
    ear.position.set(side * 0.03, 0.9, 0);
    ear.rotation.z = -side * 0.24;
    g.add(ear);
    const inner = new THREE.Mesh(new THREE.CapsuleGeometry(0.011, 0.09, 3, 5), pink);
    inner.position.set(side * 0.03, 0.9, 0.014);
    inner.rotation.z = -side * 0.24;
    g.add(inner);
  }
  return g;
}

// ---------- Renderer Class ----------

export class BowlingRenderer3D {
  private webglCanvas: HTMLCanvasElement;
  private hudCanvas: HTMLCanvasElement;
  private hudCtx: CanvasRenderingContext2D;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private pmrem: THREE.PMREMGenerator;

  private W = 390;
  private H = 844;
  private DPR = 1;
  private t = 0;
  private shake = 0;
  private emberTimer = 0;

  // Dynamic camera tracking
  private baseCamPos = new THREE.Vector3(0, 1.95, 2.85);
  private baseLook = new THREE.Vector3(0, -1.7, -9.4);
  private curCamPos = new THREE.Vector3(0, 1.95, 2.85);
  private curLook = new THREE.Vector3(0, -1.7, -9.4);

  // Dynamic 3D objects
  private ballMesh: THREE.Mesh;
  private ballShadow: THREE.Mesh;
  private ballGlowRing: THREE.Mesh;
  private ballGlowMat: THREE.MeshBasicMaterial;
  private pinMeshes: THREE.Mesh[] = [];
  private pinShadows: THREE.Mesh[] = [];
  private pinEars: THREE.Group[] = [];
  private railLedMats: THREE.MeshStandardMaterial[] = [];
  private aimMarkers: THREE.Mesh[] = [];
  private sweeperGroup: THREE.Group;
  private sparkGroup: THREE.Group;
  private sparks: Spark3D[] = [];
  private sparkMats: THREE.MeshBasicMaterial[] = [];
  private sparkGeo: THREE.SphereGeometry;
  private sparkCursor = 0;

  // Kids mode 3D props
  private kidsGroup: THREE.Group;
  private bunnies: { group: THREE.Group; earL: THREE.Group; earR: THREE.Group; baseY: number; phase: number }[] = [];
  private balloons: { group: THREE.Group; baseY: number; phase: number }[] = [];
  private bumperMeshes: { mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial; flash: number }[] = [];
  private bunnyCelebrateTimer = 0;
  private strikePartyTimer = 0;
  private deckSpot: THREE.SpotLight;

  // HUD skip flag & zero-GC reusable math temporaries
  private hudWasActive = true;
  private targetPos = new THREE.Vector3();
  private targetLook = new THREE.Vector3();
  private pinLookup: (PinSnap | undefined)[] = new Array(10);

  // Overhead jumbo screen
  private screenCanvas: HTMLCanvasElement;
  private screenCtx: CanvasRenderingContext2D;
  private screenTex: THREE.CanvasTexture;
  private lastScreenKey = "";

  // Portraits for jumbo screen
  private boImg: HTMLImageElement;
  private vanessaImg: HTMLImageElement;

  // 2D confetti & rising balloons
  private confetti: Confetti[] = [];
  private risingBalloons: RisingBalloon[] = [];

  // Raycaster helper for 1:1 finger tracking
  private raycaster = new THREE.Raycaster();
  private floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  // Reusable math temporaries
  private tmpAxis = new THREE.Vector3();
  private tmpQuatTilt = new THREE.Quaternion();
  private tmpQuatYaw = new THREE.Quaternion();
  private tmpUp = new THREE.Vector3(0, 1, 0);

  constructor(webglCanvas: HTMLCanvasElement, hudCanvas: HTMLCanvasElement) {
    this.webglCanvas = webglCanvas;
    this.hudCanvas = hudCanvas;
    const hctx = hudCanvas.getContext("2d");
    if (!hctx) throw new Error("HUD 2D context unavailable");
    this.hudCtx = hctx;

    this.boImg = new Image();
    this.boImg.src = "./assets/bo.jpg";
    this.vanessaImg = new Image();
    this.vanessaImg.src = "./assets/vanessa.jpg";

    this.renderer = new THREE.WebGLRenderer({
      canvas: webglCanvas,
      antialias: true,
      powerPreference: "high-performance",
    });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.96;
    // Fast contact shadows instead of expensive multi-pass shadow maps!
    this.renderer.shadowMap.enabled = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    const maxAniso = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color("#0e0603");
    this.scene.fog = new THREE.Fog("#120703", 12, 26);

    // Bake lightweight reflections once, then immediately dispose temp environment scene
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    const envTex = this.pmrem.fromScene(roomEnv, 0.04).texture;
    roomEnv.dispose();
    this.scene.environment = envTex;
    this.scene.environmentIntensity = 0.45;

    this.camera = new THREE.PerspectiveCamera(42, 9 / 16, 0.1, 60);
    this.camera.position.copy(this.baseCamPos);
    this.camera.lookAt(this.baseLook);

    // Moody cozy pub lighting (zero shadow-map cost!)
    const hemi = new THREE.HemisphereLight("#ffcf99", "#1d0c05", 0.38);
    this.scene.add(hemi);

    const keyDir = new THREE.DirectionalLight("#ffe7c2", 0.95);
    keyDir.position.set(1.5, 5.2, 2.5);
    this.scene.add(keyDir);

    const deckSpot = new THREE.SpotLight("#ffe7bc", 26, 14, Math.PI * 0.27, 0.52, 1.35);
    deckSpot.position.set(0, 3.4, -10.4);
    deckSpot.target.position.set(0, 0, -PIN_Z - 0.3);
    this.scene.add(deckSpot);
    this.scene.add(deckSpot.target);
    this.deckSpot = deckSpot;

    const ballSpot = new THREE.SpotLight("#ffd9a0", 8, 7, Math.PI * 0.32, 0.65, 1.3);
    ballSpot.position.set(0, 2.5, 1.4);
    ballSpot.target.position.set(0, 0, -0.5);
    this.scene.add(ballSpot);
    this.scene.add(ballSpot.target);

    const pinkLight = new THREE.PointLight("#ff3fa0", 6.5, 12, 1.6);
    pinkLight.position.set(-2.2, 2.0, -5.8);
    this.scene.add(pinkLight);

    const amberLight = new THREE.PointLight("#ffb627", 7.2, 12, 1.6);
    amberLight.position.set(2.2, 2.0, -6.8);
    this.scene.add(amberLight);

    const shadowTex = makeShadowTexture();
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
    });
    const shadowDiscGeo = new THREE.PlaneGeometry(1, 1);

    // --- Main polished maple lane ---
    const laneLen = DECK_END - -3.5;
    const { map: laneMap, roughnessMap: laneRough } = makeLaneTextures(maxAniso);
    const laneGeo = new THREE.PlaneGeometry(LANE_HW * 2, laneLen);
    const laneMat = new THREE.MeshStandardMaterial({
      map: laneMap,
      roughnessMap: laneRough,
      roughness: 0.72,
      metalness: 0.08,
    });
    const laneMesh = new THREE.Mesh(laneGeo, laneMat);
    laneMesh.rotation.x = -Math.PI / 2;
    laneMesh.position.set(0, 0, -((DECK_END + -3.5) / 2));
    laneMesh.receiveShadow = true;
    this.scene.add(laneMesh);

    // --- True Concave Recessed Metallic Gutters & LED player-colored side rails ---
    const gutterLen = laneLen + 0.3;
    const gutterGeo = new THREE.CylinderGeometry(
      GUT_R,
      GUT_R,
      gutterLen,
      14,
      1,
      true,
      -Math.PI / 2,
      Math.PI,
    );
    const gutterMat = new THREE.MeshStandardMaterial({
      color: "#1b1412",
      roughness: 0.42,
      metalness: 0.58,
      side: THREE.DoubleSide,
    });
    const laneTrimMat = new THREE.MeshStandardMaterial({
      color: "#221007",
      roughness: 0.5,
      metalness: 0.2,
    });
    for (const side of [-1, 1]) {
      // Dark concave U-trough curving downward from y = 0 to y = -GUT_R
      const gutter = new THREE.Mesh(gutterGeo, gutterMat);
      gutter.rotation.x = Math.PI / 2;
      gutter.position.set(side * GUT_CENTER, 0, -((DECK_END + -3.5) / 2));
      this.scene.add(gutter);

      // Solid inner trim along the maple lane edge
      const trim = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.04, laneLen), laneTrimMat);
      trim.position.set(side * LANE_HW, -0.02, -((DECK_END + -3.5) / 2));
      this.scene.add(trim);

      // Divider cap strip outside the gutter
      const capGeo = new THREE.BoxGeometry(0.14, 0.08, gutterLen);
      const capMat = new THREE.MeshStandardMaterial({
        color: "#2a160c",
        roughness: 0.3,
        metalness: 0.3,
      });
      const cap = new THREE.Mesh(capGeo, capMat);
      cap.position.set(side * (GUT_HW + 0.08), 0.016, -((DECK_END + -3.5) / 2));
      this.scene.add(cap);

      // Glowing LED accent strip along top of divider
      const ledMat = new THREE.MeshStandardMaterial({
        color: "#3aa0ff",
        emissive: "#3aa0ff",
        emissiveIntensity: 1.5,
        roughness: 0.2,
      });
      this.railLedMats.push(ledMat);
      const led = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.018, gutterLen), ledMat);
      led.position.set(side * (GUT_HW + 0.025), 0.062, -((DECK_END + -3.5) / 2));
      this.scene.add(led);
    }

    // --- Neighboring darkened wood lanes & textured brick pub walls ---
    const sideLaneMat = new THREE.MeshStandardMaterial({
      map: laneMap,
      roughnessMap: laneRough,
      color: "#573722",
      roughness: 0.52,
      metalness: 0.14,
    });
    const brickTex = makeBrickWallTexture(maxAniso);
    const wallMat = new THREE.MeshStandardMaterial({
      map: brickTex,
      roughness: 0.88,
      metalness: 0.05,
    });
    for (const side of [-1, 1]) {
      const sideLane = new THREE.Mesh(new THREE.PlaneGeometry(1.5, laneLen + 1), sideLaneMat);
      sideLane.rotation.x = -Math.PI / 2;
      sideLane.position.set(side * (GUT_HW + 0.94), -0.02, -((DECK_END + -3.5) / 2));
      this.scene.add(sideLane);

      // Divider gutter strip between neighbor lane & wall
      const outerRail = new THREE.Mesh(
        new THREE.BoxGeometry(0.14, 0.09, laneLen + 1),
        new THREE.MeshStandardMaterial({ color: "#1c0e08", roughness: 0.35, metalness: 0.45 }),
      );
      outerRail.position.set(side * (GUT_HW + 1.7), 0.02, -((DECK_END + -3.5) / 2));
      this.scene.add(outerRail);

      // Textured brick pub side wall
      const wall = new THREE.Mesh(new THREE.BoxGeometry(0.3, 6.2, laneLen + 6), wallMat);
      wall.position.set(side * 3.05, 2.8, -5.5);
      this.scene.add(wall);

      // Glowing wall neon sign
      const neonTex = makeSideWallNeon(side < 0 ? "heart" : "beer");
      const neon = new THREE.Mesh(
        new THREE.PlaneGeometry(1.05, 1.05),
        new THREE.MeshBasicMaterial({ map: neonTex, transparent: true }),
      );
      neon.rotation.y = side < 0 ? Math.PI / 2 : -Math.PI / 2;
      neon.position.set(side * 2.86, 1.65, -6.5);
      this.scene.add(neon);

      // Warm wall sconce glow farther down the hall
      const sconce = new THREE.Mesh(
        new THREE.BoxGeometry(0.08, 0.32, 0.18),
        new THREE.MeshBasicMaterial({ color: side < 0 ? "#ff6fb8" : "#ffc54d" }),
      );
      sconce.position.set(side * 2.86, 1.9, -2.5);
      this.scene.add(sconce);
    }

    // Hanging industrial brass pendant ceiling lamps with cord + shade + glowing bulb
    const cordMat = new THREE.MeshStandardMaterial({ color: "#120c09", roughness: 0.8 });
    const shadeMat = new THREE.MeshStandardMaterial({ color: "#2b1c12", metalness: 0.72, roughness: 0.32 });
    const bulbMat = new THREE.MeshBasicMaterial({ color: "#ffdf99" });
    for (const z of [-2.4, -5.4, -8.4]) {
      for (const side of [-1, 1]) {
        const lamp = new THREE.Group();
        lamp.position.set(side * 1.85, 2.55, z);
        const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.9, 6), cordMat);
        cord.position.y = 0.55;
        lamp.add(cord);
        const shade = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.18, 16, 1, true), shadeMat);
        shade.position.y = 0.06;
        lamp.add(shade);
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 10), bulbMat);
        bulb.position.y = -0.01;
        lamp.add(bulb);
        this.scene.add(lamp);
      }
    }

    // Dark ceiling
    const ceiling = new THREE.Mesh(
      new THREE.PlaneGeometry(8, laneLen + 6),
      new THREE.MeshStandardMaterial({ color: "#120804", roughness: 1 }),
    );
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(0, 3.2, -5.5);
    this.scene.add(ceiling);

    // --- Dark Pin Pit & Back Bumper ---
    const pitFloor = new THREE.Mesh(
      new THREE.BoxGeometry(4.8, 0.2, 2.4),
      new THREE.MeshStandardMaterial({ color: "#0b0604", roughness: 0.9 }),
    );
    pitFloor.position.set(0, -0.35, -(DECK_END + 1.0));
    this.scene.add(pitFloor);

    const backWall = new THREE.Mesh(
      new THREE.BoxGeometry(6.8, 5.2, 0.4),
      wallMat,
    );
    backWall.position.set(0, 2.0, -(DECK_END + 1.85));
    this.scene.add(backWall);

    // --- 3D Pinsetter Masking Unit + Neon Marquee + Live Overhead Jumbo Screen ---
    const maskGroup = new THREE.Group();
    maskGroup.position.set(0, 0, -(DECK_END - 0.1));

    const hood = new THREE.Mesh(
      new THREE.BoxGeometry(2.36, 1.48, 0.65),
      new THREE.MeshStandardMaterial({ color: "#1c1310", roughness: 0.36, metalness: 0.62 }),
    );
    hood.position.set(0, 1.76, 0);
    maskGroup.add(hood);

    // Side pillars flanking pin deck (clear of gutter outer edge at ±0.96)
    for (const side of [-1, 1]) {
      const pillar = new THREE.Mesh(
        new THREE.BoxGeometry(0.18, 2.5, 0.55),
        new THREE.MeshStandardMaterial({ color: "#22120b", roughness: 0.4, metalness: 0.5 }),
      );
      pillar.position.set(side * 1.16, 1.25, 0.05);
      maskGroup.add(pillar);
    }

    // Glowing "SKIDESPRÆLLER" marquee across top of pinsetter
    const marqueeTex = makeNeonSignTexture("SKIDESPRÆLLER", "#ffb627", "#ff4a1a");
    const marquee = new THREE.Mesh(
      new THREE.PlaneGeometry(2.16, 0.36),
      new THREE.MeshBasicMaterial({ map: marqueeTex }),
    );
    marquee.position.set(0, 2.26, 0.335);
    maskGroup.add(marquee);

    // Live overhead jumbo screen CanvasTexture
    this.screenCanvas = document.createElement("canvas");
    this.screenCanvas.width = 512;
    this.screenCanvas.height = 256;
    this.screenCtx = this.screenCanvas.getContext("2d")!;
    this.screenTex = new THREE.CanvasTexture(this.screenCanvas);
    this.screenTex.colorSpace = THREE.SRGBColorSpace;
    const jumbo = new THREE.Mesh(
      new THREE.PlaneGeometry(1.98, 0.92),
      new THREE.MeshBasicMaterial({ map: this.screenTex }),
    );
    jumbo.position.set(0, 1.56, 0.335);
    maskGroup.add(jumbo);

    this.scene.add(maskGroup);

    // --- 3D Metallic Sweeper Bar ---
    this.sweeperGroup = new THREE.Group();
    const bar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.055, 0.055, LANE_HW * 2 + 0.08, 16),
      new THREE.MeshStandardMaterial({ color: "#b6bec7", metalness: 0.85, roughness: 0.22 }),
    );
    bar.rotation.z = Math.PI / 2;
    this.sweeperGroup.add(bar);
    const guard = new THREE.Mesh(
      new THREE.BoxGeometry(LANE_HW * 2 + 0.08, 0.26, 0.08),
      new THREE.MeshStandardMaterial({ color: "#2b3036", metalness: 0.65, roughness: 0.35 }),
    );
    guard.position.set(0, 0.14, 0);
    this.sweeperGroup.add(guard);
    this.sweeperGroup.position.set(0, 0.55, -(DECK_END + 0.7));
    this.sweeperGroup.visible = false;
    this.scene.add(this.sweeperGroup);

    // --- 10 Real 3D Lacquered Bowling Pins (+ contact shadows + cute bunny ears!) ---
    const pinGeo = makePinGeometry();
    const pinTex = makePinTexture(maxAniso);
    const pinMat = new THREE.MeshStandardMaterial({
      map: pinTex,
      roughness: 0.16,
      metalness: 0.08,
      envMapIntensity: 0.9,
    });
    const earColors: [string, string][] = [
      ["#fff7fc", "#ff8fcf"],
      ["#fff2d6", "#ff9bb5"],
      ["#e6f6ff", "#ff8fc6"],
      ["#f3e8ff", "#ff8fcf"],
    ];
    for (let i = 0; i < 10; i++) {
      const m = new THREE.Mesh(pinGeo, pinMat);
      const spot = PIN_SPOTS[i];
      m.position.set(spot.x, 0, -spot.z);
      const [c1, c2] = earColors[i % earColors.length];
      const ears = makePinBunnyEars(c1, c2);
      ears.visible = false;
      m.add(ears);
      this.pinEars.push(ears);
      this.scene.add(m);
      this.pinMeshes.push(m);

      const ps = new THREE.Mesh(shadowDiscGeo, shadowMat);
      ps.rotation.x = -Math.PI / 2;
      ps.position.set(spot.x, 0.004, -spot.z);
      ps.scale.set(0.24, 0.24, 1);
      this.scene.add(ps);
      this.pinShadows.push(ps);
    }

    // --- 3D Børnetilstand Props (Bunnies, Raised Rainbow Arch, Balloons, Candy Bumpers!) ---
    this.kidsGroup = new THREE.Group();
    this.kidsGroup.visible = false;
    this.scene.add(this.kidsGroup);

    // 6 Cute Hopping Bunnies along the dividers (+ static soft shadow disc)
    const bunnySpecs: { x: number; z: number; coat: string; inner: string; rotY: number }[] = [
      { x: -(GUT_HW + 0.28), z: -2.2, coat: "#fff9fc", inner: "#ff85c8", rotY: 0.72 },
      { x: GUT_HW + 0.28, z: -2.5, coat: "#ffe8f3", inner: "#ff66b2", rotY: -0.78 },
      { x: -(GUT_HW + 0.28), z: -5.8, coat: "#e6f5ff", inner: "#ff8ec6", rotY: 0.65 },
      { x: GUT_HW + 0.28, z: -6.1, coat: "#fff5d2", inner: "#ff90b8", rotY: -0.68 },
      { x: -(GUT_HW + 0.26), z: -9.4, coat: "#f2e5ff", inner: "#ff85c8", rotY: 0.52 },
      { x: GUT_HW + 0.26, z: -9.6, coat: "#fff7ee", inner: "#ff7bc0", rotY: -0.52 },
    ];
    bunnySpecs.forEach((spec, idx) => {
      const b = makeBunnyMesh(spec.coat, spec.inner);
      b.group.position.set(spec.x, 0.04, spec.z);
      b.group.rotation.y = spec.rotY;
      this.kidsGroup.add(b.group);
      this.bunnies.push({ ...b, baseY: 0.04, phase: idx * 1.15 });

      const bs = new THREE.Mesh(shadowDiscGeo, shadowMat);
      bs.rotation.x = -Math.PI / 2;
      bs.position.set(spec.x, 0.042, spec.z);
      bs.scale.set(0.38, 0.34, 1);
      this.kidsGroup.add(bs);
    });

    // Raised Glowing 3D Rainbow Arch behind pins so bunny ears on pins peek out clearly!
    const rainbowCols = ["#ff4b6e", "#ff9c2a", "#ffe033", "#4ce88a", "#44b8ff", "#b66bff"];
    const rainbowGroup = new THREE.Group();
    rainbowGroup.position.set(0, 0.06, -11.45);
    rainbowCols.forEach((col, i) => {
      const r = 1.32 - i * 0.062;
      const arc = new THREE.Mesh(
        new THREE.TorusGeometry(r, 0.032, 8, 36, Math.PI),
        new THREE.MeshStandardMaterial({
          color: col,
          emissive: col,
          emissiveIntensity: 0.65,
          roughness: 0.25,
        }),
      );
      rainbowGroup.add(arc);
    });
    this.kidsGroup.add(rainbowGroup);

    // 8 Floating Glossy 3D Party Balloons along both sides
    const balCols = ["#ff4f8a", "#ffd43b", "#4fc3ff", "#7cff6b", "#c27bff", "#ff963f", "#ff68b4", "#5ef2d6"];
    const stringMat = new THREE.LineBasicMaterial({ color: "#fff5dd", transparent: true, opacity: 0.65 });
    for (let i = 0; i < 8; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const z = -1.7 - Math.floor(i / 2) * 2.55;
      const x = side * (GUT_HW + 0.56);
      const baseY = 1.38 + (i % 3) * 0.16;
      const grp = new THREE.Group();
      grp.position.set(x, baseY, z);

      const balloon = new THREE.Mesh(
        new THREE.SphereGeometry(0.16, 12, 10),
        new THREE.MeshStandardMaterial({
          color: balCols[i],
          roughness: 0.16,
          metalness: 0.14,
          envMapIntensity: 0.9,
        }),
      );
      balloon.scale.set(0.92, 1.12, 0.92);
      grp.add(balloon);

      const lineGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, -0.17, 0),
        new THREE.Vector3(0, -baseY + 0.05, 0),
      ]);
      grp.add(new THREE.Line(lineGeo, stringMat));

      this.kidsGroup.add(grp);
      this.balloons.push({ group: grp, baseY, phase: i * 0.85 });
    }

    // 2 Candy-striped 3D Kid Bumper Rails
    const bumperTex = makeBumperTexture();
    const bumperLen = PIN_Z + 0.35;
    for (const side of [-1, 1]) {
      const mat = new THREE.MeshStandardMaterial({
        map: bumperTex,
        emissive: "#ffffff",
        emissiveIntensity: 0.08,
        roughness: 0.25,
        metalness: 0.12,
      });
      const mesh = new THREE.Mesh(
        new THREE.CylinderGeometry(0.068, 0.068, bumperLen, 10),
        mat,
      );
      mesh.rotation.x = Math.PI / 2;
      mesh.position.set(side * (LANE_HW + 0.03), -0.16, -(bumperLen / 2 - 0.15));
      this.scene.add(mesh);
      this.bumperMeshes.push({ mesh, mat, flash: 0 });
    }

    // --- Real 3D Glossy Flaming Bowling Ball (+ soft contact shadow) ---
    const ballGeo = new THREE.SphereGeometry(BALL_R, 24, 18);
    const ballTex = makeFlamingBallTexture(maxAniso);
    const ballMat = new THREE.MeshStandardMaterial({
      map: ballTex,
      roughness: 0.11,
      metalness: 0.24,
      envMapIntensity: 1.0,
    });
    this.ballMesh = new THREE.Mesh(ballGeo, ballMat);
    this.ballMesh.position.set(0, BALL_R, 0);
    this.scene.add(this.ballMesh);

    this.ballShadow = new THREE.Mesh(shadowDiscGeo, shadowMat);
    this.ballShadow.rotation.x = -Math.PI / 2;
    this.ballShadow.position.set(0, 0.005, 0);
    this.ballShadow.scale.set(0.36, 0.36, 1);
    this.scene.add(this.ballShadow);

    // Player-color glowing ring beneath the ball while aiming
    this.ballGlowMat = new THREE.MeshBasicMaterial({
      color: "#3aa0ff",
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
    });
    this.ballGlowRing = new THREE.Mesh(
      new THREE.RingGeometry(BALL_R * 0.95, BALL_R * 1.45, 32),
      this.ballGlowMat,
    );
    this.ballGlowRing.rotation.x = -Math.PI / 2;
    this.ballGlowRing.position.set(0, 0.006, 0);
    this.scene.add(this.ballGlowRing);

    // --- 3D Glowing Aim Markers ---
    const markerGeo = new THREE.SphereGeometry(0.028, 10, 10);
    for (let i = 0; i < 20; i++) {
      const m = new THREE.Mesh(
        markerGeo,
        new THREE.MeshBasicMaterial({ color: "#ffe9b8", transparent: true, opacity: 0.65 }),
      );
      m.visible = false;
      this.scene.add(m);
      this.aimMarkers.push(m);
    }

    // --- Pre-allocated 3D Spark / Ember Pool (zero allocations during gameplay!) ---
    this.sparkGroup = new THREE.Group();
    this.sparkGeo = new THREE.SphereGeometry(0.022, 6, 5);
    const sparkPalette = ["#ffd85c", "#ff8c3a", "#ff4b6e", "#4ce88a", "#44b8ff", "#b66bff"];
    this.sparkMats = sparkPalette.map(
      (col) => new THREE.MeshBasicMaterial({ color: col }),
    );
    for (let i = 0; i < 64; i++) {
      const mesh = new THREE.Mesh(this.sparkGeo, this.sparkMats[i % this.sparkMats.length]);
      mesh.visible = false;
      this.sparkGroup.add(mesh);
      this.sparks.push({ active: false, mesh, vx: 0, vy: 0, vz: 0, life: 0.4, t: 0 });
    }
    this.scene.add(this.sparkGroup);

    this.resize(window.innerWidth, window.innerHeight);
  }

  public get width(): number {
    return this.W;
  }

  public get height(): number {
    return this.H;
  }

  public resize(width: number, height: number) {
    const w = Math.max(2, Math.round(width));
    const h = Math.max(2, Math.round(height));
    // Cap WebGL pixel ratio at 1.5 for silky 60fps on Retina/iPhone displays
    this.DPR = Math.min(window.devicePixelRatio || 1, 1.5);
    this.W = w;
    this.H = h;

    this.renderer.setPixelRatio(this.DPR);
    this.renderer.setSize(w, h, false);
    this.webglCanvas.style.width = `${w}px`;
    this.webglCanvas.style.height = `${h}px`;

    this.hudCanvas.width = Math.round(w * this.DPR);
    this.hudCanvas.height = Math.round(h * this.DPR);
    this.hudCanvas.style.width = `${w}px`;
    this.hudCanvas.style.height = `${h}px`;

    const aspect = w / h;
    this.camera.aspect = aspect;

    // Frame the wider lane + full concave gutters cleanly on both iPhone & iPad!
    if (aspect < 0.72) {
      // Portrait iPhone
      this.camera.fov = 50;
      this.baseCamPos.set(0, 2.12, 3.38);
      this.baseLook.set(0, -1.35, -9.5);
    } else if (aspect < 1.05) {
      // Square / Portrait iPad
      this.camera.fov = 46;
      this.baseCamPos.set(0, 2.06, 3.25);
      this.baseLook.set(0, -1.28, -9.5);
    } else {
      // Landscape iPad / Desktop
      this.camera.fov = 43;
      this.baseCamPos.set(0, 2.0, 3.25);
      this.baseLook.set(0, -1.15, -9.5);
    }
    this.camera.updateProjectionMatrix();
  }

  public laneXFromScreen(sx: number): number {
    const ndcX = (sx / this.W) * 2 - 1;
    const ndcY = -0.72; // Near the foul line / ball approach
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    const hit = new THREE.Vector3();
    if (this.raycaster.ray.intersectPlane(this.floorPlane, hit)) {
      return hit.x;
    }
    return ndcX * 0.58;
  }

  public isInPositionZone(sy: number): boolean {
    return sy > this.H * 0.74;
  }

  public triggerThrowLean() {
    this.shake = Math.max(this.shake, 0.1);
  }

  public addShake(amount: number) {
    this.shake = Math.min(1, Math.max(this.shake, amount));
  }

  private spawnSpark(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    matIdx: number,
  ) {
    const s = this.sparks[this.sparkCursor];
    this.sparkCursor = (this.sparkCursor + 1) % this.sparks.length;
    s.active = true;
    s.vx = vx;
    s.vy = vy;
    s.vz = vz;
    s.life = life;
    s.t = 0;
    s.mesh.material = this.sparkMats[matIdx % this.sparkMats.length];
    s.mesh.position.set(x, y, z);
    s.mesh.scale.setScalar(1);
    s.mesh.visible = true;
  }

  public spawnImpact(x: number, z: number, power = 0.7) {
    const count = Math.min(12, Math.round(4 + power * 6));
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 0.6 + Math.random() * 2.0 * power;
      this.spawnSpark(
        x,
        0.18 + Math.random() * 0.28,
        -z,
        Math.cos(a) * sp,
        1.2 + Math.random() * 2.4 * power,
        Math.sin(a) * sp,
        0.35 + Math.random() * 0.3,
        i % 2,
      );
    }
  }

  public spawnStrikeBurst(x = 0, z = PIN_Z + 0.3) {
    this.spawnImpact(x, z, 1.35);
    this.spawnConfetti(110, false);
  }

  public spawnSpareBurst(x = 0, z = PIN_Z + 0.3) {
    this.spawnImpact(x, z, 1.1);
    this.spawnConfetti(65, false);
  }

  public spawnStrikeCelebration(streak = 1) {
    // Big 3D golden/rainbow firework burst over the pin deck
    for (let i = 0; i < 28; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 0.9 + Math.random() * 2.5;
      this.spawnSpark(
        (Math.random() - 0.5) * 0.4,
        0.35 + Math.random() * 0.35,
        -(PIN_Z + 0.3),
        Math.cos(a) * sp,
        2.0 + Math.random() * 3.0,
        Math.sin(a) * sp,
        0.75 + Math.random() * 0.55,
        i % this.sparkMats.length,
      );
    }

    // Twin confetti cannons from bottom-left & bottom-right + golden stars!
    for (let i = 0; i < 190; i++) {
      const fromLeft = i < 75;
      const fromRight = i >= 75 && i < 150;
      const x = fromLeft
        ? 18 + Math.random() * 40
        : fromRight
          ? this.W - 18 - Math.random() * 40
          : this.W / 2 + (Math.random() - 0.5) * 110;
      const y = fromLeft || fromRight ? this.H * 0.86 : this.H * 0.36;
      const vx = fromLeft
        ? 140 + Math.random() * 440
        : fromRight
          ? -140 - Math.random() * 440
          : (Math.random() - 0.5) * 660;
      const vy = fromLeft || fromRight
        ? -480 - Math.random() * 520
        : -240 - Math.random() * 480;
      const isStar = i % 5 === 0;
      this.confetti.push({
        x,
        y,
        vx,
        vy,
        r: Math.random() * 6,
        vr: (Math.random() - 0.5) * 13,
        w: isStar ? 9 + Math.random() * 6 : 6 + Math.random() * 7,
        h: 4 + Math.random() * 5,
        c: isStar ? "#ffd83d" : CONF_COL[(Math.random() * CONF_COL.length) | 0],
        life: 3.1 + Math.random() * 2.1,
        shape: isStar ? "star" : "rect",
      });
    }

    // Rising glossy party balloons filling the screen!
    const balloonCount = streak >= 2 ? 26 : 18;
    for (let i = 0; i < balloonCount; i++) {
      this.risingBalloons.push({
        x: 24 + Math.random() * Math.max(100, this.W - 48),
        y: this.H + 40 + Math.random() * 260,
        vx: (Math.random() - 0.5) * 28,
        vy: -(165 + Math.random() * 145),
        r: 20 + Math.random() * 16,
        color: BALLOON_COL[i % BALLOON_COL.length],
        swayPhase: Math.random() * Math.PI * 2,
        swayAmp: 16 + Math.random() * 20,
        life: 4.5 + Math.random() * 2.0,
      });
    }

    this.strikePartyTimer = 2.6;
    this.triggerBunnyJump(2.4);
    this.addShake(0.6);
  }

  public spawnRainbowBoing(x: number, z: number) {
    for (let i = 0; i < 12; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 0.7 + Math.random() * 1.8;
      this.spawnSpark(
        x,
        0.14,
        -z,
        Math.cos(a) * sp,
        1.4 + Math.random() * 2.1,
        Math.sin(a) * sp,
        0.42 + Math.random() * 0.25,
        i % this.sparkMats.length,
      );
    }
  }

  public triggerBumperFlash(side: -1 | 1) {
    const b = side < 0 ? this.bumperMeshes[0] : this.bumperMeshes[1];
    if (b) b.flash = 1.0;
    this.addShake(0.16);
  }

  public triggerBunnyJump(duration = 1.6) {
    this.bunnyCelebrateTimer = Math.max(this.bunnyCelebrateTimer, duration);
  }

  public spawnConfetti(count: number, rain: boolean) {
    for (let i = 0; i < count; i++) {
      const isStar = i % 6 === 0;
      this.confetti.push({
        x: rain ? Math.random() * this.W : this.W / 2 + (Math.random() - 0.5) * 90,
        y: rain ? -20 - Math.random() * this.H * 0.5 : this.H * 0.36,
        vx: rain ? (Math.random() - 0.5) * 60 : (Math.random() - 0.5) * 680,
        vy: rain ? 80 + Math.random() * 85 : -220 - Math.random() * 480,
        r: Math.random() * 6,
        vr: (Math.random() - 0.5) * 12,
        w: isStar ? 9 + Math.random() * 5 : 6 + Math.random() * 6,
        h: 4 + Math.random() * 5,
        c: isStar ? "#ffd83d" : CONF_COL[(Math.random() * CONF_COL.length) | 0],
        life: 2.8 + Math.random() * 2.0,
        shape: isStar ? "star" : "rect",
      });
    }
  }

  public resetCamera() {
    this.curCamPos.copy(this.baseCamPos);
    this.curLook.copy(this.baseLook);
  }

  private updateJumboScreen(state: RenderInputState) {
    const key = [
      state.mode,
      state.activePlayerName,
      state.activePlayerAvatar,
      state.activePlayerColor,
      state.activeFrame,
      state.activeRoll,
      state.kidsMode ? "k" : "n",
      state.banner?.title || "",
    ].join("|");
    if (key === this.lastScreenKey) return;
    this.lastScreenKey = key;

    const c = this.screenCtx;
    const W = 512;
    const H = 256;
    c.fillStyle = state.kidsMode ? "#261233" : "#160a05";
    c.fillRect(0, 0, W, H);

    // Subtle colored or rainbow border glow
    if (state.kidsMode) {
      const rg = c.createLinearGradient(0, 0, W, H);
      rg.addColorStop(0, "#ff4b6e");
      rg.addColorStop(0.33, "#ffe033");
      rg.addColorStop(0.66, "#4ce88a");
      rg.addColorStop(1, "#44b8ff");
      c.strokeStyle = rg;
    } else {
      c.strokeStyle = state.activePlayerColor;
    }
    c.lineWidth = 10;
    roundRect2D(c, 8, 8, W - 16, H - 16, 22);
    c.stroke();

    if (state.banner && state.banner.title && state.mode !== "menu") {
      // Big animated callout directly on the pinsetter screen!
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.font = '900 72px ui-rounded, system-ui, sans-serif';
      c.fillStyle = "#ffb627";
      c.fillText(state.banner.title.replace(/[\u{1F300}-\u{1FAFF}]/gu, "").trim() || state.banner.title, W / 2, H * 0.44);
      if (state.banner.subtitle) {
        c.font = '800 28px ui-rounded, system-ui, sans-serif';
        c.fillStyle = "#fff4dc";
        c.fillText(state.banner.subtitle, W / 2, H * 0.72);
      }
    } else {
      // Active player portrait + info
      const meta = AVATAR_META[state.activePlayerAvatar] ?? AVATAR_META.bo;
      const img =
        state.activePlayerAvatar === "bo"
          ? this.boImg
          : state.activePlayerAvatar === "vanessa"
            ? this.vanessaImg
            : null;
      const cx = 112;
      const cy = H / 2;
      const r = 72;
      c.save();
      c.beginPath();
      c.arc(cx, cy, r, 0, Math.PI * 2);
      c.fillStyle = "#2b1608";
      c.fill();
      c.clip();
      if (img && img.complete && img.naturalWidth > 0) {
        c.drawImage(img, cx - r, cy - r, r * 2, r * 2);
      } else {
        c.font = "82px system-ui, sans-serif";
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText(meta.emoji || "🎳", cx, cy + 4);
      }
      c.restore();
      c.strokeStyle = state.activePlayerColor;
      c.lineWidth = 7;
      c.beginPath();
      c.arc(cx, cy, r, 0, Math.PI * 2);
      c.stroke();

      c.textAlign = "left";
      c.textBaseline = "middle";
      c.font = '900 54px ui-rounded, system-ui, sans-serif';
      c.fillStyle = "#ffffff";
      c.fillText(state.activePlayerName.slice(0, 12), 208, H * 0.38);

      c.font = '800 32px ui-rounded, system-ui, sans-serif';
      c.fillStyle = "#ffb627";
      c.fillText(
        state.kidsMode
          ? "🐰 BØRNE-SJOV!"
          : state.mode === "menu"
            ? "KLAR TIL KAMP"
            : `RUNDE ${state.activeFrame + 1} · KAST ${state.activeRoll}`,
        208,
        H * 0.65,
      );
    }

    this.screenTex.needsUpdate = true;
  }

  private updateSparks(dt: number) {
    for (let i = 0; i < this.sparks.length; i++) {
      const s = this.sparks[i];
      if (!s.active) continue;
      s.t += dt;
      if (s.t >= s.life) {
        s.active = false;
        s.mesh.visible = false;
        continue;
      }
      s.vy -= 7.5 * dt;
      s.mesh.position.x += s.vx * dt;
      s.mesh.position.y = Math.max(0.02, s.mesh.position.y + s.vy * dt);
      s.mesh.position.z += s.vz * dt;
      const k = 1 - s.t / s.life;
      s.mesh.scale.setScalar(0.35 + k * 0.95);
    }
  }

  private drawHudOverlay(state: RenderInputState, dt: number) {
    const pv = state.mode === "aim" && state.canInteract ? previewFromDrag(state.drag) : null;
    const hasHud = !!(
      pv ||
      this.confetti.length > 0 ||
      this.risingBalloons.length > 0 ||
      state.banner ||
      state.slowMoActive ||
      this.strikePartyTimer > 0
    );
    if (!hasHud && !this.hudWasActive) return;

    const c = this.hudCtx;
    c.setTransform(this.DPR, 0, 0, this.DPR, 0, 0);
    c.clearRect(0, 0, this.W, this.H);
    this.hudWasActive = hasHud;
    if (!hasHud) return;

    // Sleek power gauge during swipe aiming
    if (pv) {
      const x = this.W - 26;
      const y0 = this.H * 0.72;
      const hh = Math.min(210, this.H * 0.25);
      c.fillStyle = "rgba(24,10,4,0.82)";
      c.strokeStyle = "rgba(255,182,39,0.75)";
      c.lineWidth = 2.5;
      roundRect2D(c, x - 11, y0 - hh, 22, hh, 11);
      c.fill();
      c.stroke();

      const fillH = Math.max(8, (hh - 8) * pv.pow);
      const gg = c.createLinearGradient(0, y0, 0, y0 - hh);
      gg.addColorStop(0, "#66ff7a");
      gg.addColorStop(0.55, "#ffd23f");
      gg.addColorStop(1, "#ff4040");
      c.fillStyle = gg;
      roundRect2D(c, x - 7, y0 - 4 - fillH, 14, fillH, 7);
      c.fill();
    }

    // Rising glossy party balloons on Strike!
    this.risingBalloons = this.risingBalloons.filter(
      (bl) => (bl.life -= dt) > 0 && bl.y + bl.r * 2.2 > -80,
    );
    for (const bl of this.risingBalloons) {
      bl.swayPhase += dt * 2.6;
      bl.x += (bl.vx + Math.sin(bl.swayPhase) * bl.swayAmp) * dt;
      bl.y += bl.vy * dt;

      const rx = bl.r * 0.86;
      const ry = bl.r * 1.08;
      // Gently waving string
      c.strokeStyle = "rgba(255,248,225,0.75)";
      c.lineWidth = 1.6;
      c.beginPath();
      c.moveTo(bl.x, bl.y + ry + 3);
      c.quadraticCurveTo(
        bl.x + Math.sin(bl.swayPhase * 1.4) * 12,
        bl.y + ry + 26,
        bl.x - Math.sin(bl.swayPhase) * 8,
        bl.y + ry + 48,
      );
      c.stroke();

      // Little triangular knot
      c.fillStyle = bl.color;
      c.beginPath();
      c.moveTo(bl.x - 4, bl.y + ry + 4);
      c.lineTo(bl.x + 4, bl.y + ry + 4);
      c.lineTo(bl.x, bl.y + ry - 2);
      c.closePath();
      c.fill();

      // Glossy oval balloon body
      c.beginPath();
      c.ellipse(bl.x, bl.y, rx, ry, 0, 0, Math.PI * 2);
      c.fillStyle = bl.color;
      c.fill();
      c.strokeStyle = "rgba(255,255,255,0.35)";
      c.lineWidth = 1.5;
      c.stroke();

      // Bright curved specular shine
      c.fillStyle = "rgba(255,255,255,0.52)";
      c.beginPath();
      c.ellipse(bl.x - rx * 0.32, bl.y - ry * 0.32, rx * 0.22, ry * 0.34, -0.45, 0, Math.PI * 2);
      c.fill();
    }

    // Confetti & golden star burst
    this.confetti = this.confetti.filter((q) => (q.life -= dt) > 0 && q.y < this.H + 40);
    for (const q of this.confetti) {
      q.vy += 510 * dt;
      q.vx *= 0.985;
      if (q.vy > 165) q.vy = 165 + (q.vy - 165) * 0.9;
      q.x += q.vx * dt + Math.sin(q.life * 5) * 0.6;
      q.y += q.vy * dt;
      q.r += q.vr * dt;
      c.save();
      c.translate(q.x, q.y);
      c.rotate(q.r);
      c.fillStyle = q.c;
      if (q.shape === "star") {
        drawStar2D(c, q.w * 0.72);
      } else {
        c.scale(1, Math.cos(q.r * 1.3));
        c.fillRect(-q.w / 2, -q.h / 2, q.w, q.h);
      }
      c.restore();
    }

    // Rotating golden sunburst halo behind the Strike banner!
    if (this.strikePartyTimer > 0 && state.banner) {
      const alpha = Math.min(0.45, this.strikePartyTimer * 0.35);
      c.save();
      c.globalAlpha = alpha;
      c.translate(this.W / 2, this.H * 0.36);
      c.rotate(this.t * 1.15);
      const rays = 12;
      const outerR = Math.max(this.W, this.H) * 0.5;
      for (let i = 0; i < rays; i++) {
        c.rotate((Math.PI * 2) / rays);
        c.fillStyle = i % 2 === 0 ? "#ffd83d" : "#ff8e30";
        c.beginPath();
        c.moveTo(0, 0);
        c.lineTo(-22, -outerR);
        c.lineTo(22, -outerR);
        c.closePath();
        c.fill();
      }
      c.restore();
    }

    // Punchy pub-style banner
    const b = state.banner;
    if (b) {
      const k = Math.min(1, b.t / 0.34);
      const e = 1 + 2.2 * Math.pow(k - 1, 3) + 1.2 * Math.pow(k - 1, 2);
      const fadeStart = b.duration - 0.3;
      const fade = b.t > fadeStart ? Math.max(0, (b.duration - b.t) / 0.3) : 1;

      c.save();
      c.globalAlpha = fade;
      c.translate(this.W / 2, this.H * 0.36);
      c.scale(Math.max(0.05, e), Math.max(0.05, e));
      c.rotate(-0.03 * (1 - k));
      c.textAlign = "center";
      c.textBaseline = "middle";

      const maxW = Math.min(this.W * 0.88, 520);
      let fs = Math.min(64, this.W * 0.145);
      c.font = `900 ${fs}px system-ui, sans-serif`;
      const wd = c.measureText(b.title).width;
      if (wd > maxW) fs *= maxW / wd;
      c.font = `900 ${fs}px system-ui, sans-serif`;

      c.lineWidth = 6;
      c.strokeStyle = "#3a0a00";
      c.shadowColor = "rgba(0,0,0,0.6)";
      c.shadowBlur = 18;
      c.strokeText(b.title, 0, 3);
      c.shadowBlur = 0;
      c.fillStyle = "#c8102e";
      c.fillText(b.title, 0, 4);
      c.fillStyle = "#ffffff";
      c.fillText(b.title, 0, 0);

      if (b.subtitle) {
        c.font = `800 ${Math.round(fs * 0.38)}px system-ui, sans-serif`;
        c.lineWidth = 4;
        c.strokeStyle = "#3a0a00";
        c.strokeText(b.subtitle, 0, fs * 0.85);
        c.fillStyle = "#fff3dc";
        c.fillText(b.subtitle, 0, fs * 0.85);
      }
      c.restore();
    }

    // Golden edge glow during dramatic strike slow-motion
    if (state.slowMoActive) {
      const grad = c.createRadialGradient(
        this.W / 2,
        this.H / 2,
        Math.min(this.W, this.H) * 0.25,
        this.W / 2,
        this.H / 2,
        Math.max(this.W, this.H) * 0.72,
      );
      grad.addColorStop(0, "rgba(255,200,80,0)");
      grad.addColorStop(1, "rgba(255,165,30,0.24)");
      c.fillStyle = grad;
      c.fillRect(0, 0, this.W, this.H);
    }
  }

  public render(state: RenderInputState, dt: number) {
    this.t += dt;
    this.shake = Math.max(0, this.shake - dt * 1.8);

    // Strike party light pulsing on LED rails & pin-deck spotlight!
    if (this.strikePartyTimer > 0) {
      this.strikePartyTimer = Math.max(0, this.strikePartyTimer - dt);
      const pHue = (this.t * 2.2) % 1;
      this.railLedMats.forEach((mat, idx) => {
        const h = (pHue + idx * 0.5) % 1;
        mat.color.setHSL(h, 1, 0.64);
        mat.emissive.setHSL(h, 1, 0.58);
        mat.emissiveIntensity = 2.6;
      });
      this.deckSpot.intensity = 26 + Math.sin(this.t * 18) * 14 + 10;
    } else if (state.kidsMode) {
      this.railLedMats.forEach((mat, idx) => {
        const hue = (this.t * 0.3 + idx * 0.35) % 1;
        mat.color.setHSL(hue, 0.95, 0.62);
        mat.emissive.setHSL(hue, 0.95, 0.56);
        mat.emissiveIntensity = 1.5;
      });
      this.deckSpot.intensity = 26;
    } else {
      for (const mat of this.railLedMats) {
        mat.color.set(state.activePlayerColor);
        mat.emissive.set(state.activePlayerColor);
        mat.emissiveIntensity = 1.5;
      }
      this.deckSpot.intensity = 26;
    }
    this.ballGlowMat.color.set(state.activePlayerColor);

    // Update Kids Mode 3D props (bunnies, balloons, rainbow arch, bumpers, pin bunny ears!)
    this.kidsGroup.visible = state.kidsMode;
    this.bunnyCelebrateTimer = Math.max(0, this.bunnyCelebrateTimer - dt);
    const excited = state.mode === "replay" || this.bunnyCelebrateTimer > 0;
    if (state.kidsMode) {
      for (const b of this.bunnies) {
        const hopSpeed = excited ? 9.5 : 2.6;
        const hopAmp = this.bunnyCelebrateTimer > 0 ? 0.34 : state.mode === "replay" ? 0.16 : 0.04;
        const hop = Math.abs(Math.sin(this.t * hopSpeed + b.phase)) * hopAmp;
        b.group.position.y = b.baseY + hop;
        const wiggle = Math.sin(this.t * (excited ? 12 : 4.2) + b.phase) * 0.14;
        b.earL.rotation.z = 0.16 + wiggle;
        b.earR.rotation.z = -0.16 - wiggle;
      }
      for (const bal of this.balloons) {
        bal.group.position.y = bal.baseY + Math.sin(this.t * 1.9 + bal.phase) * 0.1;
        bal.group.rotation.z = Math.sin(this.t * 1.3 + bal.phase) * 0.08;
      }
    }
    const targetBumperY = state.kidsMode ? 0.085 : -0.16;
    for (const bmp of this.bumperMeshes) {
      bmp.mesh.position.y += (targetBumperY - bmp.mesh.position.y) * Math.min(1, dt * 8);
      bmp.mesh.visible = state.kidsMode || bmp.mesh.position.y > -0.14;
      if (bmp.flash > 0) {
        bmp.flash = Math.max(0, bmp.flash - dt * 3.5);
        bmp.mat.emissiveIntensity = 0.08 + bmp.flash * 1.8;
      } else {
        bmp.mat.emissiveIntensity = 0.08;
      }
    }
    for (const ears of this.pinEars) {
      ears.visible = state.kidsMode;
    }

    // Update 3D bowling ball & contact shadow (smoothly drops into concave gutter trough!)
    const b = state.ball;
    const hideBall = state.mode === "menu" || b.z > DECK_END + 0.12;
    this.ballMesh.visible = !hideBall;
    const dropT = clamp((Math.abs(b.x) - (LANE_HW - 0.02)) / (GUT_CENTER - (LANE_HW - 0.02)), 0, 1);
    this.ballShadow.visible = !hideBall && !b.gut && dropT < 0.35;
    if (!hideBall) {
      const by = b.gut || dropT > 0 ? THREE.MathUtils.lerp(BALL_R, -0.01, dropT * dropT) : BALL_R;
      this.ballMesh.position.set(b.x, by, -b.z);
      this.ballMesh.rotation.set(-b.rot, 0.25 + b.x * 0.8, 0);
      this.ballShadow.position.set(b.x, 0.005, -b.z);
    }

    this.ballGlowRing.visible = state.mode === "aim" && state.canInteract;
    if (this.ballGlowRing.visible) {
      this.ballGlowRing.position.set(b.x, 0.008, 0);
      const pulse = 1 + Math.sin(this.t * 4.5) * 0.08;
      this.ballGlowRing.scale.set(pulse, pulse, 1);
    }

    // Fiery golden ember trail when rolling fast (uses pooled sparks!)
    if (state.mode === "replay" && !b.gut && !b.gone) {
      this.emberTimer += dt;
      if (this.emberTimer > 0.04) {
        this.emberTimer = 0;
        this.spawnSpark(
          b.x + (Math.random() - 0.5) * 0.1,
          0.05 + Math.random() * 0.09,
          -(b.z - 0.08),
          (Math.random() - 0.5) * 0.35,
          0.35 + Math.random() * 0.7,
          0.6 + Math.random() * 0.4,
          0.32,
          Math.random() < 0.5 ? 0 : 1,
        );
      }
    }

    // Update 10 real 3D bowling pins & contact shadows (zero allocations!)
    for (let i = 0; i < 10; i++) this.pinLookup[i] = undefined;
    for (let i = 0; i < state.pins.length; i++) {
      const p = state.pins[i];
      this.pinLookup[p.i] = p;
    }
    for (let i = 0; i < 10; i++) {
      const m = this.pinMeshes[i];
      const sh = this.pinShadows[i];
      const p = this.pinLookup[i];
      if (!p || (p.out && p.z > DECK_END + 0.5)) {
        m.visible = false;
        sh.visible = false;
        continue;
      }
      m.visible = true;
      sh.visible = true;
      const py = p.y ?? 0;
      m.position.set(p.x, py, -p.z);

      if (p.st === 0) {
        const wobAng =
          Math.sin(this.t * 14 + p.i * 2.1) * 0.12 * p.wob +
          Math.sin(this.t * 2 + p.i) * 0.008;
        m.rotation.set(wobAng * 0.4, p.yaw ?? 0, wobAng);
        sh.position.set(p.x, 0.004, -p.z);
        sh.scale.set(0.24, 0.24, 1);
      } else {
        this.tmpAxis.set(-p.fz, 0, -p.fx);
        if (this.tmpAxis.lengthSq() < 1e-4) this.tmpAxis.set(1, 0, 0);
        this.tmpAxis.normalize();
        this.tmpQuatTilt.setFromAxisAngle(this.tmpAxis, p.tilt);
        this.tmpQuatYaw.setFromAxisAngle(this.tmpUp, p.yaw ?? 0);
        m.quaternion.copy(this.tmpQuatTilt).multiply(this.tmpQuatYaw);
        m.position.y = py + Math.sin(p.tilt) * 0.075;
        const tK = Math.sin(p.tilt);
        sh.position.set(p.x + p.fx * tK * 0.22, 0.004, -(p.z + p.fz * tK * 0.22));
        sh.scale.set(0.24 + tK * 0.22, 0.24 + tK * 0.22, 1);
      }
    }

    // Update 3D aim path markers
    const showAim = state.mode === "aim" && state.canInteract;
    const pv = showAim ? previewFromDrag(state.drag) : null;
    for (let i = 0; i < this.aimMarkers.length; i++) {
      const marker = this.aimMarkers[i];
      marker.visible = showAim;
      if (!showAim) continue;
      const z = (i + 1) * 0.5;
      if (z > PIN_Z - 0.3) {
        marker.visible = false;
        continue;
      }
      const ang = pv ? pv.ang : 0;
      const spin = pv ? pv.spin : 0;
      const hookZ = Math.max(0, z - OIL_END_Z * 0.65);
      const curve = spin * 0.011 * hookZ * hookZ;
      const x = state.ball.x + Math.tan(ang) * z + curve;
      marker.position.set(x, 0.028, -z);
      const mat = marker.material as THREE.MeshBasicMaterial;
      if (pv) {
        mat.color.setHSL((118 - pv.pow * 118) / 360, 0.96, 0.56);
        mat.opacity = 0.95 - i * 0.015;
        marker.scale.setScalar(1.3);
      } else {
        mat.color.set("#ffea99");
        mat.opacity = 0.62 + 0.3 * Math.sin(this.t * 4.5 - i * 0.55);
        marker.scale.setScalar(1.0);
      }
    }

    // Update 3D pin sweeper bar
    if (state.mode === "sweep") {
      this.sweeperGroup.visible = true;
      const k = clamp(state.sweepProgress, 0, 1);
      const z = DECK_END + 0.65 - Math.sin(k * Math.PI) * 1.95;
      const drop = k > 0 && k < 1 ? 0.08 : 0.65;
      this.sweeperGroup.position.set(0, drop, -z);
    } else {
      this.sweeperGroup.visible = false;
    }

    // Update live overhead jumbo screen
    this.updateJumboScreen(state);

    // Update 3D spark particles
    this.updateSparks(dt);

    // Smooth camera tracking down the lane + strike slow-mo zoom (zero allocations!)
    this.targetPos.copy(this.baseCamPos);
    this.targetLook.copy(this.baseLook);
    if (state.mode === "replay") {
      const follow = clamp(b.z / PIN_Z, 0, 1);
      const zoomZ = state.slowMoActive ? -5.05 : -3.95;
      this.targetPos.set(
        b.x * 0.48,
        THREE.MathUtils.lerp(this.baseCamPos.y, state.slowMoActive ? 1.1 : 1.32, follow),
        THREE.MathUtils.lerp(this.baseCamPos.z, zoomZ, follow),
      );
      this.targetLook.set(b.x * 0.25, THREE.MathUtils.lerp(-1.55, 0.28, follow), -PIN_Z);
    } else if (state.mode === "sweep") {
      if (state.sweepProgress < 0.55) {
        this.targetPos.set(0, 1.35, -3.5);
        this.targetLook.set(0, 0.25, -PIN_Z);
      }
    }

    const lerpK = Math.min(1, dt * (state.mode === "replay" ? 3.8 : 2.6));
    this.curCamPos.lerp(this.targetPos, lerpK);
    this.curLook.lerp(this.targetLook, lerpK);

    const sh = this.shake * 0.065;
    this.camera.position.set(
      this.curCamPos.x + (Math.random() - 0.5) * sh,
      this.curCamPos.y + (Math.random() - 0.5) * sh,
      this.curCamPos.z,
    );
    this.camera.lookAt(this.curLook);

    this.renderer.render(this.scene, this.camera);
    this.drawHudOverlay(state, dt);
  }

  public dispose() {
    this.pmrem.dispose();
    this.renderer.dispose();
  }
}
