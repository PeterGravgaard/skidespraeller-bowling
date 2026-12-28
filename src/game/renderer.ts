import {
  BALL_R,
  DECK_END,
  GUT_HW,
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
  type SimEvent,
  type ThrowReplay,
} from "../../shared/types";

export const CAM0 = -3.4;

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
  aimX: number;
  canInteract: boolean;
  ball: BallSnap;
  pins: PinSnap[];
  drag: ActiveDrag | null;
  sweepProgress: number; // 0..1 when mode === "sweep"
  banner: BannerState | null;
  slowMoActive: boolean;
}

interface Particle {
  kind: "spark" | "dust" | "ember" | "foam";
  x: number;
  z: number;
  h: number;
  vx: number;
  vz: number;
  vh: number;
  r: number;
  life: number;
  t: number;
  color?: string;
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
}

const CONF_COL = ["#ff4f7a", "#ffd23f", "#4fc3ff", "#7cff6b", "#ff9a3f", "#c27bff", "#ffffff"];

function okImg(im: HTMLImageElement | null | undefined): im is HTMLImageElement {
  return !!im && im.complete && im.naturalWidth > 0;
}

function roundRect(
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

export function previewFromDrag(drag: ActiveDrag | null): { ang: number; pow: number; spin: number } | null {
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

export class BowlingRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private W = 390;
  private H = 844;
  private DPR = 1;
  private Wc = 390;
  private CX = 195;
  private HY = 280;
  private S = 1000;
  private CAMH = 1.6;
  private cam = CAM0;
  private t = 0;
  private shake = 0;
  private lean = 0;
  private emberTimer = 0;

  private particles: Particle[] = [];
  private confetti: Confetti[] = [];

  private bgImg: HTMLImageElement;
  private ballImg: HTMLImageElement;
  private boImg: HTMLImageElement;
  private vanessaImg: HTMLImageElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D context unavailable");
    this.ctx = ctx;

    this.bgImg = this.loadImg(`${import.meta.env.BASE_URL}assets/bg.jpg`);
    this.ballImg = this.loadImg(`${import.meta.env.BASE_URL}assets/kugle.png`);
    this.boImg = this.loadImg(`${import.meta.env.BASE_URL}assets/bo.jpg`);
    this.vanessaImg = this.loadImg(`${import.meta.env.BASE_URL}assets/vanessa.jpg`);
    this.resize(window.innerWidth, window.innerHeight);
  }

  private loadImg(src: string): HTMLImageElement {
    const img = new Image();
    img.src = src;
    return img;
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
    this.DPR = Math.min(window.devicePixelRatio || 1, 2);
    this.W = w;
    this.H = h;
    this.canvas.width = Math.round(w * this.DPR);
    this.canvas.height = Math.round(h * this.DPR);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;

    // Scale nicely for both narrow iPhone portrait and wide iPad landscape
    const isWide = w > h * 0.95;
    this.Wc = isWide ? Math.min(w * 0.72, h * 0.76) : Math.min(w, h * 0.62);
    this.CX = w / 2;

    if (okImg(this.bgImg)) {
      const sc = Math.max(w / this.bgImg.naturalWidth, h / this.bgImg.naturalHeight);
      const bh = this.bgImg.naturalHeight * sc;
      const by = (h - bh) / 2;
      this.HY = clamp(by + bh * 0.405, h * 0.22, h * 0.43);
    } else {
      this.HY = h * 0.33;
    }

    this.S = 2.65 * this.Wc;
    this.CAMH = ((h * 0.855 - this.HY) * -CAM0) / this.S;
  }

  public laneXFromScreen(sx: number): number {
    const s = this.S / (0 - CAM0);
    return (sx - this.CX) / s;
  }

  public isInPositionZone(sy: number): boolean {
    return sy > this.H * 0.74;
  }

  public triggerThrowLean() {
    this.lean = 1;
  }

  public addShake(amount: number) {
    this.shake = Math.min(1, Math.max(this.shake, amount));
  }

  public spawnImpact(x: number, z: number, power = 0.7) {
    const count = Math.round(5 + power * 9);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 0.35 + Math.random() * 1.4 * power;
      this.particles.push({
        kind: i % 3 === 0 ? "spark" : "dust",
        x,
        z,
        h: 0.08 + Math.random() * 0.3,
        vx: Math.cos(a) * sp,
        vz: Math.sin(a) * sp * 0.7,
        vh: 0.5 + Math.random() * 1.5,
        r: i % 3 === 0 ? 0.02 + Math.random() * 0.025 : 0.035 + Math.random() * 0.045,
        life: 0.45 + Math.random() * 0.45,
        t: 0,
      });
    }
  }

  public spawnStrikeBurst(x = 0, z = PIN_Z + 0.35) {
    for (let i = 0; i < 65; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 0.4 + Math.random() * 2.0;
      this.particles.push({
        kind: i % 2 === 0 ? "spark" : "foam",
        x: x + (Math.random() - 0.5) * 0.55,
        z: z + (Math.random() - 0.5) * 0.55,
        h: Math.random() * 0.45,
        vx: Math.cos(a) * sp,
        vz: Math.sin(a) * sp * 0.65,
        vh: 0.6 + Math.random() * 1.9,
        r: i % 2 === 0 ? 0.025 + Math.random() * 0.03 : 0.04 + Math.random() * 0.055,
        life: 0.8 + Math.random() * 0.8,
        t: 0,
      });
    }
    this.spawnConfetti(140, false);
  }

  public spawnConfetti(count: number, rain: boolean) {
    for (let i = 0; i < count; i++) {
      this.confetti.push({
        x: rain ? Math.random() * this.W : this.W / 2 + (Math.random() - 0.5) * 90,
        y: rain ? -20 - Math.random() * this.H * 0.5 : this.H * 0.38,
        vx: rain ? (Math.random() - 0.5) * 60 : (Math.random() - 0.5) * 680,
        vy: rain ? 80 + Math.random() * 85 : -220 - Math.random() * 480,
        r: Math.random() * 6,
        vr: (Math.random() - 0.5) * 12,
        w: 6 + Math.random() * 6,
        h: 4 + Math.random() * 5,
        c: CONF_COL[(Math.random() * CONF_COL.length) | 0],
        life: 2.8 + Math.random() * 2.0,
      });
    }
  }

  public resetCamera() {
    this.cam = CAM0;
  }

  private proj(x: number, z: number, h = 0) {
    const D = Math.max(0.25, z - this.cam);
    const s = this.S / D;
    return { x: this.CX + x * s, y: this.HY + (this.CAMH - h) * s, s, D };
  }

  private quad(
    c: CanvasRenderingContext2D,
    x1: number,
    z1: number,
    x2: number,
    z2: number,
    fill: string | CanvasGradient,
  ) {
    const a = this.proj(x1, z1);
    const b = this.proj(x2, z1);
    const cc = this.proj(x2, z2);
    const d = this.proj(x1, z2);
    c.beginPath();
    c.moveTo(a.x, a.y);
    c.lineTo(b.x, b.y);
    c.lineTo(cc.x, cc.y);
    c.lineTo(d.x, d.y);
    c.closePath();
    c.fillStyle = fill;
    c.fill();
  }

  private drawBG(c: CanvasRenderingContext2D) {
    c.fillStyle = "#140a06";
    c.fillRect(0, 0, this.W, this.H);

    if (okImg(this.bgImg)) {
      const sc = Math.max(this.W / this.bgImg.naturalWidth, this.H / this.bgImg.naturalHeight);
      const bw = this.bgImg.naturalWidth * sc;
      const bh = this.bgImg.naturalHeight * sc;
      const bx = (this.W - bw) / 2;
      const by = (this.H - bh) / 2;
      const z = 1 + (this.cam - CAM0) * 0.032;
      c.drawImage(
        this.bgImg,
        this.CX + (bx - this.CX) * z,
        this.HY + (by - this.HY) * z,
        bw * z,
        bh * z,
      );
    }

    // Subtle atmospheric vignette + warm pub neon glow
    const vig = c.createRadialGradient(
      this.CX,
      this.HY,
      this.Wc * 0.16,
      this.CX,
      this.H * 0.56,
      Math.max(this.W, this.H) * 0.85,
    );
    vig.addColorStop(0, "rgba(255,190,100,0.06)");
    vig.addColorStop(0.55, "rgba(18,8,2,0.16)");
    vig.addColorStop(1, "rgba(8,3,0,0.62)");
    c.fillStyle = vig;
    c.fillRect(0, 0, this.W, this.H);
  }

  private drawLane(c: CanvasRenderingContext2D, state: RenderInputState) {
    const zn = Math.max(this.cam + 0.35, -3);
    const zf = DECK_END;

    // Dark pin pit behind deck
    this.quad(c, -GUT_HW - 0.14, DECK_END, GUT_HW + 0.14, DECK_END + 1.4, "#120703");

    // Gutter outer curbs & recessed channels
    this.quad(c, -GUT_HW - 0.08, zn, -LANE_HW, zf, "rgba(38,20,10,0.88)");
    this.quad(c, LANE_HW, zn, GUT_HW + 0.08, zf, "rgba(38,20,10,0.88)");
    this.quad(c, -GUT_HW + 0.015, zn, -LANE_HW - 0.018, zf, "rgba(14,7,3,0.92)");
    this.quad(c, LANE_HW + 0.018, zn, GUT_HW - 0.015, zf, "rgba(14,7,3,0.92)");

    // Translucent polished maple lane boards (lets pub wood texture peek through!)
    const nb = 13;
    const bw = (LANE_HW * 2) / nb;
    for (let i = 0; i < nb; i++) {
      const shade = 38 + ((i * 29) % 10);
      const alpha = 0.56 + (i % 2) * 0.06;
      this.quad(
        c,
        -LANE_HW + i * bw,
        zn,
        -LANE_HW + (i + 1) * bw,
        zf,
        `hsla(31,64%,${shade}%,${alpha})`,
      );
    }

    // Subtle oil reflection & neon color wash (pink left, amber right matching bg.jpg!)
    const gA = this.proj(0, zn);
    const gB = this.proj(0, zf);
    const sheen = c.createLinearGradient(0, gA.y, 0, gB.y);
    sheen.addColorStop(0, "rgba(255,220,160,0.02)");
    sheen.addColorStop(0.55, "rgba(255,215,155,0.12)");
    sheen.addColorStop(1, "rgba(255,205,135,0.28)");
    this.quad(c, -LANE_HW * 0.85, zn, LANE_HW * 0.85, zf, sheen);

    // Pink heart neon reflection on left side
    const leftNeon = c.createLinearGradient(this.proj(-LANE_HW, 6).x, 0, this.proj(0, 6).x, 0);
    leftNeon.addColorStop(0, "rgba(255,63,160,0.16)");
    leftNeon.addColorStop(1, "rgba(255,63,160,0)");
    this.quad(c, -LANE_HW, 2.5, 0, zf, leftNeon);

    // Amber beer neon reflection on right side
    const rightNeon = c.createLinearGradient(this.proj(0, 6).x, 0, this.proj(LANE_HW, 6).x, 0);
    rightNeon.addColorStop(0, "rgba(255,182,39,0)");
    rightNeon.addColorStop(1, "rgba(255,182,39,0.2)");
    this.quad(c, 0, 2.5, LANE_HW, zf, rightNeon);

    // Dry backend line hint (where curve hook kicks in!)
    this.quad(c, -LANE_HW, OIL_END_Z - 0.03, LANE_HW, OIL_END_Z + 0.03, "rgba(255,240,200,0.14)");

    // Warm pin deck spotlight glow
    const deckGlow = this.proj(0, PIN_Z + 0.25);
    const sg = c.createRadialGradient(
      deckGlow.x,
      deckGlow.y,
      deckGlow.s * 0.05,
      deckGlow.x,
      deckGlow.y,
      deckGlow.s * 0.9,
    );
    sg.addColorStop(0, "rgba(255,228,170,0.42)");
    sg.addColorStop(0.55, "rgba(255,190,95,0.16)");
    sg.addColorStop(1, "rgba(255,170,60,0)");
    c.fillStyle = sg;
    c.beginPath();
    c.ellipse(deckGlow.x, deckGlow.y, deckGlow.s * 0.95, deckGlow.s * 0.45, 0, 0, Math.PI * 2);
    c.fill();

    // Overhead spotlight cone from ceiling onto pin deck
    c.save();
    const coneGrad = c.createLinearGradient(deckGlow.x, this.HY - this.H * 0.28, deckGlow.x, deckGlow.y);
    coneGrad.addColorStop(0, "rgba(255,225,160,0)");
    coneGrad.addColorStop(0.5, "rgba(255,225,160,0.08)");
    coneGrad.addColorStop(1, "rgba(255,225,160,0.16)");
    c.fillStyle = coneGrad;
    c.beginPath();
    c.moveTo(deckGlow.x - deckGlow.s * 0.22, this.HY - this.H * 0.3);
    c.lineTo(deckGlow.x + deckGlow.s * 0.22, this.HY - this.H * 0.3);
    c.lineTo(deckGlow.x + deckGlow.s * 0.72, deckGlow.y + 8);
    c.lineTo(deckGlow.x - deckGlow.s * 0.72, deckGlow.y + 8);
    c.closePath();
    c.fill();
    c.restore();

    // Crisp gold-pink target arrows
    for (let i = -3; i <= 3; i++) {
      const x = i * bw * 2;
      const z = 4.6 + Math.abs(i) * 0.34;
      const a = this.proj(x, z + 0.3);
      const b = this.proj(x - bw * 0.36, z);
      const cc = this.proj(x + bw * 0.36, z);
      c.beginPath();
      c.moveTo(a.x, a.y);
      c.lineTo(b.x, b.y);
      c.lineTo(cc.x, cc.y);
      c.closePath();
      c.fillStyle = i === 0 ? "#ffb627" : "rgba(255,63,160,0.85)";
      c.fill();
    }

    // Glowing foul line
    if (zn < 0.05) {
      c.save();
      c.shadowColor = "#ff3f5a";
      c.shadowBlur = 10;
      this.quad(c, -LANE_HW, -0.024, LANE_HW, 0.024, "#ff3c46");
      c.restore();
    }

    // Pin spot dots
    c.fillStyle = "rgba(90,38,8,0.55)";
    for (const s of PIN_SPOTS) {
      const p = this.proj(s.x, s.z);
      c.beginPath();
      c.ellipse(p.x, p.y, p.s * 0.028, p.s * 0.011, 0, 0, Math.PI * 2);
      c.fill();
    }

    // Crisp lane edge borders with slight sheen
    c.lineWidth = 2;
    for (const x of [-LANE_HW, LANE_HW]) {
      const a = this.proj(x, zn);
      const b = this.proj(x, zf);
      c.strokeStyle = x < 0 ? "rgba(255,140,190,0.45)" : "rgba(255,200,100,0.45)";
      c.beginPath();
      c.moveTo(a.x, a.y);
      c.lineTo(b.x, b.y);
      c.stroke();
    }

    // Active player subtle approach indicator bar
    if (state.mode === "aim" && state.canInteract) {
      const p = this.proj(state.aimX, -0.18);
      c.fillStyle = state.activePlayerColor;
      c.globalAlpha = 0.65;
      roundRect(c, p.x - 16, p.y - 3, 32, 6, 3);
      c.fill();
      c.globalAlpha = 1;
    }
  }

  private drawShadow(c: CanvasRenderingContext2D, x: number, z: number, r: number, alpha = 0.34) {
    const p = this.proj(x, z);
    c.fillStyle = `rgba(22,8,2,${alpha})`;
    c.beginPath();
    c.ellipse(p.x, p.y, r * p.s, r * p.s * 0.32, 0, 0, Math.PI * 2);
    c.fill();
  }

  private pinPath(c: CanvasRenderingContext2D, ph: number) {
    const w = ph * 0.36;
    c.beginPath();
    c.moveTo(0, -ph);
    c.bezierCurveTo(w * 0.2, -ph, w * 0.3, -ph * 0.95, w * 0.3, -ph * 0.885);
    c.bezierCurveTo(w * 0.3, -ph * 0.82, w * 0.2, -ph * 0.77, w * 0.19, -ph * 0.7);
    c.bezierCurveTo(w * 0.18, -ph * 0.63, w * 0.3, -ph * 0.56, w * 0.4, -ph * 0.46);
    c.bezierCurveTo(w * 0.5, -ph * 0.36, w * 0.5, -ph * 0.2, w * 0.44, -ph * 0.08);
    c.bezierCurveTo(w * 0.41, -ph * 0.02, w * 0.34, 0, w * 0.26, 0);
    c.lineTo(-w * 0.26, 0);
    c.bezierCurveTo(-w * 0.34, 0, -w * 0.41, -ph * 0.02, -w * 0.44, -ph * 0.08);
    c.bezierCurveTo(-w * 0.5, -ph * 0.2, -w * 0.5, -ph * 0.36, -w * 0.4, -ph * 0.46);
    c.bezierCurveTo(-w * 0.3, -ph * 0.56, -w * 0.18, -ph * 0.63, -w * 0.19, -ph * 0.7);
    c.bezierCurveTo(-w * 0.2, -ph * 0.77, -w * 0.3, -ph * 0.82, -w * 0.3, -ph * 0.885);
    c.bezierCurveTo(-w * 0.3, -ph * 0.95, -w * 0.2, -ph, 0, -ph);
    c.closePath();
  }

  private drawPinShape(c: CanvasRenderingContext2D, ph: number) {
    const w = ph * 0.36;
    const g = c.createLinearGradient(-w * 0.5, 0, w * 0.5, 0);
    g.addColorStop(0, "#b0a698");
    g.addColorStop(0.18, "#f7f3eb");
    g.addColorStop(0.38, "#ffffff");
    g.addColorStop(0.62, "#f8f2e6");
    g.addColorStop(0.84, "#d9c8b4");
    g.addColorStop(1, "#9a8a78");
    this.pinPath(c, ph);
    c.fillStyle = g;
    c.fill();

    c.save();
    this.pinPath(c, ph);
    c.clip();
    // Dual red neck stripes with cylindrical shading
    c.fillStyle = "#d81b2a";
    c.fillRect(-w, -ph * 0.765, w * 2, ph * 0.047);
    c.fillRect(-w, -ph * 0.692, w * 2, ph * 0.047);
    const sg = c.createLinearGradient(-w * 0.5, 0, w * 0.5, 0);
    sg.addColorStop(0, "rgba(60,0,0,0.5)");
    sg.addColorStop(0.35, "rgba(255,140,140,0.28)");
    sg.addColorStop(0.6, "rgba(0,0,0,0)");
    sg.addColorStop(1, "rgba(60,0,0,0.48)");
    c.fillStyle = sg;
    c.fillRect(-w, -ph * 0.765, w * 2, ph * 0.047);
    c.fillRect(-w, -ph * 0.692, w * 2, ph * 0.047);

    // Specular spotlight highlights
    c.fillStyle = "rgba(255,255,255,0.9)";
    c.beginPath();
    c.ellipse(-w * 0.16, -ph * 0.31, w * 0.095, ph * 0.13, 0.1, 0, Math.PI * 2);
    c.fill();
    c.beginPath();
    c.ellipse(-w * 0.08, -ph * 0.9, w * 0.07, ph * 0.035, -0.3, 0, Math.PI * 2);
    c.fill();

    // Warm rim bounce light on right side
    c.fillStyle = "rgba(255,195,95,0.22)";
    c.fillRect(w * 0.2, -ph, w * 0.35, ph);

    // Dark base ring
    c.fillStyle = "rgba(65,45,26,0.4)";
    c.fillRect(-w, -ph * 0.025, w * 2, ph * 0.03);
    c.restore();

    this.pinPath(c, ph);
    c.strokeStyle = "rgba(55,36,20,0.5)";
    c.lineWidth = Math.max(0.8, ph * 0.017);
    c.stroke();
  }

  private drawPin(c: CanvasRenderingContext2D, p: PinSnap) {
    if (p.out && p.z > DECK_END + 0.55) return;
    const b = this.proj(p.x, p.z);
    const ph = PIN_H * b.s;
    const tiltK = Math.sin(p.tilt);
    this.drawShadow(
      c,
      p.x + p.fx * tiltK * 0.26,
      p.z + p.fz * tiltK * 0.26,
      0.115 + tiltK * 0.09,
      0.32,
    );
    c.save();
    c.translate(b.x, b.y);
    let rot = 0;
    let sy = 1;
    if (p.st === 0) {
      rot =
        Math.sin(this.t * 14 + p.i * 2.1) * 0.14 * p.wob +
        Math.sin(this.t * 2 + p.i) * 0.012;
      sy = 1 + Math.sin(this.t * 2.8 + p.i * 1.7) * 0.01;
    } else {
      const side = p.fx;
      const fwd = p.fz;
      rot =
        p.tilt *
        (Math.abs(side) > 0.2 ? Math.sign(side) * (0.4 + 0.6 * Math.abs(side)) : side * 2);
      sy = 1 - Math.abs(fwd) * (1 - Math.cos(p.tilt)) * 0.72;
      if (fwd < 0) sy = Math.max(0.25, sy);
    }
    c.rotate(rot);
    c.scale(1, sy);
    this.drawPinShape(c, ph);
    c.restore();
  }

  private drawBall(c: CanvasRenderingContext2D, state: RenderInputState, dt: number) {
    const b = state.ball;
    if (b.gone && b.z > DECK_END) return;
    const h = b.gut ? -0.058 : 0;
    const p = this.proj(b.x, b.z, h + BALL_R);
    const r = BALL_R * p.s * 1.28;

    // Fiery golden ember trail when rolling fast
    if (state.mode === "replay" && !b.gut && !b.gone) {
      this.emberTimer += dt;
      if (this.emberTimer > 0.025) {
        this.emberTimer = 0;
        this.particles.push({
          kind: "ember",
          x: b.x + (Math.random() - 0.5) * 0.09,
          z: b.z - 0.06,
          h: 0.04 + Math.random() * 0.08,
          vx: (Math.random() - 0.5) * 0.3,
          vz: -0.6 - Math.random() * 0.4,
          vh: 0.25 + Math.random() * 0.5,
          r: 0.024 + Math.random() * 0.026,
          life: 0.38,
          t: 0,
          color: Math.random() < 0.5 ? "#ffb627" : state.activePlayerColor,
        });
      }
    }

    if (!b.gut) {
      this.drawShadow(c, b.x, b.z + 0.02, BALL_R * 1.25, 0.42);
    }

    // Colored player rim aura underneath the flaming ball
    c.save();
    const aura = c.createRadialGradient(p.x, p.y, r * 0.65, p.x, p.y, r * 1.32);
    aura.addColorStop(0, state.activePlayerColor + "70");
    aura.addColorStop(1, "rgba(0,0,0,0)");
    c.fillStyle = aura;
    c.beginPath();
    c.arc(p.x, p.y, r * 1.32, 0, Math.PI * 2);
    c.fill();
    c.restore();

    // Draw the full flaming bowling ball (kugle.png) unobstructed!
    c.save();
    c.translate(p.x, p.y);
    c.rotate(-b.rot * 0.92 + b.x * 1.4);
    if (okImg(this.ballImg)) {
      c.drawImage(this.ballImg, -r, -r, r * 2, r * 2);
    } else {
      c.fillStyle = "#1a1a1a";
      c.beginPath();
      c.arc(0, 0, r, 0, Math.PI * 2);
      c.fill();
    }
    c.restore();

    // Glossy overhead rim highlight
    c.save();
    c.beginPath();
    c.arc(p.x, p.y, r * 0.95, 0, Math.PI * 2);
    c.clip();
    const shine = c.createRadialGradient(
      p.x - r * 0.32,
      p.y - r * 0.34,
      r * 0.05,
      p.x - r * 0.25,
      p.y - r * 0.25,
      r * 0.6,
    );
    shine.addColorStop(0, "rgba(255,255,255,0.34)");
    shine.addColorStop(1, "rgba(255,255,255,0)");
    c.fillStyle = shine;
    c.fillRect(p.x - r, p.y - r, r * 2, r * 2);
    c.restore();
  }

  private drawBowlerBadge(c: CanvasRenderingContext2D, state: RenderInputState) {
    const lunge = Math.sin(Math.min(1, (1 - this.lean) * 2.2) * Math.PI) * (this.lean > 0 ? 1 : 0);
    const bx = (state.mode === "aim" ? state.ball.x : state.aimX) + 0.34;
    const bz = -0.52 + lunge * 0.14;
    const p = this.proj(bx, bz);
    if (p.D < 0.6) return;

    const size = Math.min(0.56 * p.s, Math.min(this.H * 0.13, 108));
    this.drawShadow(c, bx, bz, 0.24, 0.3);

    const avatar = state.activePlayerAvatar;
    const meta = AVATAR_META[avatar];
    const faceImg =
      avatar === "bo" ? this.boImg : avatar === "vanessa" ? this.vanessaImg : null;

    c.save();
    c.translate(p.x, p.y - size * 0.5);
    c.rotate(-0.06 * lunge + Math.sin(this.t * 2.5) * 0.02);
    c.beginPath();
    c.arc(0, 0, size * 0.5, 0, Math.PI * 2);
    c.fillStyle = "#261308";
    c.fill();
    c.clip();

    if (okImg(faceImg)) {
      c.drawImage(faceImg, -size * 0.5, -size * 0.5, size, size);
    } else {
      c.font = `${Math.round(size * 0.56)}px system-ui, sans-serif`;
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText(meta.emoji || "🎳", 0, 2);
    }
    c.restore();

    c.strokeStyle = state.activePlayerColor;
    c.lineWidth = Math.max(3, size * 0.065);
    c.beginPath();
    c.arc(p.x, p.y - size * 0.5, size * 0.5, 0, Math.PI * 2);
    c.stroke();

    const label = state.activePlayerName + (state.activeIsAi ? " (AI)" : "");
    c.font = `900 ${Math.max(10, Math.round(size * 0.22))}px system-ui, sans-serif`;
    c.textAlign = "center";
    c.textBaseline = "middle";
    const tw = c.measureText(label).width + 14;
    const pillH = Math.max(18, size * 0.26);
    c.fillStyle = state.activePlayerColor;
    roundRect(c, p.x - tw / 2, p.y - size * 0.04, tw, pillH, pillH / 2);
    c.fill();
    c.fillStyle = "#fff";
    c.fillText(label, p.x, p.y - size * 0.04 + pillH / 2 + 0.5);
  }

  private drawAim(c: CanvasRenderingContext2D, state: RenderInputState) {
    if (state.mode !== "aim" || !state.canInteract) return;
    const pv = previewFromDrag(state.drag);
    const startX = state.ball.x;
    const ang = pv ? pv.ang : 0;
    const spin = pv ? pv.spin : 0;
    const pow = pv ? pv.pow : 0;

    c.save();
    for (let i = 1; i < 23; i++) {
      const z = i * 0.54;
      if (z > PIN_Z - 0.25) break;
      // Curve preview matching two-zone backend hook
      const hookZ = Math.max(0, z - OIL_END_Z * 0.65);
      const curve = spin * 0.011 * hookZ * hookZ;
      const x = startX + Math.tan(ang) * z + curve;
      const p = this.proj(x, z);
      const a = pv ? 0.9 - i * 0.02 : 0.34 + 0.25 * Math.sin(this.t * 4.5 - i * 0.55);
      c.fillStyle = pv
        ? `hsla(${118 - pow * 118},92%,58%,${Math.max(0.2, a)})`
        : `rgba(255,235,195,${a})`;
      c.beginPath();
      c.arc(p.x, p.y, Math.max(2.2, p.s * (pv ? 0.032 : 0.026)), 0, Math.PI * 2);
      c.fill();
    }

    // Vertical power meter when pulling back/up to throw
    if (pv) {
      const x = Math.min(this.W - 26, this.CX + this.Wc / 2 - 22);
      const y0 = this.H * 0.74;
      const hh = Math.min(220, this.H * 0.26);
      c.fillStyle = "rgba(28,12,4,0.82)";
      c.strokeStyle = "rgba(255,182,39,0.7)";
      c.lineWidth = 2;
      roundRect(c, x - 11, y0 - hh, 22, hh, 11);
      c.fill();
      c.stroke();

      const fillH = Math.max(6, (hh - 8) * pow);
      const gg = c.createLinearGradient(0, y0, 0, y0 - hh);
      gg.addColorStop(0, "#66ff7a");
      gg.addColorStop(0.55, "#ffd23f");
      gg.addColorStop(1, "#ff4040");
      c.fillStyle = gg;
      roundRect(c, x - 7, y0 - 4 - fillH, 14, fillH, 7);
      c.fill();
    }
    c.restore();
  }

  private drawSweeper(c: CanvasRenderingContext2D, state: RenderInputState) {
    if (state.mode !== "sweep") return;
    const k = clamp(state.sweepProgress, 0, 1);
    const z = DECK_END + 0.85 - Math.sin(k * Math.PI) * 1.75;
    const l = this.proj(-LANE_HW - 0.05, z, 0.14);
    const r = this.proj(LANE_HW + 0.05, z, 0.14);
    const th = Math.max(7, 0.15 * l.s);
    const g = c.createLinearGradient(0, l.y - th, 0, l.y + th);
    g.addColorStop(0, "#e2e6ec");
    g.addColorStop(0.5, "#8a929b");
    g.addColorStop(1, "#353b42");
    c.fillStyle = g;
    roundRect(c, l.x, l.y - th / 2, r.x - l.x, th, th / 2);
    c.fill();
  }

  private drawParticles(c: CanvasRenderingContext2D, dt: number) {
    this.particles = this.particles.filter((q) => (q.t += dt) < q.life);
    for (const q of this.particles) {
      q.x += q.vx * dt;
      q.z += q.vz * dt;
      q.h = Math.max(0, q.h + q.vh * dt);
      q.vh -= 0.75 * dt;
      q.vx *= 0.975;
      q.vz *= 0.975;
      const p = this.proj(q.x, q.z, q.h);
      const k = q.t / q.life;
      if (q.kind === "spark") {
        c.fillStyle = `rgba(255,212,92,${0.95 * (1 - k)})`;
      } else if (q.kind === "ember") {
        c.globalAlpha = 0.85 * (1 - k);
        c.fillStyle = q.color || "#ffb627";
      } else if (q.kind === "foam") {
        c.fillStyle = `rgba(255,248,225,${0.8 * (1 - k)})`;
      } else {
        c.fillStyle = `rgba(230,205,175,${0.7 * (1 - k)})`;
      }
      const r = q.r * p.s * (q.kind === "dust" || q.kind === "foam" ? 1 + k * 1.4 : 1 - k * 0.4);
      c.beginPath();
      c.arc(p.x, p.y, Math.max(1, r), 0, Math.PI * 2);
      c.fill();
      c.globalAlpha = 1;
    }
  }

  private drawConfetti(c: CanvasRenderingContext2D, dt: number) {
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
      c.scale(1, Math.cos(q.r * 1.3));
      c.fillStyle = q.c;
      c.fillRect(-q.w / 2, -q.h / 2, q.w, q.h);
      c.restore();
    }
  }

  private drawBanner(c: CanvasRenderingContext2D, b: BannerState | null) {
    if (!b) return;
    const k = Math.min(1, b.t / 0.34);
    const e = 1 + 2.2 * Math.pow(k - 1, 3) + 1.2 * Math.pow(k - 1, 2);
    const fadeStart = b.duration - 0.3;
    const fade = b.t > fadeStart ? Math.max(0, (b.duration - b.t) / 0.3) : 1;

    c.save();
    c.globalAlpha = fade;
    c.translate(this.W / 2, this.H * 0.37);
    c.scale(Math.max(0.05, e), Math.max(0.05, e));
    c.rotate(-0.035 * (1 - k));
    c.textAlign = "center";
    c.textBaseline = "middle";

    let fs = Math.min(62, this.Wc * 0.155);
    c.font = `900 ${fs}px system-ui, sans-serif`;
    const wd = c.measureText(b.title).width;
    if (wd > this.Wc * 0.92) fs *= (this.Wc * 0.92) / wd;
    c.font = `900 ${fs}px system-ui, sans-serif`;

    c.lineWidth = 5;
    c.strokeStyle = "#3a0a00";
    c.shadowColor = "rgba(0,0,0,0.55)";
    c.shadowBlur = 16;
    c.strokeText(b.title, 0, 3);
    c.shadowBlur = 0;
    c.fillStyle = "#c8102e";
    c.fillText(b.title, 0, 4);
    c.fillStyle = "#ffffff";
    c.fillText(b.title, 0, 0);

    if (b.subtitle) {
      c.font = `800 ${Math.round(fs * 0.4)}px system-ui, sans-serif`;
      c.lineWidth = 3.5;
      c.strokeStyle = "#3a0a00";
      c.strokeText(b.subtitle, 0, fs * 0.85);
      c.fillStyle = "#fff3dc";
      c.fillText(b.subtitle, 0, fs * 0.85);
    }
    c.restore();
  }

  public render(state: RenderInputState, dt: number) {
    this.t += dt;
    this.lean = Math.max(0, this.lean - dt * 1.6);
    this.shake = Math.max(0, this.shake - dt * 1.8);

    // Smooth camera tracking with extra dramatic zoom on strike slow-mo
    let targetCam = CAM0;
    if (state.mode === "replay") {
      targetCam = clamp(state.ball.z - 3.4, CAM0, state.slowMoActive ? PIN_Z - 4.7 : PIN_Z - 6.0);
    } else if (state.mode === "sweep") {
      targetCam = state.sweepProgress > 0.5 ? CAM0 : PIN_Z - 6.0;
    }
    this.cam += (targetCam - this.cam) * Math.min(1, dt * (targetCam < this.cam ? 3.2 : 2.8));

    const c = this.ctx;
    c.setTransform(this.DPR, 0, 0, this.DPR, 0, 0);
    const sh = this.shake * 11;
    if (sh > 0.1) {
      c.translate((Math.random() - 0.5) * sh, (Math.random() - 0.5) * sh);
    }

    this.drawBG(c);
    this.drawLane(c, state);

    // Depth-sorted entities: pins, ball, bowler badge
    const objs: { z: number; fn: () => void }[] = state.pins.map((p) => ({
      z: p.z,
      fn: () => this.drawPin(c, p),
    }));
    if (state.mode !== "menu") {
      objs.push({ z: state.ball.z - 0.05, fn: () => this.drawBall(c, state, dt) });
      objs.push({ z: -0.5, fn: () => this.drawBowlerBadge(c, state) });
    }
    objs.sort((a, b) => b.z - a.z).forEach((o) => o.fn());

    this.drawAim(c, state);
    this.drawParticles(c, dt);
    this.drawSweeper(c, state);
    this.drawConfetti(c, dt);
    this.drawBanner(c, state.banner);

    // Subtle golden pulse frame during slow-mo strike
    if (state.slowMoActive) {
      c.save();
      const grad = c.createRadialGradient(
        this.W / 2,
        this.H / 2,
        Math.min(this.W, this.H) * 0.25,
        this.W / 2,
        this.H / 2,
        Math.max(this.W, this.H) * 0.72,
      );
      grad.addColorStop(0, "rgba(255,200,80,0)");
      grad.addColorStop(1, "rgba(255,160,30,0.22)");
      c.fillStyle = grad;
      c.fillRect(0, 0, this.W, this.H);
      c.restore();
    }
  }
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
    return {
      i: p0.i,
      x: p0.x + (p1.x - p0.x) * frac,
      z: p0.z + (p1.z - p0.z) * frac,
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

export type ReplayEventHandler = (ev: SimEvent) => void;
