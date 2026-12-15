import { useEffect, useState } from "react";

export interface ToastData {
  id: number;
  title: string;
  body?: string;
  tone?: "live" | "info";
  action?: { label: string; onClick: () => void };
}

// Aviso que sobe do rodape (Toast open / close do transitions.dev): abre no
// relogio mais lento, fecha no mais rapido. Some sozinho depois de um tempo.
const CLOSE_MS = 250; // igual a --toast-close
const AUTO_HIDE_MS = 10_000;

export function Toast({ toast, onDone }: { toast: ToastData | null; onDone: () => void }) {
  const [shown, setShown] = useState<ToastData | null>(null);
  const [open, setOpen] = useState(false);

  // Chegou um aviso novo: monta fechado e abre no quadro seguinte, para a
  // transicao ter de onde partir.
  useEffect(() => {
    if (!toast) return;
    setShown(toast);
    setOpen(false);
    const raf = requestAnimationFrame(() => requestAnimationFrame(() => setOpen(true)));
    const hide = window.setTimeout(() => setOpen(false), AUTO_HIDE_MS);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(hide);
    };
  }, [toast]);

  // Fechou: espera a transicao de saida e desmonta.
  useEffect(() => {
    if (open || !shown) return;
    const id = window.setTimeout(() => {
      setShown(null);
      onDone();
    }, CLOSE_MS);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!shown) return null;
  return (
    <div className="toast-region" role="status" aria-live="polite">
      <div className={`toast t-toast toast--${shown.tone ?? "info"} ${open ? "is-open" : ""}`}>
        {shown.tone === "live" && <span className="live-dot" aria-hidden="true" />}
        <div className="toast-text">
          <p className="toast-title">{shown.title}</p>
          {shown.body && <p className="toast-body">{shown.body}</p>}
        </div>
        {shown.action && (
          <button
            className="btn btn--primary toast-action"
            onClick={() => {
              shown.action?.onClick();
              setOpen(false);
            }}
          >
            {shown.action.label}
          </button>
        )}
        <button className="toast-close" onClick={() => setOpen(false)} aria-label="Fechar aviso">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
      </div>
    </div>
  );
}
