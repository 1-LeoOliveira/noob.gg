import type { Mastery } from "../api";
import { championName, DDragon, img } from "../ddragon";
import { compactNumber, timeAgo } from "../format";
import { Icon } from "./Icon";

// Campeoes com mais pontos de maestria (Champion-Mastery-V4, top 5).
export function MasteryPanel({ masteries, dd }: { masteries: Mastery[]; dd: DDragon | null }) {
  if (masteries.length === 0) return null;
  return (
    <section className="panel mastery reveal" aria-label="Maestria de campeões">
      <p className="panel-label">Maestria</p>
      <ul className="champs">
        {masteries.map((m) => {
          const name = championName(dd, m.championId, `Campeão ${m.championId}`);
          return (
            <li key={m.championId} className="champ">
              <Icon src={dd ? img.champion(dd, m.championId, name) : null} size={32} rounded title={name} />
              <span className="champ-name">
                {name}
                <span className="muted mastery-when">jogou {timeAgo(m.lastPlayedAt)}</span>
              </span>
              <span className="champ-stat">
                <span className="mastery-level">Nível {m.level}</span>
                <span className="muted">{compactNumber(m.points)} pts</span>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
