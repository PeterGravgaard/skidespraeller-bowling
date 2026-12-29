import { useState } from "react";

export type FunnySoundId = "fart" | "horn" | "honk" | "boing";

interface Props {
  showMenuBtn: boolean;
  sfxOn: boolean;
  kidsMode: boolean;
  onToggleSfx: () => void;
  onToggleKidsMode: () => void;
  onPlayFunny: (sound: FunnySoundId) => void;
  onTestSound: () => void;
  onMenu: () => void;
}

export function AudioControls({
  showMenuBtn,
  sfxOn,
  kidsMode,
  onToggleSfx,
  onToggleKidsMode,
  onPlayFunny,
  onTestSound,
  onMenu,
}: Props) {
  const [open, setOpen] = useState(false);

  return (
    <div className="corner-controls">
      {showMenuBtn && (
        <>
          <button
            type="button"
            className={`round-btn ${kidsMode ? "kids-active" : ""}`}
            style={{ fontSize: 20 }}
            onClick={onToggleKidsMode}
            aria-label={kidsMode ? "Slå børne-sjov fra" : "Slå børne-sjov til"}
            title="Børne-sjov (kaniner, regnbue & bander)"
          >
            🐰
          </button>
          <button
            type="button"
            className="round-btn"
            onClick={() => {
              setOpen(false);
              onMenu();
            }}
            aria-label="Til forsiden"
          >
            Menu
          </button>
        </>
      )}
      <div style={{ position: "relative" }}>
        <button
          type="button"
          className="round-btn"
          style={{ opacity: sfxOn ? 1 : 0.6, fontSize: 18 }}
          onClick={() => setOpen((v) => !v)}
          aria-label="Lydindstillinger"
        >
          {sfxOn ? "🔊" : "🔇"}
        </button>

        {open && (
          <div className="audio-popover">
            <button type="button" className="audio-toggle" onClick={onToggleSfx}>
              <span>Lyd</span>
              <span>{sfxOn ? "TIL" : "FRA"}</span>
            </button>
            <button
              type="button"
              className="audio-toggle"
              style={{ background: "rgba(50,155,65,0.45)" }}
              onClick={onTestSound}
            >
              <span>Test lyd</span>
              <span>🔔</span>
            </button>
            <div className="soundboard-label">Sjove lyde:</div>
            <div className="soundboard-grid">
              <button type="button" className="funny-btn" onClick={() => onPlayFunny("fart")}>
                💨 Prut
              </button>
              <button type="button" className="funny-btn" onClick={() => onPlayFunny("horn")}>
                📯 Trut
              </button>
              <button type="button" className="funny-btn" onClick={() => onPlayFunny("honk")}>
                🤡 Dyt
              </button>
              <button type="button" className="funny-btn" onClick={() => onPlayFunny("boing")}>
                🐰 Boing
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
