import { useEffect, useMemo, useRef, useState } from "react";
import { champIcon, champName, DDragon, useDDragon } from "./ddragon";
import { Loadout } from "./Loadout";
import { ChampSelect, readToken, State, useRemote } from "./remote";
import { ReadyCheckScreen } from "./ReadyCheck";
import { Icon, Logo, POSITION_LABEL, Toggle, useNow } from "./ui";

// Tela do celular: aviso de partida, selecao de campeoes, runas e feiticos.

export type Call = <T = unknown>(name: string, args?: Record<string, unknown>) => Promise<T>;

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

  if (state.phase === "ReadyCheck" && state.readyCheck) return <ReadyCheckScreen state={state} call={call} />;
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

      {dd && myChampion > 0 && (cs.pickLocked || cs.phase === "FINALIZATION") && (
        <Loadout dd={dd} cs={cs} championId={myChampion} name={champName(dd, myChampion)} call={call} />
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

  // O cliente so libera a lista de bans quando a fase de bans comeca, entao
  // busca de novo a cada mudanca de fase ou de vez.
  useEffect(() => {
    call<{ pick: number[]; ban: number[] }>("champions").then(setLists, () => setLists({ pick: [], ban: [] }));
  }, [call, action.type, action.inProgress, cs.phase]);
  useEffect(() => setChosen(action.championId), [action.championId, action.id]);
  // Do ban para a escolha a busca recomeca vazia.
  useEffect(() => setQuery(""), [action.id]);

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
    // No ban vale qualquer campeao: a lista do cliente chega vazia ou quase
    // vazia antes e durante os bans, entao so e usada quando vem completa.
    const all = [...dd.champions.keys()];
    const source =
      action.type === "ban" ? (lists.ban.length >= 50 ? lists.ban : all) : lists.pick.length ? lists.pick : all;
    return source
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
