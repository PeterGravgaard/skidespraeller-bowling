import { useState } from "react";

export type FunnySoundId =
  | "vanessa"
  | "bo"
  | "fart"
  | "burp"
  | "duck"
  | "moo"
  | "trombone"
  | "squeak"
  | "horn"
  | "honk"
  | "boing"
  | "giggle";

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

const FUNNY_BUTTONS: { id: FunnySoundId; label: string }[] = [
  { id: "vanessa", label: "👧 Vanessa" },
  { id: "bo", label: "👨 Bo" },
  { id: "fart", label: "💨 Prut" },
  { id: "burp", label: "🤢 Bøvs" },
  { id: "duck", label: "🦆 Rap-rap" },
  { id: "moo", label: "🐮 Muh" },
  { id: "trombone", label: "🎺 Wah-wah" },
  { id: "squeak", label: "🧸 Piv" },
  { id: "horn", label: "📯 Trut" },
  { id: "honk", label: "🤡 Dyt" },
  { id: "boing", label: "🐰 Boing" },
  { id: "giggle", label: "😂 Grin" },
];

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
            <div className="soundboard-label">Stemmer &amp; sjove lyde:</div>
            <div className="soundboard-grid">
              {FUNNY_BUTTONS.map((btn) => (
                <button
                  key={btn.id}
                  type="button"
                  className="funny-btn"
                  onClick={() => onPlayFunny(btn.id)}
                >
                  {btn.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
