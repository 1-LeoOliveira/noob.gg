import { useEffect, useState } from "react";
import type { EncounterMap } from "./MatchRow";
import type { LiveGame, LiveParticipant } from "../api";
import { championName, DDragon, img } from "../ddragon";
import { duration } from "../format";
import { Icon } from "./Icon";

// Relogio da partida: conta a partir do inicio (a Riot so informa o inicio
// depois da tela de carregamento).
function useElapsed(startedAt: string | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!startedAt) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [startedAt]);
  return startedAt ? Math.max(0, Math.floor((now - new Date(startedAt).getTime()) / 1000)) : null;
}

// Painel "Em partida agora": os dois times da partida em andamento, com a
// marcacao de quem ja jogou com o jogador pesquisado (no time ou contra).
export function LiveGamePanel({
  game,
  puuid,
  dd,
  encounters,
  checking,
  onRefresh,
  onPlayerClick,
}: {
  game: LiveGame;
  puuid: string;
  dd: DDragon | null;
  encounters: EncounterMap;
  checking: boolean;
  onRefresh: () => void;
  onPlayerClick: (riotId: string) => void;
}) {
  const elapsed = useElapsed(game.startedAt);
  const myTeam = game.teams.find((t) => t.participants.some((p) => p.puuid === puuid))?.teamId;

  return (
    <section className="panel live reveal" id="ao-vivo" aria-labelledby="live-title">
      <header className="live-head">
        <p className="live-title" id="live-title">
          <span className="live-dot" aria-hidden="true" />
          Em partida agora
        </p>
        <p className="muted live-meta">
          {game.queueName} · {elapsed != null ? duration(elapsed) : "na tela de carregamento"}
        </p>
        <button className="btn btn--ghost live-refresh" onClick={onRefresh} disabled={checking}>
          {checking ? "Verificando" : "Verificar de novo"}
        </button>
      </header>

      <div className="live-teams">
        {game.teams.map((team) => (
          <div key={team.teamId} className={`live-team live-team--${team.teamId === 100 ? "blue" : "red"}`}>
            <p className="live-team-head">
              <span>{team.teamId === 100 ? "Time azul" : "Time vermelho"}</span>
              {myTeam && <span className="muted">{team.teamId === myTeam ? "seu time" : "adversários"}</span>}
              {team.bans.length > 0 && (
                <span className="live-bans" aria-label="Campeões banidos">
                  {team.bans.map((id) => (
                    <Icon
                      key={id}
                      src={dd ? img.champion(dd, id, "") : null}
                      size={18}
                      title={`Banido: ${championName(dd, id, "")}`}
                    />
                  ))}
                </span>
              )}
            </p>
            <ul className="live-list">
              {team.participants.map((p, i) => (
                <LiveRow
                  key={p.puuid ?? `bot-${i}`}
                  p={p}
                  dd={dd}
                  isMe={p.puuid === puuid}
                  encounters={p.puuid ? encounters[p.puuid] ?? [] : []}
                  onPlayerClick={onPlayerClick}
                />
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

function LiveRow({
  p,
  dd,
  isMe,
  encounters,
  onPlayerClick,
}: {
  p: LiveParticipant;
  dd: DDragon | null;
  isMe: boolean;
  encounters: EncounterMap[string];
  onPlayerClick: (riotId: string) => void;
}) {
  const champ = championName(dd, p.championId, "");
  const name = p.riotId?.split("#")[0] ?? (p.bot ? "Bot" : "Jogador");
  const withCount = encounters.filter((e) => e.sameTeam).length;
  const vsCount = encounters.length - withCount;
  const last = encounters[0];

  return (
    <li className={`live-row ${isMe ? "is-me" : ""}`}>
      <Icon src={dd ? img.champion(dd, p.championId, champ) : null} size={32} rounded title={champ} />
      <span className="loadout">
        {p.summonerSpells.map((s, i) => (
          <Icon key={i} src={dd ? img.spell(dd, s) : null} size={15} />
        ))}
      </span>
      <span className="loadout">
        <Icon src={dd ? img.rune(dd, p.keystoneId) : null} size={15} rounded />
        <Icon src={dd ? img.rune(dd, p.secondaryStyleId) : null} size={15} rounded />
      </span>
      <span className="live-name">
        {p.riotId && !isMe ? (
          <button className="link" onClick={() => onPlayerClick(p.riotId!)}>
            {name}
          </button>
        ) : (
          <span>{name}</span>
        )}
        <span className="muted live-champ">{champ}</span>
      </span>
      {!isMe && encounters.length > 0 && (
        <span
          className="live-enc"
          title={
            last
              ? `Última vez: ${last.sameTeam ? "no mesmo time" : "no time adversário"}, de ${championName(dd, last.championId, last.championName)}`
              : undefined
          }
        >
          {withCount > 0 && <span className="enc enc--with">{withCount}× no time</span>}
          {vsCount > 0 && <span className="enc enc--vs">{vsCount}× contra</span>}
        </span>
      )}
    </li>
  );
}
