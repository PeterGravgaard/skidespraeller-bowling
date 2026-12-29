import { useState } from "react";

export type FunnySoundId =
  | "vanessa"
  | "bo"
  | "du_er_god"
  | "haha"
  | "trombone"
  | "rimshot"
  | "fart"
  | "duck"
  | "moo"
  | "squeak"
  | "cheer"
  | "boing";

interface Props {
  showMenuBtn: boolean;
  sfxOn: boolean;
  musicOn: boolean;
  kidsMode: boolean;
  onToggleSfx: () => void;
  onToggleMusic: () => void;
  onToggleKidsMode: () => void;
  onPlayFunny: (sound: FunnySoundId) => void;
  onTestSound: () => void;
  onMenu: () => void;
}

const FUNNY_BUTTONS: { id: FunnySoundId; label: string }[] = [
  { id: "vanessa", label: "👧 Vanessa" },
  { id: "bo", label: "👨 Bo" },
  { id: "du_er_god", label: "🌟 Så god!" },
  { id: "haha", label: "🤣 Haha!" },
  { id: "trombone", label: "🎺 Wah-wah" },
  { id: "rimshot", label: "🥁 Ba-dum" },
  { id: "fart", label: "💨 Prut" },
  { id: "duck", label: "🦆 Rap-rap" },
  { id: "moo", label: "🐮 Muh" },
  { id: "squeak", label: "🧸 Piv" },
  { id: "cheer", label: "👏 Jubel" },
  { id: "boing", label: "🐰 Boing" },
];

export function AudioControls({
  showMenuBtn,
  sfxOn,
  musicOn,
  kidsMode,
  onToggleSfx,
  onToggleMusic,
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
      <button
        type="button"
        className={`round-btn ${musicOn ? "music-active" : ""}`}
        style={{ fontSize: 18, opacity: musicOn ? 1 : 0.55 }}
        onClick={onToggleMusic}
        aria-label={musicOn ? "Slå baggrundsmusik fra" : "Slå baggrundsmusik til"}
        title={musicOn ? "Musik: TIL" : "Musik: FRA"}
      >
        {musicOn ? "🎵" : "🔇"}
      </button>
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
              <span>Lydeffekter</span>
              <span>{sfxOn ? "TIL" : "FRA"}</span>
            </button>
            <button type="button" className="audio-toggle" onClick={onToggleMusic}>
              <span>Musik</span>
              <span>{musicOn ? "TIL" : "FRA"}</span>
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
