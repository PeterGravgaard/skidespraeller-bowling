export type AvatarId =
  | "bo"
  | "vanessa"
  | "lion"
  | "fox"
  | "crown"
  | "fire"
  | "guitar"
  | "beer"
  | "bunny"
  | "unicorn";

export interface AvatarMeta {
  id: AvatarId;
  label: string;
  color: string;
  image?: string;
  emoji?: string;
}

export const AVATAR_LIST: AvatarMeta[] = [
  { id: "bo", label: "Bo", color: "#3aa0ff", image: "./assets/bo.jpg" },
  { id: "vanessa", label: "Vanessa", color: "#ff5fa8", image: "./assets/vanessa.jpg" },
  { id: "lion", label: "Løve", color: "#ffb627", emoji: "🦁" },
  { id: "fox", label: "Ræv", color: "#ff7a33", emoji: "🦊" },
  { id: "crown", label: "Konge", color: "#ffd84d", emoji: "👑" },
  { id: "fire", label: "Ild", color: "#ff4838", emoji: "🔥" },
  { id: "guitar", label: "Rock", color: "#b56bff", emoji: "🎸" },
  { id: "beer", label: "Skål", color: "#52d17c", emoji: "🍺" },
  { id: "bunny", label: "Kanin", color: "#ff7fd4", emoji: "🐰" },
  { id: "unicorn", label: "Enhjørning", color: "#b084ff", emoji: "🦄" },
];

export const AVATAR_META: Record<AvatarId, AvatarMeta> = Object.fromEntries(
  AVATAR_LIST.map((m) => [m.id, m]),
) as Record<AvatarId, AvatarMeta>;

export type AiLevel = "easy" | "normal" | "pro";

export interface PlayerStats {
  strikes: number;
  spares: number;
  gutters: number;
  bestRoll: number;
  splitsConverted: number;
}

export interface PlayerConfig {
  id: string;
  name: string;
  avatar: AvatarId;
  color: string;
  isAi: boolean;
  aiLevel?: AiLevel;
  connected?: boolean;
  isHost?: boolean;
}

export interface PlayerState extends PlayerConfig {
  frames: number[][];
  frame: number;
  done: boolean;
  aimX: number;
  stats: PlayerStats;
}

export interface PinSnap {
  i: number;
  x: number;
  z: number;
  y?: number;
  yaw?: number;
  st: number; // 0 = standing, 1 = falling, 2 = down
  tilt: number;
  fx: number;
  fz: number;
  out: boolean;
  wob: number;
}

export interface BallSnap {
  x: number;
  z: number;
  rot: number;
  gut: boolean;
  gone: boolean;
}

export interface SimEvent {
  t: number;
  kind: "clack" | "thud" | "gutter" | "topple" | "clink" | "boing";
  power: number;
  x: number;
  z: number;
  pinIndex?: number;
}

export interface ThrowInput {
  x: number;
  ang: number;
  power: number;
  spin: number;
  bumpers?: boolean;
}

export type ThrowResultKind =
  | "strike"
  | "spare"
  | "split_spare"
  | "gutter"
  | "miss"
  | "normal";

export interface ThrowReplay {
  playerIndex: number;
  input: ThrowInput;
  seed: number;
  dt: number;
  duration: number;
  ballFrames: BallSnap[];
  pinFrames: PinSnap[][];
  events: SimEvent[];
  knocked: number;
  standingAfterMask: number;
  resultKind: ThrowResultKind;
  leftSplit: boolean;
  strikeImpactTime: number | null;
}

export type RoomPhase = "lobby" | "playing" | "finished";

export interface RoomSnapshot {
  code: string;
  phase: RoomPhase;
  hostId: string;
  players: PlayerState[];
  cur: number;
  standingMask: number;
  currentIsSplit: boolean;
  lastThrow?: ThrowReplay;
  throwing?: boolean;
  createdAt: number;
}

export interface ReactionMessage {
  id: string;
  playerId: string;
  playerName: string;
  avatar: AvatarId;
  color: string;
  emoji: string;
  text: string;
  ts: number;
}

export type ClientMsg =
  | { type: "create_room"; name: string; avatar: AvatarId }
  | { type: "join_room"; code: string; name: string; avatar: AvatarId }
  | { type: "reconnect"; code: string; playerId: string }
  | { type: "update_profile"; name: string; avatar: AvatarId }
  | { type: "add_ai"; level: AiLevel; name?: string; avatar?: AvatarId }
  | { type: "remove_player"; playerId: string }
  | { type: "start_game" }
  | { type: "aim_update"; aimX: number }
  | { type: "throw_ball"; input: ThrowInput }
  | { type: "send_reaction"; emoji: string; text: string }
  | { type: "rematch" }
  | { type: "leave_room" }
  | { type: "ping" };

export type ServerMsg =
  | { type: "room_joined"; code: string; playerId: string; state: RoomSnapshot }
  | { type: "room_state"; state: RoomSnapshot }
  | { type: "aim_update"; playerIndex: number; aimX: number }
  | { type: "throw_broadcast"; replay: ThrowReplay; streakCount: number; reaction?: { who: number; text: string } }
  | { type: "reaction"; reaction: ReactionMessage }
  | { type: "error"; message: string }
  | { type: "pong" };

export const FULL_RACK_MASK = 0x3ff; // 10 pins: bits 0..9

export function emptyStats(): PlayerStats {
  return { strikes: 0, spares: 0, gutters: 0, bestRoll: 0, splitsConverted: 0 };
}

export function createPlayerState(config: PlayerConfig): PlayerState {
  return {
    ...config,
    frames: Array.from({ length: 10 }, () => [] as number[]),
    frame: 0,
    done: false,
    aimX: 0,
    stats: emptyStats(),
  };
}
