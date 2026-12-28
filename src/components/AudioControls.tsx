import { useState } from "react";

interface Props {
  showMenuBtn: boolean;
  sfxOn: boolean;
  musicOn: boolean;
  onToggleSfx: () => void;
  onToggleMusic: () => void;
  onTestSound: () => void;
  onMenu: () => void;
}

export function AudioControls({
  showMenuBtn,
  sfxOn,
  musicOn,
  onToggleSfx,
  onToggleMusic,
  onTestSound,
  onMenu,
}: Props) {
  const [open, setOpen] = useState(false);

  return (
    <div className="corner-controls">
      {showMenuBtn && (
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
      )}
      <div style={{ position: "relative" }}>
        <button
          type="button"
          className="round-btn"
          style={{ opacity: sfxOn || musicOn ? 1 : 0.6, fontSize: 18 }}
          onClick={() => setOpen((v) => !v)}
          aria-label="Lydindstillinger"
        >
          {sfxOn || musicOn ? "🔊" : "🔇"}
        </button>

        {open && (
          <div className="audio-popover">
            <button type="button" className="audio-toggle" onClick={onToggleSfx}>
              <span>Effekter & stemme</span>
              <span>{sfxOn ? "TIL" : "FRA"}</span>
            </button>
            <button type="button" className="audio-toggle" onClick={onToggleMusic}>
              <span>Baggrundsmusik</span>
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
          </div>
        )}
      </div>
    </div>
  );
}
