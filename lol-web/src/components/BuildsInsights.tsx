import { CSSProperties, MouseEvent, ReactNode, useEffect, useState } from "react";
import { BuildTally, ChampionBuilds, fetchPatchNotes, PatchChange, PatchNotes } from "../api";
import { championKey, championName, ChampionSpell, DDragon, img, loadChampionSpells, mapImage } from "../ddragon";
import { percent } from "../format";
import { Icon } from "./Icon";

// Partes da pagina de builds que vem da linha do tempo das partidas
// (habilidades, ordem de compra, caminho da selva), dos confrontos de rota e
// da nota de atualizacao da Riot.

type Timeline = ChampionBuilds["timeline"];

function rate(t: { games: number; wins: number }) {
  return t.games > 0 ? (t.wins / t.games) * 100 : 0;
}

function stagger(i: number) {
  return { "--i": i } as CSSProperties;
}

function navClick(go: () => void) {
  return (ev: MouseEvent) => {
    if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button !== 0) return;
    ev.preventDefault();
    go();
  };
}

function Stat({ t, total }: { t: { games: number; wins: number }; total: number }) {
  return (
    <span className="build-stat">
      <span className={rate(t) >= 50 ? "win-text" : "loss-text"}>{percent(rate(t))}</span>
      <span className="muted"> vitórias · {total > 0 ? percent((t.games / total) * 100) : "0%"} das partidas</span>
    </span>
  );
}

function ItemIcon({ dd, id, size = 36 }: { dd: DDragon | null; id: number; size?: number }) {
  return <Icon src={dd && id > 0 ? img.item(dd, id) : null} size={size} title={dd?.items.get(id)} className="item" />;
}

function Card({ id, title, i, wide, children }: { id: string; title: string; i: number; wide?: boolean; children: ReactNode }) {
  return (
    <section className={`panel build-card reveal ${wide ? "build-card--wide" : ""}`} style={stagger(i)} aria-labelledby={id}>
      <h2 className="panel-label" id={id}>
        {title}
      </h2>
      {children}
    </section>
  );
}

// Nome publico do patch: a versao do jogo 16.24 e a "atualizacao 26.24".
export function patchName(version: string) {
  const [major, minor] = version.split(".").map(Number);
  return major >= 15 && major < 30 ? `${major + 10}.${minor}` : version;
}

// ---------------------------------------------------------------- Nota

const CHANGE_LABEL: Record<PatchChange, string> = { buff: "Buff", nerf: "Nerf", adjust: "Ajuste" };

export function usePatchNotes() {
  const [notes, setNotes] = useState<PatchNotes | null>(null);
  useEffect(() => {
    let alive = true;
    fetchPatchNotes()
      .then((n) => alive && setNotes(n))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  return notes;
}

// Mudanca de cada campeao na nota, pela chave numerica.
export function changesByChampion(dd: DDragon | null, notes: PatchNotes | null) {
  const map = new Map<number, PatchNotes["champions"][number]>();
  if (!dd || !notes) return map;
  for (const c of notes.champions) {
    const key = championKey(dd, c.id);
    if (key !== null) map.set(key, c);
  }
  return map;
}

export function ChangeMark({ change }: { change: PatchChange }) {
  return (
    <span className={`patch-mark patch-mark--${change}`} title={CHANGE_LABEL[change]}>
      <svg viewBox="0 0 12 12" aria-hidden="true">
        {change === "buff" && <path d="M6 10V2M2.5 5.5L6 2l3.5 3.5" />}
        {change === "nerf" && <path d="M6 2v8M2.5 6.5L6 10l3.5-3.5" />}
        {change === "adjust" && <path d="M6 1.5v9M3.5 4L6 1.5 8.5 4M3.5 8L6 10.5 8.5 8" />}
      </svg>
      <span className="sr-only">{CHANGE_LABEL[change]}</span>
    </span>
  );
}

export function PatchNotesStrip({
  dd,
  notes,
  hrefOf,
  onChampion,
}: {
  dd: DDragon | null;
  notes: PatchNotes | null;
  hrefOf: (championId: number) => string;
  onChampion: (championId: number) => void;
}) {
  if (!notes || notes.champions.length === 0) return null;
  const order: Record<PatchChange, number> = { buff: 0, nerf: 1, adjust: 2 };
  const list = [...notes.champions].sort((a, b) => order[a.change] - order[b.change] || a.name.localeCompare(b.name));
  const n = (c: PatchChange) => notes.champions.filter((x) => x.change === c).length;
  const summary = [
    n("buff") && `${n("buff")} ${n("buff") === 1 ? "buff" : "buffs"}`,
    n("nerf") && `${n("nerf")} ${n("nerf") === 1 ? "nerf" : "nerfs"}`,
    n("adjust") && `${n("adjust")} ${n("adjust") === 1 ? "ajuste" : "ajustes"}`,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <section className="panel patch-notes reveal" style={stagger(3)} aria-labelledby="patch-title">
      <div className="patch-notes-head">
        <h2 className="panel-label" id="patch-title">
          Atualização {notes.patch}
        </h2>
        <span className="muted small">{summary}</span>
        <a className="patch-notes-link" href={notes.url} target="_blank" rel="noreferrer">
          Nota completa ↗
        </a>
      </div>
      <ul className="patch-chips">
        {list.map((c) => {
          const key = dd ? championKey(dd, c.id) : null;
          const inner = (
            <>
              <Icon src={dd ? img.champion(dd, key ?? -1, c.id) : null} size={26} />
              <span>{c.name}</span>
              <ChangeMark change={c.change} />
            </>
          );
          return (
            <li key={c.id}>
              {key !== null ? (
                <a
                  className="patch-chip"
                  href={hrefOf(key)}
                  onClick={navClick(() => onChampion(key))}
                  title={`${CHANGE_LABEL[c.change]}: ${c.abilities.join(" · ")}`}
                >
                  {inner}
                </a>
              ) : (
                <span className="patch-chip">{inner}</span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function PatchBadge({ notes, change }: { notes: PatchNotes; change: PatchNotes["champions"][number] }) {
  return (
    <a
      className={`patch-badge patch-badge--${change.change}`}
      href={notes.url}
      target="_blank"
      rel="noreferrer"
      title={change.abilities.join(" · ")}
    >
      <ChangeMark change={change.change} />
      {CHANGE_LABEL[change.change]} na atualização {notes.patch}
    </a>
  );
}

// ---------------------------------------------------------- Habilidades

function useChampionSpells(dd: DDragon | null, championId: number) {
  const [spells, setSpells] = useState<ChampionSpell[]>([]);
  useEffect(() => {
    if (!dd) return;
    let alive = true;
    loadChampionSpells(dd, championId)
      .then((s) => alive && setSpells(s))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [dd, championId]);
  return spells;
}

function SkillIcon({ spell, k, size = 34 }: { spell?: ChampionSpell; k: string; size?: number }) {
  return (
    <span className="skill-icon">
      <Icon src={spell?.icon ?? null} size={size} title={spell ? `${k} · ${spell.name}` : k} />
      <b>{k}</b>
    </span>
  );
}

function Chain({ children }: { children: ReactNode[] }) {
  return (
    <span className="build-chain">
      {children.map((c, i) => (
        <span key={i} className="build-chain-step">
          {i > 0 && (
            <svg className="build-chain-arrow" viewBox="0 0 12 12" aria-hidden="true">
              <path d="M2 6h8M7 3l3 3-3 3" />
            </svg>
          )}
          {c}
        </span>
      ))}
    </span>
  );
}

export function SkillsCard({
  dd,
  championId,
  timeline,
  total,
  i,
}: {
  dd: DDragon | null;
  championId: number;
  timeline: Timeline;
  total: number;
  i: number;
}) {
  const spells = useChampionSpells(dd, championId);
  const spell = (k: string) => spells.find((s) => s.key === k);
  const { skills } = timeline;
  const top = skills.priority[0];
  const start = skills.start[0];
  return (
    <Card id="b-skills" title="Habilidades" i={i}>
      {skills.games === 0 ? (
        <p className="muted">Ainda lendo as partidas. A ordem das habilidades aparece na próxima coleta.</p>
      ) : (
        <>
          {top && (
            <div className="build-row">
              <span className="build-row-label muted small">Maximizar</span>
              <Chain>{[...top.key].map((k) => <SkillIcon key={k} k={k} spell={spell(k)} />)}</Chain>
              <Stat t={top} total={skills.games} />
            </div>
          )}
          {start && (
            <div className="build-row">
              <span className="build-row-label muted small">Começo</span>
              <Chain>{[...start.key].map((k, j) => <SkillIcon key={j} k={k} spell={spell(k)} size={28} />)}</Chain>
              <Stat t={start} total={skills.games} />
            </div>
          )}
          {skills.sequence.length > 0 && (
            <div className="skill-grid" role="table" aria-label="Ordem dos pontos por nível">
              {["Q", "W", "E", "R"].map((k) => (
                <div className="skill-grid-row" role="row" key={k}>
                  <span className="skill-grid-key" role="rowheader">
                    {k}
                  </span>
                  {[...skills.sequence].map((s, lvl) => (
                    <span key={lvl} role="cell" className={`skill-grid-cell ${s === k ? "is-on" : ""}`}>
                      {s === k ? lvl + 1 : ""}
                    </span>
                  ))}
                </div>
              ))}
            </div>
          )}
          <p className="muted small build-hint">
            A ordem de pontos mais comum entre quem maximiza nessa ordem
            {timeline.games < total ? `. Linha do tempo lida em ${timeline.games} das ${total} partidas.` : "."}
          </p>
        </>
      )}
    </Card>
  );
}

// ------------------------------------------------------- Ordem de compra

export function PurchaseCard({ dd, timeline, i }: { dd: DDragon | null; timeline: Timeline; i: number }) {
  const { items } = timeline;
  return (
    <Card id="b-order" title="Ordem de compra" i={i}>
      {items.games === 0 ? (
        <p className="muted">Ainda lendo as partidas. A ordem de compra aparece na próxima coleta.</p>
      ) : (
        <>
          {items.starts[0] && (
            <div className="build-row">
              <span className="build-row-label muted small">Início</span>
              <span className="build-items">
                {items.starts[0].key.map((id, j) => (
                  <ItemIcon key={j} dd={dd} id={id} size={30} />
                ))}
              </span>
              <Stat t={items.starts[0]} total={items.games} />
            </div>
          )}
          {items.orders.length > 0 ? (
            <ol className="build-list">
              {items.orders.slice(0, 2).map((o) => (
                <li key={o.key.join(">")}>
                  <Chain>{o.key.map((id) => <ItemIcon key={id} dd={dd} id={id} />)}</Chain>
                  <Stat t={o} total={items.games} />
                </li>
              ))}
            </ol>
          ) : (
            items.firstItems[0] && (
              <div className="build-row">
                <span className="build-row-label muted small">1º item</span>
                <ItemIcon dd={dd} id={items.firstItems[0].key} />
                <Stat t={items.firstItems[0]} total={items.games} />
              </div>
            )
          )}
          <p className="muted small build-hint">Os três primeiros itens completos, na ordem em que foram comprados.</p>
        </>
      )}
    </Card>
  );
}

// --------------------------------------------------------- Caminho da selva

// Mesmas coordenadas do servidor (lolBuildsTimeline.ts), lado azul.
const CAMPS: Record<string, { label: string; x: number; y: number }> = {
  blue: { label: "Azul", x: 3871, y: 7901 },
  gromp: { label: "Gromp", x: 2091, y: 8428 },
  wolves: { label: "Lobos", x: 3781, y: 6444 },
  raptors: { label: "Galinhas", x: 7062, y: 5326 },
  red: { label: "Vermelho", x: 7862, y: 4111 },
  krugs: { label: "Krugs", x: 8532, y: 2738 },
  "enemy-blue": { label: "Azul inimigo", x: 10932, y: 6991 },
  "enemy-gromp": { label: "Gromp inimigo", x: 12704, y: 6444 },
  "enemy-wolves": { label: "Lobos inimigos", x: 11008, y: 8387 },
  "enemy-raptors": { label: "Galinhas inimigas", x: 7852, y: 9563 },
  "enemy-red": { label: "Vermelho inimigo", x: 7102, y: 10901 },
  "enemy-krugs": { label: "Krugs inimigos", x: 6317, y: 12146 },
  "scuttle-top": { label: "Caranguejo de cima", x: 4400, y: 9700 },
  "scuttle-bot": { label: "Caranguejo de baixo", x: 10500, y: 5100 },
};
const OWN_CAMPS = ["blue", "gromp", "wolves", "raptors", "red", "krugs"];

// Coordenada do jogo -> % da imagem do mapa (a base azul fica embaixo).
function onMap(camp: string) {
  const c = CAMPS[camp];
  return { x: ((c.x + 120) / 14990) * 100, y: 100 - ((c.y + 120) / 15100) * 100 };
}

const campLabel = (id: string) => CAMPS[id]?.label ?? id;

export function JungleCard({ dd, timeline, i }: { dd: DDragon | null; timeline: Timeline; i: number }) {
  const jungle = timeline.jungle;
  if (!jungle) return null;
  const route = jungle.route;
  const points = route.map((s) => s.key).filter((c) => CAMPS[c]);
  return (
    <Card id="b-jungle" title="Caminho da selva" i={i} wide>
      {jungle.games === 0 ? (
        <p className="muted">Ainda lendo as partidas. O caminho aparece na próxima coleta.</p>
      ) : (
        <div className="jungle">
          <div className="jungle-map">
            {dd && <img src={mapImage(dd)} alt="" aria-hidden="true" />}
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              {points.slice(1).map((c, j) => {
                const a = onMap(points[j]);
                const b = onMap(c);
                return <line key={c} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />;
              })}
            </svg>
            {OWN_CAMPS.filter((c) => !points.includes(c)).map((c) => {
              const p = onMap(c);
              return <span key={c} className="jungle-camp" style={{ left: `${p.x}%`, top: `${p.y}%` }} title={campLabel(c)} />;
            })}
            {points.map((c, j) => {
              const p = onMap(c);
              return (
                <span key={c} className="jungle-step" style={{ left: `${p.x}%`, top: `${p.y}%` }} title={campLabel(c)}>
                  {j + 1}
                </span>
              );
            })}
          </div>
          <div className="jungle-info">
            {route.length > 0 && (
              <div>
                <p className="build-row-label muted small">Caminho mais comum</p>
                <ol className="jungle-steps">
                  {route.map((s, j) => (
                    <li key={s.key}>
                      <span className="jungle-step-n">{j + 1}</span>
                      <span className="jungle-step-name">{campLabel(s.key)}</span>
                      <span className="muted small">
                        {j === 0
                          ? `${percent((s.games / jungle.games) * 100)} começam aqui`
                          : `${percent((s.games / route[j - 1].games) * 100)} seguem para cá`}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
            <div>
              <p className="build-row-label muted small">Onde começa</p>
              <ol className="build-list jungle-starts">
                {jungle.starts.map((s) => (
                  <li key={s.key}>
                    <span>{campLabel(s.key)}</span>
                    <Stat t={s} total={jungle.games} />
                  </li>
                ))}
              </ol>
            </div>
            <p className="muted small build-hint">
              Onde o caçador estava no fim de cada um dos 4 primeiros minutos, em {jungle.games}{" "}
              {jungle.games === 1 ? "partida" : "partidas"}. Mostrado do lado azul; no lado vermelho é o mesmo caminho,
              espelhado.
            </p>
          </div>
        </div>
      )}
    </Card>
  );
}

// ------------------------------------------------------------ Confrontos

export function MatchupsCard({
  dd,
  name,
  matchups,
  hrefOf,
  onChampion,
  i,
}: {
  dd: DDragon | null;
  name: string;
  matchups: ChampionBuilds["matchups"];
  hrefOf: (championId: number) => string;
  onChampion: (championId: number) => void;
  i: number;
}) {
  const minGames = matchups.opponents.filter((o) => o.games >= 5).length >= 6 ? 5 : 3;
  const pool = matchups.opponents.filter((o) => o.games >= minGames);
  const good = pool
    .filter((o) => rate(o) > 50)
    .sort((a, b) => rate(b) - rate(a) || b.games - a.games)
    .slice(0, 5);
  const bad = pool
    .filter((o) => rate(o) < 50)
    .sort((a, b) => rate(a) - rate(b) || b.games - a.games)
    .slice(0, 5);

  const list = (rows: BuildTally<number>[], empty: string) =>
    rows.length === 0 ? (
      <p className="muted small">{empty}</p>
    ) : (
      <ol className="matchup-list">
        {rows.map((o) => {
          const opp = championName(dd, o.key, `Campeão ${o.key}`);
          return (
            <li key={o.key}>
              <a href={hrefOf(o.key)} onClick={navClick(() => onChampion(o.key))}>
                <Icon src={dd ? img.champion(dd, o.key, opp) : null} size={30} />
                <span className="matchup-name">{opp}</span>
              </a>
              <span className={rate(o) >= 50 ? "win-text" : "loss-text"}>{percent(rate(o))}</span>
              <span className="muted small">
                {o.games} {o.games === 1 ? "partida" : "partidas"}
              </span>
            </li>
          );
        })}
      </ol>
    );

  return (
    <Card id="b-matchups" title="Confrontos na rota" i={i} wide>
      {pool.length === 0 ? (
        <p className="muted">
          Ainda poucas partidas para comparar confrontos. Cada adversário precisa de pelo menos {minGames} partidas.
        </p>
      ) : (
        <>
          <div className="matchups">
            <div>
              <h3 className="matchup-title">Bom contra</h3>
              {list(good, `${name} não tem vantagem clara contra ninguém ainda.`)}
            </div>
            <div>
              <h3 className="matchup-title">Fraco contra</h3>
              {list(bad, `${name} não tem desvantagem clara contra ninguém ainda.`)}
            </div>
          </div>
          <p className="muted small build-hint">
            Vitórias de {name} contra o campeão da mesma rota, em {matchups.games} partidas de elo Desafiante. Só
            confrontos com {minGames} ou mais partidas.
          </p>
        </>
      )}
    </Card>
  );
}
