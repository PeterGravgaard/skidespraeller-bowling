type ClipName =
  | "voice_bo"
  | "voice_vanessa"
  | "hit"
  | "bell"
  | "wah_wah"
  | "cheer"
  | "haha"
  | "rimshot"
  | "fart"
  | "squeak"
  | "moo"
  | "duck"
  | "du_er_god"
  | "haha_rende"
  | "kaempe_strike"
  | "flot_spare"
  | "taet_paa";

const CLIP_URLS: Record<ClipName, string> = {
  voice_bo: `${import.meta.env.BASE_URL}assets/skidespraeller.mp3`,
  voice_vanessa: `${import.meta.env.BASE_URL}assets/skidespraeller_vanessa.mp3`,
  hit: `${import.meta.env.BASE_URL}assets/kegle_hit.mp3`,
  bell: `${import.meta.env.BASE_URL}assets/koklokke.mp3`,
  wah_wah: `${import.meta.env.BASE_URL}assets/wah_wah.mp3`,
  cheer: `${import.meta.env.BASE_URL}assets/cheer.mp3`,
  haha: `${import.meta.env.BASE_URL}assets/haha.mp3`,
  rimshot: `${import.meta.env.BASE_URL}assets/rimshot.mp3`,
  fart: `${import.meta.env.BASE_URL}assets/fart.mp3`,
  squeak: `${import.meta.env.BASE_URL}assets/squeak.mp3`,
  moo: `${import.meta.env.BASE_URL}assets/moo.mp3`,
  duck: `${import.meta.env.BASE_URL}assets/duck.mp3`,
  du_er_god: `${import.meta.env.BASE_URL}assets/du_er_god.mp3`,
  haha_rende: `${import.meta.env.BASE_URL}assets/haha_rende.mp3`,
  kaempe_strike: `${import.meta.env.BASE_URL}assets/kaempe_strike.mp3`,
  flot_spare: `${import.meta.env.BASE_URL}assets/flot_spare.mp3`,
  taet_paa: `${import.meta.env.BASE_URL}assets/taet_paa.mp3`,
};

const ALL_CLIPS: ClipName[] = Object.keys(CLIP_URLS) as ClipName[];
const BG_URL = `${import.meta.env.BASE_URL}assets/bgm.mp3`;
const BG_VOL = 0.24;
const PREF_KEY = "skidespraeller_audio_v4";

interface AudioPrefs {
  sfxOn: boolean;
  musicOn: boolean;
}

function loadPrefs(): AudioPrefs {
  try {
    const raw = localStorage.getItem(PREF_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AudioPrefs>;
      return {
        sfxOn: parsed.sfxOn !== false,
        musicOn: parsed.musicOn !== false,
      };
    }
  } catch {
    // ignore storage errors
  }
  return { sfxOn: true, musicOn: true };
}

function savePrefs(prefs: AudioPrefs) {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

function clamp(v: number, a: number, b: number): number {
  return Math.max(a, Math.min(b, v));
}

function quiet(p: Promise<void> | undefined) {
  try {
    if (p && typeof p.catch === "function") p.catch(() => {});
  } catch {
    // ignore
  }
}

const mf = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

class SoundEngine {
  private ac: AudioContext | null = null;
  private master: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private rumbleNode: { s: AudioBufferSourceNode; g: GainNode; fl: BiquadFilterNode } | null = null;

  // Decoded Web Audio buffers for zero-stutter, low-latency playback
  private buffers: Partial<Record<ClipName, AudioBuffer>> = {};
  private bufferLoading: Partial<Record<ClipName, boolean>> = {};
  private pendingVoice: ClipName | null = null;
  private pendingVoiceAt = 0;

  // HTML5 <audio> fallback pool (used only for iOS voice unlock while buffer decodes)
  private clipPool: Partial<Record<ClipName, HTMLAudioElement[]>> = {};
  private clipUnlocked: Partial<Record<ClipName, boolean>> = {};
  private clipUnlocking: Partial<Record<ClipName, boolean>> = {};

  private bgEl: HTMLAudioElement | null = null;
  private prefs: AudioPrefs = loadPrefs();
  private lastClack = 0;
  private bellNext = 0;
  private voiceToggle = 0;

  get sfxEnabled(): boolean {
    return this.prefs.sfxOn;
  }

  get musicEnabled(): boolean {
    return this.prefs.musicOn;
  }

  private startBg() {
    if (!this.prefs.musicOn) return;
    if (!this.bgEl) {
      try {
        const el = document.createElement("audio");
        el.preload = "auto";
        el.loop = true;
        el.setAttribute("playsinline", "");
        (el as unknown as { playsInline?: boolean }).playsInline = true;
        el.src = BG_URL;
        this.bgEl = el;
      } catch {
        return;
      }
    }
    try {
      this.bgEl.muted = false;
      this.bgEl.loop = true;
      this.bgEl.volume = BG_VOL;
      if (this.bgEl.paused) {
        quiet(this.bgEl.play());
      }
    } catch {
      // ignore
    }
  }

  private stopBg() {
    if (!this.bgEl) return;
    try {
      this.bgEl.pause();
    } catch {
      // ignore
    }
  }

  setMusicEnabled(on: boolean) {
    this.prefs.musicOn = on;
    savePrefs(this.prefs);
    if (on) {
      this.unlock();
      this.startBg();
    } else {
      this.stopBg();
    }
  }

  private ensureContext(): AudioContext | null {
    if (!this.ac) {
      try {
        const w = window as unknown as {
          AudioContext?: typeof AudioContext;
          webkitAudioContext?: typeof AudioContext;
        };
        const AC = w.AudioContext || w.webkitAudioContext;
        if (!AC) return null;
        this.ac = new AC();
        const comp = this.ac.createDynamicsCompressor();
        comp.threshold.value = -14;
        comp.knee.value = 10;
        comp.ratio.value = 4;
        this.master = this.ac.createGain();
        this.master.gain.value = 1;
        this.sfxBus = this.ac.createGain();
        this.sfxBus.gain.value = this.prefs.sfxOn ? 1.1 : 0;
        this.sfxBus.connect(this.master);
        this.master.connect(comp);
        comp.connect(this.ac.destination);
      } catch {
        this.ac = null;
      }
    }
    if (this.ac && this.ac.state !== "running") {
      quiet(this.ac.resume());
    }
    return this.ac;
  }

  private loadBuffer(name: ClipName) {
    if (!this.ac || this.buffers[name] || this.bufferLoading[name]) return;
    this.bufferLoading[name] = true;
    fetch(CLIP_URLS[name])
      .then((res) => res.arrayBuffer())
      .then((buf) => {
        if (!this.ac) {
          this.bufferLoading[name] = false;
          return null;
        }
        return this.ac.decodeAudioData(buf);
      })
      .then((decoded) => {
        this.bufferLoading[name] = false;
        if (!decoded) return;
        this.buffers[name] = decoded;
        if (this.pendingVoice === name && performance.now() - this.pendingVoiceAt < 3000) {
          this.pendingVoice = null;
          this.playBuffer(name, 1.3);
        }
      })
      .catch(() => {
        this.bufferLoading[name] = false;
      });
  }

  private playBuffer(name: ClipName, vol = 1): boolean {
    if (!this.prefs.sfxOn || !this.ac || !this.sfxBus) return false;
    const buf = this.buffers[name];
    if (!buf) return false;
    try {
      const src = this.ac.createBufferSource();
      src.buffer = buf;
      const g = this.ac.createGain();
      g.gain.value = vol;
      src.connect(g);
      g.connect(this.sfxBus);
      src.start(0);
      return true;
    } catch {
      return false;
    }
  }

  private makeClipEl(name: ClipName): HTMLAudioElement | null {
    try {
      const el = document.createElement("audio");
      el.preload = "auto";
      el.setAttribute("playsinline", "");
      (el as unknown as { playsInline?: boolean }).playsInline = true;
      el.src = CLIP_URLS[name];
      el.load();
      return el;
    } catch {
      return null;
    }
  }

  private poolFor(name: ClipName): HTMLAudioElement[] {
    let pool = this.clipPool[name];
    if (!pool) {
      pool = [];
      this.clipPool[name] = pool;
    }
    if (!pool.length) {
      const el = this.makeClipEl(name);
      if (el) pool.push(el);
    }
    return pool;
  }

  unlock(): void {
    try {
      const nav = navigator as unknown as { audioSession?: { type: string } };
      if (nav.audioSession) nav.audioSession.type = "playback";
    } catch {
      // ignore
    }

    const ac = this.ensureContext();
    if (ac) {
      try {
        const b = ac.createBuffer(1, 1, 22050);
        const s = ac.createBufferSource();
        s.buffer = b;
        s.connect(ac.destination);
        s.start(0);
      } catch {
        // ignore
      }
      // Decode all clips once into Web Audio memory buffers (zero stutter during gameplay!)
      for (const name of ALL_CLIPS) {
        this.loadBuffer(name);
      }
    }

    if (this.prefs.musicOn) {
      this.startBg();
    }

    // Unlock HTML5 voice fallback elements only once inside user gesture (for iOS silent switch)
    (["voice_bo", "voice_vanessa"] as ClipName[]).forEach((name) => {
      if (this.clipUnlocked[name] || this.clipUnlocking[name]) return;
      const pool = this.poolFor(name);
      if (!pool.length) return;
      this.clipUnlocking[name] = true;
      const el = pool[0];
      const done = (ok: boolean) => {
        if (ok && el.volume === 0) {
          try {
            el.pause();
            el.currentTime = 0;
          } catch {
            // ignore
          }
        }
        if (el.volume === 0) el.volume = 1;
        this.clipUnlocking[name] = false;
        if (ok) this.clipUnlocked[name] = true;
      };
      try {
        el.muted = false;
        el.volume = 0;
        const pr = el.play();
        if (pr && typeof pr.then === "function") pr.then(() => done(true), () => done(false));
        else done(true);
      } catch {
        done(false);
      }
    });
  }

  setSfxEnabled(on: boolean) {
    this.prefs.sfxOn = on;
    savePrefs(this.prefs);
    if (this.sfxBus) this.sfxBus.gain.value = on ? 1.1 : 0;
    if (!on) {
      this.rumbleStop();
      this.pendingVoice = null;
      for (const name of ALL_CLIPS) {
        this.clipPool[name]?.forEach((el) => {
          try {
            el.pause();
          } catch {
            // ignore
          }
        });
      }
    }
  }

  private playClip(name: ClipName, vol = 1): boolean {
    if (!this.prefs.sfxOn) return false;
    // Fast path: decoded Web Audio buffer (zero main-thread hitching!)
    if (this.playBuffer(name, vol)) return true;

    // Fallback: HTML5 <audio> element while buffer is still decoding
    const pool = this.poolFor(name);
    if (!pool.length) return false;
    const el = pool[0];
    try {
      el.currentTime = 0;
      el.muted = false;
      el.volume = clamp(vol, 0, 1);
      quiet(el.play());
      return true;
    } catch {
      return false;
    }
  }

  playSkide(which: "bo" | "vanessa" | "auto" = "auto") {
    if (!this.prefs.sfxOn) return;
    let clip: ClipName;
    if (which === "bo") clip = "voice_bo";
    else if (which === "vanessa") clip = "voice_vanessa";
    else {
      clip = this.voiceToggle % 2 === 0 ? "voice_vanessa" : "voice_bo";
      this.voiceToggle++;
    }

    if (this.playBuffer(clip, 1.35)) return;
    this.pendingVoice = clip;
    this.pendingVoiceAt = performance.now();
    this.ensureContext();
    this.loadBuffer(clip);
    this.playClip(clip, 1);
  }

  testSound() {
    this.prefs.sfxOn = true;
    savePrefs(this.prefs);
    if (this.sfxBus) this.sfxBus.gain.value = 1.1;
    this.unlock();
    this.playSkide("vanessa");
    window.setTimeout(() => this.playBell(0.42), 1050);
  }

  private getNoise(): AudioBuffer {
    const ac = this.ac!;
    if (!this.noiseBuf) {
      this.noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    return this.noiseBuf;
  }

  private tone(
    f: number,
    dur: number,
    o: { type?: OscillatorType; vol?: number; to?: number; delay?: number; attack?: number } = {},
  ) {
    if (!this.ac || !this.sfxBus || !this.prefs.sfxOn) return;
    try {
      const t0 = this.ac.currentTime + (o.delay ?? 0);
      const osc = this.ac.createOscillator();
      const g = this.ac.createGain();
      osc.type = o.type ?? "sine";
      osc.frequency.setValueAtTime(f, t0);
      if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t0 + dur);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(o.vol ?? 0.22, t0 + (o.attack ?? 0.012));
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g);
      g.connect(this.sfxBus);
      osc.start(t0);
      osc.stop(t0 + dur + 0.05);
    } catch {
      // ignore
    }
  }

  private noise(
    dur: number,
    o: { vol?: number; type?: BiquadFilterType; f?: number; to?: number; delay?: number; q?: number; attack?: number } = {},
  ) {
    if (!this.ac || !this.sfxBus || !this.prefs.sfxOn) return;
    try {
      const t0 = this.ac.currentTime + (o.delay ?? 0);
      const s = this.ac.createBufferSource();
      const fl = this.ac.createBiquadFilter();
      const g = this.ac.createGain();
      s.buffer = this.getNoise();
      s.loop = true;
      fl.type = o.type ?? "lowpass";
      fl.Q.value = o.q ?? 1;
      fl.frequency.setValueAtTime(o.f ?? 1200, t0);
      if (o.to) fl.frequency.exponentialRampToValueAtTime(o.to, t0 + dur);
      if (o.attack) {
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(o.vol ?? 0.28, t0 + o.attack);
      } else {
        g.gain.setValueAtTime(o.vol ?? 0.28, t0);
      }
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      s.connect(fl);
      fl.connect(g);
      g.connect(this.sfxBus);
      s.start(t0);
      s.stop(t0 + dur + 0.05);
    } catch {
      // ignore
    }
  }

  private cowbell(vol = 0.28, dur = 0.45, delay = 0, pitch = 1) {
    if (!this.ac || !this.sfxBus || !this.prefs.sfxOn) return;
    try {
      const t0 = this.ac.currentTime + delay;
      const bp = this.ac.createBiquadFilter();
      const g = this.ac.createGain();
      bp.type = "bandpass";
      bp.frequency.value = 2100 * pitch;
      bp.Q.value = 0.9;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(vol, t0 + 0.003);
      g.gain.exponentialRampToValueAtTime(vol * 0.32, t0 + 0.06);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      [562, 845].forEach((freq) => {
        const o = this.ac!.createOscillator();
        o.type = "square";
        o.frequency.value = freq * pitch;
        o.connect(bp);
        o.start(t0);
        o.stop(t0 + dur + 0.05);
      });
      const lo = this.ac.createOscillator();
      const lg = this.ac.createGain();
      lo.type = "triangle";
      lo.frequency.value = 562 * pitch;
      lg.gain.value = 0.32;
      lo.connect(lg);
      lg.connect(g);
      lo.start(t0);
      lo.stop(t0 + dur + 0.05);
      bp.connect(g);
      g.connect(this.sfxBus);
      this.noise(0.025, { type: "highpass", f: 4000, vol: vol * 0.45, delay });
    } catch {
      // ignore
    }
  }

  playBell(vol = 0.32) {
    if (!this.prefs.sfxOn) return;
    if (!this.ac) {
      this.playClip("bell", clamp(vol * 2.1, 0.3, 1));
      return;
    }
    const now = this.ac.currentTime;
    this.bellNext = Math.max(this.bellNext, now);
    const delay = this.bellNext - now;
    if (delay > 1.2) return;
    this.cowbell(vol, 0.48, delay, 0.96 + Math.random() * 0.08);
    this.playBuffer("bell", clamp(vol * 1.9, 0.3, 1));
    this.bellNext += 0.1;
  }

  private wood(f: number, vol: number, dur = 0.12, delay = 0) {
    [1, 1.9, 3.1].forEach((k, i) =>
      this.tone(f * 0.28 * k, dur / (1 + i * 0.8), {
        type: "triangle",
        vol: (vol * 1.3) / (1 + i),
        delay,
        attack: 0.001,
      }),
    );
  }

  click() {
    this.tone(900, 0.055, { type: "square", vol: 0.06 });
  }

  whoosh(p: number) {
    this.noise(0.42, { type: "bandpass", f: 380, to: 2200, vol: 0.18 + p * 0.1, q: 1.4 });
    this.tone(210, 0.28, { type: "sine", to: 90, vol: 0.12 });
  }

  clack(k: number) {
    if (!this.prefs.sfxOn) return;
    this.playBuffer("hit", clamp(k, 0.35, 1));
    if (!this.ac) return;
    const now = this.ac.currentTime;
    if (now - this.lastClack < 0.032) return;
    this.lastClack = now;
    const v = clamp(k, 0.18, 1);
    this.noise(0.065, { type: "highpass", f: 3000, vol: 0.28 * v });
    this.wood(1700 + Math.random() * 1400, 0.2 * v, 0.12);
    this.tone(300 + Math.random() * 100, 0.1, { type: "sine", to: 140, vol: 0.16 * v });
  }

  thud() {
    if (!this.prefs.sfxOn) return;
    this.playBuffer("hit", 0.65);
    this.noise(0.11, { type: "bandpass", f: 2400, vol: 0.16, q: 1.5 });
    this.wood(1100 + Math.random() * 600, 0.11, 0.11);
    this.tone(120, 0.11, { type: "sine", to: 60, vol: 0.14 });
  }

  clink(k = 0.6) {
    const f = 1900 + Math.random() * 900;
    this.wood(f, 0.13 * k);
    this.wood(f * 1.13, 0.08 * k, 0.1, 0.032);
    this.noise(0.035, { type: "highpass", f: 5000, vol: 0.1 * k });
  }

  boing() {
    if (!this.prefs.sfxOn) return;
    const ac = this.ensureContext();
    if (!ac || !this.sfxBus) return;
    try {
      const t0 = ac.currentTime;
      const osc = ac.createOscillator();
      const g = ac.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(150, t0);
      osc.frequency.exponentialRampToValueAtTime(560, t0 + 0.08);
      osc.frequency.exponentialRampToValueAtTime(240, t0 + 0.16);
      osc.frequency.exponentialRampToValueAtTime(490, t0 + 0.24);
      osc.frequency.exponentialRampToValueAtTime(300, t0 + 0.36);

      const vib = ac.createOscillator();
      const vibG = ac.createGain();
      vib.frequency.value = 26;
      vibG.gain.value = 34;
      vib.connect(vibG);
      vibG.connect(osc.frequency);

      g.gain.setValueAtTime(0.001, t0);
      g.gain.exponentialRampToValueAtTime(0.42, t0 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.39);
      osc.connect(g);
      g.connect(this.sfxBus);
      osc.start(t0);
      vib.start(t0);
      osc.stop(t0 + 0.42);
      vib.stop(t0 + 0.42);
    } catch {
      // ignore
    }
  }

  slideWhistleDown() {
    if (!this.prefs.sfxOn) return;
    const ac = this.ensureContext();
    if (!ac || !this.sfxBus) return;
    try {
      const t0 = ac.currentTime;
      const osc = ac.createOscillator();
      const g = ac.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(1350, t0);
      osc.frequency.exponentialRampToValueAtTime(230, t0 + 0.62);
      g.gain.setValueAtTime(0.001, t0);
      g.gain.exponentialRampToValueAtTime(0.24, t0 + 0.04);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.66);
      osc.connect(g);
      g.connect(this.sfxBus);
      osc.start(t0);
      osc.stop(t0 + 0.68);
      this.noise(0.5, { type: "bandpass", f: 1800, to: 500, vol: 0.05, q: 4 });
    } catch {
      // ignore
    }
  }

  slideWhistleUp() {
    if (!this.prefs.sfxOn) return;
    const ac = this.ensureContext();
    if (!ac || !this.sfxBus) return;
    try {
      const t0 = ac.currentTime;
      const osc = ac.createOscillator();
      const g = ac.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(320, t0);
      osc.frequency.exponentialRampToValueAtTime(1450, t0 + 0.26);
      g.gain.setValueAtTime(0.001, t0);
      g.gain.exponentialRampToValueAtTime(0.22, t0 + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.3);
      osc.connect(g);
      g.connect(this.sfxBus);
      osc.start(t0);
      osc.stop(t0 + 0.32);
    } catch {
      // ignore
    }
  }

  honk() {
    if (!this.prefs.sfxOn) return;
    const ac = this.ensureContext();
    if (!ac || !this.sfxBus) return;
    [0, 0.17].forEach((delay) => {
      try {
        const t0 = ac.currentTime + delay;
        const bp = ac.createBiquadFilter();
        bp.type = "bandpass";
        bp.frequency.value = 1080;
        bp.Q.value = 2.4;
        const g = ac.createGain();
        g.gain.setValueAtTime(0.001, t0);
        g.gain.exponentialRampToValueAtTime(0.36, t0 + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.13);
        [330, 415].forEach((freq) => {
          const o = ac.createOscillator();
          o.type = "sawtooth";
          o.frequency.setValueAtTime(freq, t0);
          o.frequency.linearRampToValueAtTime(freq * 0.94, t0 + 0.12);
          o.connect(bp);
          o.start(t0);
          o.stop(t0 + 0.15);
        });
        bp.connect(g);
        g.connect(this.sfxBus!);
      } catch {
        // ignore
      }
    });
  }

  fartPffft() {
    if (!this.prefs.sfxOn) return;
    if (this.playBuffer("fart", 1.15)) return;
    const ac = this.ensureContext();
    if (!ac || !this.sfxBus) return;
    try {
      const t0 = ac.currentTime;
      const osc = ac.createOscillator();
      const lfo = ac.createOscillator();
      const lfoG = ac.createGain();
      const fl = ac.createBiquadFilter();
      const g = ac.createGain();

      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(76, t0);
      osc.frequency.exponentialRampToValueAtTime(42, t0 + 0.42);

      lfo.type = "sine";
      lfo.frequency.setValueAtTime(28, t0);
      lfo.frequency.linearRampToValueAtTime(17, t0 + 0.42);
      lfoG.gain.value = 0.2;

      fl.type = "lowpass";
      fl.frequency.setValueAtTime(340, t0);
      fl.frequency.linearRampToValueAtTime(160, t0 + 0.42);

      g.gain.setValueAtTime(0.001, t0);
      g.gain.exponentialRampToValueAtTime(0.42, t0 + 0.025);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.44);

      lfo.connect(lfoG);
      lfoG.connect(g.gain);
      osc.connect(fl);
      fl.connect(g);
      g.connect(this.sfxBus);
      osc.start(t0);
      lfo.start(t0);
      osc.stop(t0 + 0.46);
      lfo.stop(t0 + 0.46);

      this.noise(0.36, { type: "bandpass", f: 560, to: 210, vol: 0.16, q: 1.6 });
    } catch {
      // ignore
    }
  }

  partyHorn() {
    if (!this.prefs.sfxOn) return;
    const ac = this.ensureContext();
    if (!ac || !this.sfxBus) return;
    try {
      const t0 = ac.currentTime;
      const bp = ac.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.setValueAtTime(750, t0);
      bp.frequency.exponentialRampToValueAtTime(1600, t0 + 0.25);
      bp.Q.value = 1.8;

      const g = ac.createGain();
      g.gain.setValueAtTime(0.001, t0);
      g.gain.exponentialRampToValueAtTime(0.3, t0 + 0.03);
      g.gain.setValueAtTime(0.26, t0 + 0.34);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.56);

      (["sawtooth", "square"] as OscillatorType[]).forEach((type, i) => {
        const o = ac.createOscillator();
        o.type = type;
        o.frequency.setValueAtTime(260 + i * 8, t0);
        o.frequency.exponentialRampToValueAtTime(520 + i * 12, t0 + 0.2);
        o.connect(bp);
        o.start(t0);
        o.stop(t0 + 0.58);
      });
      bp.connect(g);
      g.connect(this.sfxBus);

      [76, 79, 84, 88].forEach((m, i) =>
        this.tone(mf(m), 0.2, { type: "triangle", vol: 0.11, delay: 0.18 + i * 0.05 }),
      );
    } catch {
      // ignore
    }
  }

  bunnyHop() {
    if (!this.prefs.sfxOn) return;
    this.tone(380, 0.11, { type: "sine", to: 880, vol: 0.22, delay: 0 });
    this.tone(520, 0.12, { type: "sine", to: 1120, vol: 0.2, delay: 0.1 });
  }

  burp() {
    if (!this.prefs.sfxOn) return;
    const ac = this.ensureContext();
    if (!ac || !this.sfxBus) return;
    try {
      const t0 = ac.currentTime;
      const osc = ac.createOscillator();
      const lfo = ac.createOscillator();
      const lfoG = ac.createGain();
      const bp = ac.createBiquadFilter();
      const g = ac.createGain();

      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(98, t0);
      osc.frequency.exponentialRampToValueAtTime(52, t0 + 0.52);

      lfo.type = "sine";
      lfo.frequency.value = 18;
      lfoG.gain.value = 16;

      bp.type = "bandpass";
      bp.frequency.setValueAtTime(420, t0);
      bp.frequency.exponentialRampToValueAtTime(760, t0 + 0.16);
      bp.frequency.exponentialRampToValueAtTime(260, t0 + 0.52);
      bp.Q.value = 2.6;

      g.gain.setValueAtTime(0.001, t0);
      g.gain.exponentialRampToValueAtTime(0.45, t0 + 0.05);
      g.gain.exponentialRampToValueAtTime(0.32, t0 + 0.34);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.56);

      lfo.connect(lfoG);
      lfoG.connect(osc.frequency);
      osc.connect(bp);
      bp.connect(g);
      g.connect(this.sfxBus);
      osc.start(t0);
      lfo.start(t0);
      osc.stop(t0 + 0.58);
      lfo.stop(t0 + 0.58);
    } catch {
      // ignore
    }
  }

  duckQuack() {
    if (!this.prefs.sfxOn) return;
    if (this.playBuffer("duck", 1.1)) return;
    const ac = this.ensureContext();
    if (!ac || !this.sfxBus) return;
    [0, 0.19, 0.37].forEach((delay, idx) => {
      try {
        const t0 = ac.currentTime + delay;
        const osc = ac.createOscillator();
        const bp = ac.createBiquadFilter();
        const g = ac.createGain();

        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(260 + idx * 14, t0);
        osc.frequency.linearRampToValueAtTime(220, t0 + 0.13);

        bp.type = "bandpass";
        bp.frequency.setValueAtTime(920, t0);
        bp.frequency.exponentialRampToValueAtTime(1650, t0 + 0.05);
        bp.frequency.exponentialRampToValueAtTime(720, t0 + 0.13);
        bp.Q.value = 3.2;

        g.gain.setValueAtTime(0.001, t0);
        g.gain.exponentialRampToValueAtTime(0.4, t0 + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.15);

        osc.connect(bp);
        bp.connect(g);
        g.connect(this.sfxBus!);
        osc.start(t0);
        osc.stop(t0 + 0.16);
      } catch {
        // ignore
      }
    });
  }

  mooCow() {
    if (!this.prefs.sfxOn) return;
    if (this.playBuffer("moo", 1.05)) return;
    const ac = this.ensureContext();
    if (!ac || !this.sfxBus) return;
    try {
      const t0 = ac.currentTime;
      const osc = ac.createOscillator();
      const bp1 = ac.createBiquadFilter();
      const bp2 = ac.createBiquadFilter();
      const g = ac.createGain();

      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(138, t0);
      osc.frequency.linearRampToValueAtTime(178, t0 + 0.25);
      osc.frequency.linearRampToValueAtTime(155, t0 + 0.62);
      osc.frequency.linearRampToValueAtTime(118, t0 + 0.92);

      bp1.type = "bandpass";
      bp1.frequency.setValueAtTime(480, t0);
      bp1.frequency.linearRampToValueAtTime(600, t0 + 0.35);
      bp1.frequency.linearRampToValueAtTime(380, t0 + 0.92);
      bp1.Q.value = 3.0;

      bp2.type = "bandpass";
      bp2.frequency.value = 1080;
      bp2.Q.value = 4.0;

      g.gain.setValueAtTime(0.001, t0);
      g.gain.exponentialRampToValueAtTime(0.38, t0 + 0.12);
      g.gain.setValueAtTime(0.34, t0 + 0.65);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.96);

      osc.connect(bp1);
      osc.connect(bp2);
      bp1.connect(g);
      bp2.connect(g);
      g.connect(this.sfxBus);
      osc.start(t0);
      osc.stop(t0 + 1.0);
    } catch {
      // ignore
    }
  }

  squeakyToy() {
    if (!this.prefs.sfxOn) return;
    if (this.playBuffer("squeak", 1.1)) return;
    const ac = this.ensureContext();
    if (!ac || !this.sfxBus) return;
    [0, 0.18].forEach((delay, idx) => {
      try {
        const t0 = ac.currentTime + delay;
        const osc = ac.createOscillator();
        const g = ac.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(1450 + idx * 140, t0);
        osc.frequency.exponentialRampToValueAtTime(2450, t0 + 0.05);
        osc.frequency.exponentialRampToValueAtTime(1180, t0 + 0.13);
        g.gain.setValueAtTime(0.001, t0);
        g.gain.exponentialRampToValueAtTime(0.26, t0 + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.15);
        osc.connect(g);
        g.connect(this.sfxBus!);
        osc.start(t0);
        osc.stop(t0 + 0.16);
      } catch {
        // ignore
      }
    });
  }

  sadTrombone() {
    if (!this.prefs.sfxOn) return;
    if (this.playBuffer("wah_wah", 1.15)) return;
    const ac = this.ensureContext();
    if (!ac || !this.sfxBus) return;
    const notes = [
      { m: 58, t: 0.0, d: 0.34, sag: -0.6 },
      { m: 57, t: 0.36, d: 0.34, sag: -0.6 },
      { m: 56, t: 0.72, d: 0.34, sag: -0.6 },
      { m: 55, t: 1.08, d: 0.85, sag: -1.8 },
    ];
    for (const n of notes) {
      try {
        const t0 = ac.currentTime + n.t;
        const osc = ac.createOscillator();
        const lp = ac.createBiquadFilter();
        const g = ac.createGain();
        const f0 = mf(n.m);
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(f0, t0);
        osc.frequency.exponentialRampToValueAtTime(f0 * Math.pow(2, n.sag / 12), t0 + n.d);

        lp.type = "lowpass";
        lp.frequency.setValueAtTime(950, t0);
        lp.frequency.exponentialRampToValueAtTime(420, t0 + n.d);

        g.gain.setValueAtTime(0.001, t0);
        g.gain.exponentialRampToValueAtTime(0.22, t0 + 0.03);
        g.gain.setValueAtTime(0.18, t0 + n.d * 0.7);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + n.d);

        osc.connect(lp);
        lp.connect(g);
        g.connect(this.sfxBus);
        osc.start(t0);
        osc.stop(t0 + n.d + 0.04);
      } catch {
        // ignore
      }
    }
  }

  giggle() {
    if (!this.prefs.sfxOn) return;
    [520, 620, 560, 720, 860].forEach((f, i) => {
      this.tone(f, 0.09, { type: "sine", to: f * 1.32, vol: 0.19, delay: i * 0.095 });
    });
  }

  woohoo() {
    if (!this.prefs.sfxOn) return;
    this.tone(340, 0.2, { type: "triangle", to: 620, vol: 0.22, delay: 0 });
    this.tone(520, 0.34, { type: "sine", to: 980, vol: 0.24, delay: 0.16 });
    this.tone(680, 0.28, { type: "triangle", to: 1120, vol: 0.1, delay: 0.18 });
  }

  popPlop() {
    if (!this.prefs.sfxOn) return;
    this.tone(240, 0.09, { type: "sine", to: 760, vol: 0.32, attack: 0.004 });
    this.noise(0.03, { type: "highpass", f: 2600, vol: 0.15 });
  }

  laserZap() {
    if (!this.prefs.sfxOn) return;
    this.tone(1380, 0.22, { type: "sawtooth", to: 185, vol: 0.13, attack: 0.005 });
    this.tone(1520, 0.18, { type: "sine", to: 260, vol: 0.18, attack: 0.004 });
  }

  cartoonSlip() {
    if (!this.prefs.sfxOn) return;
    const ac = this.ensureContext();
    if (!ac || !this.sfxBus) return;
    try {
      const t0 = ac.currentTime;
      const osc = ac.createOscillator();
      const g = ac.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(520, t0);
      osc.frequency.exponentialRampToValueAtTime(1420, t0 + 0.12);
      osc.frequency.exponentialRampToValueAtTime(260, t0 + 0.48);
      g.gain.setValueAtTime(0.001, t0);
      g.gain.exponentialRampToValueAtTime(0.28, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.5);
      osc.connect(g);
      g.connect(this.sfxBus);
      osc.start(t0);
      osc.stop(t0 + 0.52);
    } catch {
      // ignore
    }
  }

  frogRibbit() {
    if (!this.prefs.sfxOn) return;
    const ac = this.ensureContext();
    if (!ac || !this.sfxBus) return;
    [0, 0.22].forEach((delay) => {
      try {
        const t0 = ac.currentTime + delay;
        const osc = ac.createOscillator();
        const lfo = ac.createOscillator();
        const lfoG = ac.createGain();
        const bp = ac.createBiquadFilter();
        const g = ac.createGain();

        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(210, t0);
        osc.frequency.exponentialRampToValueAtTime(440, t0 + 0.07);
        osc.frequency.exponentialRampToValueAtTime(175, t0 + 0.16);

        lfo.frequency.value = 32;
        lfoG.gain.value = 28;
        bp.type = "bandpass";
        bp.frequency.value = 680;
        bp.Q.value = 2.6;

        g.gain.setValueAtTime(0.001, t0);
        g.gain.exponentialRampToValueAtTime(0.32, t0 + 0.018);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.17);

        lfo.connect(lfoG);
        lfoG.connect(osc.frequency);
        osc.connect(bp);
        bp.connect(g);
        g.connect(this.sfxBus!);
        osc.start(t0);
        lfo.start(t0);
        osc.stop(t0 + 0.19);
        lfo.stop(t0 + 0.19);
      } catch {
        // ignore
      }
    });
  }

  laugh() {
    if (!this.prefs.sfxOn) return;
    if (this.playBuffer("haha", 1.1)) return;
    this.giggle();
  }

  sayGood() {
    if (!this.prefs.sfxOn) return;
    if (this.playBuffer("du_er_god", 1.25)) return;
    this.playClip("du_er_god", 1);
  }

  sayGutterHaha() {
    if (!this.prefs.sfxOn) return;
    if (this.playBuffer("haha_rende", 1.25)) return;
    this.laugh();
  }

  sayStrike() {
    if (!this.prefs.sfxOn) return;
    if (this.playBuffer("kaempe_strike", 1.25)) return;
    this.playClip("kaempe_strike", 1);
  }

  saySpare() {
    if (!this.prefs.sfxOn) return;
    if (this.playBuffer("flot_spare", 1.25)) return;
    this.playClip("flot_spare", 1);
  }

  sayClose() {
    if (!this.prefs.sfxOn) return;
    if (this.playBuffer("taet_paa", 1.25)) return;
    this.playClip("taet_paa", 1);
  }

  baDumTss() {
    if (!this.prefs.sfxOn) return;
    if (this.playBuffer("rimshot", 1.1)) return;
    this.tone(185, 0.14, { type: "triangle", to: 90, vol: 0.34, delay: 0, attack: 0.004 });
    this.tone(140, 0.18, { type: "triangle", to: 65, vol: 0.36, delay: 0.17, attack: 0.004 });
    this.noise(0.06, { type: "highpass", f: 1800, vol: 0.16, delay: 0.17 });
    this.noise(0.38, { type: "highpass", f: 4200, vol: 0.22, delay: 0.34 });
  }

  playThrowFlair(power: number, spin: number) {
    if (!this.prefs.sfxOn) return;
    if (power >= 10.2) {
      this.slideWhistleUp();
    } else if (Math.abs(spin) >= 0.45) {
      this.laserZap();
    } else if (power <= 5.5) {
      if (Math.random() < 0.5) this.squeakyToy();
      else this.frogRibbit();
    }
  }

  playPinBonus(kidsMode: boolean) {
    if (!this.prefs.sfxOn || Math.random() > 0.36) return;
    const pool = kidsMode
      ? [() => this.giggle(), () => this.squeakyToy(), () => this.popPlop(), () => this.duckQuack(), () => this.mooCow()]
      : [() => this.popPlop(), () => this.squeakyToy(), () => this.duckQuack(), () => this.mooCow(), () => this.frogRibbit()];
    pool[Math.floor(Math.random() * pool.length)]();
  }

  playBumperBounce() {
    if (!this.prefs.sfxOn) return;
    const r = Math.random();
    if (r < 0.65) this.boing();
    else if (r < 0.85) this.squeakyToy();
    else this.popPlop();
  }

  playRollOutcomeFlair(kind: string, knocked: number, leftSplit: boolean, kidsMode: boolean) {
    if (!this.prefs.sfxOn) return;
    if (leftSplit) {
      if (Math.random() < 0.55) this.baDumTss();
      else this.sadTrombone();
      return;
    }
    if (kind === "spare" || kind === "split_spare") {
      return; // handled directly inside spare() with real Danish voice callout
    }
    if (kind === "normal" && knocked >= 8) {
      if (Math.random() < 0.55) this.sayGood();
      else this.sayClose();
      return;
    }
    if (kind === "normal" && knocked === 7) {
      if (kidsMode && Math.random() < 0.5) this.sayGood();
      else this.woohoo();
      return;
    }
    if (kind === "normal" && knocked >= 1 && knocked <= 3) {
      const lowPool = [
        () => this.baDumTss(),
        () => this.laugh(),
        () => this.duckQuack(),
        () => this.fartPffft(),
        () => this.squeakyToy(),
      ];
      lowPool[Math.floor(Math.random() * lowPool.length)]();
    }
  }

  taDa() {
    if (!this.prefs.sfxOn) return;
    [60, 64, 67].forEach((m) =>
      this.tone(mf(m), 0.22, { type: "triangle", vol: 0.14, delay: 0 }),
    );
    [67, 71, 74, 79].forEach((m) =>
      this.tone(mf(m), 0.85, { type: "triangle", vol: 0.16, delay: 0.18 }),
    );
    this.partyHorn();
  }

  gutter() {
    this.noise(0.32, { type: "lowpass", f: 400, to: 120, vol: 0.3 });
    this.tone(140, 0.25, { type: "square", to: 70, vol: 0.05 });
    const r = Math.random();
    if (r < 0.4) {
      window.setTimeout(() => this.sadTrombone(), 160);
    } else if (r < 0.65) {
      window.setTimeout(() => this.laugh(), 180);
    } else if (r < 0.85) {
      window.setTimeout(() => this.sayGutterHaha(), 180);
    } else if (r < 0.93) {
      window.setTimeout(() => this.fartPffft(), 180);
    } else {
      window.setTimeout(() => this.duckQuack(), 180);
    }
  }

  sad() {
    if (Math.random() < 0.72) this.sadTrombone();
    else this.baDumTss();
  }

  crowdCheer() {
    if (!this.prefs.sfxOn) return;
    if (this.playBuffer("cheer", 1.15)) return;
    const ac = this.ensureContext();
    if (!ac || !this.sfxBus) return;
    const layers = [
      { f0: 560, f1: 1580, q: 1.4, vol: 0.2 },
      { f0: 1050, f1: 2350, q: 1.8, vol: 0.14 },
    ];
    for (const l of layers) {
      try {
        const t0 = ac.currentTime;
        const s = ac.createBufferSource();
        s.buffer = this.getNoise();
        s.loop = true;
        const bp = ac.createBiquadFilter();
        bp.type = "bandpass";
        bp.Q.value = l.q;
        bp.frequency.setValueAtTime(l.f0, t0);
        bp.frequency.exponentialRampToValueAtTime(l.f1, t0 + 0.45);
        bp.frequency.exponentialRampToValueAtTime(l.f0 * 1.25, t0 + 1.5);
        const g = ac.createGain();
        g.gain.setValueAtTime(0.001, t0);
        g.gain.exponentialRampToValueAtTime(l.vol, t0 + 0.22);
        g.gain.setValueAtTime(l.vol * 0.85, t0 + 0.82);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.58);
        s.connect(bp);
        bp.connect(g);
        g.connect(this.sfxBus);
        s.start(t0);
        s.stop(t0 + 1.62);
      } catch {
        // ignore
      }
    }
  }

  balloonPops() {
    if (!this.prefs.sfxOn) return;
    [0.14, 0.34, 0.56].forEach((delay, idx) => {
      this.tone(580 + idx * 65, 0.08, { type: "sine", to: 120, vol: 0.28, delay, attack: 0.002 });
      this.noise(0.045, { type: "highpass", f: 2200, vol: 0.18, delay });
    });
  }

  spare() {
    this.cowbell(0.32, 0.3, 0);
    this.cowbell(0.36, 1.1, 0.16);
    this.partyHorn();
    [67, 72, 76, 79].forEach((m, i) =>
      this.tone(mf(m), 0.28, { type: "triangle", vol: 0.13, delay: i * 0.08 }),
    );
    window.setTimeout(() => {
      if (Math.random() < 0.55) this.saySpare();
      else this.sayGood();
    }, 420);
  }

  strike(streak = 1) {
    const shift = Math.min(4, Math.max(0, (streak - 1) * 2));
    // Real crowd cheer + balloon pops + festive cowbell cascade + Danish voice praise!
    this.crowdCheer();
    this.balloonPops();
    [0, 0.11, 0.22, 0.33].forEach((d) => this.cowbell(0.32, 0.3, d));
    this.cowbell(0.42, 1.9, 0.46);
    window.setTimeout(() => this.partyHorn(), 280);
    window.setTimeout(() => {
      if (Math.random() < 0.55) this.sayStrike();
      else this.sayGood();
    }, 520);

    // Triumphant brassy fanfare chord swell (distinct from spare!)
    const ac = this.ac;
    if (ac && this.sfxBus && this.prefs.sfxOn) {
      const fanfare = [
        { m: 60 + shift, t: 0.0, d: 0.16 },
        { m: 64 + shift, t: 0.11, d: 0.16 },
        { m: 67 + shift, t: 0.22, d: 0.18 },
        { m: 72 + shift, t: 0.36, d: 0.95 },
        { m: 76 + shift, t: 0.36, d: 0.95 },
        { m: 79 + shift, t: 0.36, d: 0.95 },
      ];
      for (const n of fanfare) {
        try {
          const t0 = ac.currentTime + n.t;
          const osc = ac.createOscillator();
          const lp = ac.createBiquadFilter();
          const g = ac.createGain();
          osc.type = "sawtooth";
          osc.frequency.setValueAtTime(mf(n.m), t0);
          lp.type = "lowpass";
          lp.frequency.setValueAtTime(2200, t0);
          lp.frequency.exponentialRampToValueAtTime(900, t0 + n.d);
          g.gain.setValueAtTime(0.001, t0);
          g.gain.exponentialRampToValueAtTime(0.11, t0 + 0.02);
          g.gain.exponentialRampToValueAtTime(0.0001, t0 + n.d);
          osc.connect(lp);
          lp.connect(g);
          g.connect(this.sfxBus);
          osc.start(t0);
          osc.stop(t0 + n.d + 0.05);
        } catch {
          // ignore
        }
      }
    }

    // Cascading sparkling glockenspiel chimes
    [76, 79, 83, 84, 88].forEach((m, i) => {
      this.tone(mf(m + shift), 0.42, { type: "sine", vol: 0.13, delay: 0.38 + i * 0.075 });
    });
  }

  sweep() {
    this.noise(0.85, { type: "bandpass", f: 300, to: 900, vol: 0.18, q: 1, attack: 0.18 });
  }

  over() {
    this.taDa();
    [60, 64, 67, 72, 67, 72, 76, 79].forEach((m, i) =>
      this.tone(mf(m), 0.3, { type: "triangle", vol: 0.12, delay: i * 0.12 }),
    );
  }

  rumbleStart() {
    if (!this.ac || !this.sfxBus || !this.prefs.sfxOn || this.rumbleNode) return;
    try {
      const s = this.ac.createBufferSource();
      const fl = this.ac.createBiquadFilter();
      const g = this.ac.createGain();
      s.buffer = this.getNoise();
      s.loop = true;
      fl.type = "lowpass";
      fl.frequency.value = 160;
      fl.Q.value = 2;
      g.gain.value = 0.0001;
      s.connect(fl);
      fl.connect(g);
      g.connect(this.sfxBus);
      s.start();
      this.rumbleNode = { s, g, fl };
    } catch {
      // ignore
    }
  }

  rumbleSet(v: number) {
    if (this.rumbleNode && this.ac) {
      try {
        this.rumbleNode.g.gain.setTargetAtTime(v * 0.5, this.ac.currentTime, 0.05);
        this.rumbleNode.fl.frequency.setTargetAtTime(120 + v * 140, this.ac.currentTime, 0.1);
      } catch {
        // ignore
      }
    }
  }

  rumbleStop() {
    if (!this.rumbleNode) return;
    try {
      if (this.ac) this.rumbleNode.g.gain.setTargetAtTime(0.0001, this.ac.currentTime, 0.08);
      const s = this.rumbleNode.s;
      window.setTimeout(() => {
        try {
          s.stop();
        } catch {
          // ignore
        }
      }, 360);
    } catch {
      // ignore
    }
    this.rumbleNode = null;
  }
}

export const soundEngine = new SoundEngine();
