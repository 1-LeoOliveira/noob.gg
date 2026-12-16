import { CSSProperties, useEffect, useMemo, useState } from "react";
import { ApiError, fetchLadder, fetchLadderLive, LadderQueue, LadderResult } from "../api";
import { percent, platformLabel, PLATFORMS, timeAgo } from "../format";
import { MatrixLoader } from "./Loader";
import { SlidingTabs } from "./QueueTabs";

export type RankingQueue = "solo" | "flex";

export const RANKING_QUEUES: { id: RankingQueue; label: string; api: LadderQueue; name: string }[] = [
  { id: "solo", label: "Solo/Duo", api: "RANKED_SOLO_5x5", name: "Ranqueada Solo/Duo" },
  { id: "flex", label: "Flex", api: "RANKED_FLEX_SR", name: "Ranqueada Flex" },
];

const SKELETON_ROWS = 12;

function stagger(i: number) {
  return { "--i": i } as CSSProperties;
}

function liveTitle(gameStartAt: string | null) {
  if (!gameStartAt) return "Em partida agora (carregando)";
  const min = Math.max(0, Math.floor((Date.now() - new Date(gameStartAt).getTime()) / 60_000));
  return min < 1 ? "Em partida agora (começou agora)" : `Em partida há ${min} min`;
}

function profileHref(riotId: string, platform: string) {
  const sp = new URLSearchParams({ id: riotId.replace("#", "-"), servidor: platform });
  return `?${sp}`;
}

// Ranking dos Desafiantes de um servidor. A Riot manda a lista sem os nomes;
// o servidor resolve os nomes aos poucos e a pagina pede de novo ate completar.
export function RankingPage({
  platform,
  queue,
  onChange,
  onPlayer,
}: {
  platform: string;
  queue: RankingQueue;
  onChange: (platform: string, queue: RankingQueue) => void;
  onPlayer: (riotId: string, platform: string) => void;
}) {
  const queueInfo = RANKING_QUEUES.find((q) => q.id === queue) ?? RANKING_QUEUES[0];
  const key = `${platform}:${queueInfo.api}`;
  const [state, setState] = useState<{ key: string; data: LadderResult } | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [filter, setFilter] = useState("");

  const data = state?.key === key ? state.data : null;
  // Quem esta em partida: puuid -> inicio da partida.
  const [liveState, setLiveState] = useState<{ key: string; live: Map<string, string | null> } | null>(null);
  const live = liveState?.key === key ? liveState.live : null;
  const hasData = data !== null;

  useEffect(() => {
    document.title = `Desafiantes ${platformLabel(platform)} · ${queueInfo.label} · noob.gg`;
  }, [platform, queueInfo.label]);

  useEffect(() => {
    const ctrl = new AbortController();
    let timer = 0;
    setError(null);

    const load = () => {
      fetchLadder(platform, queueInfo.api, ctrl.signal)
        .then((result) => {
          setState({ key, data: result });
          // Ainda faltam nomes: pede de novo (so com a aba visivel).
          if (result.pendingNames > 0) {
            timer = window.setTimeout(function next() {
              if (document.visibilityState === "visible") load();
              else timer = window.setTimeout(next, 5_000);
            }, Math.max(result.retryInMs, 2_000));
          }
        })
        .catch((err) => {
          if ((err as Error).name === "AbortError") return;
          setError(err instanceof ApiError ? err : new ApiError(String(err), 0));
        });
    };
    load();
    return () => {
      ctrl.abort();
      window.clearTimeout(timer);
    };
  }, [key, attempt]);

  // Partidas ao vivo: comeca depois da lista (que traz a liga) e segue pedindo
  // enquanto a pagina estiver aberta e visivel.
  useEffect(() => {
    if (!hasData) return;
    const ctrl = new AbortController();
    let timer = 0;
    const schedule = (ms: number) => {
      timer = window.setTimeout(function next() {
        if (document.visibilityState === "visible") load();
        else timer = window.setTimeout(next, 5_000);
      }, ms);
    };
    const load = () => {
      fetchLadderLive(platform, queueInfo.api, ctrl.signal)
        .then((result) => {
          setLiveState({ key, live: new Map(result.live.map((l) => [l.puuid, l.gameStartAt])) });
          schedule(Math.max(result.retryInMs, 3_000));
        })
        .catch((err) => {
          if ((err as Error).name === "AbortError") return;
          schedule(30_000);
        });
    };
    load();
    return () => {
      ctrl.abort();
      window.clearTimeout(timer);
    };
  }, [key, hasData]);

  const rows = useMemo(() => {
    if (!data) return [];
    const q = filter.trim().toLowerCase().replace(/\s+/g, "");
    if (!q) return data.entries;
    return data.entries.filter((e) => e.riotId?.toLowerCase().replace(/\s+/g, "").includes(q));
  }, [data, filter]);

  const total = data?.entries.length ?? 0;
  const named = data ? total - data.pendingNames : 0;

  return (
    <div className="ranking">
      <header className="ranking-head">
        <p className="eyebrow reveal" style={stagger(0)}>
          Ranking · {queueInfo.name}
        </p>
        <h1 className="ranking-title reveal" style={stagger(1)}>
          Desafiantes do servidor {platformLabel(platform)}
        </h1>
        <p className="muted ranking-lede reveal" style={stagger(2)}>
          {data && total > 0
            ? `Os ${total} jogadores com mais PDL, direto da API da Riot. A lista é atualizada a cada 10 minutos.`
            : "Os jogadores com mais PDL do servidor, direto da API da Riot."}
        </p>
      </header>

      <div className="ranking-controls reveal" style={stagger(3)}>
        <SlidingTabs
          label="Servidor"
          className="ranking-platforms"
          options={PLATFORMS.map((p) => ({ id: p.id as string, label: p.label }))}
          value={platform}
          onChange={(p) => onChange(p, queue)}
        />
        <SlidingTabs
          label="Fila"
          options={RANKING_QUEUES.map((q) => ({ id: q.id, label: q.label }))}
          value={queue}
          onChange={(q) => onChange(platform, q)}
        />
      </div>

      <section className="panel ranking-panel reveal" style={stagger(4)} aria-labelledby="ranking-table-title">
        <div className="ranking-bar">
          <p className="panel-label" id="ranking-table-title">
            {data ? `${total} Desafiantes` : "Desafiantes"}
            {data && <span className="muted"> · atualizado {timeAgo(data.fetchedAt)}</span>}
            {live && live.size > 0 && (
              <span className="muted">
                {" "}
                · {live.size} em partida
              </span>
            )}
          </p>
          <label className="ranking-filter">
            <span className="sr-only">Filtrar por nome</span>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <circle cx="7" cy="7" r="4.5" />
              <path d="M10.5 10.5L14 14" />
            </svg>
            <input
              type="search"
              placeholder="Filtrar por nome"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              disabled={!data}
            />
          </label>
        </div>

        {data && data.pendingNames > 0 && (
          <p className="ranking-progress" role="status" aria-live="polite">
            <MatrixLoader variant="scan" rounded={false} />
            Carregando nomes · {named} de {total}
          </p>
        )}

        {error && !data ? (
          <div className="ranking-error" role="alert">
            <p>{error.status === 429 ? "A API da Riot está no limite agora." : error.message}</p>
            <button className="btn btn--ghost" onClick={() => setAttempt((n) => n + 1)}>
              Tentar de novo
            </button>
          </div>
        ) : (
          <table className="ranking-table">
            <thead>
              <tr>
                <th scope="col" className="ranking-pos">
                  #
                </th>
                <th scope="col">Jogador</th>
                <th scope="col" className="num">
                  PDL
                </th>
                <th scope="col" className="num ranking-wl">
                  V / D
                </th>
                <th scope="col" className="ranking-wr">
                  Vitórias
                </th>
              </tr>
            </thead>
            <tbody>
              {!data
                ? Array.from({ length: SKELETON_ROWS }, (_, i) => (
                    <tr key={i} className="ranking-skel skel-in" style={stagger(i)} aria-hidden="true">
                      <td className="ranking-pos">
                        <span className="skel-block t-skel-skeleton is-pulsing ranking-skel-line" style={{ width: 18 }} />
                      </td>
                      <td>
                        <span className="skel-block t-skel-skeleton is-pulsing ranking-skel-line" style={{ width: `${40 + ((i * 17) % 35)}%` }} />
                      </td>
                      <td className="num">
                        <span className="skel-block t-skel-skeleton is-pulsing ranking-skel-line" style={{ width: 40 }} />
                      </td>
                      <td className="num ranking-wl">
                        <span className="skel-block t-skel-skeleton is-pulsing ranking-skel-line" style={{ width: 56 }} />
                      </td>
                      <td className="ranking-wr">
                        <span className="skel-block t-skel-skeleton is-pulsing ranking-skel-line" style={{ width: "70%" }} />
                      </td>
                    </tr>
                  ))
                : rows.map((e, i) => (
                    <tr key={e.puuid} className={`ranking-row ${e.rank <= 3 ? "is-top" : ""}`} style={stagger(i)}>
                      <td className="ranking-pos">
                        {e.rank}
                        {live?.has(e.puuid) && (
                          <span
                            className="live-dot ranking-pos-live"
                            role="img"
                            aria-label="Em partida"
                            title={liveTitle(live.get(e.puuid) ?? null)}
                          />
                        )}
                      </td>
                      <td className="ranking-player">
                        {e.riotId ? (
                          <a
                            href={profileHref(e.riotId, data.platform)}
                            onClick={(ev) => {
                              if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button !== 0) return;
                              ev.preventDefault();
                              onPlayer(e.riotId as string, data.platform);
                            }}
                          >
                            <span className="ranking-name">{e.gameName}</span>
                            <span className="ranking-tag">#{e.tagLine}</span>
                          </a>
                        ) : (
                          <span className="skel-block t-skel-skeleton is-pulsing ranking-skel-line ranking-name-skel" aria-label="Carregando nome" />
                        )}
                        {live?.has(e.puuid) && (
                          <span className="ranking-live" title={liveTitle(live.get(e.puuid) ?? null)}>
                            <span className="live-dot" aria-hidden="true" />
                            Em partida
                          </span>
                        )}
                        {e.hotStreak && (
                          <span className="ranking-streak" title="3 ou mais vitórias seguidas">
                            em sequência
                          </span>
                        )}
                      </td>
                      <td className="num ranking-lp">{e.leaguePoints.toLocaleString("pt-BR")}</td>
                      <td className="num ranking-wl">
                        <span className="win">{e.wins}</span> <span className="muted">/</span>{" "}
                        <span className="loss">{e.losses}</span>
                      </td>
                      <td className="ranking-wr">
                        <span className="ranking-wr-bar" aria-hidden="true">
                          <span style={{ width: `${Math.round(e.winRate * 100)}%` }} />
                        </span>
                        <span className="ranking-wr-num">{percent(e.winRate * 100)}</span>
                      </td>
                    </tr>
                  ))}
            </tbody>
          </table>
        )}

        {data && rows.length === 0 && (
          <p className="muted ranking-empty">
            {total === 0 ? "Nenhum Desafiante nesta fila ainda." : `Nenhum jogador com "${filter}" no nome.`}
          </p>
        )}
      </section>
    </div>
  );
}
