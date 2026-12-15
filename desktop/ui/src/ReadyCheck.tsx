import { CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import type { Call } from "./Phone";
import type { State } from "./remote";
import { useNow } from "./ui";

// Tela cheia de "partida encontrada": botao redondo no centro, anel com o
// tempo que resta, ondas pulsando. Ao aceitar: faiscas e um check desenhado.

const TOTAL = 12; // segundos do aviso no cliente
const RING = 2 * Math.PI * 128; // circunferencia do anel (r = 128)
const TICKS = Array.from({ length: TOTAL }, (_, i) => i);
const SPARKS = Array.from({ length: 12 }, (_, i) => i);

export function ReadyCheckScreen({ state, call }: { state: State; call: Call }) {
  const rc = state.readyCheck!;
  const pending = rc.response === "None";
  const now = useNow(pending, 200);
  const leftMs = Math.max(0, rc.endsAt - now);
  const left = Math.ceil(leftMs / 1000);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // O anel esvazia por CSS (liso): comeca ja adiantado pelo tempo passado.
  const ringStyle = useMemo(() => {
    const elapsed = Math.min(TOTAL * 1000, Math.max(0, TOTAL * 1000 - (rc.endsAt - Date.now())));
    return { "--rc-total": `${TOTAL}s`, "--rc-elapsed": `-${elapsed}ms`, "--rc-ring": RING } as CSSProperties;
  }, [rc.endsAt]);

  const act = (name: "accept" | "decline") => {
    if (busy) return;
    if (name === "accept") navigator.vibrate?.(40);
    setBusy(true);
    setError(null);
    call(name)
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };

  // Faiscas so na hora em que muda para aceita (nao ao reabrir a pagina).
  const wasPending = useRef(pending);
  const [burst, setBurst] = useState(false);
  useEffect(() => {
    if (wasPending.current && rc.response === "Accepted") setBurst(true);
    wasPending.current = pending;
  }, [rc.response, pending]);

  const phase = rc.response === "Accepted" ? "accepted" : rc.response === "Declined" ? "declined" : "pending";
  const low = pending && left <= 3;

  return (
    <div className={`rc rc--${phase} ${low ? "is-low" : ""}`} role="dialog" aria-modal="true" aria-labelledby="rc-title">
      <div className="rc-glow" aria-hidden="true" />

      <header className="rc-head">
        <p className="rc-eyebrow" key={`e-${phase}`}>
          {phase === "pending" ? "Fila" : phase === "accepted" ? "Pronto" : "Fora da partida"}
        </p>
        <h1 id="rc-title" className="rc-title" key={`t-${phase}`}>
          {phase === "pending" ? "Partida encontrada" : phase === "accepted" ? "Partida aceita" : "Partida recusada"}
        </h1>
      </header>

      <div className="rc-stage">
        {phase === "pending" && (
          <div className="rc-waves" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
        )}
        {phase === "accepted" && <div className="rc-orbit" aria-hidden="true" />}

        <svg className="rc-ring" viewBox="0 0 280 280" aria-hidden="true" style={ringStyle}>
          <defs>
            <linearGradient id="rc-gold" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#f3dca0" />
              <stop offset="0.5" stopColor="#d4a855" />
              <stop offset="1" stopColor="#8a6a2e" />
            </linearGradient>
          </defs>
          <circle className="rc-track" cx="140" cy="140" r="128" />
          {TICKS.map((i) => {
            const a = (i / TOTAL) * Math.PI * 2 - Math.PI / 2;
            const spent = pending && i >= left; // os segundos que ja passaram se apagam
            return (
              <line
                key={i}
                className={`rc-tick ${spent ? "is-spent" : ""}`}
                x1={140 + Math.cos(a) * 110}
                y1={140 + Math.sin(a) * 110}
                x2={140 + Math.cos(a) * 117}
                y2={140 + Math.sin(a) * 117}
              />
            );
          })}
          <circle
            key={phase}
            className="rc-progress"
            cx="140"
            cy="140"
            r="128"
            strokeDasharray={RING}
            transform="rotate(-90 140 140)"
          />
        </svg>

        <button
          type="button"
          className="rc-accept"
          disabled={!pending || busy}
          onClick={() => act("accept")}
          aria-label={pending ? `Aceitar a partida, ${left} segundos` : "Partida aceita"}
        >
          <span className="rc-accept-face">
            {phase === "accepted" ? (
              <span className="t-success-check" data-state="in" aria-hidden="true">
                <svg viewBox="0 0 48 48" width="64" height="64" fill="none">
                  <path d="M12 25 L21 34 L37 15" stroke="currentColor" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
            ) : phase === "declined" ? (
              <span className="rc-label">Recusada</span>
            ) : (
              <>
                <span className="rc-label t-shimmer" data-text="Aceitar">
                  Aceitar
                </span>
                <span className="rc-count" key={left}>
                  {left}
                </span>
              </>
            )}
          </span>
        </button>

        {burst && (
          <div className="rc-sparks" aria-hidden="true">
            {SPARKS.map((i) => (
              <span key={i} style={{ "--a": `${i * 30}deg` } as CSSProperties} />
            ))}
          </div>
        )}
      </div>

      <footer className="rc-foot">
        {phase === "pending" ? (
          <>
            <button type="button" className="rc-decline" disabled={busy} onClick={() => act("decline")}>
              Recusar
            </button>
            {state.autoAccept && <p className="rc-note">Aceite automático ligado: o PC aceita sozinho.</p>}
          </>
        ) : phase === "accepted" ? (
          <p className="rc-wait t-shimmer" data-text="Esperando os outros jogadores">
            Esperando os outros jogadores
          </p>
        ) : (
          <p className="rc-note">Você voltou para a fila.</p>
        )}
        {error && <p className="error">{error}</p>}
      </footer>
    </div>
  );
}
