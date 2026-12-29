import http, { type IncomingMessage, type ServerResponse } from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { WebSocketServer, WebSocket } from "ws";
import {
  AVATAR_META,
  FULL_RACK_MASK,
  createPlayerState,
  type AiLevel,
  type AvatarId,
  type ClientMsg,
  type PlayerState,
  type ReactionMessage,
  type RoomPhase,
  type RoomSnapshot,
  type ServerMsg,
  type ThrowReplay,
} from "../shared/types.js";
import { applyRollToGame } from "../shared/scoring.js";
import { computeAiThrow, mulberry32, sanitizeThrowInput, simulateThrow } from "../shared/simulation.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Support running from both server/index.ts (dev) and dist-server/index.mjs (prod)
const ROOT_DIR = fs.existsSync(path.join(__dirname, "..", "dist"))
  ? path.join(__dirname, "..")
  : path.join(__dirname, "..");
const DIST_DIR = path.join(ROOT_DIR, "dist");

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
};

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const DEFAULT_AVATARS: AvatarId[] = ["bo", "vanessa", "lion", "fox"];
const AI_NAMES = ["Bot-Benny", "Turbo-Trine", "Kegle-Kalle", "Spare-Sofie"];

interface Room {
  code: string;
  phase: RoomPhase;
  hostId: string;
  players: PlayerState[];
  cur: number;
  standingMask: number;
  currentIsSplit: boolean;
  lastThrow?: ThrowReplay;
  throwing: boolean;
  createdAt: number;
  lastActivity: number;
  sockets: Map<string, WebSocket>;
  reactionTimes: Map<string, number>;
  timers: Set<NodeJS.Timeout>;
}

interface SocketMeta {
  roomCode?: string;
  playerId?: string;
}

export interface ServerOptions {
  port?: number;
  host?: string;
  distDir?: string;
  /** Speed multiplier for server timers (e.g. 0.05 in automated tests). */
  timerScale?: number;
}

function getLanIps(): string[] {
  const ifaces = os.networkInterfaces();
  const ips: string[] = [];
  for (const name of Object.keys(ifaces)) {
    const list = ifaces[name];
    if (!list) continue;
    for (const addr of list) {
      if (addr.family === "IPv4" && !addr.internal) {
        ips.push(addr.address);
      }
    }
  }
  return ips;
}

/**
 * Origins allowed to open the WebSocket / call the HTTP API from another origin.
 * Comma-separated ALLOWED_ORIGINS env var; defaults to https://gravgaard.si.
 * Same-origin requests, localhost and private LAN addresses are always allowed,
 * so local "npm start" and Wi-Fi play keep working. Requests without an Origin
 * header (non-browser clients, health checks) are allowed too.
 */
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS ?? "https://gravgaard.si")
  .split(",")
  .map((o) => o.trim().replace(/\/+$/, "").toLowerCase())
  .filter((o) => o.length > 0);

function isPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local")) return true;
  if (h === "::1") return true;
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  return (
    a === 127 ||
    a === 10 ||
    (a === 192 && b === 168) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 169 && b === 254)
  );
}

export function isOriginAllowed(origin: string | undefined, host: string | undefined): boolean {
  if (!origin) return true;
  if (origin === "null") return false;
  let u: URL;
  try {
    u = new URL(origin);
  } catch {
    return false;
  }
  if (ALLOWED_ORIGINS.includes("*") || ALLOWED_ORIGINS.includes(u.origin.toLowerCase())) return true;
  if (host && u.host.toLowerCase() === host.toLowerCase()) return true; // same origin
  return isPrivateHost(u.hostname);
}

function corsHeaders(req: IncomingMessage): Record<string, string> {
  const origin = req.headers.origin;
  if (origin && origin !== "null" && isOriginAllowed(origin, req.headers.host)) {
    return {
      "Access-Control-Allow-Origin": origin,
      Vary: "Origin",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
    };
  }
  return {};
}

function cleanName(raw: unknown, fallback: string): string {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim().slice(0, 18);
  return trimmed.length > 0 ? trimmed : fallback;
}

function cleanAvatar(raw: unknown, fallback: AvatarId): AvatarId {
  if (typeof raw === "string" && raw in AVATAR_META) {
    return raw as AvatarId;
  }
  return fallback;
}

function send(ws: WebSocket | undefined, msg: ServerMsg): void {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify(msg));
  } catch {
    // socket closing
  }
}

function generateRoomCode(rooms: Map<string, Room>): string {
  for (let attempt = 0; attempt < 50; attempt++) {
    let code = "";
    for (let i = 0; i < 4; i++) {
      code += CODE_CHARS[crypto.randomInt(0, CODE_CHARS.length)];
    }
    if (!rooms.has(code)) return code;
  }
  return crypto.randomBytes(2).toString("hex").toUpperCase();
}

function toSnapshot(room: Room): RoomSnapshot {
  return {
    code: room.code,
    phase: room.phase,
    hostId: room.hostId,
    players: room.players.map((p) => ({
      ...p,
      frames: p.frames.map((fr) => [...fr]),
      stats: { ...p.stats },
      isHost: p.id === room.hostId,
    })),
    cur: room.cur,
    standingMask: room.standingMask,
    currentIsSplit: room.currentIsSplit,
    lastThrow: room.lastThrow,
    throwing: room.throwing,
    createdAt: room.createdAt,
  };
}

function broadcast(room: Room, msg: ServerMsg, exceptPlayerId?: string): void {
  for (const [pid, ws] of room.sockets) {
    if (exceptPlayerId && pid === exceptPlayerId) continue;
    send(ws, msg);
  }
}

function clearRoomTimers(room: Room): void {
  for (const timer of room.timers) {
    clearTimeout(timer);
  }
  room.timers.clear();
}

function schedule(room: Room, fn: () => void, ms: number): void {
  const timer = setTimeout(() => {
    room.timers.delete(timer);
    fn();
  }, Math.max(0, ms));
  room.timers.add(timer);
}

export function createBowlingServer(opts: ServerOptions = {}) {
  const distDir = opts.distDir ?? DIST_DIR;
  const timerScale = opts.timerScale ?? 1;
  const rooms = new Map<string, Room>();
  const socketMeta = new WeakMap<WebSocket, SocketMeta>();

  const pickBanter = (room: Room, kind: ThrowReplay["resultKind"], playerIndex: number): { who: number; text: string } | undefined => {
    const p = room.players[playerIndex];
    const otherIdx = room.players.length > 1 ? (playerIndex + 1) % room.players.length : playerIndex;
    const other = room.players[otherIdx];
    const pick = <T,>(arr: T[]) => arr[crypto.randomInt(0, arr.length)];
    if (kind === "strike") {
      return {
        who: otherIdx,
        text: pick([
          `HVAD?! Så du det, ${p.name}?!`,
          "Det er snyd!",
          `Vildt kast, ${p.name}! 🔥`,
        ]),
      };
    }
    if (kind === "split_spare") {
      return { who: otherIdx, text: pick(["DU KLAREDE SPLITTET?! 🤯", "Umuligt!!"]) };
    }
    if (kind === "spare") {
      return { who: otherIdx, text: pick(["Spare?! Seriøst?", `Flot klaret, ${p.name}!`]) };
    }
    if (kind === "gutter") {
      return {
        who: otherIdx,
        text: pick([
          `Haha, renden kalder, ${p.name}!`,
          `${other.name} griner højlydt!`,
          "Åh nej, en svømmetur!",
        ]),
      };
    }
    return undefined;
  };

  const maybeScheduleAiTurn = (room: Room) => {
    if (room.phase !== "playing" || room.throwing) return;
    const curPlayer = room.players[room.cur];
    if (!curPlayer || !curPlayer.isAi) return;
    const delay = Math.round(1150 * timerScale);
    schedule(room, () => {
      if (room.phase !== "playing" || room.throwing) return;
      const p = room.players[room.cur];
      if (!p || !p.isAi) return;
      const rng = mulberry32(crypto.randomInt(1, 2_000_000_000));
      const input = computeAiThrow(room.standingMask, p.aiLevel ?? "normal", rng);
      executeThrow(room, input);
    }, delay);
  };

  const executeThrow = (room: Room, rawInput: { x: number; ang: number; power: number; spin: number; bumpers?: boolean }) => {
    if (room.phase !== "playing" || room.throwing) return;
    room.throwing = true;
    room.lastActivity = Date.now();

    const input = sanitizeThrowInput(rawInput);
    const seed = crypto.randomInt(1, 2_000_000_000);
    const curIdx = room.cur;
    const wasSplit = room.currentIsSplit;
    const standingBefore = room.standingMask;

    const replay = simulateThrow(input, standingBefore, curIdx, seed, wasSplit);
    room.lastThrow = replay;

    // Clone player state before applying roll to compute streak/banter preview
    const previewPlayers: PlayerState[] = room.players.map((p) => ({
      ...p,
      frames: p.frames.map((fr) => [...fr]),
      stats: { ...p.stats },
    }));
    const outcome = applyRollToGame(
      previewPlayers,
      curIdx,
      standingBefore,
      replay.knocked,
      replay.standingAfterMask,
      wasSplit,
      replay.resultKind === "gutter",
    );

    const reaction = pickBanter(room, outcome.resultKind, curIdx);
    broadcast(room, {
      type: "throw_broadcast",
      replay,
      streakCount: outcome.streakCount,
      reaction,
    });

    // Wait for replay playback (including strike slow-mo) + sweeper delay before committing turn
    const slowMoBonus = replay.resultKind === "strike" ? 700 : 0;
    const sweepMs = outcome.resultKind === "strike" || outcome.resultKind === "spare" || outcome.resultKind === "split_spare" ? 1900 : 1250;
    const waitMs = Math.round((replay.duration * 1000 + slowMoBonus + sweepMs) * timerScale);

    schedule(room, () => {
      if (room.phase !== "playing") return;
      const realOutcome = applyRollToGame(
        room.players,
        curIdx,
        standingBefore,
        replay.knocked,
        replay.standingAfterMask,
        wasSplit,
        replay.resultKind === "gutter",
      );
      room.cur = realOutcome.nextCur;
      room.standingMask = realOutcome.nextStandingMask;
      room.currentIsSplit = realOutcome.nextIsSplit;
      room.throwing = false;
      room.lastActivity = Date.now();
      if (realOutcome.gameOver) {
        room.phase = "finished";
      }
      broadcast(room, { type: "room_state", state: toSnapshot(room) });
      if (!realOutcome.gameOver) {
        maybeScheduleAiTurn(room);
      }
    }, waitMs);
  };

  const resetRoomForNewGame = (room: Room) => {
    clearRoomTimers(room);
    room.players = room.players.map((p) =>
      createPlayerState({
        id: p.id,
        name: p.name,
        avatar: p.avatar,
        color: p.color,
        isAi: p.isAi,
        aiLevel: p.aiLevel,
        connected: p.isAi ? true : room.sockets.has(p.id),
        isHost: p.id === room.hostId,
      }),
    );
    room.cur = 0;
    room.standingMask = FULL_RACK_MASK;
    room.currentIsSplit = false;
    room.lastThrow = undefined;
    room.throwing = false;
    room.phase = "playing";
    room.lastActivity = Date.now();
    broadcast(room, { type: "room_state", state: toSnapshot(room) });
    maybeScheduleAiTurn(room);
  };

  const handleDisconnect = (ws: WebSocket) => {
    const meta = socketMeta.get(ws);
    if (!meta || !meta.roomCode || !meta.playerId) return;
    const room = rooms.get(meta.roomCode);
    if (!room) return;
    if (room.sockets.get(meta.playerId) === ws) {
      room.sockets.delete(meta.playerId);
      const p = room.players.find((x) => x.id === meta.playerId);
      if (p) {
        p.connected = false;
        room.lastActivity = Date.now();
        broadcast(room, { type: "room_state", state: toSnapshot(room) });
      }
    }
  };

  const handleMessage = (ws: WebSocket, raw: string) => {
    let msg: ClientMsg;
    try {
      msg = JSON.parse(raw) as ClientMsg;
    } catch {
      send(ws, { type: "error", message: "Ugyldig besked fra klient." });
      return;
    }
    if (!msg || typeof msg.type !== "string") return;

    if (msg.type === "ping") {
      send(ws, { type: "pong" });
      return;
    }

    if (msg.type === "create_room") {
      const code = generateRoomCode(rooms);
      const playerId = crypto.randomUUID();
      const avatar = cleanAvatar(msg.avatar, "bo");
      const name = cleanName(msg.name, AVATAR_META[avatar].label);
      const host = createPlayerState({
        id: playerId,
        name,
        avatar,
        color: AVATAR_META[avatar].color,
        isAi: false,
        connected: true,
        isHost: true,
      });
      const room: Room = {
        code,
        phase: "lobby",
        hostId: playerId,
        players: [host],
        cur: 0,
        standingMask: FULL_RACK_MASK,
        currentIsSplit: false,
        throwing: false,
        createdAt: Date.now(),
        lastActivity: Date.now(),
        sockets: new Map([[playerId, ws]]),
        reactionTimes: new Map(),
        timers: new Set(),
      };
      rooms.set(code, room);
      socketMeta.set(ws, { roomCode: code, playerId });
      send(ws, { type: "room_joined", code, playerId, state: toSnapshot(room) });
      return;
    }

    if (msg.type === "join_room") {
      const code = typeof msg.code === "string" ? msg.code.trim().toUpperCase() : "";
      const room = rooms.get(code);
      if (!room) {
        send(ws, { type: "error", message: `Rummet "${code}" findes ikke.` });
        return;
      }
      if (room.phase !== "lobby") {
        // Allow seamless rejoin into a disconnected human player seat!
        const reqName = cleanName(msg.name, "").toLowerCase();
        const disconnected = room.players.filter((p) => !p.isAi && !p.connected);
        const seat =
          disconnected.find((p) => reqName && p.name.toLowerCase() === reqName) ||
          (disconnected.length === 1 ? disconnected[0] : undefined);
        if (seat) {
          room.sockets.set(seat.id, ws);
          seat.connected = true;
          room.lastActivity = Date.now();
          socketMeta.set(ws, { roomCode: code, playerId: seat.id });
          send(ws, { type: "room_joined", code, playerId: seat.id, state: toSnapshot(room) });
          broadcast(room, { type: "room_state", state: toSnapshot(room) }, seat.id);
          return;
        }
        send(ws, { type: "error", message: "Spillet er allerede i gang i dette rum." });
        return;
      }
      if (room.players.length >= 4) {
        send(ws, { type: "error", message: "Rummet er fuldt (maks. 4 spillere)." });
        return;
      }
      const playerId = crypto.randomUUID();
      const fallbackAvatar = DEFAULT_AVATARS[room.players.length % DEFAULT_AVATARS.length];
      const avatar = cleanAvatar(msg.avatar, fallbackAvatar);
      const name = cleanName(msg.name, `Spiller ${room.players.length + 1}`);
      const player = createPlayerState({
        id: playerId,
        name,
        avatar,
        color: AVATAR_META[avatar].color,
        isAi: false,
        connected: true,
        isHost: false,
      });
      room.players.push(player);
      room.sockets.set(playerId, ws);
      room.lastActivity = Date.now();
      socketMeta.set(ws, { roomCode: code, playerId });
      send(ws, { type: "room_joined", code, playerId, state: toSnapshot(room) });
      broadcast(room, { type: "room_state", state: toSnapshot(room) }, playerId);
      return;
    }

    if (msg.type === "reconnect") {
      const code = typeof msg.code === "string" ? msg.code.trim().toUpperCase() : "";
      const room = rooms.get(code);
      if (!room) {
        send(ws, { type: "error", message: "Rummet er udløbet. Opret eller deltag i et nyt." });
        return;
      }
      const player = room.players.find((p) => p.id === msg.playerId && !p.isAi);
      if (!player) {
        send(ws, { type: "error", message: "Kunne ikke genoprette din spillerplads." });
        return;
      }
      const prev = room.sockets.get(player.id);
      if (prev && prev !== ws && prev.readyState === WebSocket.OPEN) {
        try {
          prev.close();
        } catch {
          // ignore
        }
      }
      room.sockets.set(player.id, ws);
      player.connected = true;
      room.lastActivity = Date.now();
      socketMeta.set(ws, { roomCode: code, playerId: player.id });
      send(ws, { type: "room_joined", code, playerId: player.id, state: toSnapshot(room) });
      broadcast(room, { type: "room_state", state: toSnapshot(room) }, player.id);
      return;
    }

    // All remaining messages require being inside a room
    const meta = socketMeta.get(ws);
    if (!meta?.roomCode || !meta.playerId) {
      send(ws, { type: "error", message: "Du er ikke med i et rum endnu." });
      return;
    }
    const room = rooms.get(meta.roomCode);
    if (!room) {
      send(ws, { type: "error", message: "Rummet findes ikke længere." });
      return;
    }
    const player = room.players.find((p) => p.id === meta.playerId);
    if (!player) return;

    if (msg.type === "leave_room") {
      room.sockets.delete(player.id);
      if (room.phase === "lobby") {
        room.players = room.players.filter((p) => p.id !== player.id);
        if (room.hostId === player.id) {
          const nextHuman = room.players.find((p) => !p.isAi);
          if (nextHuman) {
            room.hostId = nextHuman.id;
            nextHuman.isHost = true;
          } else {
            clearRoomTimers(room);
            rooms.delete(room.code);
            socketMeta.delete(ws);
            return;
          }
        }
      } else {
        player.connected = false;
      }
      socketMeta.delete(ws);
      room.lastActivity = Date.now();
      broadcast(room, { type: "room_state", state: toSnapshot(room) });
      return;
    }

    if (msg.type === "update_profile") {
      if (room.phase !== "lobby") return;
      const avatar = cleanAvatar(msg.avatar, player.avatar);
      player.avatar = avatar;
      player.color = AVATAR_META[avatar].color;
      player.name = cleanName(msg.name, player.name);
      room.lastActivity = Date.now();
      broadcast(room, { type: "room_state", state: toSnapshot(room) });
      return;
    }

    if (msg.type === "add_ai") {
      if (room.phase !== "lobby" || room.hostId !== player.id) return;
      if (room.players.length >= 4) {
        send(ws, { type: "error", message: "Rummet er fuldt (maks. 4 spillere)." });
        return;
      }
      const level: AiLevel = msg.level === "easy" || msg.level === "pro" ? msg.level : "normal";
      const aiIdx = room.players.filter((p) => p.isAi).length;
      const fallbackAvatar = DEFAULT_AVATARS[room.players.length % DEFAULT_AVATARS.length];
      const avatar = cleanAvatar(msg.avatar, fallbackAvatar);
      const name = cleanName(msg.name, AI_NAMES[aiIdx % AI_NAMES.length]);
      room.players.push(
        createPlayerState({
          id: "ai-" + crypto.randomUUID(),
          name,
          avatar,
          color: AVATAR_META[avatar].color,
          isAi: true,
          aiLevel: level,
          connected: true,
          isHost: false,
        }),
      );
      room.lastActivity = Date.now();
      broadcast(room, { type: "room_state", state: toSnapshot(room) });
      return;
    }

    if (msg.type === "remove_player") {
      if (room.phase !== "lobby" || room.hostId !== player.id) return;
      if (msg.playerId === room.hostId) return;
      const target = room.players.find((p) => p.id === msg.playerId);
      if (!target) return;
      room.players = room.players.filter((p) => p.id !== msg.playerId);
      const tWs = room.sockets.get(msg.playerId);
      if (tWs) {
        send(tWs, { type: "error", message: "Du blev fjernet fra rummet." });
        room.sockets.delete(msg.playerId);
        socketMeta.delete(tWs);
      }
      room.lastActivity = Date.now();
      broadcast(room, { type: "room_state", state: toSnapshot(room) });
      return;
    }

    if (msg.type === "start_game") {
      if (room.hostId !== player.id) {
        send(ws, { type: "error", message: "Kun værten kan starte spillet." });
        return;
      }
      if (room.players.length < 2) {
        send(ws, { type: "error", message: "I skal være mindst 2 spillere (eller tilføj en AI)." });
        return;
      }
      resetRoomForNewGame(room);
      return;
    }

    if (msg.type === "rematch") {
      if (room.hostId !== player.id || room.phase !== "finished") return;
      resetRoomForNewGame(room);
      return;
    }

    if (msg.type === "aim_update") {
      if (room.phase !== "playing" || room.throwing) return;
      const curPlayer = room.players[room.cur];
      if (!curPlayer || curPlayer.id !== player.id) return;
      const aimX = Number.isFinite(msg.aimX) ? Math.max(-0.54, Math.min(0.54, msg.aimX)) : 0;
      curPlayer.aimX = aimX;
      broadcast(room, { type: "aim_update", playerIndex: room.cur, aimX }, player.id);
      return;
    }

    if (msg.type === "throw_ball") {
      if (room.phase !== "playing" || room.throwing) return;
      const curPlayer = room.players[room.cur];
      if (!curPlayer || curPlayer.id !== player.id) return;
      executeThrow(room, msg.input);
      return;
    }

    if (msg.type === "send_reaction") {
      const now = Date.now();
      const last = room.reactionTimes.get(player.id) ?? 0;
      if (now - last < 750) return;
      room.reactionTimes.set(player.id, now);
      const reaction: ReactionMessage = {
        id: crypto.randomUUID(),
        playerId: player.id,
        playerName: player.name,
        avatar: player.avatar,
        color: player.color,
        emoji: typeof msg.emoji === "string" ? msg.emoji.slice(0, 8) : "🔔",
        text: typeof msg.text === "string" ? msg.text.slice(0, 32) : "",
        ts: now,
      };
      room.lastActivity = now;
      broadcast(room, { type: "reaction", reaction });
      return;
    }
  };

  // HTTP static file server + /api/info
  const server = http.createServer((req: IncomingMessage, res: ServerResponse) => {
    const reqUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = decodeURIComponent(reqUrl.pathname);

    if (req.method === "OPTIONS" && (pathname === "/api/info" || pathname === "/healthz")) {
      res.writeHead(204, corsHeaders(req));
      res.end();
      return;
    }

    if (pathname === "/api/info") {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : (opts.port ?? 3000);
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        ...corsHeaders(req),
      });
      res.end(JSON.stringify({ lanIps: getLanIps(), port, rooms: rooms.size }));
      return;
    }

    if (pathname === "/healthz") {
      res.writeHead(200, { "Content-Type": "text/plain", ...corsHeaders(req) });
      res.end("ok");
      return;
    }

    // Prevent path traversal
    const safeRel = path.normalize(pathname).replace(/^(\.\.[/\\])+/, "");
    let filePath = path.join(distDir, safeRel === "/" ? "index.html" : safeRel);

    if (!filePath.startsWith(distDir)) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }

    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      // SPA fallback to index.html
      filePath = path.join(distDir, "index.html");
    }

    if (!fs.existsSync(filePath)) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Byg appen først med: npm run build");
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || "application/octet-stream";
    const isImmutable = ext !== ".html" && ext !== ".json";
    res.writeHead(200, {
      "Content-Type": contentType,
      "Cache-Control": isImmutable ? "public, max-age=86400" : "no-cache",
    });
    fs.createReadStream(filePath).pipe(res);
  });

  const wss = new WebSocketServer({
    server,
    path: "/ws",
    verifyClient: (info: { origin: string; req: IncomingMessage }) => {
      const origin = info.origin || (info.req.headers.origin as string | undefined);
      const ok = isOriginAllowed(origin, info.req.headers.host);
      if (!ok) console.warn(`Afviste WebSocket fra ukendt origin: ${origin}`);
      return ok;
    },
  });
  wss.on("connection", (ws) => {
    ws.on("message", (data) => {
      handleMessage(ws, typeof data === "string" ? data : data.toString("utf8"));
    });
    ws.on("close", () => handleDisconnect(ws));
    ws.on("error", () => handleDisconnect(ws));
  });

  // Periodically prune stale rooms (> 30 min idle with no connected humans)
  const cleanupInterval = setInterval(() => {
    const cutoff = Date.now() - 30 * 60 * 1000;
    for (const [code, room] of rooms) {
      if (room.sockets.size === 0 && room.lastActivity < cutoff) {
        clearRoomTimers(room);
        rooms.delete(code);
      }
    }
  }, 5 * 60 * 1000);
  cleanupInterval.unref?.();

  const close = () =>
    new Promise<void>((resolve) => {
      clearInterval(cleanupInterval);
      for (const room of rooms.values()) {
        clearRoomTimers(room);
      }
      wss.close(() => {
        server.close(() => resolve());
      });
    });

  return { server, wss, rooms, close };
}

// Start directly when executed as main script
const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || "0.0.0.0";
  const { server } = createBowlingServer({ port, host });
  server.listen(port, host, () => {
    const ips = getLanIps();
    console.log(`\n🎳 Skidespræller Bowling v2 server kører!`);
    console.log(`   Lokal:   http://localhost:${port}`);
    for (const ip of ips) {
      console.log(`   Wi-Fi:   http://${ip}:${port}`);
    }
    console.log("");
  });
}
