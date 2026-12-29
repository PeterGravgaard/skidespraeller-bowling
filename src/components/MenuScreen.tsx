import { useState } from "react";
import { loadHighScores } from "../game/storage";
import { AvatarBadge } from "./AvatarBadge";

interface Props {
  kidsMode: boolean;
  resumeLabel?: string | null;
  onResume?: () => void;
  onLeaveOnline?: () => void;
  onToggleKidsMode: () => void;
  onQuickPlay: () => void;
  onOpenOnline: () => void;
  onOpenLocalSetup: () => void;
  onTestSound: () => void;
}

export function MenuScreen({
  kidsMode,
  resumeLabel,
  onResume,
  onLeaveOnline,
  onToggleKidsMode,
  onQuickPlay,
  onOpenOnline,
  onOpenLocalSetup,
  onTestSound,
}: Props) {
  const [showScores, setShowScores] = useState(false);
  const [showTip, setShowTip] = useState(false);
  const scores = loadHighScores();

  return (
    <div className="overlay-backdrop">
      <div className="pub-card">
        <div className="duo-frame">
          <img src={`${import.meta.env.BASE_URL}assets/duo.jpg`} alt="Bo og Vanessa" />
        </div>
        <h1 className="game-title">
          Skidespræller
          <br />
          Bowling
        </h1>
        <div className="game-sub">Bo & Vanessa · v2 Multiplayer</div>

        <div className="stack">
          {resumeLabel && onResume && (
            <button className="btn-green" onClick={onResume} style={{ fontSize: 18 }}>
              {resumeLabel}
            </button>
          )}
          <button className="btn-primary" onClick={onQuickPlay}>
            🎳 Hurtigt spil (Bo vs Vanessa)
          </button>
          <button className="btn-amber" onClick={onOpenOnline}>
            🌐 Online Multiplayer (iPhone / iPad)
          </button>
          <button className="btn-amber" onClick={onOpenLocalSetup}>
            👥 Lokal kamp (2–4 spillere / AI)
          </button>
          <button
            type="button"
            className={`btn-kids-toggle ${kidsMode ? "on" : ""}`}
            onClick={onToggleKidsMode}
          >
            🐰 Børne-sjov (kaniner & bander): {kidsMode ? "TIL" : "FRA"}
          </button>
          {onLeaveOnline && (
            <button type="button" className="btn-ghost" onClick={onLeaveOnline}>
              🚪 Forlad online rum
            </button>
          )}
        </div>

        <div className="row-btns">
          <button className="btn-green" onClick={onTestSound}>
            🔊 Test lyd
          </button>
          <button className="btn-ghost" onClick={() => setShowScores((v) => !v)}>
            🏆 Highscore
          </button>
        </div>

        {showScores && (
          <div
            style={{
              marginTop: 10,
              padding: 10,
              borderRadius: 16,
              background: "rgba(255,255,255,0.75)",
              border: "2px solid #d4902b",
              textAlign: "left",
              fontSize: 13.5,
            }}
          >
            <div style={{ fontWeight: 900, marginBottom: 4, textAlign: "center" }}>
              Bo {scores.boWins} – {scores.vanessaWins} Vanessa ({scores.draws} uafgjort)
            </div>
            {scores.topScores.length === 0 ? (
              <div style={{ textAlign: "center", opacity: 0.75 }}>Ingen kampe gemt endnu.</div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                {scores.topScores.slice(0, 5).map((entry, idx) => (
                  <div
                    key={`${entry.name}-${idx}-${entry.score}`}
                    style={{ display: "flex", alignItems: "center", gap: 7 }}
                  >
                    <b style={{ width: 16 }}>#{idx + 1}</b>
                    <AvatarBadge avatar={entry.avatar} size={22} />
                    <span style={{ flex: 1, fontWeight: 800 }}>{entry.name}</span>
                    <span style={{ opacity: 0.7, fontSize: 12 }}>{entry.strikes} X</span>
                    <b style={{ color: "#c8102e" }}>{entry.score}</b>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <button
          onClick={() => setShowTip((v) => !v)}
          style={{
            marginTop: 10,
            background: "none",
            border: "none",
            color: "#7d3600",
            fontWeight: 800,
            fontSize: 13,
            cursor: "pointer",
            textDecoration: "underline",
          }}
        >
          📱 Tip: Sådan gemmer I den som app på iPhone/iPad
        </button>
        {showTip && (
          <div style={{ fontSize: 12.5, lineHeight: 1.4, marginTop: 4, opacity: 0.9 }}>
            Åbn i <b>Safari</b> → tryk på <b>Del</b>-knappen → vælg <b>Føj til hjemmeskærm</b>. Så
            kører den i fuldskærm som en rigtig app!
          </div>
        )}
      </div>
    </div>
  );
}
