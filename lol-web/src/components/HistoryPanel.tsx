import { useEffect, useRef, useState } from "react";
import { EncountersResult, getScan, ScanStatus, startScan } from "../api";
import type { SharedTarget } from "./SharedMatchesModal";

const SCAN_STEP = 100;
const MAX_DEPTH = 1000;

// Painel "Historico analisado": quantas partidas do jogador estao salvas (e
// portanto entram na comparacao "ja jogou com"), botao para baixar mais
// partidas antigas em segundo plano e os jogadores que mais apareceram.
export function HistoryPanel({
  puuid,
  platform,
  enc,
  onScanFinished,
  onShowShared,
  onPlayerClick,
}: {
  puuid: string;
  platform: string;
  enc: EncountersResult | null;
  onScanFinished: () => void;
  onShowShared: (t: SharedTarget) => void;
  onPlayerClick: (riotId: string) => void;
}) {
  const [scan, setScan] = useState<ScanStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const finishedRef = useRef(onScanFinished);
  finishedRef.current = onScanFinished;

  const running = scan?.phase === "listing" || scan?.phase === "downloading";

  // Retoma o acompanhamento se ja havia uma analise rodando para esse jogador.
  useEffect(() => {
    let alive = true;
    setScan(null);
    setError(null);
    getScan(puuid).then((s) => {
      if (alive && s && (s.phase === "listing" || s.phase === "downloading")) setScan(s);
    });
    return () => {
      alive = false;
    };
  }, [puuid]);

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(async () => {
      const s = await getScan(puuid).catch(() => null);
      if (!s) return;
      setScan(s);
      if (s.phase === "done" || s.phase === "error") {
        if (s.phase === "error") setError(s.error);
        finishedRef.current();
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [running, puuid]);

  async function analyze() {
    setError(null);
    const depth = Math.min((enc?.storedMatches ?? 0) + SCAN_STEP, MAX_DEPTH);
    try {
      setScan(await startScan(puuid, platform, depth));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  const stored = enc?.storedMatches ?? 0;
  const progress =
    scan?.phase === "downloading" && scan.missing > 0 ? (scan.downloaded / scan.missing) * 100 : null;

  return (
    <section className="panel history reveal" aria-label="Histórico analisado">
      <p className="panel-label">Histórico analisado</p>
      <p className="history-count">
        {enc ? stored : "–"} <span className="muted">partidas salvas</span>
      </p>
      <p className="muted small history-help">
        Quem já jogou junto é marcado comparando com essas partidas. Analise mais para ir mais longe no
        histórico.
      </p>

      {running ? (
        <div className="scan" role="status">
          <p className="small">
            {scan?.phase === "listing"
              ? "Procurando partidas antigas"
              : `Baixando ${scan?.downloaded} de ${scan?.missing} partidas`}
          </p>
          <span className={`progress ${progress === null ? "progress--busy" : ""}`}>
            <span style={{ width: progress === null ? undefined : `${progress}%` }} />
          </span>
          <p className="muted small">Leva cerca de 2 minutos a cada 100 partidas com a chave de desenvolvimento.</p>
        </div>
      ) : (
        <button className="btn btn--ghost history-btn" onClick={analyze} disabled={!enc || stored >= MAX_DEPTH}>
          Analisar mais {SCAN_STEP} partidas
        </button>
      )}
      {scan?.phase === "done" && !running && (
        <p className="muted small" role="status">
          {scan.missing === 0
            ? "Nenhuma partida nova nesse trecho do histórico."
            : `${scan.downloaded} partidas antigas adicionadas.`}
        </p>
      )}
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}

      {enc && enc.frequent.length > 0 && (
        <div className="frequent">
          <p className="panel-label">Jogou junto com frequência</p>
          <p className="muted history-help">Clique nos números para ver as partidas.</p>
          <ul>
            {enc.frequent.map((f) => (
              <li key={f.puuid}>
                {f.riotId ? (
                  <button className="link frequent-name" onClick={() => onPlayerClick(f.riotId!)}>
                    {f.riotId.split("#")[0]}
                  </button>
                ) : (
                  <span className="frequent-name">Jogador</span>
                )}
                <button
                  className="frequent-stats"
                  aria-label={`Ver as ${f.together.games + f.against.games} partidas com ${f.riotId?.split("#")[0] ?? "esse jogador"}`}
                  onClick={() =>
                    onShowShared({
                      puuid: f.puuid,
                      name: f.riotId?.split("#")[0] ?? "Jogador",
                      riotId: f.riotId,
                      matchIds: f.matchIds,
                      together: f.together.games,
                      against: f.against.games,
                    })
                  }
                >
                  {f.together.games > 0 && (
                    <span className="enc enc--with">
                      {f.together.games}× no time · {f.together.wins}V
                    </span>
                  )}
                  {f.against.games > 0 && (
                    <span className="enc enc--vs">
                      {f.against.games}× contra · {f.against.wins}V
                    </span>
                  )}
                  <svg className="enc-arrow" viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M6 4l4 4-4 4" />
                  </svg>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
