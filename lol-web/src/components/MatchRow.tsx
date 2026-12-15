import { CSSProperties, Fragment, useEffect, useState } from "react";
import type { Encounter, Match, Participant } from "../api";
import { championName, DDragon, img } from "../ddragon";
import {
  duration,
  kdaRatio,
  killParticipation,
  multikillLabel,
  oneDecimal,
  percent,
  queueName,
  thousands,
  timeAgo,
} from "../format";
import { Icon } from "./Icon";
import type { SharedTarget } from "./SharedMatchesModal";

type Outcome = "win" | "loss" | "remake";

export type EncounterMap = Record<string, Encounter[]>;

// Encontros anteriores com um jogador, sem contar a partida que esta na tela.
export function previousEncounters(map: EncounterMap, puuid: string, matchId: string) {
  return (map[puuid] ?? []).filter((e) => e.matchId !== matchId);
}

// Quantas colunas da tabela de time estao visiveis: o CSS esconde Dano em
// telas medias e Dano/CS/Itens no celular (app.css). A linha da lista de
// encontros precisa ocupar exatamente essas, senao as escondidas roubam largura.
function useVisibleColumns() {
  const get = () =>
    window.matchMedia("(max-width: 640px)").matches ? 2 : window.matchMedia("(max-width: 860px)").matches ? 4 : 5;
  const [cols, setCols] = useState(get);
  useEffect(() => {
    const queries = ["(max-width: 640px)", "(max-width: 860px)"].map((q) => window.matchMedia(q));
    const update = () => setCols(get());
    queries.forEach((q) => q.addEventListener("change", update));
    return () => queries.forEach((q) => q.removeEventListener("change", update));
  }, []);
  return cols;
}

function PeopleIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className="chip-icon">
      <circle cx="6" cy="5.5" r="2.25" />
      <path d="M2 13c.4-2.2 2-3.5 4-3.5s3.6 1.3 4 3.5" />
      <path d="M10.5 3.6a2.25 2.25 0 0 1 0 4M11.5 9.7c1.3.4 2.2 1.6 2.5 3.3" />
    </svg>
  );
}

function outcomeOf(match: Match): Outcome {
  if (match.isRemake) return "remake";
  return match.win ? "win" : "loss";
}

const OUTCOME_LABEL: Record<Outcome, string> = {
  win: "Vitória",
  loss: "Derrota",
  remake: "Refeita",
};

function Items({ p, dd, size }: { p: Participant; dd: DDragon | null; size: number }) {
  const main = p.items.slice(0, 6);
  const trinket = p.items[6] ?? 0;
  const slot = (id: number, key: string) =>
    id && dd ? (
      <Icon key={key} src={img.item(dd, id)} size={size} title={dd.items.get(id)} className="item" />
    ) : (
      <span key={key} className="icon icon--empty item" style={{ width: size, height: size }} />
    );
  return (
    <div className="items">
      {main.map((id, i) => slot(id, `i${i}`))}
      <span className="items-trinket">{slot(trinket, "t")}</span>
    </div>
  );
}

function Loadout({ p, dd, size }: { p: Participant; dd: DDragon | null; size: number }) {
  const spell = (key: number) => (dd ? img.spell(dd, key) : null);
  const spellName = (key: number) => dd?.spells.get(key)?.name;
  const runeName = (id: number | null) => (id != null ? dd?.runes.get(id)?.name : undefined);
  return (
    <div className="loadout">
      <div className="loadout-col">
        <Icon src={spell(p.summonerSpells[0])} size={size} title={spellName(p.summonerSpells[0])} />
        <Icon src={spell(p.summonerSpells[1])} size={size} title={spellName(p.summonerSpells[1])} />
      </div>
      <div className="loadout-col">
        <Icon
          src={dd ? img.rune(dd, p.keystoneId) : null}
          size={size}
          rounded
          title={runeName(p.keystoneId)}
          className="rune"
        />
        <Icon
          src={dd ? img.rune(dd, p.secondaryStyleId) : null}
          size={size}
          rounded
          title={runeName(p.secondaryStyleId)}
          className="rune rune--secondary"
        />
      </div>
    </div>
  );
}

export function MatchRow({
  match,
  dd,
  encounters,
  defaultOpen = false,
  highlightPuuid,
  index,
  onShowShared,
  onPlayerClick,
}: {
  match: Match;
  dd: DDragon | null;
  encounters: EncounterMap;
  defaultOpen?: boolean;
  // Jogador a destacar (na janela "Partidas com fulano").
  highlightPuuid?: string;
  // Posicao na lista: escalona a entrada suave das linhas.
  index?: number;
  onShowShared: (t: SharedTarget) => void;
  onPlayerClick: (riotId: string) => void;
}) {
  const [open, setOpen] = useState(defaultOpen);
  // Os detalhes so sao montados na primeira abertura e continuam montados
  // depois, para a animacao de fechar ter o que encolher.
  const [mounted, setMounted] = useState(defaultOpen);
  const them = highlightPuuid
    ? match.teams.flatMap((t) => t.participants).find((pl) => pl.puuid === highlightPuuid)
    : undefined;
  const themSameTeam = them ? them.teamId === match.player.teamId : false;
  const p = match.player;
  const outcome = outcomeOf(match);
  const multikill = multikillLabel(p.largestMultiKill);
  const detailsId = `details-${match.id}`;
  const known = match.teams
    .flatMap((t) => t.participants)
    .filter((pl) => pl.puuid !== p.puuid && previousEncounters(encounters, pl.puuid, match.id).length > 0);

  return (
    <li
      className={`match t-acc reveal match--${outcome}`}
      style={index === undefined ? undefined : ({ "--i": index } as CSSProperties)}
      data-open={open}
      data-match-id={match.id}
    >
      <button
        className="t-acc-head match-head"
        aria-expanded={open}
        aria-controls={detailsId}
        onClick={() => {
          setMounted(true);
          setOpen((o) => !o);
        }}
      >
        <div className="match-meta">
          <p className="match-queue">{match.queueName}</p>
          <p className="muted">{timeAgo(match.gameStartAt)}</p>
          <p className="match-result">
            <span className="match-outcome">{OUTCOME_LABEL[outcome]}</span>
            <span className="muted">{duration(match.durationSeconds)}</span>
          </p>
        </div>

        <div className="match-champ">
          <div className="champ-icon">
            <Icon
              src={dd ? img.champion(dd, p.championId, p.championName) : null}
              size={52}
              rounded
              title={championName(dd, p.championId, p.championName)}
            />
            <span className="champ-level">{p.champLevel}</span>
          </div>
          <Loadout p={p} dd={dd} size={24} />
        </div>

        <div className="match-kda">
          <p className="kda-line">
            {p.kills} / <span className="loss-text">{p.deaths}</span> / {p.assists}
          </p>
          <p className="muted">
            {kdaRatio(p.kills, p.deaths, p.assists)} KDA
            {!match.isRemake && <span className="kp">P/Kill {percent(killParticipation(match))}</span>}
          </p>
          {(multikill || known.length > 0 || them) && (
            <span className="match-chips">
              {them && (
                <span
                  className={`enc enc--chip ${themSameTeam ? "enc--with" : "enc--vs"}`}
                  title={`${them.riotId ?? "Jogador"} ${themSameTeam ? "no seu time" : "no time adversário"}, de ${championName(dd, them.championId, them.championName)}`}
                >
                  {themSameTeam ? "No time" : "Contra"} · {championName(dd, them.championId, them.championName)}
                </span>
              )}
              {multikill && <span className="chip chip--multikill">{multikill}</span>}
              {known.length > 0 && !them && (
                <span
                  className="chip chip--known"
                  title={`Já jogou antes com: ${known.map((k) => k.riotId?.split("#")[0] ?? "jogador").join(", ")}`}
                >
                  <PeopleIcon />
                  {known.length} {known.length === 1 ? "conhecido" : "conhecidos"}
                </span>
              )}
            </span>
          )}
        </div>

        <dl className="match-stats">
          <div>
            <dt>CS</dt>
            <dd>
              {p.cs} <span className="muted">({oneDecimal(p.csPerMinute)})</span>
            </dd>
          </div>
          <div>
            <dt>Dano</dt>
            <dd>{thousands(p.damageToChampions)}</dd>
          </div>
          <div>
            <dt>Visão</dt>
            <dd>{p.visionScore}</dd>
          </div>
        </dl>

        <Items p={p} dd={dd} size={26} />

        <span className="t-acc-chevron match-chevron" aria-hidden="true">
          <svg viewBox="0 0 16 16">
            <path d="M4 6.5L8 10.5L12 6.5" />
          </svg>
        </span>
        <span className="sr-only">{open ? "Esconder detalhes" : "Ver detalhes"}</span>
      </button>

      <div className="t-acc-panel" id={detailsId}>
        <div className="t-acc-panel-inner">
          {mounted && (
            <MatchDetails
              match={match}
              dd={dd}
              encounters={encounters}
              highlightPuuid={highlightPuuid}
              onShowShared={onShowShared}
              onPlayerClick={onPlayerClick}
            />
          )}
        </div>
      </div>
    </li>
  );
}

function MatchDetails({
  match,
  dd,
  encounters,
  highlightPuuid,
  onShowShared,
  onPlayerClick,
}: {
  match: Match;
  dd: DDragon | null;
  encounters: EncounterMap;
  highlightPuuid?: string;
  onShowShared: (t: SharedTarget) => void;
  onPlayerClick: (riotId: string) => void;
}) {
  const [shown, setShown] = useState<string | null>(null);
  const visibleColumns = useVisibleColumns();
  const maxDamage = Math.max(1, ...match.teams.flatMap((t) => t.participants.map((p) => p.damageToChampions)));

  return (
    <div className="details">
      {match.teams.map((team) => {
        const kills = team.participants.reduce((acc, p) => acc + p.kills, 0);
        const gold = team.participants.reduce((acc, p) => acc + p.gold, 0);
        const result = match.isRemake ? "Refeita" : team.win ? "Vitória" : "Derrota";
        return (
          <table
            key={team.teamId}
            className={`team ${match.isRemake ? "" : team.win ? "team--win" : "team--loss"}`}
          >
            <caption className="sr-only">
              {result} · Time {team.teamId === 100 ? "azul" : "vermelho"}
            </caption>
            <thead>
              <tr>
                <th scope="col" className="team-title">
                  <span className="team-result">{result}</span>
                  <span className="muted">
                    {team.teamId === 100 ? "Time azul" : "Time vermelho"} · {kills} abates ·{" "}
                    {thousands(gold)} de ouro
                  </span>
                </th>
                <th scope="col">KDA</th>
                <th scope="col" className="col-damage">
                  Dano
                </th>
                <th scope="col" className="col-num">
                  CS
                </th>
                <th scope="col" className="col-items">
                  Itens
                </th>
              </tr>
            </thead>
            <tbody>
              {team.participants.map((pl) => {
                const isMe = pl.puuid === match.player.puuid;
                const prev = isMe ? [] : previousEncounters(encounters, pl.puuid, match.id);
                const withCount = prev.filter((e) => e.sameTeam).length;
                const vsCount = prev.length - withCount;
                const listId = `enc-${match.id}-${pl.puuid.slice(0, 12)}`;
                const isShown = shown === pl.puuid;
                return (
                  <Fragment key={pl.puuid}>
                  <tr
                    className={
                      isMe
                        ? "is-me"
                        : pl.puuid === highlightPuuid
                          ? `is-them${pl.teamId === match.player.teamId ? " is-ally" : ""}`
                          : ""
                    }
                  >
                    <td>
                      <div className="pl">
                        <div className="champ-icon champ-icon--sm">
                          <Icon
                            src={dd ? img.champion(dd, pl.championId, pl.championName) : null}
                            size={32}
                            rounded
                            title={championName(dd, pl.championId, pl.championName)}
                          />
                          <span className="champ-level">{pl.champLevel}</span>
                        </div>
                        <Loadout p={pl} dd={dd} size={16} />
                        {pl.riotId && !isMe ? (
                          <button className="link pl-name" onClick={() => onPlayerClick(pl.riotId!)}>
                            {pl.riotId.split("#")[0]}
                          </button>
                        ) : (
                          <span className="pl-name">{pl.riotId?.split("#")[0] ?? "Jogador"}</span>
                        )}
                        {prev.length > 0 && (
                          <button
                            className="enc-toggle"
                            aria-expanded={isShown}
                            aria-controls={listId}
                            title="Ver as partidas em que vocês já se encontraram"
                            onClick={() => setShown(isShown ? null : pl.puuid)}
                          >
                            {withCount > 0 && <span className="enc enc--with">{withCount}× no time</span>}
                            {vsCount > 0 && <span className="enc enc--vs">{vsCount}× contra</span>}
                          </button>
                        )}
                      </div>
                    </td>
                    <td>
                      <p className="nowrap">
                        {pl.kills}/{pl.deaths}/{pl.assists}
                      </p>
                      <p className="muted small">{kdaRatio(pl.kills, pl.deaths, pl.assists)}</p>
                    </td>
                    <td className="col-damage">
                      <p className="small">{thousands(pl.damageToChampions)}</p>
                      <span
                        className="bar"
                        style={{ "--w": `${(pl.damageToChampions / maxDamage) * 100}%` } as CSSProperties}
                      />
                    </td>
                    <td className="col-num">
                      <p>{pl.cs}</p>
                      <p className="muted small">{oneDecimal(pl.csPerMinute)}/min</p>
                    </td>
                    <td className="col-items">
                      <Items p={pl} dd={dd} size={22} />
                    </td>
                  </tr>
                  {isShown && (
                    <tr className="enc-row">
                      <td colSpan={visibleColumns}>
                        <ul className="enc-list reveal" id={listId}>
                          {prev.slice(0, 10).map((e) => (
                            <li key={e.matchId}>
                              <button
                                className="enc-item"
                                onClick={() =>
                                  onShowShared({
                                    puuid: pl.puuid,
                                    name: pl.riotId?.split("#")[0] ?? "Jogador",
                                    riotId: pl.riotId,
                                    matchIds: prev.map((x) => x.matchId),
                                    together: withCount,
                                    against: vsCount,
                                    focusId: e.matchId,
                                  })
                                }
                              >
                              <Icon
                                src={dd ? img.champion(dd, e.championId, e.championName) : null}
                                size={20}
                                rounded
                                title={championName(dd, e.championId, e.championName)}
                              />
                              <span className={`enc ${e.sameTeam ? "enc--with" : "enc--vs"}`}>
                                {e.sameTeam ? "No mesmo time" : "No time adversário"}
                              </span>
                              <span>
                                {championName(dd, e.championId, e.championName)}
                                <span className="muted"> · {queueName(e.queueId)} · {timeAgo(e.gameStartAt)}</span>
                              </span>
                              <span
                                className={`enc-result ${e.isRemake ? "muted" : e.win ? "win-text" : "loss-text"}`}
                              >
                                {e.isRemake ? "Refeita" : e.win ? "Vitória" : "Derrota"}
                              </span>
                              <svg className="enc-arrow" viewBox="0 0 16 16" aria-hidden="true">
                                <path d="M6 4l4 4-4 4" />
                              </svg>
                              </button>
                            </li>
                          ))}
                          {prev.length > 10 && (
                            <li className="muted">e mais {prev.length - 10} partidas</li>
                          )}
                        </ul>
                      </td>
                    </tr>
                  )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        );
      })}
    </div>
  );
}
