import { useEffect, useRef, useState } from "react";
import { EncountersResult, fetchEncounters, fetchStoredMatches, Match } from "../api";
import type { DDragon } from "../ddragon";
import { MatchRow } from "./MatchRow";

// O que abrir: as partidas em que o jogador pesquisado encontrou outra pessoa.
export interface SharedTarget {
  puuid: string;
  name: string;
  riotId: string | null;
  matchIds: string[];
  together: number;
  against: number;
  // Partida a abrir ja expandida (quando o clique veio de um encontro).
  focusId?: string;
}

// Janela "Partidas com fulano": as partidas completas, no mesmo formato da
// lista principal. Tudo vem do banco, sem gastar a chave da Riot.
// <dialog> nativo (foco preso, Esc, fundo inerte) + transicao de modal do
// transitions.dev no painel.
export function SharedMatchesModal({
  target,
  puuid,
  dd,
  onClose,
  onShowShared,
  onPlayerClick,
}: {
  target: SharedTarget;
  puuid: string;
  dd: DDragon | null;
  onClose: () => void;
  onShowShared: (t: SharedTarget) => void;
  onPlayerClick: (riotId: string) => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [state, setState] = useState<"opening" | "open" | "closing">("opening");
  const [matches, setMatches] = useState<Match[] | null>(null);
  const [enc, setEnc] = useState<EncountersResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const closeTimer = useRef<number | undefined>(undefined);

  // Abre como modal e ativa a transicao no quadro seguinte.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const returnFocus = document.activeElement as HTMLElement | null;
    if (!dialog.open) dialog.showModal();
    const raf = requestAnimationFrame(() => setState("open"));
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(closeTimer.current);
      document.body.style.overflow = overflow;
      returnFocus?.focus?.();
    };
  }, []);

  function close(then?: () => void) {
    if (state === "closing") return;
    setState("closing");
    const ms =
      parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--modal-close-dur")) || 150;
    closeTimer.current = window.setTimeout(() => {
      dialogRef.current?.close();
      onClose();
      then?.();
    }, ms);
  }

  // Carrega as partidas (e os encontros delas) sempre que o alvo muda.
  const key = target.matchIds.join(",");
  useEffect(() => {
    const ctrl = new AbortController();
    setMatches(null);
    setError(null);
    fetchStoredMatches(puuid, target.matchIds, ctrl.signal)
      .then(({ matches }) => {
        setMatches(matches);
        const others = [
          ...new Set(matches.flatMap((m) => m.teams.flatMap((t) => t.participants.map((p) => p.puuid)))),
        ];
        return fetchEncounters(puuid, others, ctrl.signal).then(setEnc);
      })
      .catch((err) => {
        if ((err as Error).name !== "AbortError") setError((err as Error).message);
      });
    return () => ctrl.abort();
  }, [puuid, key]);

  // Leva a partida clicada para a vista.
  useEffect(() => {
    if (!matches || !target.focusId) return;
    const el = dialogRef.current?.querySelector<HTMLElement>(`[data-match-id="${target.focusId}"]`);
    el?.scrollIntoView({ block: "start" });
  }, [matches, target.focusId]);

  const total = target.together + target.against;
  const panelClass = state === "open" ? "is-open" : state === "closing" ? "is-closing" : "";

  return (
    <dialog
      ref={dialogRef}
      className={`modal ${state === "open" ? "modal--shown" : ""}`}
      aria-labelledby="shared-title"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        // Clique no fundo escuro (fora do painel) fecha.
        if (e.target === dialogRef.current) close();
      }}
    >
      <div className={`modal-panel t-modal ${panelClass}`}>
        <header className="modal-head">
          <div>
            <h2 className="modal-title" id="shared-title">
              Partidas com {target.name}
            </h2>
            <p className="modal-sub">
              {target.together > 0 && <span className="enc enc--with">{target.together}× no time</span>}
              {target.against > 0 && <span className="enc enc--vs">{target.against}× contra</span>}
              <span className="muted">
                {total} {total === 1 ? "partida salva" : "partidas salvas"}
              </span>
            </p>
          </div>
          <div className="modal-actions">
            {target.riotId && (
              <button className="btn btn--ghost" onClick={() => close(() => onPlayerClick(target.riotId!))}>
                Ver perfil
              </button>
            )}
            <button className="btn btn--ghost modal-close" onClick={() => close()} aria-label="Fechar" autoFocus>
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M4 4l8 8M12 4l-8 8" />
              </svg>
            </button>
          </div>
        </header>

        <div className="modal-body">
          {error ? (
            <p className="field-error" role="alert">
              {error}
            </p>
          ) : !matches ? (
            <ul className="matches" aria-busy="true" aria-label="Carregando partidas">
              {target.matchIds.slice(0, 3).map((id) => (
                <li key={id} className="match match--skeleton t-skel-skeleton is-pulsing">
                  <span className="skel-block" style={{ width: 96, height: 44 }} />
                  <span className="skel-block" style={{ width: 52, height: 52, borderRadius: 999 }} />
                  <span className="skel-block skel-wide" style={{ height: 26 }} />
                </li>
              ))}
            </ul>
          ) : (
            <ul className="matches">
              {matches.map((m) => (
                <MatchRow
                  key={`${key}:${m.id}`}
                  match={m}
                  dd={dd}
                  encounters={enc?.encounters ?? {}}
                  defaultOpen={m.id === target.focusId}
                  highlightPuuid={target.puuid}
                  onShowShared={onShowShared}
                  onPlayerClick={(riotId) => close(() => onPlayerClick(riotId))}
                />
              ))}
            </ul>
          )}
        </div>
      </div>
    </dialog>
  );
}
