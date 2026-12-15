import type { CSSProperties } from "react";
import type { Match } from "../api";
import { championName, DDragon, img } from "../ddragon";
import { kdaRatio, oneDecimal, percent, roleShare, summarize } from "../format";
import { Icon } from "./Icon";

export function Summary({ matches, dd }: { matches: Match[]; dd: DDragon | null }) {
  const s = summarize(matches);
  if (s.games === 0) return null;
  const roles = roleShare(matches);
  const topRole = Math.max(...roles.roles.map((r) => r.games));

  return (
    <section className="panel summary reveal" aria-label="Resumo das partidas carregadas">
      <p className="panel-label">
        Últimas {s.games} partidas
      </p>
      <div className="summary-top">
        <div
          className="ring"
          style={{ "--value": s.winRate } as CSSProperties}
          role="img"
          aria-label={`${percent(s.winRate)} de vitórias`}
        >
          <span>{percent(s.winRate)}</span>
        </div>
        <div>
          <p className="summary-record">
            {s.wins}V <span className="muted">{s.losses}D</span>
          </p>
          <p className="summary-kda">
            {oneDecimal(s.avg.k)} / <span className="loss-text">{oneDecimal(s.avg.d)}</span> /{" "}
            {oneDecimal(s.avg.a)}
          </p>
          <p className="muted">
            {s.kda} KDA · <span className="loss-text">P/Kill {percent(s.killParticipation)}</span>
          </p>
        </div>
      </div>

      {roles.total > 0 && (
        <div className="roles" aria-label="Função preferida">
          <p className="panel-label">Função preferida</p>
          <ul>
            {roles.roles.map((r) => (
              <li key={r.id} title={`${r.label}: ${r.games} de ${roles.total} partidas`}>
                <span className="role-bar">
                  <span
                    className={r.games === topRole && r.games > 0 ? "is-top" : ""}
                    style={{ height: `${(r.games / roles.total) * 100}%` }}
                  />
                </span>
                <span className="role-label">{r.short}</span>
                <span className="muted role-pct">{percent((r.games / roles.total) * 100)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <ul className="champs">
        {s.topChampions.map((c) => (
          <li key={c.championId} className="champ">
            <Icon
              src={dd ? img.champion(dd, c.championId, c.name) : null}
              size={32}
              rounded
              title={championName(dd, c.championId, c.name)}
            />
            <span className="champ-name">{championName(dd, c.championId, c.name)}</span>
            <span className="champ-stat">
              <span className={c.winRate >= 50 ? "win-text" : "loss-text"}>{percent(c.winRate)}</span>
              <span className="muted">
                {c.games} {c.games === 1 ? "jogo" : "jogos"} · {kdaRatio(c.k, c.d, c.a)}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
