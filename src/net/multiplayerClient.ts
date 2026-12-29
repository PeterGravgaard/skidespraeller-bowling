import type {
  ClientMsg,
  ReactionMessage,
  RoomSnapshot,
  ServerMsg,
  ThrowReplay,
} from "../../shared/types";

export type ConnState = "disconnected" | "connecting" | "connected";

const SESSION_KEY = "skidespraeller_session_v2";
const SESSION_MAX_AGE_MS = 4 * 60 * 60 * 1000;

/**
 * WebSocket URL for the game server.
 * - If VITE_SERVER_URL is set at build time (e.g. https://skidespraeller-bowling.onrender.com),
 *   connect there (https -> wss, http -> ws). Used when the client is hosted on
 *   gravgaard.si (GitHub Pages) and the server runs on Render.
 * - Otherwise fall back to same-origin /ws (local "npm start", LAN play, vite dev proxy).
 */
export function getServerWsUrl(): string {
  const configured = String(import.meta.env.VITE_SERVER_URL ?? "").trim();
  if (configured) {
    let base = configured.replace(/\/+$/, "");
    if (/^https:\/\//i.test(base)) base = "wss://" + base.slice(8);
    else if (/^http:\/\//i.test(base)) base = "ws://" + base.slice(7);
    else if (!/^wss?:\/\//i.test(base)) base = (location.protocol === "https:" ? "wss://" : "ws://") + base;
    return base.endsWith("/ws") ? base : `${base}/ws`;
  }
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${location.host}/ws`;
}

/** HTTP base URL of the game server (same rules as getServerWsUrl). */
export function getServerHttpUrl(): string {
  const ws = getServerWsUrl().replace(/\/ws$/, "");
  return ws.replace(/^wss:/i, "https:").replace(/^ws:/i, "http:");
}

interface SavedSession {
  code: string;
  playerId: string;
  savedAt?: number;
}

export interface ClientListeners {
  onConnChange?: (state: ConnState) => void;
  onRoomJoined?: (code: string, playerId: string, state: RoomSnapshot) => void;
  onRoomState?: (state: RoomSnapshot) => void;
  onAimUpdate?: (playerIndex: number, aimX: number) => void;
  onThrowBroadcast?: (
    replay: ThrowReplay,
    streakCount: number,
    reaction?: { who: number; text: string },
  ) => void;
  onReaction?: (reaction: ReactionMessage) => void;
  onError?: (message: string) => void;
}

export class MultiplayerClient {
  private ws: WebSocket | null = null;
  private listeners: ClientListeners = {};
  private connState: ConnState = "disconnected";
  private reconnectAttempts = 0;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private manualClose = false;

  public code: string | null = null;
  public playerId: string | null = null;

  constructor() {
    const saved = this.loadSession();
    if (saved) {
      this.code = saved.code;
      this.playerId = saved.playerId;
    }
  }

  private loadSession(): SavedSession | null {
    const read = (store: Storage): SavedSession | null => {
      try {
        const raw = store.getItem(SESSION_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Partial<SavedSession>;
        if (!parsed.code || !parsed.playerId) return null;
        if (parsed.savedAt && Date.now() - parsed.savedAt > SESSION_MAX_AGE_MS) {
          store.removeItem(SESSION_KEY);
          return null;
        }
        return { code: parsed.code, playerId: parsed.playerId, savedAt: parsed.savedAt };
      } catch {
        return null;
      }
    };
    return read(localStorage) || read(sessionStorage);
  }

  private saveSession(code: string, playerId: string) {
    this.code = code;
    this.playerId = playerId;
    const payload = JSON.stringify({ code, playerId, savedAt: Date.now() });
    try {
      localStorage.setItem(SESSION_KEY, payload);
    } catch {
      // ignore
    }
    try {
      sessionStorage.setItem(SESSION_KEY, payload);
    } catch {
      // ignore
    }
  }

  public clearSession() {
    this.code = null;
    this.playerId = null;
    try {
      localStorage.removeItem(SESSION_KEY);
    } catch {
      // ignore
    }
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch {
      // ignore
    }
  }

  public setListeners(listeners: ClientListeners) {
    this.listeners = listeners;
  }

  private setConn(state: ConnState) {
    this.connState = state;
    this.listeners.onConnChange?.(state);
  }

  public get connectionState(): ConnState {
    return this.connState;
  }

  public connect(): void {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    this.manualClose = false;
    this.setConn("connecting");
    const url = getServerWsUrl();

    try {
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.onopen = () => {
        this.reconnectAttempts = 0;
        this.setConn("connected");
        this.startPing();
        // Auto-reconnect into previous room if we have a saved session
        if (this.code && this.playerId) {
          this.send({ type: "reconnect", code: this.code, playerId: this.playerId });
        }
      };

      ws.onmessage = (ev) => {
        this.handleMessage(typeof ev.data === "string" ? ev.data : "");
      };

      ws.onclose = () => {
        this.stopPing();
        this.ws = null;
        this.setConn("disconnected");
        if (!this.manualClose && this.code && this.playerId) {
          this.scheduleReconnect();
        }
      };

      ws.onerror = () => {
        // close handler will run after error
      };
    } catch {
      this.setConn("disconnected");
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect() {
    if (this.reconnectTimer !== null) return;
    const delay = Math.min(8000, 600 * Math.pow(1.6, this.reconnectAttempts));
    this.reconnectAttempts++;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.manualClose) this.connect();
    }, delay);
  }

  private startPing() {
    this.stopPing();
    this.pingTimer = window.setInterval(() => {
      if (this.ws?.readyState === WebSocket.OPEN) {
        this.send({ type: "ping" });
      }
    }, 20000);
  }

  private stopPing() {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private handleMessage(raw: string) {
    let msg: ServerMsg;
    try {
      msg = JSON.parse(raw) as ServerMsg;
    } catch {
      return;
    }
    switch (msg.type) {
      case "room_joined":
        this.saveSession(msg.code, msg.playerId);
        this.listeners.onRoomJoined?.(msg.code, msg.playerId, msg.state);
        break;
      case "room_state":
        this.listeners.onRoomState?.(msg.state);
        break;
      case "aim_update":
        this.listeners.onAimUpdate?.(msg.playerIndex, msg.aimX);
        break;
      case "throw_broadcast":
        this.listeners.onThrowBroadcast?.(msg.replay, msg.streakCount, msg.reaction);
        break;
      case "reaction":
        this.listeners.onReaction?.(msg.reaction);
        break;
      case "error":
        this.listeners.onError?.(msg.message);
        break;
      case "pong":
        break;
    }
  }

  public send(msg: ClientMsg): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      this.ws.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }

  public leaveRoom() {
    this.send({ type: "leave_room" });
    this.clearSession();
  }

  public disconnect() {
    this.manualClose = true;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.stopPing();
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.setConn("disconnected");
  }
}
