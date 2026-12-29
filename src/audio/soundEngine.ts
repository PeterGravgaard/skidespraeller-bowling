type ClipName = "voice" | "hit" | "bell";

const CLIP_URLS: Record<ClipName, string> = {
  voice: `${import.meta.env.BASE_URL}assets/skidespraeller.mp3`,
  hit: `${import.meta.env.BASE_URL}assets/kegle_hit.mp3`,
  bell: `${import.meta.env.BASE_URL}assets/koklokke.mp3`,
};

const PREF_KEY = "skidespraeller_audio_v3";

interface AudioPrefs {
  sfxOn: boolean;
}

function loadPrefs(): AudioPrefs {
  try {
    const raw = localStorage.getItem(PREF_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AudioPrefs>;
      return {
        sfxOn: parsed.sfxOn !== false,
      };
    }
  } catch {
    // ignore storage errors
  }
  return { sfxOn: true };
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

  private clipPool: Record<ClipName, HTMLAudioElement[]> = { voice: [], hit: [], bell: [] };
  private clipUnlocked: Record<ClipName, boolean> = { voice: false, hit: false, bell: false };
  private clipUnlocking: Record<ClipName, boolean> = { voice: false, hit: false, bell: false };

  private voiceBuf: AudioBuffer | null = null;
  private voiceLoading = false;
  private voicePendingAt = 0;

  private prefs: AudioPrefs = loadPrefs();
  private lastClack = 0;
  private bellNext = 0;

  get sfxEnabled(): boolean {
    return this.prefs.sfxOn;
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
    const pool = this.clipPool[name];
    if (!pool.length) {
      const count = name === "voice" ? 1 : 4;
      for (let i = 0; i < count; i++) {
        const el = this.makeClipEl(name);
        if (el) pool.push(el);
      }
    }
    return pool;
  }

  private loadVoiceBuffer() {
    if (!this.ac || this.voiceBuf || this.voiceLoading) return;
    this.voiceLoading = true;
    fetch(CLIP_URLS.voice)
      .then((res) => res.arrayBuffer())
      .then((buf) => {
        if (!this.ac) {
          this.voiceLoading = false;
          return;
        }
        return this.ac.decodeAudioData(buf);
      })
      .then((decoded) => {
        this.voiceLoading = false;
        if (!decoded) return;
        this.voiceBuf = decoded;
        if (this.voicePendingAt && performance.now() - this.voicePendingAt < 3500) {
          this.playVoiceWeb();
        }
        this.voicePendingAt = 0;
      })
      .catch(() => {
        this.voiceLoading = false;
      });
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
      this.loadVoiceBuffer();
    }

    // Unlock HTML5 <audio> pools (audible even when iPhone silent switch is on)
    (Object.keys(CLIP_URLS) as ClipName[]).forEach((name) => {
      if (this.clipUnlocked[name] || this.clipUnlocking[name]) return;
      const pool = this.poolFor(name);
      if (!pool.length) return;
      this.clipUnlocking[name] = true;
      let left = pool.length;
      pool.forEach((el) => {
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
          left--;
          if (left <= 0) {
            this.clipUnlocking[name] = false;
            if (ok) this.clipUnlocked[name] = true;
          }
        };
        try {
          el.muted = false;
          el.volume = 0;
          const pr = el.play();
          if (pr && typeof pr.then === "function") {
            pr.then(() => done(true), () => done(false));
          } else {
            done(true);
          }
        } catch {
          done(false);
        }
      });
    });
  }

  setSfxEnabled(on: boolean) {
    this.prefs.sfxOn = on;
    savePrefs(this.prefs);
    if (this.sfxBus) this.sfxBus.gain.value = on ? 1.1 : 0;
    if (!on) {
      this.rumbleStop();
      this.voicePendingAt = 0;
      (Object.keys(this.clipPool) as ClipName[]).forEach((name) => {
        this.clipPool[name].forEach((el) => {
          try {
            el.pause();
          } catch {
            // ignore
          }
        });
      });
    }
  }

  private playClip(name: ClipName, vol = 1): boolean {
    if (!this.prefs.sfxOn) return false;
    const pool = this.poolFor(name);
    if (!pool.length) return false;
    let el = pool.find((e) => e.paused || e.ended);
    if (!el) {
      el = pool[0];
      for (const item of pool) {
        if (item.currentTime > el.currentTime) el = item;
      }
    }
    try {
      el.pause();
      el.currentTime = 0;
      el.muted = false;
      el.volume = clamp(vol, 0, 1);
      const pr = el.play();
      if (pr && typeof pr.then === "function") {
        pr.then(
          () => {
            this.clipUnlocked[name] = true;
          },
          () => {
            if (name === "voice") this.playVoiceWeb();
          },
        );
      }
      return true;
    } catch {
      return false;
    }
  }

  private playVoiceWeb() {
    if (!this.prefs.sfxOn) return;
    const ac = this.ensureContext();
    if (!ac || !this.sfxBus) return;
    if (!this.voiceBuf) {
      this.voicePendingAt = performance.now();
      this.loadVoiceBuffer();
      return;
    }
    try {
      const src = ac.createBufferSource();
      src.buffer = this.voiceBuf;
      const g = ac.createGain();
      g.gain.value = 1.4;
      src.connect(g);
      g.connect(this.sfxBus);
      src.start(0);
    } catch {
      // ignore
    }
  }

  playSkide() {
    if (!this.prefs.sfxOn) return;
    if (!this.playClip("voice", 1)) {
      this.playVoiceWeb();
    }
  }

  testSound() {
    this.prefs.sfxOn = true;
    savePrefs(this.prefs);
    if (this.sfxBus) this.sfxBus.gain.value = 1.1;
    this.unlock();
    this.playSkide();
    window.setTimeout(() => this.playBell(0.42), 850);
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
    this.playClip("bell", clamp(vol * 2.1, 0.3, 1));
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
    this.playClip("hit", clamp(k, 0.35, 1));
    if (!this.ac) return;
    const now = this.ac.currentTime;
    if (now - this.lastClack < 0.028) return;
    this.lastClack = now;
    const v = clamp(k, 0.18, 1);
    this.noise(0.065, { type: "highpass", f: 3000, vol: 0.28 * v });
    this.wood(1700 + Math.random() * 1400, 0.2 * v, 0.12);
    this.tone(300 + Math.random() * 100, 0.1, { type: "sine", to: 140, vol: 0.16 * v });
  }

  thud() {
    if (!this.prefs.sfxOn) return;
    this.playClip("hit", 0.72);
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

      // Little sparkle chime after the toot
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
    this.noise(0.35, { type: "lowpass", f: 400, to: 120, vol: 0.35 });
    this.tone(140, 0.3, { type: "square", to: 70, vol: 0.06 });
    this.slideWhistleDown();
    if (Math.random() < 0.45) {
      window.setTimeout(() => this.fartPffft(), 420);
    }
  }

  sad() {
    [64, 63, 62, 61].forEach((m, i) =>
      this.tone(mf(m - 12), i === 3 ? 0.75 : 0.3, { type: "sawtooth", vol: 0.055, delay: i * 0.28 }),
    );
  }

  spare() {
    this.cowbell(0.34, 0.3, 0);
    this.cowbell(0.38, 1.2, 0.16);
    this.partyHorn();
    [67, 72, 76, 79].forEach((m, i) =>
      this.tone(mf(m), 0.3, { type: "triangle", vol: 0.14, delay: i * 0.08 }),
    );
  }

  strike() {
    [0, 0.13, 0.26, 0.39].forEach((d) => this.cowbell(0.34, 0.35, d));
    this.cowbell(0.42, 2.0, 0.55);
    this.cowbell(0.25, 2.0, 0.55, 1.5);
    window.setTimeout(() => this.partyHorn(), 220);
    [60, 64, 67, 72, 76, 79, 84].forEach((m, i) => {
      this.tone(mf(m), 0.35, { type: "square", vol: 0.05, delay: i * 0.065 });
      this.tone(mf(m), 0.4, { type: "triangle", vol: 0.12, delay: i * 0.065 });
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
