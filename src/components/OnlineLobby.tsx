import { useEffect, useState } from "react";
import QRCode from "qrcode";
import {
  AVATAR_LIST,
  type AiLevel,
  type AvatarId,
  type RoomSnapshot,
} from "../../shared/types";
import type { ConnState } from "../net/multiplayerClient";
import { loadSavedProfile, saveProfile } from "../game/storage";
import { AvatarBadge } from "./AvatarBadge";
import { getServerHttpUrl } from "../net/multiplayerClient";

interface Props {
  initialCode?: string;
  connState: ConnState;
  room: RoomSnapshot | null;
  playerId: string | null;
  error: string | null;
  onCreateRoom: (name: string, avatar: AvatarId) => void;
  onJoinRoom: (code: string, name: string, avatar: AvatarId) => void;
  onUpdateProfile: (name: string, avatar: AvatarId) => void;
  onAddAi: (level: AiLevel) => void;
  onRemovePlayer: (playerId: string) => void;
  onStartGame: () => void;
  onLeave: () => void;
  onBack: () => void;
}

export function OnlineLobby({
  initialCode,
  connState,
  room,
  playerId,
  error,
  onCreateRoom,
  onJoinRoom,
  onUpdateProfile,
  onAddAi,
  onRemovePlayer,
  onStartGame,
  onLeave,
  onBack,
}: Props) {
  const saved = loadSavedProfile();
  const [tab, setTab] = useState<"create" | "join">(initialCode ? "join" : "create");
  const [name, setName] = useState(saved.name);
  const [avatar, setAvatar] = useState<AvatarId>(saved.avatar);
  const [code, setCode] = useState((initialCode || "").toUpperCase());
  const [qrUrl, setQrUrl] = useState<string>("");
  const [shareUrl, setShareUrl] = useState<string>("");
  const [copied, setCopied] = useState(false);

  const isHost = !!(room && playerId && room.hostId === playerId);

  // Render's free server sleeps after 15 min idle and can take ~50 s to wake up.
  const [slowConnect, setSlowConnect] = useState(false);
  useEffect(() => {
    if (connState === "connected") {
      setSlowConnect(false);
      return;
    }
    const t = window.setTimeout(() => setSlowConnect(true), 4000);
    return () => window.clearTimeout(t);
  }, [connState]);

  // Build QR code + shareable link (auto-swaps localhost to Mac's LAN IP so iPhone can scan!)
  useEffect(() => {
    if (!room) {
      setQrUrl("");
      setShareUrl("");
      return;
    }
    let cancelled = false;
    const buildLink = async () => {
      let origin = window.location.origin;
      const isLocal =
        window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
      if (isLocal) {
        try {
          const res = await fetch(`${getServerHttpUrl()}/api/info`);
          const info = (await res.json()) as { lanIps?: string[]; port?: number };
          if (info.lanIps && info.lanIps.length > 0) {
            const portPart = window.location.port ? `:${window.location.port}` : "";
            origin = `${window.location.protocol}//${info.lanIps[0]}${portPart}`;
          }
        } catch {
          // keep default origin
        }
      }
      // Keep the path of the page the player is on (e.g. /bowling/ on gravgaard.si)
      const pagePath = window.location.pathname.replace(/index\.html$/, "");
      const url = `${origin}${pagePath}?room=${room.code}`;
      if (cancelled) return;
      setShareUrl(url);
      try {
        const dataUrl = await QRCode.toDataURL(url, {
          width: 180,
          margin: 1,
          color: { dark: "#2a1206", light: "#ffffff" },
        });
        if (!cancelled) setQrUrl(dataUrl);
      } catch {
        // ignore QR error
      }
    };
    void buildLink();
    return () => {
      cancelled = true;
    };
  }, [room?.code]);

  const handleCreate = () => {
    const clean = name.trim() || "Bo";
    saveProfile(clean, avatar);
    onCreateRoom(clean, avatar);
  };

  const handleJoin = () => {
    const cleanName = name.trim() || "Vanessa";
    const cleanCode = code.trim().toUpperCase();
    if (!cleanCode) return;
    saveProfile(cleanName, avatar);
    onJoinRoom(cleanCode, cleanName, avatar);
  };

  const handleShare = async () => {
    if (!shareUrl || !room) return;
    if (navigator.share) {
      try {
        await navigator.share({
          title: "Skidespræller Bowling",
          text: `Kom med i mit bowlingrum! Kode: ${room.code}`,
          url: shareUrl,
        });
        return;
      } catch {
        // user cancelled or fallback
      }
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  };

  // Waiting room inside an active room
  if (room) {
    return (
      <div className="overlay-backdrop">
        <div className="pub-card">
          <h2>🎳 Bowlingrum</h2>
          <div style={{ fontSize: 13, fontWeight: 800 }}>Del koden eller scan med iPhone/iPad:</div>
          <div className="room-code-box">{room.code}</div>

          {qrUrl && (
            <div className="qr-box">
              <img src={qrUrl} alt={`QR-kode til rum ${room.code}`} />
              <div style={{ fontSize: 11.5, color: "#5a2a08", fontWeight: 700, wordBreak: "break-all" }}>
                {shareUrl}
              </div>
            </div>
          )}

          <button type="button" className="btn-amber" onClick={handleShare} style={{ marginBottom: 10 }}>
            {copied ? "✅ Link kopieret!" : "📤 Del link / invitér"}
          </button>

          {error && <div className="error-banner">{error}</div>}

          <div style={{ textAlign: "left", fontWeight: 900, fontSize: 13.5, marginBottom: 5 }}>
            Spillere ({room.players.length}/4):
          </div>
          <div className="stack">
            {room.players.map((p) => (
              <div className="roster-item" key={p.id}>
                <AvatarBadge avatar={p.avatar} size={36} active={p.id === playerId} color={p.color} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 900, fontSize: 15, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {p.name}
                    {p.id === playerId ? " (dig)" : ""}
                    {p.isAi ? " · AI" : ""}
                    {p.isHost ? " 👑" : ""}
                  </div>
                  <div style={{ fontSize: 11.5, opacity: 0.78 }}>
                    {p.isAi ? `Sværhed: ${p.aiLevel === "easy" ? "Let" : p.aiLevel === "pro" ? "Pro" : "Normal"}` : p.connected ? "Online" : "Forbinder..."}
                  </div>
                </div>
                <span
                  className="status-dot"
                  style={{ background: p.isAi || p.connected ? "#28b849" : "#d83c3c" }}
                />
                {isHost && p.id !== playerId && (
                  <button
                    type="button"
                    className="btn-chip"
                    onClick={() => onRemovePlayer(p.id)}
                    aria-label={`Fjern ${p.name}`}
                  >
                    ✕
                  </button>
                )}
              </div>
            ))}
          </div>

          {isHost && room.players.length < 4 && (
            <div style={{ display: "flex", gap: 6, marginTop: 9 }}>
              <button type="button" className="btn-chip" style={{ flex: 1 }} onClick={() => onAddAi("easy")}>
                + AI Let
              </button>
              <button type="button" className="btn-chip" style={{ flex: 1 }} onClick={() => onAddAi("normal")}>
                + AI Normal
              </button>
              <button type="button" className="btn-chip" style={{ flex: 1 }} onClick={() => onAddAi("pro")}>
                + AI Pro
              </button>
            </div>
          )}

          {/* Quick profile update inside lobby */}
          <div style={{ marginTop: 10 }}>
            <div style={{ fontSize: 12, fontWeight: 800, marginBottom: 4 }}>Skift dit billede:</div>
            <div className="avatar-picker">
              {AVATAR_LIST.map((av) => (
                <button
                  key={av.id}
                  type="button"
                  className={`avatar-opt ${room.players.find((p) => p.id === playerId)?.avatar === av.id ? "selected" : ""}`}
                  style={{ borderColor: av.color, width: 34, height: 34, fontSize: 17 }}
                  onClick={() => {
                    const me = room.players.find((p) => p.id === playerId);
                    saveProfile(me?.name || name, av.id);
                    onUpdateProfile(me?.name || name, av.id);
                  }}
                >
                  {av.image ? (
                    <img src={av.image} alt={av.label} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                  ) : (
                    av.emoji
                  )}
                </button>
              ))}
            </div>
          </div>

          <div className="row-btns" style={{ marginTop: 12 }}>
            <button type="button" className="btn-ghost" onClick={onLeave}>
              Forlad
            </button>
            {isHost ? (
              <button
                type="button"
                className="btn-primary"
                disabled={room.players.length < 2}
                onClick={onStartGame}
              >
                Start kamp! 🎳
              </button>
            ) : (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontWeight: 900,
                  fontSize: 13.5,
                  color: "#7d3600",
                }}
              >
                Venter på værten...
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Entry screen: Create or Join room
  return (
    <div className="overlay-backdrop">
      <div className="pub-card">
        <h2>🌐 Online Multiplayer</h2>

        {connState !== "connected" && (
          <div style={{ fontSize: 12.5, fontWeight: 800, color: "#9c4a00", marginBottom: 6 }}>
            {slowConnect
              ? "Vækker serveren… (op til ~50 sek.)"
              : connState === "connecting"
                ? "Forbinder til spilserver..."
                : "Ingen forbindelse til spilserver."}
          </div>
        )}

        <div className="tab-bar">
          <button
            type="button"
            className={`tab-btn ${tab === "create" ? "active" : ""}`}
            onClick={() => setTab("create")}
          >
            Opret rum
          </button>
          <button
            type="button"
            className={`tab-btn ${tab === "join" ? "active" : ""}`}
            onClick={() => setTab("join")}
          >
            Deltag med kode
          </button>
        </div>

        <div className="stack" style={{ textAlign: "left" }}>
          <div>
            <div style={{ fontSize: 12.5, fontWeight: 800, marginBottom: 4 }}>Dit navn</div>
            <input
              className="text-input"
              value={name}
              maxLength={18}
              onChange={(e) => setName(e.target.value)}
              placeholder="Fx Bo eller Vanessa"
            />
          </div>

          <div>
            <div style={{ fontSize: 12.5, fontWeight: 800, marginBottom: 5 }}>Vælg avatar</div>
            <div className="avatar-picker">
              {AVATAR_LIST.map((av) => (
                <button
                  key={av.id}
                  type="button"
                  className={`avatar-opt ${avatar === av.id ? "selected" : ""}`}
                  style={{ borderColor: av.color }}
                  onClick={() => {
                    setAvatar(av.id);
                    if (name === "Bo" || name === "Vanessa" || !name.trim()) {
                      if (av.id === "bo") setName("Bo");
                      if (av.id === "vanessa") setName("Vanessa");
                    }
                  }}
                >
                  {av.image ? (
                    <img src={av.image} alt={av.label} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                  ) : (
                    av.emoji
                  )}
                </button>
              ))}
            </div>
          </div>

          {tab === "join" && (
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 800, marginBottom: 4 }}>Rumkode (4 tegn)</div>
              <input
                className="text-input code-input"
                value={code}
                maxLength={4}
                onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
                placeholder="AB12"
              />
            </div>
          )}
        </div>

        {error && <div className="error-banner">{error}</div>}

        <div className="row-btns" style={{ marginTop: 14 }}>
          <button type="button" className="btn-ghost" onClick={onBack}>
            Tilbage
          </button>
          {tab === "create" ? (
            <button
              type="button"
              className="btn-primary"
              disabled={connState !== "connected"}
              onClick={handleCreate}
            >
              Opret rum
            </button>
          ) : (
            <button
              type="button"
              className="btn-primary"
              disabled={connState !== "connected" || code.trim().length < 4}
              onClick={handleJoin}
            >
              Deltag!
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
