import { useEffect, useMemo, useRef, useState } from "react";
import { champIcon, champName, DDragon, runeIcon, spellIcon, useDDragon } from "./ddragon";
import { ChampSelect, readToken, State, useRemote } from "./remote";
import { Icon, Logo, POSITION_LABEL, Toggle, useNow } from "./ui";

// Tela do celular: aviso de partida, selecao de campeoes, runas e feiticos.

type Call = <T = unknown>(name: string, args?: Record<string, unknown>) => Promise<T>;

const PHASE_LABEL: Record<string, string> = {
  PLANNING: "Intenção",
  BAN_PICK: "Banimentos e escolhas",
  FINALIZATION: "Preparação",
  GAME_STARTING: "Começando",
};

// Toca um bipe e vibra quando a partida e encontrada. O som so funciona
// depois de um toque na pagina (regra dos navegadores).
let audio: AudioContext | null = null;
function unlockSound() {
  if (!audio) {
    try {
      audio = new AudioContext();
    } catch {
      audio = null;
    }
  }
  void audio?.resume();
}
function alertMatch() {
  navigator.vibrate?.([300, 120, 300, 120, 500]);
  if (!audio) return;
  const t = audio.currentTime;
  for (const [i, f] of [880, 1175, 1568].entries()) {
    const o = audio.createOscillator();
    const g = audio.createGain();
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t + i * 0.18);
    g.gain.exponentialRampToValueAtTime(0.3, t + i * 0.18 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.18 + 0.16);
    o.connect(g).connect(audio.destination);
    o.start(t + i * 0.18);
    o.stop(t + i * 0.18 + 0.17);
  }
}

export function PhoneView() {
  const [token] = useState(readToken);
  const { state, link, call } = useRemote(token);
  const dd = useDDragon();

  useEffect(() => {
    const unlock = () => unlockSound();
    window.addEventListener("pointerdown", unlock);
    return () => window.removeEventListener("pointerdown", unlock);
  }, []);

  // Alerta ao aparecer o aviso de partida.
  const rcKey = state?.readyCheck ? `${state.readyCheck.state}:${state.readyCheck.response}` : null;
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (rcKey === "InProgress:None" && last.current !== rcKey) alertMatch();
    last.current = rcKey;
  }, [rcKey]);

  if (link === "unpaired") {
    return (
      <Shell status="Não pareado">
        <section className="card">
          <h1>Parear com o PC</h1>
          <p className="muted">
            Abra o noob.gg no PC e leia o QR code com a câmera do celular. O celular e o PC precisam estar na mesma Wi-Fi.
          </p>
        </section>
      </Shell>
    );
  }

  const status =
    link !== "open" ? "Conectando ao PC…" : state?.client === "connected" ? (state.summoner ?? "LoL aberto") : "LoL fechado";

  return (
    <Shell status={status} ok={link === "open" && state?.client === "connected"}>
      {!state || link !== "open" ? (
        <section className="card">
          <p className="muted">
            Procurando o PC na rede. Confira se o app do noob.gg está aberto no PC e se o celular está na mesma Wi-Fi.
          </p>
        </section>
      ) : state.client !== "connected" ? (
        <section className="card">
          <h1>Abra o LoL no PC</h1>
          <p className="muted">Assim que o cliente abrir, esta tela mostra a fila, o aviso de partida e a seleção.</p>
        </section>
      ) : (
        <Body dd={dd} state={state} call={call} />
      )}
    </Shell>
  );
}

function Shell({ status, ok, children }: { status: string; ok?: boolean; children: React.ReactNode }) {
  return (
    <main className="phone">
      <header className="phone-head">
        <Logo />
        <span className={`pill ${ok ? "pill--ok" : ""}`}>{status}</span>
      </header>
      {children}
    </main>
  );
}

function Body({ dd, state, call }: { dd: DDragon | null; state: State; call: Call }) {
  const auto = (
    <section className="card">
      <Toggle
        label="Aceitar automaticamente"
        hint="O PC aceita sozinho quando a partida aparecer."
        on={state.autoAccept}
        onChange={(on) => void call("setAutoAccept", { on })}
      />
    </section>
  );

  if (state.phase === "ReadyCheck" && state.readyCheck) return <ReadyCheckCard state={state} call={call} />;
  if (state.phase === "ChampSelect" && state.champSelect) return <ChampSelectScreen dd={dd} cs={state.champSelect} call={call} />;
  if (["GameStart", "InProgress", "Reconnect"].includes(state.phase)) {
    return (
      <section className="card center">
        <h1>Partida em andamento</h1>
        <p className="muted">Boa partida! Esta tela volta para a fila quando acabar.</p>
      </section>
    );
  }
  return (
    <>
      <section className="card center">
        {state.phase === "Matchmaking" ? (
          <>
            <span className="radar" aria-hidden="true" />
            <h1>Procurando partida</h1>
            <p className="muted">Deixe esta tela aberta: ela toca e vibra quando a partida aparecer.</p>
          </>
        ) : (
          <>
            <h1>{state.phase === "Lobby" ? "No lobby" : "Aguardando"}</h1>
            <p className="muted">Entre na fila pelo PC. O aviso de partida aparece aqui.</p>
          </>
        )}
      </section>
      {auto}
    </>
  );
}

// -------------------------------------------------------- Aviso de partida

function ReadyCheckCard({ state, call }: { state: State; call: Call }) {
  const rc = state.readyCheck!;
  const now = useNow(rc.response === "None");
  const left = Math.max(0, Math.ceil((rc.endsAt - now) / 1000));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const act = (name: "accept" | "decline") => {
    setBusy(true);
    setError(null);
    call(name)
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };
  if (rc.response !== "None") {
    return (
      <section className="card center">
        <h1>{rc.response === "Accepted" ? "Partida aceita" : "Partida recusada"}</h1>
        <p className="muted">{rc.response === "Accepted" ? "Esperando os outros jogadores aceitarem." : "Você voltou para a fila."}</p>
      </section>
    );
  }
  return (
    <section className="card center ready">
      <h1>Partida encontrada</h1>
      <div className="ready-timer" aria-label={`${left} segundos`}>
        <span style={{ width: `${(left / 12) * 100}%` }} />
      </div>
      <p className="muted">{left} s para responder</p>
      <button className="btn btn--accept" disabled={busy} onClick={() => act("accept")}>
        Aceitar
      </button>
      <button className="btn btn--ghost" disabled={busy} onClick={() => act("decline")}>
        Recusar
      </button>
      {error && <p className="error">{error}</p>}
    </section>
  );
}

// ----------------------------------------------------- Selecao de campeoes

function normalize(s: string) {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function ChampSelectScreen({ dd, cs, call }: { dd: DDragon | null; cs: ChampSelect; call: Call }) {
  const now = useNow(cs.endsAt !== null, 500);
  const left = cs.endsAt ? Math.max(0, Math.ceil((cs.endsAt - now) / 1000)) : null;
  const me = cs.myTeam.find((p) => p.isMe);
  const action = cs.myAction;
  const myChampion = me?.championId || 0;

  return (
    <>
      <section className="card cs-head">
        <div>
          <p className="muted small">{PHASE_LABEL[cs.phase] ?? "Seleção de campeões"}</p>
          <h1>
            {cs.pickLocked
              ? `${champName(dd, myChampion)} confirmado`
              : action?.inProgress
                ? action.type === "ban"
                  ? "Sua vez de banir"
                  : "Sua vez de escolher"
                : "Aguarde sua vez"}
          </h1>
          {cs.position && <p className="muted small">Rota: {POSITION_LABEL[cs.position] ?? cs.position}</p>}
        </div>
        {left !== null && <span className={`cs-clock ${left <= 5 ? "is-low" : ""}`}>{left}</span>}
      </section>

      <Teams dd={dd} cs={cs} />

      {action && !cs.pickLocked && <ChampionPicker dd={dd} cs={cs} call={call} />}

      {myChampion > 0 && (cs.pickLocked || cs.phase === "FINALIZATION") && (
        <Loadout dd={dd} cs={cs} championId={myChampion} call={call} />
      )}
    </>
  );
}

function Teams({ dd, cs }: { dd: DDragon | null; cs: ChampSelect }) {
  const icon = (id: number) => (dd && id > 0 ? champIcon(dd, id) : null);
  return (
    <section className="card teams">
      <ul className="team">
        {cs.myTeam.map((p) => (
          <li key={p.cellId} className={p.isMe ? "is-me" : ""}>
            <Icon src={icon(p.championId || p.intentId)} size={40} className={!p.championId && p.intentId ? "is-intent" : ""} />
            <span className="small">{p.isMe ? "Você" : p.position ? POSITION_LABEL[p.position] : (p.name ?? "")}</span>
          </li>
        ))}
      </ul>
      <ul className="team team--enemy">
        {cs.theirTeam.map((p) => (
          <li key={p.cellId}>
            <Icon src={icon(p.championId)} size={40} />
          </li>
        ))}
      </ul>
      {(cs.bans.ally.length > 0 || cs.bans.enemy.length > 0) && (
        <div className="bans">
          <span className="muted small">Banidos</span>
          {[...cs.bans.ally, ...cs.bans.enemy].map((id, i) => (
            <Icon key={i} src={icon(id)} size={24} className="is-banned" title={champName(dd, id)} />
          ))}
        </div>
      )}
    </section>
  );
}

function ChampionPicker({ dd, cs, call }: { dd: DDragon | null; cs: ChampSelect; call: Call }) {
  const action = cs.myAction!;
  const [lists, setLists] = useState<{ pick: number[]; ban: number[] } | null>(null);
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState(action.championId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    call<{ pick: number[]; ban: number[] }>("champions").then(setLists, () => {});
  }, [call, action.type]);
  useEffect(() => setChosen(action.championId), [action.championId, action.id]);

  const taken = useMemo(
    () =>
      new Set([
        ...cs.bans.ally,
        ...cs.bans.enemy,
        ...cs.myTeam.filter((p) => !p.isMe).map((p) => p.championId),
        ...cs.theirTeam.map((p) => p.championId),
      ]),
    [cs]
  );
  const ids = useMemo(() => {
    if (!dd || !lists) return [];
    const q = normalize(query.trim());
    return (action.type === "ban" ? lists.ban : lists.pick)
      .filter((id) => id > 0 && dd.champions.has(id) && !taken.has(id))
      .filter((id) => !q || normalize(champName(dd, id)).includes(q))
      .sort((a, b) => champName(dd, a).localeCompare(champName(dd, b), "pt-BR"));
  }, [dd, lists, query, action.type, taken]);

  const choose = (id: number) => {
    setChosen(id);
    setError(null);
    call("hover", { actionId: action.id, championId: id }).catch((e: Error) => setError(e.message));
  };
  const confirm = () => {
    setBusy(true);
    setError(null);
    call("lock", { actionId: action.id, championId: chosen })
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false));
  };

  return (
    <section className="card picker">
      <input
        className="search"
        type="search"
        placeholder="Procurar campeão"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {!lists ? (
        <p className="muted small">Carregando campeões…</p>
      ) : (
        <ul className="champ-grid">
          {ids.map((id) => (
            <li key={id}>
              <button className={`champ ${chosen === id ? "is-chosen" : ""}`} onClick={() => choose(id)}>
                <Icon src={dd ? champIcon(dd, id) : null} size={52} />
                <span>{champName(dd, id)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {ids.length === 0 && lists && <p className="muted small">Nenhum campeão com esse nome.</p>}
      <div className="picker-bar">
        {error && <p className="error">{error}</p>}
        <button
          className={`btn ${action.type === "ban" ? "btn--ban" : "btn--primary"}`}
          disabled={!action.inProgress || !chosen || busy}
          onClick={confirm}
        >
          {!action.inProgress
            ? chosen
              ? `${champName(dd, chosen)} marcado · aguarde sua vez`
              : "Marque um campeão enquanto espera"
            : chosen
              ? `${action.type === "ban" ? "Banir" : "Confirmar"} ${champName(dd, chosen)}`
              : "Escolha um campeão"}
        </button>
      </div>
    </section>
  );
}

// ------------------------------------------------------ Runas e feiticos

interface Suggestion {
  games: number;
  position: string | null;
  runePage: {
    key: { primaryStyleId: number; secondaryStyleId: number; runes: number[]; shards: number[] };
    games: number;
    wins: number;
  } | null;
  spells: { key: number[]; games: number; wins: number } | null;
}

const FLASH = 4;

// Mantem o Flash na tecla em que o jogador ja usa.
export function orderSpells(suggested: number[], current: [number, number]): [number, number] {
  const [a, b] = suggested;
  if (current[1] === FLASH && a === FLASH) return [b, a];
  if (current[0] === FLASH && b === FLASH) return [b, a];
  return [a, b];
}

function Loadout({ dd, cs, championId, call }: { dd: DDragon | null; cs: ChampSelect; championId: number; call: Call }) {
  const [s, setS] = useState<Suggestion | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [full, setFull] = useState(false);
  const name = champName(dd, championId);

  useEffect(() => {
    setS(null);
    call<Suggestion>("suggestion", { championId, position: cs.position ?? "" }).then(setS, (e: Error) =>
      setError(e.message)
    );
  }, [call, championId, cs.position]);

  const applyRunes = (replaceCurrent = false) => {
    if (!s?.runePage) return;
    setError(null);
    setMsg(null);
    call("applyRunes", { name, page: s.runePage.key, replaceCurrent })
      .then(() => {
        setFull(false);
        setMsg("Runas aplicadas.");
      })
      .catch((e: Error) => {
        if (e.message.includes("Sem espaço")) setFull(true);
        else setError(e.message);
      });
  };
  const applySpells = () => {
    if (!s?.spells) return;
    const [spell1Id, spell2Id] = orderSpells(s.spells.key, cs.spells);
    setError(null);
    call("setSpells", { spell1Id, spell2Id })
      .then(() => setMsg("Feitiços aplicados."))
      .catch((e: Error) => setError(e.message));
  };
  const pct = (t: { games: number; wins: number }) => `${Math.round((t.wins / Math.max(t.games, 1)) * 100)}% vitórias`;

  return (
    <section className="card loadout">
      <h2>Build dos Desafiantes</h2>
      {!s && !error && <p className="muted small">Buscando no noob.gg…</p>}
      {s && s.games === 0 && <p className="muted small">Ainda sem partidas de Desafiantes com {name}.</p>}
      {s?.runePage && dd && (
        <div className="loadout-row">
          <div className="runes">
            <Icon src={runeIcon(dd, s.runePage.key.runes[0])} size={40} />
            {s.runePage.key.runes.slice(1).map((r, i) => (
              <Icon key={i} src={runeIcon(dd, r)} size={i < 3 ? 26 : 22} className={i >= 3 ? "is-secondary" : ""} />
            ))}
          </div>
          <span className="muted small">{pct(s.runePage)} · {s.runePage.games} partidas</span>
          <button className="btn btn--primary" onClick={() => applyRunes()}>
            Aplicar runas
          </button>
          {full && (
            <div className="warn">
              <p className="small">Sem espaço para outra página de runas no cliente.</p>
              <button className="btn btn--ghost" onClick={() => applyRunes(true)}>
                Substituir a página atual
              </button>
            </div>
          )}
        </div>
      )}
      {s?.spells && dd && (
        <div className="loadout-row">
          <div className="runes">
            {orderSpells(s.spells.key, cs.spells).map((id) => (
              <Icon key={id} src={spellIcon(dd, id)} size={34} title={dd.spells.get(id)?.name} />
            ))}
          </div>
          <span className="muted small">{pct(s.spells)}</span>
          <button className="btn btn--ghost" onClick={applySpells}>
            Aplicar feitiços
          </button>
        </div>
      )}
      {msg && <p className="ok small">{msg}</p>}
      {error && <p className="error">{error}</p>}
    </section>
  );
}
