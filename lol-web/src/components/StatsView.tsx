import { useEffect, useState } from "react";
import { ApiError, fetchStats, PlayerStats } from "../api";
import { championName, DDragon, img } from "../ddragon";
import { duration, oneDecimal, percent, ROLES, thousands } from "../format";
import { Icon } from "./Icon";
import { Heatmap, MeterList, TrendChart, WEEKDAY_LONG, WEEKDAY_SHORT } from "./StatsCharts";

// Amostra minima para um grupo (dia, periodo...) entrar nos destaques.
const MIN_SAMPLE = 8;

type Insight = { title: string; text: string };

function best<T extends { games: number; winRate: number }>(list: T[]) {
  const ok = list.filter((x) => x.games >= MIN_SAMPLE);
  if (ok.length < 2) return null;
  const sorted = [...ok].sort((a, b) => b.winRate - a.winRate);
  return { top: sorted[0], bottom: sorted[sorted.length - 1] };
}

// Frases curtas com o que mais se destaca. So entram comparacoes com amostra
// suficiente e diferenca de pelo menos 8 pontos.
export function buildInsights(s: PlayerStats): Insight[] {
  const out: Insight[] = [];

  const period = best(s.activity.periods);
  if (period && period.top.winRate - period.bottom.winRate >= 8) {
    out.push({
      title: "Melhor período",
      text: `${period.top.label}: ${percent(period.top.winRate)} de vitórias em ${period.top.games} partidas. ${period.bottom.label}: ${percent(period.bottom.winRate)}.`,
    });
  }

  const days = best(s.activity.weekdays.map((d, i) => ({ ...d, label: WEEKDAY_LONG[i] })));
  if (days && days.top.winRate - days.bottom.winRate >= 8) {
    out.push({
      title: "Dia da semana",
      text: `Rende mais na ${days.top.label} (${percent(days.top.winRate)} em ${days.top.games}) e menos na ${days.bottom.label} (${percent(days.bottom.winRate)} em ${days.bottom.games}).`,
    });
  }

  const { afterWin, afterLoss } = s.sessions;
  if (afterWin.games >= MIN_SAMPLE && afterLoss.games >= MIN_SAMPLE) {
    const diff = afterLoss.winRate - afterWin.winRate;
    if (Math.abs(diff) >= 8) {
      out.push({
        title: diff < 0 ? "Sinal de tilt" : "Recupera bem",
        text:
          diff < 0
            ? `Depois de uma derrota, vence ${percent(afterLoss.winRate)} da partida seguinte; depois de uma vitória, ${percent(afterWin.winRate)}.`
            : `Depois de uma derrota, vence ${percent(afterLoss.winRate)} da partida seguinte, mais que depois de uma vitória (${percent(afterWin.winRate)}).`,
      });
    }
  }

  const late = s.sessions.byPosition[3];
  const first = s.sessions.byPosition[0];
  if (late.games >= MIN_SAMPLE && first.games >= MIN_SAMPLE && Math.abs(late.winRate - first.winRate) >= 8) {
    out.push({
      title: "Sessões longas",
      text:
        late.winRate < first.winRate
          ? `Da 4ª partida em diante na mesma sessão, a taxa cai para ${percent(late.winRate)} (1ª partida: ${percent(first.winRate)}).`
          : `Da 4ª partida em diante na mesma sessão, a taxa sobe para ${percent(late.winRate)} (1ª partida: ${percent(first.winRate)}).`,
    });
  }

  const dur = best(s.durations);
  if (dur && dur.top.winRate - dur.bottom.winRate >= 8) {
    out.push({
      title: "Duração da partida",
      text: `Vai melhor em partidas de ${dur.top.label.toLowerCase()} (${percent(dur.top.winRate)}) do que de ${dur.bottom.label.toLowerCase()} (${percent(dur.bottom.winRate)}).`,
    });
  }

  return out.slice(0, 4);
}

function streakText(n: number) {
  if (n === 0) return "—";
  const k = Math.abs(n);
  return n > 0 ? `${k} ${k === 1 ? "vitória" : "vitórias"}` : `${k} ${k === 1 ? "derrota" : "derrotas"}`;
}

export function StatsView({
  puuid,
  platform,
  queue,
  version,
  dd,
}: {
  puuid: string;
  platform: string;
  queue: number | undefined;
  // Muda quando a analise de historico termina (mais partidas salvas).
  version: string;
  dd: DDragon | null;
}) {
  const [stats, setStats] = useState<PlayerStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [allChamps, setAllChamps] = useState(false);

  useEffect(() => {
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    fetchStats(puuid, platform, queue, ctrl.signal)
      .then(setStats)
      .catch((err) => {
        if ((err as Error).name !== "AbortError") setError(err instanceof ApiError ? err.message : String(err));
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
    return () => ctrl.abort();
  }, [puuid, platform, queue, version]);

  if (error) {
    return (
      <p className="empty" role="alert">
        Não foi possível calcular as estatísticas: {error}
      </p>
    );
  }
  if (!stats) {
    return (
      <div className="stats" aria-busy="true">
        {[180, 120, 260].map((h, i) => (
          <div key={i} className="panel t-skel-skeleton is-pulsing" style={{ height: h }} />
        ))}
      </div>
    );
  }
  if (stats.games === 0) {
    return <p className="empty">Nenhuma partida salva nesta fila ainda.</p>;
  }

  const o = stats.overview;
  const insights = buildInsights(stats);
  const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("pt-BR") : "");
  const champs = allChamps ? stats.champions : stats.champions.slice(0, 8);
  const roleRows = ROLES.map((r) => {
    const t = stats.roles.find((x) => x.position === r.id);
    return { key: r.id, label: r.label, games: t?.games ?? 0, winRate: t?.winRate ?? 0 };
  }).filter((r) => r.games > 0);

  return (
    // Ao recarregar (troca de fila, analise nova), o quadro anterior fica
    // visivel, mais apagado, ate os numeros novos chegarem.
    <div className={`stats ${loading ? "is-refetching" : ""}`}>
      <p className="stats-basis muted">
        Com base em <strong>{stats.games}</strong> partidas salvas, de {fmtDate(stats.firstGameAt)} a{" "}
        {fmtDate(stats.lastGameAt)}. Para ir mais longe, use “Analisar mais 100 partidas” no painel ao lado.
      </p>

      {insights.length > 0 && (
        <section className="panel insights" aria-labelledby="insights-title">
          <h2 className="panel-label" id="insights-title">
            Destaques
          </h2>
          <ul>
            {insights.map((i) => (
              <li key={i.title}>
                <strong>{i.title}</strong>
                <span>{i.text}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="kpis" aria-label="Números gerais">
        <Kpi label="Taxa de vitória" value={percent(o.winRate)} sub={`${o.wins}V ${o.losses}D`} />
        <Kpi
          label="KDA"
          value={((o.kills + o.assists) / Math.max(o.deaths, 1)).toFixed(2).replace(".", ",")}
          sub={`${oneDecimal(o.kills)} / ${oneDecimal(o.deaths)} / ${oneDecimal(o.assists)}`}
        />
        <Kpi label="Participação em abates" value={percent(o.killParticipation)} sub="P/Kill médio" />
        <Kpi label="Dano do time" value={percent(o.damageShare)} sub="parte do dano a campeões" />
        <Kpi label="CS por minuto" value={oneDecimal(o.csPerMinute)} />
        <Kpi label="Dano por minuto" value={thousands(Math.round(o.damagePerMinute))} />
        <Kpi label="Visão por minuto" value={o.visionPerMinute.toFixed(2).replace(".", ",")} />
        <Kpi label="Duração média" value={duration(Math.round(o.avgDurationSeconds))} />
      </section>

      <section className="panel stats-block" aria-labelledby="when-title">
        <h2 className="stats-title" id="when-title">
          Quando joga
        </h2>
        <Heatmap games={stats.activity.heatmap} wins={stats.activity.heatmapWins} timeZoneLabel={stats.timeZoneLabel} />
        <div className="stats-cols">
          <div>
            <h3 className="panel-label">Dias da semana</h3>
            <MeterList
              label="Partidas por dia da semana"
              mode="games"
              rows={stats.activity.weekdays.map((d, i) => ({ key: String(i), label: WEEKDAY_SHORT[i], ...d }))}
            />
          </div>
          <div>
            <h3 className="panel-label">Período do dia</h3>
            <MeterList
              label="Partidas por período do dia"
              mode="games"
              rows={stats.activity.periods.map((p) => ({
                key: p.id,
                label: `${p.label} (${p.from}h–${p.to}h)`,
                games: p.games,
                winRate: p.winRate,
              }))}
            />
          </div>
        </div>
      </section>

      {stats.rolling.points.length >= 2 && (
        <section className="panel stats-block" aria-labelledby="trend-title">
          <h2 className="stats-title" id="trend-title">
            Forma recente
          </h2>
          <p className="muted stats-sub">
            Taxa de vitória nas {stats.rolling.window} partidas anteriores a cada jogo. A linha tracejada marca 50%.
          </p>
          <TrendChart points={stats.rolling.points} window={stats.rolling.window} />
        </section>
      )}

      <div className="stats-cols">
        <section className="panel stats-block" aria-labelledby="sessions-title">
          <h2 className="stats-title" id="sessions-title">
            Sessões de jogo
          </h2>
          <p className="muted stats-sub">
            {stats.sessions.count} sessões, {oneDecimal(stats.sessions.avgGames)} partidas em média. Uma sessão termina
            após 40 min sem jogar.
          </p>
          <MeterList
            label="Taxa de vitória pela ordem da partida na sessão"
            mode="winRate"
            minGames={MIN_SAMPLE}
            rows={stats.sessions.byPosition.map((p) => ({
              key: String(p.position),
              label: p.position === 4 ? "4ª ou mais" : `${p.position}ª partida`,
              games: p.games,
              winRate: p.winRate,
            }))}
          />
          <div className="mini-kpis">
            <Kpi label="Depois de vitória" value={percent(stats.sessions.afterWin.winRate)} sub={`${stats.sessions.afterWin.games} partidas`} />
            <Kpi label="Depois de derrota" value={percent(stats.sessions.afterLoss.winRate)} sub={`${stats.sessions.afterLoss.games} partidas`} />
          </div>
        </section>

        <section className="panel stats-block" aria-labelledby="duration-title">
          <h2 className="stats-title" id="duration-title">
            Duração da partida
          </h2>
          <p className="muted stats-sub">Taxa de vitória por duração. A marca no meio da barra é 50%.</p>
          <MeterList
            label="Taxa de vitória por duração da partida"
            mode="winRate"
            minGames={MIN_SAMPLE}
            rows={stats.durations.map((d) => ({ key: d.id, label: d.label, games: d.games, winRate: d.winRate }))}
          />
          <div className="mini-kpis">
            <Kpi label="Maior sequência de vitórias" value={String(stats.streaks.longestWin)} />
            <Kpi label="Maior sequência de derrotas" value={String(stats.streaks.longestLoss)} />
            <Kpi label="Sequência atual" value={streakText(stats.streaks.current)} />
          </div>
        </section>
      </div>

      {roleRows.length > 0 && (
        <section className="panel stats-block" aria-labelledby="roles-title">
          <h2 className="stats-title" id="roles-title">
            Por função
          </h2>
          <MeterList label="Partidas por função" mode="games" rows={roleRows} />
        </section>
      )}

      <section className="panel stats-block" aria-labelledby="champs-title">
        <h2 className="stats-title" id="champs-title">
          Campeões
        </h2>
        <div className="table-scroll">
          <table className="champ-table">
            <thead>
              <tr>
                <th scope="col">Campeão</th>
                <th scope="col">Partidas</th>
                <th scope="col">Vitórias</th>
                <th scope="col">KDA</th>
                <th scope="col">CS/min</th>
                <th scope="col">Dano/min</th>
              </tr>
            </thead>
            <tbody>
              {champs.map((c) => {
                const name = championName(dd, c.championId, c.name);
                return (
                  <tr key={c.championId}>
                    <th scope="row">
                      <span className="champ-cell">
                        <Icon src={dd ? img.champion(dd, c.championId, c.name) : null} size={24} rounded />
                        {name}
                      </span>
                    </th>
                    <td>{c.games}</td>
                    <td>
                      {percent(c.winRate)} <span className="muted">({c.wins}V)</span>
                    </td>
                    <td>
                      {c.kda.toFixed(2).replace(".", ",")}{" "}
                      <span className="muted">
                        {oneDecimal(c.kills)}/{oneDecimal(c.deaths)}/{oneDecimal(c.assists)}
                      </span>
                    </td>
                    <td>{oneDecimal(c.csPerMinute)}</td>
                    <td>{thousands(Math.round(c.damagePerMinute))}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {stats.champions.length > 8 && (
          <button className="btn btn--ghost stats-more" onClick={() => setAllChamps((v) => !v)}>
            {allChamps ? "Mostrar menos" : `Mostrar todos (${stats.champions.length})`}
          </button>
        )}
      </section>
    </div>
  );
}

function Kpi({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="kpi">
      <p className="kpi-label">{label}</p>
      <p className="kpi-value">{value}</p>
      {sub && <p className="kpi-sub muted">{sub}</p>}
    </div>
  );
}
