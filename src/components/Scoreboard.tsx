import { useState } from "react";
import { frameMarks, scoreFrames, totalOf } from "../../shared/scoring";
import type { PlayerState } from "../../shared/types";
import { AvatarBadge } from "./AvatarBadge";

interface Props {
  players: PlayerState[];
  cur: number;
  roomCode?: string | null;
  isMyTurn?: boolean;
  isOver: boolean;
}

function PlayerFrameGrid({ player, active }: { player: PlayerState; active: boolean }) {
  const sc = scoreFrames(player.frames);
  return (
    <div
      className="frame-grid"
      style={{ border: `2.5px solid ${active ? player.color : "#ffb627"}` }}
    >
      {player.frames.map((fr, f) => {
        const isTen = f === 9;
        const mk = frameMarks(fr, isTen);
        const cells = isTen ? 3 : 2;
        const isCur = active && player.frame === f;
        return (
          <div key={f} className={`frame-cell ${isCur ? "current" : ""}`}>
            <div className="frame-cell-head">{f + 1}</div>
            <div className="frame-cell-marks">
              {Array.from({ length: cells }, (_, c) => (
                <span key={c} style={{ flex: `0 0 ${isTen ? 33.33 : 50}%` }}>
                  {mk[c] || ""}
                </span>
              ))}
            </div>
            <div className="frame-cell-total">{sc[f] != null ? sc[f] : ""}</div>
          </div>
        );
      })}
    </div>
  );
}

export function Scoreboard({ players, cur, roomCode, isMyTurn, isOver }: Props) {
  const [expanded, setExpanded] = useState(false);
  const activePlayer = players[cur] ?? players[0];
  const rollNo = activePlayer
    ? Math.max(1, Math.min(3, (activePlayer.frames[activePlayer.frame] || []).length + 1))
    : 1;

  return (
    <>
      <div className="hud-top">
        <div
          className="hud-pills"
          onClick={() => setExpanded(true)}
          role="button"
          aria-label="Åbn fuld pointtavle"
        >
          {players.map((p, idx) => {
            const active = idx === cur && !isOver;
            return (
              <div
                key={p.id}
                className={`player-pill ${active ? "active" : ""}`}
                style={{
                  borderColor: active ? p.color : "#ffb627",
                  boxShadow: active ? `0 0 14px ${p.color}` : undefined,
                }}
              >
                <AvatarBadge avatar={p.avatar} size={28} active={active} color={p.color} />
                <span className="p-name">{p.name}</span>
                <span className="p-score">{totalOf(p.frames)}</span>
              </div>
            );
          })}
        </div>

        {/* Full 10-frame strip visible automatically on iPad / wide screens */}
        {activePlayer && !isOver && (
          <div className="wide-strip" onClick={() => setExpanded(true)}>
            <PlayerFrameGrid player={activePlayer} active />
          </div>
        )}

        {!isOver && activePlayer && (
          <div className="turn-badge" onClick={() => setExpanded(true)}>
            {isMyTurn ? (
              <span style={{ color: "#7cff6b" }}>Din tur · </span>
            ) : (
              <span>
                {activePlayer.name}
                {activePlayer.isAi ? " (AI)" : ""} ·{" "}
              </span>
            )}
            Runde <b style={{ color: "#ffb627" }}>{activePlayer.frame + 1}</b> · Kast{" "}
            <b style={{ color: "#ffb627" }}>{rollNo}</b>
            {roomCode ? ` · #${roomCode}` : ""}
            <span style={{ opacity: 0.72, marginLeft: 5, fontSize: 11.5 }}>▾ tavle</span>
          </div>
        )}
      </div>

      {/* Expandable full 10-frame scorecard overlay */}
      {expanded && (
        <div className="overlay-backdrop" onClick={() => setExpanded(false)}>
          <div className="pub-card" style={{ maxWidth: 640 }} onClick={(e) => e.stopPropagation()}>
            <h2>📋 Pointtavle</h2>
            <div className="stack">
              {players.map((p, idx) => (
                <div key={p.id} style={{ textAlign: "left" }}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 7,
                      marginBottom: 3,
                      fontWeight: 900,
                    }}
                  >
                    <AvatarBadge avatar={p.avatar} size={28} active={idx === cur} color={p.color} />
                    <span style={{ flex: 1 }}>
                      {p.name}
                      {p.isAi ? " (AI)" : ""}
                    </span>
                    <span style={{ fontSize: 12.5, opacity: 0.75 }}>
                      {p.stats.strikes} X · {p.stats.spares} /
                    </span>
                    <span style={{ color: "#c8102e", fontSize: 17 }}>{totalOf(p.frames)} p</span>
                  </div>
                  <PlayerFrameGrid player={p} active={idx === cur && !isOver} />
                </div>
              ))}
            </div>
            <button
              type="button"
              className="btn-primary"
              style={{ marginTop: 14 }}
              onClick={() => setExpanded(false)}
            >
              Luk pointtavle
            </button>
          </div>
        </div>
      )}
    </>
  );
}
