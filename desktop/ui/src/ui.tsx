import { ReactNode, useEffect, useState } from "react";

// Pecas pequenas usadas nas duas telas.

export function Logo() {
  return <img className="logo" src="/logo.png" alt="noob.gg" />;
}

export function Toggle({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint?: ReactNode }) {
  return (
    <label className="toggle-row">
      <span>
        <span className="toggle-label">{label}</span>
        {hint && <span className="muted small">{hint}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={label}
        className={`toggle ${on ? "is-on" : ""}`}
        onClick={() => onChange(!on)}
      >
        <span className="toggle-thumb" />
      </button>
    </label>
  );
}

export function Icon({ src, size, title, className = "" }: { src: string | null; size: number; title?: string; className?: string }) {
  return src ? (
    <img className={`icon ${className}`} src={src} width={size} height={size} alt={title ?? ""} title={title} loading="lazy" />
  ) : (
    <span className={`icon icon--empty ${className}`} style={{ width: size, height: size }} title={title} />
  );
}

// Relogio que anda enquanto houver prazo.
export function useNow(active: boolean, ms = 250) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const t = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(t);
  }, [active, ms]);
  return now;
}

export const POSITION_LABEL: Record<string, string> = {
  TOP: "Topo",
  JUNGLE: "Selva",
  MIDDLE: "Meio",
  BOTTOM: "Atirador",
  UTILITY: "Suporte",
};
