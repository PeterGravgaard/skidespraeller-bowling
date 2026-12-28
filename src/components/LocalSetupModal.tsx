import { useState } from "react";
import {
  AVATAR_LIST,
  AVATAR_META,
  type AiLevel,
  type AvatarId,
  type PlayerConfig,
} from "../../shared/types";
import { AvatarBadge } from "./AvatarBadge";

interface Props {
  onStart: (players: PlayerConfig[]) => void;
  onCancel: () => void;
}

interface DraftPlayer {
  id: string;
  name: string;
  avatar: AvatarId;
  isAi: boolean;
  aiLevel: AiLevel;
}

const DEFAULT_DRAFTS: DraftPlayer[] = [
  { id: "p1", name: "Bo", avatar: "bo", isAi: false, aiLevel: "normal" },
  { id: "p2", name: "Vanessa", avatar: "vanessa", isAi: false, aiLevel: "normal" },
];

const EXTRA_AVATARS: AvatarId[] = ["lion", "fox", "crown", "fire"];

export function LocalSetupModal({ onStart, onCancel }: Props) {
  const [drafts, setDrafts] = useState<DraftPlayer[]>(DEFAULT_DRAFTS);
  const [editingAvatar, setEditingAvatar] = useState<number | null>(null);

  const update = (idx: number, patch: Partial<DraftPlayer>) => {
    setDrafts((prev) => prev.map((d, i) => (i === idx ? { ...d, ...patch } : d)));
  };

  const addPlayer = () => {
    if (drafts.length >= 4) return;
    const idx = drafts.length;
    setDrafts((prev) => [
      ...prev,
      {
        id: `p${Date.now()}-${idx}`,
        name: `Spiller ${idx + 1}`,
        avatar: EXTRA_AVATARS[(idx - 2) % EXTRA_AVATARS.length] || "lion",
        isAi: false,
        aiLevel: "normal",
      },
    ]);
  };

  const removePlayer = (idx: number) => {
    if (drafts.length <= 2) return;
    setDrafts((prev) => prev.filter((_, i) => i !== idx));
    setEditingAvatar(null);
  };

  const handleStart = () => {
    const players: PlayerConfig[] = drafts.map((d, i) => ({
      id: d.id,
      name: d.name.trim() || `Spiller ${i + 1}`,
      avatar: d.avatar,
      color: AVATAR_META[d.avatar].color,
      isAi: d.isAi,
      aiLevel: d.aiLevel,
    }));
    onStart(players);
  };

  return (
    <div className="overlay-backdrop">
      <div className="pub-card">
        <h2>👥 Lokal kamp</h2>
        <div style={{ fontSize: 13.5, marginBottom: 10 }}>
          2–4 spillere skiftes på samme iPhone/iPad (eller spil mod AI)
        </div>

        <div className="stack">
          {drafts.map((d, idx) => (
            <div
              key={d.id}
              style={{
                background: "rgba(255,255,255,0.78)",
                border: "2px solid #d4902b",
                borderRadius: 16,
                padding: 9,
                display: "flex",
                flexDirection: "column",
                gap: 7,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <button
                  type="button"
                  onClick={() => setEditingAvatar(editingAvatar === idx ? null : idx)}
                  style={{ background: "none", border: "none", padding: 0, cursor: "pointer" }}
                  aria-label="Vælg billede"
                >
                  <AvatarBadge avatar={d.avatar} size={40} active />
                </button>
                <input
                  className="text-input"
                  value={d.name}
                  maxLength={18}
                  onChange={(e) => update(idx, { name: e.target.value })}
                  placeholder={`Spiller ${idx + 1}`}
                  style={{ flex: 1, padding: "7px 10px" }}
                />
                {drafts.length > 2 && (
                  <button
                    type="button"
                    className="btn-chip"
                    onClick={() => removePlayer(idx)}
                    aria-label="Fjern spiller"
                  >
                    ✕
                  </button>
                )}
              </div>

              {editingAvatar === idx && (
                <div className="avatar-picker">
                  {AVATAR_LIST.map((av) => (
                    <button
                      key={av.id}
                      type="button"
                      className={`avatar-opt ${d.avatar === av.id ? "selected" : ""}`}
                      style={{ borderColor: av.color }}
                      onClick={() => {
                        update(idx, { avatar: av.id });
                        setEditingAvatar(null);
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
              )}

              <div style={{ display: "flex", alignItems: "center", gap: 6, justifyContent: "space-between" }}>
                <button
                  type="button"
                  className="btn-chip"
                  style={{
                    background: d.isAi ? "#3aa0ff" : "rgba(255,255,255,0.9)",
                    color: d.isAi ? "#fff" : "#5a2a08",
                    borderColor: d.isAi ? "#1e6ec7" : "#d4902b",
                  }}
                  onClick={() => update(idx, { isAi: !d.isAi })}
                >
                  {d.isAi ? "🤖 AI-spiller" : "🧑 Menneske"}
                </button>
                {d.isAi && (
                  <div style={{ display: "flex", gap: 4 }}>
                    {(["easy", "normal", "pro"] as AiLevel[]).map((lvl) => (
                      <button
                        key={lvl}
                        type="button"
                        className="btn-chip"
                        style={{
                          padding: "5px 9px",
                          background: d.aiLevel === lvl ? "#c8102e" : "rgba(255,255,255,0.9)",
                          color: d.aiLevel === lvl ? "#fff" : "#5a2a08",
                          borderColor: d.aiLevel === lvl ? "#6a0a18" : "#d4902b",
                        }}
                        onClick={() => update(idx, { aiLevel: lvl })}
                      >
                        {lvl === "easy" ? "Let" : lvl === "normal" ? "Normal" : "Pro"}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>

        {drafts.length < 4 && (
          <button type="button" className="btn-chip" style={{ marginTop: 9, width: "100%" }} onClick={addPlayer}>
            + Tilføj spiller ({drafts.length}/4)
          </button>
        )}

        <div className="row-btns" style={{ marginTop: 12 }}>
          <button type="button" className="btn-ghost" onClick={onCancel}>
            Tilbage
          </button>
          <button type="button" className="btn-primary" onClick={handleStart}>
            Start kamp! 🎳
          </button>
        </div>
      </div>
    </div>
  );
}
