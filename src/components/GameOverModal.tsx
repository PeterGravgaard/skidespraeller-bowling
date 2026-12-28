import { totalOf } from "../../shared/scoring";
import type { PlayerState } from "../../shared/types";
import { AvatarBadge } from "./AvatarBadge";

interface Props {
  players: PlayerState[];
  isOnline: boolean;
  isHost: boolean;
  newRecord: boolean;
  onRematch: () => void;
  onMenu: () => void;
}

export function GameOverModal({
  players,
  isOnline,
  isHost,
  newRecord,
  onRematch,
  onMenu,
}: Props) {
  const ranked = players
    .map((p) => ({ p, score: totalOf(p.frames) }))
    .sort((a, b) => b.score - a.score);

  const topScore = ranked[0]?.score ?? 0;
  const winners = ranked.filter((r) => r.score === topScore);
  const title =
    winners.length > 1 ? "Uafgjort! 🤝" : `${winners[0].p.name} vinder! 🏆`;

  return (
    <div className="overlay-backdrop">
      <div className="pub-card">
        {newRecord && (
          <div
            style={{
              display: "inline-block",
              background: "#c8102e",
              color: "#fff",
              fontWeight: 900,
              fontSize: 12.5,
              padding: "3px 11px",
              borderRadius: 999,
              marginBottom: 6,
            }}
          >
            🔥 NY HIGHSCORE!
          </div>
        )}
        <h2 style={{ fontSize: 30 }}>{title}</h2>

        <div className="stack" style={{ marginTop: 10, marginBottom: 14 }}>
          {ranked.map(({ p, score }, idx) => {
            const isWin = score === topScore;
            return (
              <div
                key={p.id}
                className="roster-item"
                style={{
                  borderColor: isWin ? "#c8102e" : "#e0a542",
                  borderWidth: isWin ? 3 : 2,
                  background: isWin ? "rgba(255,248,220,0.96)" : "rgba(255,255,255,0.72)",
                }}
              >
                <div style={{ fontWeight: 900, fontSize: 18, width: 28, textAlign: "center" }}>
                  {idx === 0 ? "🥇" : idx === 1 ? "🥈" : idx === 2 ? "🥉" : `#${idx + 1}`}
                </div>
                <AvatarBadge avatar={p.avatar} size={isWin ? 48 : 38} active={isWin} color={p.color} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 900, fontSize: 16 }}>
                    {p.name}
                    {p.isAi ? " (AI)" : ""}
                  </div>
                  <div style={{ fontSize: 12, opacity: 0.78 }}>
                    {p.stats.strikes} strikes · {p.stats.spares} spares · {p.stats.gutters} render
                  </div>
                </div>
                <div style={{ fontWeight: 900, fontSize: 24, color: "#c8102e" }}>{score}</div>
              </div>
            );
          })}
        </div>

        {!isOnline || isHost ? (
          <button type="button" className="btn-primary" onClick={onRematch}>
            En omgang til! 🎳
          </button>
        ) : (
          <div style={{ fontWeight: 800, fontSize: 14, color: "#7d3600", marginBottom: 6 }}>
            Venter på at værten starter en omgang til...
          </div>
        )}

        <button
          type="button"
          className="btn-ghost"
          style={{ marginTop: 10, width: "100%" }}
          onClick={onMenu}
        >
          Til forsiden
        </button>
      </div>
    </div>
  );
}
