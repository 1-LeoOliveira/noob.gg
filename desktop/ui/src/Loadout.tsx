import { useEffect, useMemo, useState } from "react";
import { DDragon, runeIcon, RuneStyle, SHARD_ROWS, shardIcon, spellIcon } from "./ddragon";
import type { Call } from "./Phone";
import { ChampSelect } from "./remote";
import { Icon } from "./ui";

// Runas e feiticos na selecao: as opcoes mais usadas pelos Desafiantes,
// um editor de runas completo e a troca livre dos feiticos.

export interface RunePageKey {
  primaryStyleId: number;
  secondaryStyleId: number;
  runes: number[]; // runa-chave, 3 do principal, 2 do secundario
  shards: number[]; // 3 fragmentos
}

interface Option<K> {
  key: K;
  games: number;
  wins: number;
}

interface Suggestion {
  games: number;
  position: string | null;
  runePage: Option<RunePageKey> | null;
  spells: Option<number[]> | null;
  runePages?: Option<RunePageKey>[];
  spellSets?: Option<number[]>[];
}

const FLASH = 4;

// Mantem o Flash na tecla em que o jogador ja usa.
export function orderSpells(suggested: number[], current: [number, number]): [number, number] {
  const [a, b] = suggested;
  if (current[1] === FLASH && a === FLASH) return [b, a];
  if (current[0] === FLASH && b === FLASH) return [b, a];
  return [a, b];
}

const pct = (t: { games: number; wins: number }) => `${Math.round((t.wins / Math.max(t.games, 1)) * 100)}%`;

export function Loadout({ dd, cs, championId, name, call }: { dd: DDragon; cs: ChampSelect; championId: number; name: string; call: Call }) {
  const [s, setS] = useState<Suggestion | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    setS(null);
    setLoadError(null);
    call<Suggestion>("suggestion", { championId, position: cs.position ?? "" }).then(setS, (e: Error) =>
      setLoadError(e.message)
    );
  }, [call, championId, cs.position]);

  // Memorizado: a selecao atualiza a cada segundo e nao pode desfazer a
  // edicao em andamento.
  const runePages = useMemo(() => s?.runePages ?? (s?.runePage ? [s.runePage] : []), [s]);
  const spellSets = useMemo(() => s?.spellSets ?? (s?.spells ? [s.spells] : []), [s]);

  return (
    <>
      <RunesCard dd={dd} name={name} options={runePages} loading={!s && !loadError} call={call} />
      <SpellsCard dd={dd} cs={cs} options={spellSets} call={call} />
      {loadError && <p className="error">{loadError}</p>}
      {s && s.games === 0 && <p className="muted small center-text">Ainda sem partidas de Desafiantes com {name}.</p>}
    </>
  );
}

// ------------------------------------------------------------------ Runas

function rowOf(style: RuneStyle | undefined, rune: number) {
  return style ? style.slots.findIndex((slot) => slot.includes(rune)) : -1;
}

function defaultPage(styles: RuneStyle[], primary = styles[0]?.id, secondary?: number): RunePageKey {
  const p = styles.find((x) => x.id === primary) ?? styles[0];
  const sec = styles.find((x) => x.id === secondary && x.id !== p.id) ?? styles.find((x) => x.id !== p.id)!;
  return {
    primaryStyleId: p.id,
    secondaryStyleId: sec.id,
    runes: [p.slots[0][0], p.slots[1][0], p.slots[2][0], p.slots[3][0], sec.slots[1][0], sec.slots[2][0]],
    shards: [SHARD_ROWS[0][0].id, SHARD_ROWS[1][0].id, SHARD_ROWS[2][0].id],
  };
}

function RunesCard({
  dd,
  name,
  options,
  loading,
  call,
}: {
  dd: DDragon;
  name: string;
  options: Option<RunePageKey>[];
  loading: boolean;
  call: Call;
}) {
  const [draft, setDraft] = useState<RunePageKey | null>(null);
  const [chosen, setChosen] = useState(0); // opcao dos Desafiantes; -1 = editada
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Comeca com a opcao mais usada (ou uma pagina padrao, sem dados).
  useEffect(() => {
    if (loading) return;
    setDraft(options[0]?.key ?? defaultPage(dd.styles));
    setChosen(options.length ? 0 : -1);
  }, [loading, options, dd.styles]);

  const change = (page: RunePageKey) => {
    setDraft(page);
    setChosen(-1);
    setMsg(null);
  };

  const apply = () => {
    if (!draft) return;
    setBusy(true);
    setError(null);
    setMsg(null);
    call<{ replaced: string | null } | null>("applyRunes", { name, page: draft })
      .then((r) => {
        setMsg(
          r?.replaced
            ? `Runas aplicadas na página "${r.replaced}" (o cliente não tinha espaço para outra).`
            : "Runas aplicadas."
        );
        setEditing(false);
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };

  return (
    <section className="card loadout">
      <h2>Runas</h2>
      {loading && <p className="muted small">Buscando a build dos Desafiantes…</p>}

      {options.length > 0 && (
        <div className="opts" role="radiogroup" aria-label="Opções dos Desafiantes">
          {options.map((o, i) => (
            <button
              key={i}
              type="button"
              role="radio"
              aria-checked={chosen === i}
              className={`opt ${chosen === i ? "is-on" : ""}`}
              onClick={() => {
                setDraft(o.key);
                setChosen(i);
                setMsg(null);
              }}
            >
              <Icon src={runeIcon(dd, o.key.runes[0])} size={28} />
              <span>
                <b>{pct(o)}</b>
                <span className="muted">{o.games} jogos</span>
              </span>
            </button>
          ))}
          {chosen === -1 && (
            <span className="opt is-on is-static">
              <span>
                <b>Sua</b>
                <span className="muted">editada</span>
              </span>
            </span>
          )}
        </div>
      )}

      {draft && !editing && <RuneSummary dd={dd} page={draft} />}
      {draft && editing && <RuneEditor dd={dd} page={draft} onChange={change} />}

      {draft && (
        <div className="btn-row">
          <button className="btn btn--primary" onClick={apply} disabled={busy}>
            {busy ? "Aplicando…" : "Aplicar runas"}
          </button>
          <button className="btn btn--ghost" onClick={() => setEditing((v) => !v)} aria-expanded={editing}>
            {editing ? "Fechar editor" : "Editar runas"}
          </button>
        </div>
      )}
      {msg && <p className="ok small">{msg}</p>}
      {error && <p className="error">{error}</p>}
    </section>
  );
}

function RuneSummary({ dd, page }: { dd: DDragon; page: RunePageKey }) {
  const shard = (row: number, id: number) => SHARD_ROWS[row].find((x) => x.id === id);
  return (
    <div className="runes">
      <Icon src={runeIcon(dd, page.runes[0])} size={40} title={dd.runes.get(page.runes[0])?.name} />
      {page.runes.slice(1).map((r, i) => (
        <Icon key={i} src={runeIcon(dd, r)} size={i < 3 ? 26 : 22} className={i >= 3 ? "is-secondary" : ""} title={dd.runes.get(r)?.name} />
      ))}
      <span className="runes-gap" />
      {page.shards.map((id, row) => {
        const x = shard(row, id);
        return <Icon key={row} src={x ? shardIcon(x.icon) : null} size={18} className="is-shard" title={x?.name} />;
      })}
    </div>
  );
}

function RuneEditor({ dd, page, onChange }: { dd: DDragon; page: RunePageKey; onChange: (p: RunePageKey) => void }) {
  const primary = dd.styles.find((x) => x.id === page.primaryStyleId);
  const secondary = dd.styles.find((x) => x.id === page.secondaryStyleId);

  const setPrimary = (id: number) => {
    if (id === page.primaryStyleId) return;
    const fresh = defaultPage(dd.styles, id, page.secondaryStyleId);
    // Mantem o secundario escolhido quando ele continua valido.
    onChange(
      fresh.secondaryStyleId === page.secondaryStyleId
        ? { ...fresh, runes: [...fresh.runes.slice(0, 4), ...page.runes.slice(4)], shards: page.shards }
        : { ...fresh, shards: page.shards }
    );
  };
  const setSecondary = (id: number) => {
    if (id === page.secondaryStyleId || id === page.primaryStyleId) return;
    const fresh = defaultPage(dd.styles, page.primaryStyleId, id);
    onChange({ ...page, secondaryStyleId: id, runes: [...page.runes.slice(0, 4), ...fresh.runes.slice(4)] });
  };
  const setPrimaryRune = (row: number, rune: number) => {
    const runes = [...page.runes];
    runes[row] = rune;
    onChange({ ...page, runes });
  };
  // Duas runas do secundario, de fileiras diferentes: a mais antiga sai.
  const setSecondaryRune = (rune: number) => {
    const [a, b] = page.runes.slice(4);
    if (rune === a || rune === b) return;
    const row = rowOf(secondary, rune);
    const next = rowOf(secondary, a) === row ? [rune, b] : rowOf(secondary, b) === row ? [a, rune] : [b, rune];
    onChange({ ...page, runes: [...page.runes.slice(0, 4), ...next] });
  };
  const setShard = (row: number, id: number) => {
    const shards = [...page.shards];
    shards[row] = id;
    onChange({ ...page, shards });
  };

  const runeButton = (rune: number, on: boolean, onClick: () => void, size = 34) => (
    <button
      key={rune}
      type="button"
      className={`rune-btn ${on ? "is-on" : ""}`}
      aria-pressed={on}
      aria-label={dd.runes.get(rune)?.name}
      title={dd.runes.get(rune)?.name}
      onClick={onClick}
    >
      <Icon src={runeIcon(dd, rune)} size={size} />
    </button>
  );

  return (
    <div className="rune-editor">
      <p className="eyebrow">Caminho principal</p>
      <div className="style-tabs">
        {dd.styles.map((st) =>
          runeButton(st.id, st.id === page.primaryStyleId, () => setPrimary(st.id), 28)
        )}
      </div>
      {primary?.slots.map((slot, row) => (
        <div key={row} className={`rune-row ${row === 0 ? "is-keystone" : ""}`}>
          {slot.map((rune) => runeButton(rune, page.runes[row] === rune, () => setPrimaryRune(row, rune), row === 0 ? 42 : 32))}
        </div>
      ))}

      <p className="eyebrow">Caminho secundário · escolha 2</p>
      <div className="style-tabs">
        {dd.styles
          .filter((st) => st.id !== page.primaryStyleId)
          .map((st) => runeButton(st.id, st.id === page.secondaryStyleId, () => setSecondary(st.id), 28))}
      </div>
      {secondary?.slots.slice(1).map((slot, i) => (
        <div key={i} className="rune-row">
          {slot.map((rune) => runeButton(rune, page.runes.slice(4).includes(rune), () => setSecondaryRune(rune), 30))}
        </div>
      ))}

      <p className="eyebrow">Fragmentos</p>
      {SHARD_ROWS.map((row, r) => (
        <div key={r} className="rune-row is-shards">
          {row.map((x) => (
            <button
              key={x.id}
              type="button"
              className={`rune-btn ${page.shards[r] === x.id ? "is-on" : ""}`}
              aria-pressed={page.shards[r] === x.id}
              aria-label={x.name}
              title={x.name}
              onClick={() => setShard(r, x.id)}
            >
              <Icon src={shardIcon(x.icon)} size={24} />
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

// --------------------------------------------------------------- Feiticos

function SpellsCard({ dd, cs, options, call }: { dd: DDragon; cs: ChampSelect; options: Option<number[]>[]; call: Call }) {
  const [slot, setSlot] = useState<0 | 1 | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = cs.spells;
  const spells = useMemo(() => dd.riftSpells.filter((id) => dd.spells.has(id)), [dd]);

  const send = (pair: [number, number]) => {
    setBusy(true);
    setError(null);
    call("setSpells", { spell1Id: pair[0], spell2Id: pair[1] })
      .then(() => setSlot(null))
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };
  // Trocar por um feitico que ja esta na outra tecla inverte os dois.
  const pick = (id: number) => {
    if (slot === null) return;
    const pair: [number, number] = [...current];
    const other = slot === 0 ? 1 : 0;
    if (pair[other] === id) pair[other] = pair[slot];
    pair[slot] = id;
    send(pair);
  };

  return (
    <section className="card loadout">
      <h2>Feitiços</h2>
      <div className="spell-slots">
        {([0, 1] as const).map((i) => (
          <button
            key={i}
            type="button"
            className={`spell-slot ${slot === i ? "is-on" : ""}`}
            aria-pressed={slot === i}
            onClick={() => setSlot(slot === i ? null : i)}
          >
            <Icon src={current[i] ? spellIcon(dd, current[i]) : null} size={44} />
            <span>
              <b>{i === 0 ? "D" : "F"}</b>
              <span className="muted small">{dd.spells.get(current[i])?.name ?? "Vazio"}</span>
            </span>
          </button>
        ))}
      </div>

      {slot !== null ? (
        <>
          <p className="muted small">Escolha o feitiço da tecla {slot === 0 ? "D" : "F"}:</p>
          <ul className="spell-grid">
            {spells.map((id) => (
              <li key={id}>
                <button
                  type="button"
                  className={`champ ${current[slot] === id ? "is-chosen" : ""}`}
                  disabled={busy}
                  onClick={() => pick(id)}
                >
                  <Icon src={spellIcon(dd, id)} size={40} />
                  <span>{dd.spells.get(id)?.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        options.length > 0 && (
          <div className="opts">
            {options.map((o, i) => {
              const pair = orderSpells(o.key, current);
              const on = pair[0] === current[0] && pair[1] === current[1];
              return (
                <button key={i} type="button" className={`opt ${on ? "is-on" : ""}`} disabled={busy} onClick={() => send(pair)}>
                  {pair.map((id) => (
                    <Icon key={id} src={spellIcon(dd, id)} size={24} />
                  ))}
                  <span>
                    <b>{pct(o)}</b>
                    <span className="muted">{o.games} jogos</span>
                  </span>
                </button>
              );
            })}
          </div>
        )
      )}
      {slot === null && <p className="muted small">Toque em D ou F para trocar um feitiço.</p>}
      {error && <p className="error">{error}</p>}
    </section>
  );
}
