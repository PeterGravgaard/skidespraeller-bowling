import { useEffect, useRef, useState } from "react";
import { applyRollToGame } from "../shared/scoring";
import {
  clamp,
  computeAiThrow,
  mulberry32,
  pinSnapsFromMask,
  simulateThrow,
} from "../shared/simulation";
import {
  FULL_RACK_MASK,
  createPlayerState,
  type AiLevel,
  type AvatarId,
  type BallSnap,
  type PinSnap,
  type PlayerConfig,
  type PlayerState,
  type ReactionMessage,
  type RoomSnapshot,
  type ThrowInput,
  type ThrowReplay,
} from "../shared/types";
import { soundEngine } from "./audio/soundEngine";
import { AudioControls, type FunnySoundId } from "./components/AudioControls";
import { AvatarBadge } from "./components/AvatarBadge";
import { GameOverModal } from "./components/GameOverModal";
import { LocalSetupModal } from "./components/LocalSetupModal";
import { MenuScreen } from "./components/MenuScreen";
import { OnlineLobby } from "./components/OnlineLobby";
import { Scoreboard } from "./components/Scoreboard";
import { bannerForRoll, localBanter } from "./game/banter";
import {
  BowlingRenderer3D,
  computeSwipeThrow,
  interpolateReplayFrame,
  type ActiveDrag,
  type BannerState,
} from "./game/renderer3d";
import { recordGameResults } from "./game/storage";
import { MultiplayerClient, type ConnState } from "./net/multiplayerClient";

type Screen = "menu" | "local_setup" | "online_lobby" | "playing" | "over";
type PlayPhase = "aim" | "replay" | "sweep";

interface ToastReaction {
  id: string;
  avatar: AvatarId;
  color: string;
  name?: string;
  text: string;
  remaining: number;
}

const KIDS_PREF_KEY = "skidespraeller_kids_v1";

function loadKidsMode(): boolean {
  try {
    return localStorage.getItem(KIDS_PREF_KEY) === "1";
  } catch {
    return false;
  }
}

const SPECTATOR_REACTIONS = [
  { emoji: "🔔", text: "Koklokke!" },
  { emoji: "🌟", text: "Du er så god!" },
  { emoji: "🤣", text: "Haha!" },
  { emoji: "🎺", text: "Wah-wah!" },
  { emoji: "🥁", text: "Ba-dum!" },
  { emoji: "👏", text: "Jubel!" },
  { emoji: "💨", text: "Prut!" },
  { emoji: "🦆", text: "Rap-rap!" },
  { emoji: "🐮", text: "Muh!" },
  { emoji: "🧸", text: "Piv!" },
  { emoji: "🐰", text: "Boing!" },
  { emoji: "🤪", text: "Skidespræller!" },
];

const QUICK_ROSTER: PlayerConfig[] = [
  { id: "bo", name: "Bo", avatar: "bo", color: "#3aa0ff", isAi: false },
  { id: "vanessa", name: "Vanessa", avatar: "vanessa", color: "#ff5fa8", isAi: false },
];

function voiceForPlayer(avatar: AvatarId | undefined): "bo" | "vanessa" | "auto" {
  // Always hear optagelse #4 (Vanessa) on Vanessa/bunny/unicorn, and mix it in ~40% on Bo so both voices shine!
  if (avatar === "vanessa" || avatar === "bunny" || avatar === "unicorn") return "vanessa";
  if (avatar === "bo") return Math.random() < 0.4 ? "vanessa" : "bo";
  return "auto";
}

function idleBall(x: number): BallSnap {
  return { x, z: 0, rot: 0, gut: false, gone: false };
}

function getInitialRoomParam(): string | undefined {
  try {
    const raw = new URLSearchParams(window.location.search).get("room");
    if (raw && raw.trim().length > 0) return raw.trim().toUpperCase().slice(0, 4);
  } catch {
    // ignore
  }
  return undefined;
}

interface GameEngineRef {
  screen: Screen;
  mode: "local" | "online";
  phase: PlayPhase;
  players: PlayerState[];
  cur: number;
  standingMask: number;
  currentIsSplit: boolean;
  aimX: number;
  ball: BallSnap;
  pins: PinSnap[];
  drag: ActiveDrag | null;
  // Active replay playback
  replay: ThrowReplay | null;
  replayTime: number;
  replayEventIdx: number;
  saidSkide: boolean;
  bonusSoundPlayed: boolean;
  sweepTimer: number;
  sweepDelay: number;
  banner: BannerState | null;
  reaction: ToastReaction | null;
  aiTimer: number;
  pendingOutcome: {
    nextCur: number;
    nextStandingMask: number;
    nextIsSplit: boolean;
    gameOver: boolean;
    streakCount: number;
  } | null;
  pendingOnlineState: RoomSnapshot | null;
  showHint: boolean;
  kidsMode: boolean;
  myPlayerId: string | null;
  hostId: string | null;
  lastAimSent: number;
  overRecorded: boolean;
  newRecord: boolean;
  streakBannerShown: boolean;
}

export default function App() {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hudCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<BowlingRenderer3D | null>(null);
  const netRef = useRef<MultiplayerClient | null>(null);

  const [uiScreen, setUiScreen] = useState<Screen>("menu");
  const [connState, setConnState] = useState<ConnState>("disconnected");
  const [onlineRoom, setOnlineRoom] = useState<RoomSnapshot | null>(null);
  const [onlinePlayerId, setOnlinePlayerId] = useState<string | null>(null);
  const [onlineError, setOnlineError] = useState<string | null>(null);
  const [initialRoomCode] = useState<string | undefined>(getInitialRoomParam);
  const [sfxOn, setSfxOn] = useState(soundEngine.sfxEnabled);
  const [musicOn, setMusicOn] = useState(soundEngine.musicEnabled);
  const [kidsMode, setKidsMode] = useState<boolean>(loadKidsMode);
  const [hasPausedLocal, setHasPausedLocal] = useState(false);
  const [, setVersion] = useState(0);

  const forceUi = () => setVersion((v) => v + 1);

  const gRef = useRef<GameEngineRef>({
    screen: "menu",
    mode: "local",
    phase: "aim",
    players: QUICK_ROSTER.map(createPlayerState),
    cur: 0,
    standingMask: FULL_RACK_MASK,
    currentIsSplit: false,
    aimX: 0,
    ball: idleBall(0),
    pins: pinSnapsFromMask(FULL_RACK_MASK),
    drag: null,
    replay: null,
    replayTime: 0,
    replayEventIdx: 0,
    saidSkide: false,
    bonusSoundPlayed: false,
    sweepTimer: 0,
    sweepDelay: 1.0,
    banner: null,
    reaction: null,
    aiTimer: 0,
    pendingOutcome: null,
    pendingOnlineState: null,
    showHint: true,
    kidsMode: loadKidsMode(),
    myPlayerId: null,
    hostId: null,
    lastAimSent: 0,
    overRecorded: false,
    newRecord: false,
    streakBannerShown: false,
  });

  const setBanner = (title: string, subtitle: string, duration = 1.9) => {
    gRef.current.banner = { title, subtitle, t: 0, duration };
  };

  const showReaction = (avatar: AvatarId, color: string, text: string, name?: string) => {
    gRef.current.reaction = {
      id: `${Date.now()}-${Math.random()}`,
      avatar,
      color,
      name,
      text,
      remaining: 2.9,
    };
    forceUi();
  };

  const applyServerSnapshot = (snap: RoomSnapshot) => {
    const g = gRef.current;
    g.hostId = snap.hostId;
    setOnlineRoom(snap);

    if (snap.phase === "lobby") {
      if (g.screen !== "online_lobby") {
        g.screen = "online_lobby";
        setUiScreen("online_lobby");
      }
      g.players = snap.players;
      g.cur = snap.cur;
      g.standingMask = snap.standingMask;
      g.currentIsSplit = snap.currentIsSplit;
      g.pins = pinSnapsFromMask(snap.standingMask);
      g.ball = idleBall(0);
      g.replay = null;
      g.phase = "aim";
      g.overRecorded = false;
      forceUi();
      return;
    }

    if (snap.phase === "playing") {
      g.mode = "online";
      // If user intentionally paused into the Menu, keep updating silently in background!
      if (g.screen === "menu") {
        g.players = snap.players;
        g.cur = snap.cur;
        g.standingMask = snap.standingMask;
        g.currentIsSplit = snap.currentIsSplit;
        g.aimX = snap.players[snap.cur]?.aimX ?? 0;
        forceUi();
        return;
      }
      if (g.screen !== "playing") {
        g.screen = "playing";
        setUiScreen("playing");
        g.overRecorded = false;
        g.newRecord = false;
        g.showHint = true;
      }
      // If a throw replay/sweep is playing locally, defer committing turn state until sweep ends
      if (g.phase === "replay" || g.phase === "sweep") {
        g.pendingOnlineState = snap;
        return;
      }
      g.players = snap.players;
      g.cur = snap.cur;
      g.standingMask = snap.standingMask;
      g.currentIsSplit = snap.currentIsSplit;
      g.aimX = snap.players[snap.cur]?.aimX ?? 0;
      g.ball = idleBall(g.aimX);
      g.pins = pinSnapsFromMask(snap.standingMask);
      g.phase = "aim";
      forceUi();
      return;
    }

    if (snap.phase === "finished") {
      g.mode = "online";
      if (g.phase === "replay" || g.phase === "sweep") {
        g.pendingOnlineState = snap;
        return;
      }
      g.players = snap.players;
      g.cur = snap.cur;
      g.screen = "over";
      setUiScreen("over");
      if (!g.overRecorded) {
        g.overRecorded = true;
        g.newRecord = recordGameResults(g.players);
        soundEngine.over();
        rendererRef.current?.spawnConfetti(100, true);
      }
      forceUi();
    }
  };

  const beginReplay = (
    replay: ThrowReplay,
    streakCount: number,
    serverReaction?: { who: number; text: string },
  ) => {
    const g = gRef.current;
    g.replay = replay;
    g.replayTime = 0;
    g.replayEventIdx = 0;
    g.saidSkide = false;
    g.bonusSoundPlayed = false;
    g.phase = "replay";
    g.drag = null;
    g.showHint = false;
    g.streakBannerShown = false;
    rendererRef.current?.triggerThrowLean();
    soundEngine.whoosh(replay.input.power / 11);
    soundEngine.playThrowFlair(replay.input.power, replay.input.spin);
    soundEngine.rumbleStart();

    // Store banter/streak preview for end of roll
    const player = g.players[replay.playerIndex];
    const finishInfo = {
      streakCount,
      serverReaction,
      playerName: player?.name ?? "Spiller",
    };
    (g as unknown as { _finishInfo?: typeof finishInfo })._finishInfo = finishInfo;
    forceUi();
  };

  const finishReplayIntoSweep = () => {
    const g = gRef.current;
    const replay = g.replay;
    if (!replay) return;

    soundEngine.rumbleStop();
    const info = (g as unknown as { _finishInfo?: { streakCount: number; serverReaction?: { who: number; text: string }; playerName: string } })._finishInfo;

    // Trigger voice if any pin fell and it wasn't triggered yet
    if (replay.knocked > 0 && !g.saidSkide) {
      g.saidSkide = true;
      soundEngine.playSkide(voiceForPlayer(g.players[replay.playerIndex]?.avatar));
    }

    const pName = info?.playerName ?? g.players[replay.playerIndex]?.name ?? "Spiller";
    const streak = info?.streakCount ?? g.pendingOutcome?.streakCount ?? 0;

    // Dramatic banners & celebrations
    const bn = bannerForRoll(
      replay.resultKind,
      pName,
      replay.knocked,
      streak,
      replay.leftSplit,
    );
    const bigCelebration =
      replay.resultKind === "strike" ||
      replay.resultKind === "spare" ||
      replay.resultKind === "split_spare";

    setBanner(bn.title, bn.subtitle, bigCelebration ? 2.1 : 1.55);

    if (replay.resultKind === "strike") {
      soundEngine.strike(streak);
      if (g.kidsMode) window.setTimeout(() => soundEngine.giggle(), 480);
      rendererRef.current?.spawnStrikeCelebration(streak);
      rendererRef.current?.addShake(0.6);
    } else if (replay.resultKind === "split_spare" || replay.resultKind === "spare") {
      soundEngine.spare();
      if (g.kidsMode) window.setTimeout(() => soundEngine.giggle(), 360);
      rendererRef.current?.spawnSpareBurst();
      rendererRef.current?.triggerBunnyJump(1.6);
      rendererRef.current?.addShake(0.3);
    } else if (replay.resultKind === "gutter") {
      // gutter() already played wah-wah / haha / haha_rende when the ball dropped into the gutter!
    } else if (replay.resultKind === "miss") {
      soundEngine.sad();
    } else {
      soundEngine.playRollOutcomeFlair(
        replay.resultKind,
        replay.knocked,
        replay.leftSplit,
        g.kidsMode,
      );
    }
    if (replay.resultKind === "spare" || replay.resultKind === "split_spare") {
      soundEngine.playRollOutcomeFlair(replay.resultKind, replay.knocked, false, g.kidsMode);
    }

    // Banter comic bubble
    const banter =
      info?.serverReaction ??
      localBanter(g.players, replay.playerIndex, replay.resultKind, replay.knocked, streak);
    if (banter && g.players[banter.who]) {
      const bp = g.players[banter.who];
      showReaction(bp.avatar, bp.color, banter.text);
    }

    g.phase = "sweep";
    g.sweepTimer = 0;
    g.sweepDelay = bigCelebration ? 1.55 : 0.9;
    forceUi();
  };

  const commitAfterSweep = () => {
    const g = gRef.current;

    if (g.mode === "online") {
      if (g.pendingOnlineState) {
        const snap = g.pendingOnlineState;
        g.pendingOnlineState = null;
        g.phase = "aim";
        applyServerSnapshot(snap);
      } else {
        // Server state will arrive shortly; stay ready
        g.phase = "aim";
        g.pins = pinSnapsFromMask(g.standingMask);
        g.ball = idleBall(g.aimX);
      }
      g.replay = null;
      forceUi();
      return;
    }

    // Local mode: commit pending outcome
    const out = g.pendingOutcome;
    g.pendingOutcome = null;
    g.replay = null;

    if (!out) {
      g.phase = "aim";
      forceUi();
      return;
    }

    if (out.gameOver) {
      g.screen = "over";
      setUiScreen("over");
      g.overRecorded = true;
      g.newRecord = recordGameResults(g.players);
      soundEngine.over();
      rendererRef.current?.spawnConfetti(105, true);
      forceUi();
      return;
    }

    g.cur = out.nextCur;
    g.standingMask = out.nextStandingMask;
    g.currentIsSplit = out.nextIsSplit;
    g.aimX = g.players[g.cur]?.aimX ?? 0;
    g.ball = idleBall(g.aimX);
    g.pins = pinSnapsFromMask(g.standingMask);
    g.phase = "aim";
    g.aiTimer = 0;
    forceUi();
  };

  const executeLocalThrow = (input: ThrowInput) => {
    const g = gRef.current;
    if (g.screen !== "playing" || g.phase !== "aim") return;
    const seed = Math.floor(Math.random() * 2_000_000_000) + 1;
    const replay = simulateThrow(input, g.standingMask, g.cur, seed, g.currentIsSplit);

    const outcome = applyRollToGame(
      g.players,
      g.cur,
      g.standingMask,
      replay.knocked,
      replay.standingAfterMask,
      g.currentIsSplit,
      replay.resultKind === "gutter",
    );
    g.pendingOutcome = outcome;
    g.players[g.cur].aimX = input.x;
    beginReplay(replay, outcome.streakCount);
  };

  const startLocalGame = (roster: PlayerConfig[]) => {
    soundEngine.unlock();
    soundEngine.click();
    const g = gRef.current;
    if (onlineRoom && netRef.current) {
      netRef.current.leaveRoom();
      setOnlineRoom(null);
      setOnlinePlayerId(null);
      g.myPlayerId = null;
    }
    setHasPausedLocal(false);
    g.mode = "local";
    g.players = roster.map(createPlayerState);
    g.cur = 0;
    g.standingMask = FULL_RACK_MASK;
    g.currentIsSplit = false;
    g.aimX = 0;
    g.ball = idleBall(0);
    g.pins = pinSnapsFromMask(FULL_RACK_MASK);
    g.drag = null;
    g.replay = null;
    g.pendingOutcome = null;
    g.pendingOnlineState = null;
    g.phase = "aim";
    g.banner = null;
    g.reaction = null;
    g.aiTimer = 0;
    g.showHint = true;
    g.overRecorded = false;
    g.newRecord = false;
    g.screen = "playing";
    setUiScreen("playing");
    rendererRef.current?.resetCamera();
    forceUi();
  };

  const isMyLocalOrOnlineTurn = (): boolean => {
    const g = gRef.current;
    if (g.screen !== "playing" || g.phase !== "aim") return false;
    const active = g.players[g.cur];
    if (!active || active.isAi) return false;
    if (g.mode === "online") {
      return active.id === g.myPlayerId;
    }
    return true;
  };

  const pauseToMenu = () => {
    const g = gRef.current;
    soundEngine.rumbleStop();
    if (g.mode === "local" && g.screen === "playing") {
      setHasPausedLocal(true);
    }
    g.drag = null;
    g.screen = "menu";
    setUiScreen("menu");
    forceUi();
  };

  const resumeActiveGame = () => {
    soundEngine.unlock();
    soundEngine.click();
    const g = gRef.current;
    if (onlineRoom) {
      if (onlineRoom.phase === "playing") {
        g.mode = "online";
        g.players = onlineRoom.players;
        g.cur = onlineRoom.cur;
        g.standingMask = onlineRoom.standingMask;
        g.currentIsSplit = onlineRoom.currentIsSplit;
        g.aimX = onlineRoom.players[onlineRoom.cur]?.aimX ?? 0;
        g.ball = idleBall(g.aimX);
        g.pins = pinSnapsFromMask(onlineRoom.standingMask);
        g.phase = "aim";
        g.replay = null;
        g.screen = "playing";
        setUiScreen("playing");
        forceUi();
        return;
      }
      if (onlineRoom.phase === "lobby") {
        g.screen = "online_lobby";
        setUiScreen("online_lobby");
        forceUi();
        return;
      }
      if (onlineRoom.phase === "finished") {
        g.screen = "over";
        setUiScreen("over");
        forceUi();
        return;
      }
    }
    if (hasPausedLocal) {
      g.mode = "local";
      g.screen = "playing";
      setUiScreen("playing");
      forceUi();
    }
  };

  const leaveAndReturnToMenu = () => {
    const g = gRef.current;
    soundEngine.rumbleStop();
    setHasPausedLocal(false);
    if (netRef.current && (g.mode === "online" || onlineRoom)) {
      netRef.current.leaveRoom();
      setOnlineRoom(null);
      setOnlinePlayerId(null);
      g.myPlayerId = null;
    }
    g.screen = "menu";
    g.mode = "local";
    g.phase = "aim";
    g.drag = null;
    g.replay = null;
    g.pendingOutcome = null;
    g.pendingOnlineState = null;
    g.banner = null;
    g.reaction = null;
    g.pins = pinSnapsFromMask(FULL_RACK_MASK);
    g.ball = idleBall(0);
    rendererRef.current?.resetCamera();
    setUiScreen("menu");
    forceUi();
  };

  // Setup WebSocket client once
  useEffect(() => {
    const client = new MultiplayerClient();
    netRef.current = client;

    client.setListeners({
      onConnChange: (state) => setConnState(state),
      onRoomJoined: (_code, pid, snap) => {
        gRef.current.myPlayerId = pid;
        setOnlinePlayerId(pid);
        setOnlineError(null);
        applyServerSnapshot(snap);
      },
      onRoomState: (snap) => {
        applyServerSnapshot(snap);
      },
      onAimUpdate: (playerIndex, aimX) => {
        const g = gRef.current;
        if (g.mode !== "online" || g.phase !== "aim") return;
        if (playerIndex === g.cur && g.players[g.cur]?.id !== g.myPlayerId) {
          g.aimX = aimX;
          g.ball = idleBall(aimX);
        }
      },
      onThrowBroadcast: (replay, streakCount, reaction) => {
        if (gRef.current.mode === "online") {
          beginReplay(replay, streakCount, reaction);
        }
      },
      onReaction: (reaction: ReactionMessage) => {
        if (reaction.emoji === "🔔") soundEngine.playBell(0.32);
        else if (reaction.emoji === "🌟") soundEngine.sayGood();
        else if (reaction.emoji === "🤣") soundEngine.laugh();
        else if (reaction.emoji === "🎺") soundEngine.sadTrombone();
        else if (reaction.emoji === "🥁") soundEngine.baDumTss();
        else if (reaction.emoji === "👏") soundEngine.crowdCheer();
        else if (reaction.emoji === "💨") soundEngine.fartPffft();
        else if (reaction.emoji === "🦆") soundEngine.duckQuack();
        else if (reaction.emoji === "🐮") soundEngine.mooCow();
        else if (reaction.emoji === "🧸") soundEngine.squeakyToy();
        else if (reaction.emoji === "🐰") {
          soundEngine.boing();
          rendererRef.current?.triggerBunnyJump(1.4);
        } else if (reaction.emoji === "🤪") soundEngine.playSkide("auto");
        showReaction(
          reaction.avatar,
          reaction.color,
          `${reaction.emoji} ${reaction.text}`.trim(),
          reaction.playerName,
        );
      },
      onError: (message) => {
        setOnlineError(message);
      },
    });

    // If URL had ?room=XXXX, connect immediately and open lobby
    if (initialRoomCode) {
      client.connect();
      gRef.current.screen = "online_lobby";
      setUiScreen("online_lobby");
    }

    return () => {
      client.disconnect();
    };
  }, [initialRoomCode]);

  // Setup Canvas renderer + game loop + pointer/keyboard input
  useEffect(() => {
    const root = rootRef.current;
    const cv = canvasRef.current;
    const hudCv = hudCanvasRef.current;
    if (!root || !cv || !hudCv) return;

    const renderer = new BowlingRenderer3D(cv, hudCv);
    rendererRef.current = renderer;

    const handleResize = () => {
      const r = root.getBoundingClientRect();
      renderer.resize(r.width || window.innerWidth, r.height || window.innerHeight);
    };
    handleResize();

    let raf = 0;
    let last = performance.now();
    let dead = false;

    const loop = (now: number) => {
      if (dead) return;
      const dt = Math.min(0.033, (now - last) / 1000);
      last = now;

      const g = gRef.current;

      // Banner & reaction timers
      if (g.banner) {
        g.banner.t += dt;
        if (g.banner.t >= g.banner.duration) g.banner = null;
      }
      if (g.reaction) {
        g.reaction.remaining -= dt;
        if (g.reaction.remaining <= 0) {
          g.reaction = null;
          forceUi();
        }
      }

      // Local AI turn logic
      if (g.mode === "local" && g.screen === "playing" && g.phase === "aim") {
        const curPlayer = g.players[g.cur];
        if (curPlayer?.isAi) {
          g.aiTimer += dt;
          if (g.aiTimer > 0.5) {
            const target = clamp(Math.sin(g.aiTimer * 3.1) * 0.16, -0.35, 0.35);
            g.aimX += (target - g.aimX) * Math.min(1, 4 * dt);
            g.ball = idleBall(g.aimX);
          }
          if (g.aiTimer > 1.75) {
            g.aiTimer = 0;
            const rng = mulberry32(Math.floor(Math.random() * 2_000_000_000) + 1);
            const aiInput = computeAiThrow(g.standingMask, curPlayer.aiLevel ?? "normal", rng);
            aiInput.bumpers = g.kidsMode;
            g.aimX = aiInput.x;
            executeLocalThrow(aiInput);
          }
        }
      }

      // Replay playback with dramatic strike slow-motion!
      let slowMoActive = false;
      if (g.phase === "replay" && g.replay) {
        const rp = g.replay;
        const impactT = rp.strikeImpactTime;
        let speed = 1.0;
        if (rp.resultKind === "strike" && impactT !== null) {
          if (g.replayTime >= impactT - 0.05 && g.replayTime <= impactT + 0.42) {
            speed = 0.38;
            slowMoActive = true;
          }
        }
        g.replayTime += dt * speed;

        // Fire synchronized simulation events
        while (
          g.replayEventIdx < rp.events.length &&
          rp.events[g.replayEventIdx].t <= g.replayTime
        ) {
          const ev = rp.events[g.replayEventIdx++];
          if (ev.kind === "clack") {
            soundEngine.clack(ev.power);
            renderer.spawnImpact(ev.x, ev.z, ev.power);
            renderer.addShake(Math.min(0.28, ev.power * 0.25));
          } else if (ev.kind === "topple") {
            soundEngine.playBell(0.3);
            if (!g.saidSkide) {
              g.saidSkide = true;
              soundEngine.playSkide(voiceForPlayer(g.players[rp.playerIndex]?.avatar));
            } else if (!g.bonusSoundPlayed) {
              g.bonusSoundPlayed = true;
              soundEngine.playPinBonus(g.kidsMode);
            }
          } else if (ev.kind === "thud") {
            soundEngine.thud();
            renderer.spawnImpact(ev.x, ev.z, 0.45);
          } else if (ev.kind === "gutter") {
            soundEngine.gutter();
          } else if (ev.kind === "boing") {
            soundEngine.playBumperBounce();
            renderer.spawnRainbowBoing(ev.x, ev.z);
            renderer.triggerBumperFlash(ev.x < 0 ? -1 : 1);
            renderer.triggerBunnyJump(0.9);
          } else if (ev.kind === "clink") {
            soundEngine.clink(ev.power);
          }
        }

        const interp = interpolateReplayFrame(rp, g.replayTime);
        g.ball = interp.ball;
        g.pins = interp.pins;

        // Rumble proportional to ball speed / gutter
        if (g.ball.gone) {
          soundEngine.rumbleSet(0);
        } else if (g.ball.gut) {
          soundEngine.rumbleSet(0.55);
        } else {
          soundEngine.rumbleSet(clamp(rp.input.power / 10, 0.35, 1));
        }

        if (g.replayTime >= rp.duration) {
          finishReplayIntoSweep();
        }
      } else if (g.phase === "sweep") {
        const prev = g.sweepTimer;
        g.sweepTimer += dt;
        if (prev < g.sweepDelay && g.sweepTimer >= g.sweepDelay) {
          soundEngine.sweep();
        }
        if (g.sweepTimer >= g.sweepDelay + 0.92) {
          commitAfterSweep();
        }
      }

      const active = g.players[g.cur] ?? g.players[0];
      const activeRoll = active
        ? Math.max(1, Math.min(3, (active.frames[active.frame] || []).length + 1))
        : 1;
      const sweepProgress =
        g.phase === "sweep" && g.sweepTimer >= g.sweepDelay
          ? clamp((g.sweepTimer - g.sweepDelay) / 0.9, 0, 1)
          : 0;

      renderer.render(
        {
          mode:
            g.screen === "menu" || g.screen === "local_setup" || g.screen === "online_lobby"
              ? "menu"
              : g.screen === "over"
                ? "over"
                : g.phase === "sweep"
                  ? "sweep"
                  : g.phase === "replay"
                    ? "replay"
                    : "aim",
          activePlayerName: active?.name ?? "Bo",
          activePlayerAvatar: active?.avatar ?? "bo",
          activePlayerColor: active?.color ?? "#3aa0ff",
          activeIsAi: !!active?.isAi,
          activeFrame: active?.frame ?? 0,
          activeRoll,
          aimX: g.aimX,
          canInteract: isMyLocalOrOnlineTurn(),
          ball: g.ball,
          pins: g.pins,
          drag: g.drag,
          sweepProgress,
          banner: g.banner,
          slowMoActive,
          kidsMode: g.kidsMode,
        },
        dt,
      );

      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    const getPt = (e: PointerEvent) => {
      const r = cv.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };

    const emitAim = (x: number) => {
      const g = gRef.current;
      g.aimX = x;
      g.ball = idleBall(x);
      if (g.players[g.cur]) g.players[g.cur].aimX = x;
      if (g.mode === "online" && netRef.current) {
        const now = performance.now();
        if (now - g.lastAimSent > 60) {
          g.lastAimSent = now;
          netRef.current.send({ type: "aim_update", aimX: x });
        }
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      soundEngine.unlock();
      if (!isMyLocalOrOnlineTurn()) return;
      if (e.cancelable) e.preventDefault();
      const p = getPt(e);
      const x = clamp(renderer.laneXFromScreen(p.x), -0.54, 0.54);
      const mode: ActiveDrag["mode"] = renderer.isInPositionZone(p.y) ? "position" : "aim";
      gRef.current.drag = {
        mode,
        sx: p.x,
        sy: p.y,
        pts: [{ x: p.x, y: p.y, t: performance.now() }],
      };
      emitAim(x);
      try {
        cv.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const d = gRef.current.drag;
      if (!d) return;
      const p = getPt(e);
      const now = performance.now();
      d.pts.push({ x: p.x, y: p.y, t: now });
      if (d.pts.length > 40) d.pts.shift();

      if (d.mode === "position") {
        // If user starts dragging decisively upward from bottom zone, switch smoothly to swipe aiming!
        if (p.y - d.sy < -34) {
          d.mode = "aim";
          d.sx = p.x;
          d.sy = p.y;
          d.pts = [{ x: p.x, y: p.y, t: now }];
        } else {
          emitAim(clamp(renderer.laneXFromScreen(p.x), -0.54, 0.54));
        }
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const g = gRef.current;
      const d = g.drag;
      if (!d) return;
      g.drag = null;
      soundEngine.unlock();
      if (!isMyLocalOrOnlineTurn()) return;

      const p = getPt(e);
      d.pts.push({ x: p.x, y: p.y, t: performance.now() });

      if (d.mode === "position") {
        return; // Just repositioned ball horizontally
      }

      const shot = computeSwipeThrow(d, g.aimX);
      if (!shot) {
        setBanner("👆", "Swipe opad for at kaste!", 1.1);
        return;
      }

      const fullShot: ThrowInput = { ...shot, bumpers: g.kidsMode };
      if (g.mode === "online") {
        netRef.current?.send({ type: "throw_ball", input: fullShot });
        // Optimistic lock until server broadcasts replay
        g.showHint = false;
      } else {
        executeLocalThrow(fullShot);
      }
    };

    const onPointerCancel = () => {
      gRef.current.drag = null;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (!isMyLocalOrOnlineTurn()) return;
      const g = gRef.current;
      if (e.code === "ArrowLeft") {
        emitAim(clamp(g.aimX - 0.05, -0.54, 0.54));
      } else if (e.code === "ArrowRight") {
        emitAim(clamp(g.aimX + 0.05, -0.54, 0.54));
      } else if (e.code === "Space" || e.code === "ArrowUp") {
        e.preventDefault();
        const shot: ThrowInput = { x: g.aimX, ang: -g.aimX * 0.055, power: 8.8, spin: 0, bumpers: g.kidsMode };
        if (g.mode === "online") {
          netRef.current?.send({ type: "throw_ball", input: shot });
        } else {
          executeLocalThrow(shot);
        }
      }
    };

    const unlockGesture = () => soundEngine.unlock();
    const gestureEvs = ["touchstart", "pointerdown", "click"];
    gestureEvs.forEach((ev) =>
      window.addEventListener(ev, unlockGesture, { passive: true, capture: true }),
    );
    cv.addEventListener("pointerdown", onPointerDown, { passive: false });
    cv.addEventListener("pointermove", onPointerMove, { passive: false });
    cv.addEventListener("pointerup", onPointerUp);
    cv.addEventListener("pointercancel", onPointerCancel);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", handleResize);

    return () => {
      dead = true;
      cancelAnimationFrame(raf);
      gestureEvs.forEach((ev) => window.removeEventListener(ev, unlockGesture, { capture: true }));
      cv.removeEventListener("pointerdown", onPointerDown);
      cv.removeEventListener("pointermove", onPointerMove);
      cv.removeEventListener("pointerup", onPointerUp);
      cv.removeEventListener("pointercancel", onPointerCancel);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", handleResize);
      renderer.dispose();
      soundEngine.rumbleStop();
    };
  }, []);

  const g = gRef.current;
  const isOnline = g.mode === "online";
  const isHost = !!(isOnline && onlinePlayerId && g.hostId === onlinePlayerId);
  const myTurnNow =
    uiScreen === "playing" &&
    g.phase === "aim" &&
    !g.players[g.cur]?.isAi &&
    (!isOnline || g.players[g.cur]?.id === onlinePlayerId);

  const openOnlineLobby = () => {
    soundEngine.unlock();
    soundEngine.click();
    setOnlineError(null);
    if (onlineRoom && onlineRoom.phase === "playing") {
      resumeActiveGame();
      return;
    }
    netRef.current?.connect();
    gRef.current.screen = "online_lobby";
    setUiScreen("online_lobby");
  };

  const handleToggleSfx = () => {
    const next = !sfxOn;
    setSfxOn(next);
    soundEngine.setSfxEnabled(next);
  };

  const handleToggleMusic = () => {
    const next = !musicOn;
    setMusicOn(next);
    soundEngine.setMusicEnabled(next);
  };

  const handleToggleKidsMode = () => {
    soundEngine.unlock();
    const next = !kidsMode;
    setKidsMode(next);
    gRef.current.kidsMode = next;
    try {
      localStorage.setItem(KIDS_PREF_KEY, next ? "1" : "0");
    } catch {
      // ignore
    }
    if (next) {
      soundEngine.bunnyHop();
      rendererRef.current?.triggerBunnyJump(1.6);
      setBanner("🐰 BØRNE-SJOV!", "Kaniner, regnbue & bander er TIL!", 1.5);
    } else {
      soundEngine.click();
    }
  };

  const handlePlayFunny = (sound: FunnySoundId) => {
    soundEngine.unlock();
    if (sound === "vanessa") soundEngine.playSkide("vanessa");
    else if (sound === "bo") soundEngine.playSkide("bo");
    else if (sound === "du_er_god") soundEngine.sayGood();
    else if (sound === "haha") soundEngine.laugh();
    else if (sound === "trombone") soundEngine.sadTrombone();
    else if (sound === "rimshot") soundEngine.baDumTss();
    else if (sound === "fart") soundEngine.fartPffft();
    else if (sound === "duck") soundEngine.duckQuack();
    else if (sound === "moo") soundEngine.mooCow();
    else if (sound === "squeak") soundEngine.squeakyToy();
    else if (sound === "cheer") soundEngine.crowdCheer();
    else if (sound === "boing") {
      soundEngine.boing();
      rendererRef.current?.triggerBunnyJump(1.2);
    }
  };

  const handleTestSound = () => {
    soundEngine.testSound();
    setSfxOn(true);
  };

  const handleRematch = () => {
    soundEngine.unlock();
    soundEngine.click();
    if (isOnline) {
      netRef.current?.send({ type: "rematch" });
    } else {
      startLocalGame(
        g.players.map((p) => ({
          id: p.id,
          name: p.name,
          avatar: p.avatar,
          color: p.color,
          isAi: p.isAi,
          aiLevel: p.aiLevel,
        })),
      );
    }
  };

  return (
    <div ref={rootRef} className="app-root">
      <canvas ref={canvasRef} className="game-canvas" />
      <canvas
        ref={hudCanvasRef}
        className="game-canvas"
        style={{ pointerEvents: "none" }}
      />

      {isOnline && uiScreen === "playing" && connState !== "connected" && (
        <div className="conn-pill">
          {connState === "connecting" ? "Forbinder igen..." : "Offline – prøver igen"}
        </div>
      )}

      {(uiScreen === "playing" || uiScreen === "over") && (
        <Scoreboard
          players={g.players}
          cur={g.cur}
          roomCode={isOnline ? onlineRoom?.code : null}
          isMyTurn={isOnline && myTurnNow}
          isOver={uiScreen === "over"}
        />
      )}

      {uiScreen === "playing" && g.showHint && myTurnNow && (
        <div className="hint-pill">👆 Swipe opad · træk nederst for at flytte</div>
      )}

      {uiScreen === "playing" && isOnline && !myTurnNow && (
        <div className="spectator-bar" aria-label="Hurtige reaktioner">
          {SPECTATOR_REACTIONS.map((r) => (
            <button
              key={r.text}
              type="button"
              className="react-btn"
              onClick={() => {
                soundEngine.unlock();
                netRef.current?.send({ type: "send_reaction", emoji: r.emoji, text: r.text });
              }}
            >
              {r.emoji} {r.text}
            </button>
          ))}
        </div>
      )}

      {g.reaction && uiScreen !== "menu" && (
        <div className="reaction-toast">
          <div className="reaction-bubble">
            {g.reaction.name ? (
              <div style={{ fontSize: 11, color: "#c8102e", fontWeight: 900 }}>
                {g.reaction.name}
              </div>
            ) : null}
            {g.reaction.text}
          </div>
          <AvatarBadge avatar={g.reaction.avatar} size={58} active color={g.reaction.color} />
        </div>
      )}

      <AudioControls
        showMenuBtn={uiScreen !== "menu"}
        sfxOn={sfxOn}
        musicOn={musicOn}
        kidsMode={kidsMode}
        onToggleSfx={handleToggleSfx}
        onToggleMusic={handleToggleMusic}
        onToggleKidsMode={handleToggleKidsMode}
        onPlayFunny={handlePlayFunny}
        onTestSound={handleTestSound}
        onMenu={uiScreen === "playing" ? pauseToMenu : leaveAndReturnToMenu}
      />

      {uiScreen === "menu" && (
        <MenuScreen
          kidsMode={kidsMode}
          resumeLabel={
            onlineRoom
              ? onlineRoom.phase === "playing"
                ? `▶ Tilbage til kampen (#${onlineRoom.code})`
                : `▶ Tilbage til rum #${onlineRoom.code}`
              : hasPausedLocal
                ? "▶ Fortsæt lokal kamp"
                : null
          }
          onResume={resumeActiveGame}
          onLeaveOnline={onlineRoom ? leaveAndReturnToMenu : undefined}
          onToggleKidsMode={handleToggleKidsMode}
          onQuickPlay={() => startLocalGame(QUICK_ROSTER)}
          onOpenOnline={openOnlineLobby}
          onOpenLocalSetup={() => {
            soundEngine.unlock();
            soundEngine.click();
            gRef.current.screen = "local_setup";
            setUiScreen("local_setup");
          }}
          onTestSound={handleTestSound}
        />
      )}

      {uiScreen === "local_setup" && (
        <LocalSetupModal
          onStart={(roster) => startLocalGame(roster)}
          onCancel={() => {
            gRef.current.screen = "menu";
            setUiScreen("menu");
          }}
        />
      )}

      {uiScreen === "online_lobby" && (
        <OnlineLobby
          initialCode={initialRoomCode}
          connState={connState}
          room={onlineRoom}
          playerId={onlinePlayerId}
          error={onlineError}
          onCreateRoom={(name, avatar) => {
            soundEngine.unlock();
            setOnlineError(null);
            netRef.current?.send({ type: "create_room", name, avatar });
          }}
          onJoinRoom={(code, name, avatar) => {
            soundEngine.unlock();
            setOnlineError(null);
            netRef.current?.send({ type: "join_room", code, name, avatar });
          }}
          onUpdateProfile={(name, avatar) => {
            netRef.current?.send({ type: "update_profile", name, avatar });
          }}
          onAddAi={(level: AiLevel) => {
            netRef.current?.send({ type: "add_ai", level });
          }}
          onRemovePlayer={(pid) => {
            netRef.current?.send({ type: "remove_player", playerId: pid });
          }}
          onStartGame={() => {
            soundEngine.unlock();
            netRef.current?.send({ type: "start_game" });
          }}
          onLeave={() => {
            netRef.current?.leaveRoom();
            setOnlineRoom(null);
            setOnlinePlayerId(null);
            setOnlineError(null);
            gRef.current.myPlayerId = null;
          }}
          onBack={leaveAndReturnToMenu}
        />
      )}

      {uiScreen === "over" && (
        <GameOverModal
          players={g.players}
          isOnline={isOnline}
          isHost={isHost}
          newRecord={g.newRecord}
          onRematch={handleRematch}
          onMenu={leaveAndReturnToMenu}
        />
      )}
    </div>
  );
}
