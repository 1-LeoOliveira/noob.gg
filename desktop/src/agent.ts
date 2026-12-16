import { EventEmitter } from "events";
import { findClient, Lcu, LcuError, LcuEvent } from "./lcu";
import {
  BuildRunePage,
  champSelectView,
  ChampSelectView,
  RawReadyCheck,
  RawSession,
  readyCheckView,
  ReadyCheckView,
  RUNE_PAGE_PREFIX,
  runePageBody,
} from "./views";

// Acompanha o cliente do LoL e guarda o estado que o celular mostra: a fase
// (lobby, fila, aviso de partida, selecao, em jogo), o aviso de partida e a
// selecao de campeoes. Tambem executa as acoes que o celular pede, so as da
// lista abaixo: o celular nunca fala direto com o cliente.

export interface AgentState {
  client: "searching" | "connected";
  summoner: string | null;
  phase: string; // None, Lobby, Matchmaking, ReadyCheck, ChampSelect, InProgress...
  readyCheck: ReadyCheckView | null;
  champSelect: ChampSelectView | null;
  autoAccept: boolean;
}

export interface AgentOptions {
  autoAccept: boolean;
  onAutoAcceptChange?: (on: boolean) => void;
  noobggUrl?: string;
  findClient?: typeof findClient;
  connect?: (auth: { port: number; password: string }) => Lcu;
  log?: (line: string) => void;
}

const SEARCH_EVERY_MS = 3000;
// Espera um pouco antes de aceitar sozinho, para dar tempo de ver o aviso.
const AUTO_ACCEPT_DELAY_MS = 1500;
// Os eventos do cliente nem sempre trazem o aviso de partida, entao o app
// tambem pergunta: a cada segundo na fila e no aviso, a cada 3 s no resto.
const POLL_MS = 1000;
const PHASE = "/lol-gameflow/v1/gameflow-phase";
const READY_CHECK = "/lol-matchmaking/v1/ready-check";

export class Agent extends EventEmitter {
  state: AgentState;
  private lcu: Lcu | null = null;
  private timer: NodeJS.Timeout | null = null;
  private autoAcceptTimer: NodeJS.Timeout | null = null;
  private poll: NodeJS.Timeout | null = null;
  private polls = 0;
  private syncing = false;
  private stopped = false;
  private suggestions = new Map<string, { at: number; data: unknown }>();

  constructor(private opts: AgentOptions) {
    super();
    this.state = {
      client: "searching",
      summoner: null,
      phase: "None",
      readyCheck: null,
      champSelect: null,
      autoAccept: opts.autoAccept,
    };
  }

  start() {
    this.stopped = false;
    void this.search();
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.stopPolling();
    this.lcu?.close();
    this.lcu = null;
  }

  private log(line: string) {
    this.opts.log?.(line);
  }

  private set(patch: Partial<AgentState>) {
    this.state = { ...this.state, ...patch };
    this.emit("change", this.state);
  }

  // Procura o cliente a cada poucos segundos ate achar.
  private async search() {
    if (this.stopped || this.lcu) return;
    try {
      const auth = await (this.opts.findClient ?? findClient)();
      if (auth) {
        const lcu = this.opts.connect ? this.opts.connect(auth) : new Lcu(auth);
        await lcu.connect();
        this.lcu = lcu;
        lcu.on("event", (e: LcuEvent) => this.onEvent(e));
        lcu.on("close", () => this.onClose());
        await this.loadAll();
        this.log(`cliente conectado (fase ${this.state.phase})`);
        this.startPolling();
        return;
      }
    } catch {
      // cliente abrindo ou fechando: tenta de novo
      this.lcu?.close();
      this.lcu = null;
    }
    this.timer = setTimeout(() => void this.search(), SEARCH_EVERY_MS);
  }

  private onClose() {
    this.log("cliente fechado");
    this.stopPolling();
    this.lcu = null;
    this.set({ client: "searching", summoner: null, phase: "None", readyCheck: null, champSelect: null });
    this.timer = setTimeout(() => void this.search(), SEARCH_EVERY_MS);
  }

  private async loadAll() {
    const lcu = this.lcu!;
    const [me, phase, ready, session] = await Promise.all([
      lcu.get<{ gameName?: string; displayName?: string }>("/lol-summoner/v1/current-summoner"),
      lcu.get<string>(PHASE),
      lcu.get<RawReadyCheck>(READY_CHECK),
      lcu.get<RawSession>("/lol-champ-select/v1/session"),
    ]);
    const now = Date.now();
    this.set({
      client: "connected",
      summoner: me?.gameName || me?.displayName || null,
      phase: phase ?? "None",
      readyCheck: phase === "ReadyCheck" ? readyCheckView(ready, now) : null,
      champSelect: phase === "ChampSelect" ? champSelectView(session, now) : null,
    });
    this.maybeAutoAccept();
  }

  private onEvent(e: LcuEvent) {
    const now = Date.now();
    const gone = e.eventType === "Delete";
    if (e.uri === PHASE) {
      this.applyPhase(typeof e.data === "string" ? e.data : "None");
    } else if (e.uri === READY_CHECK) {
      this.applyReadyCheck(gone ? null : readyCheckView(e.data as RawReadyCheck, now));
    } else if (e.uri === "/lol-matchmaking/v1/search") {
      // A busca tambem carrega o aviso de partida.
      const raw = gone ? null : (e.data as { readyCheck?: RawReadyCheck } | null)?.readyCheck;
      if (raw) this.applyReadyCheck(readyCheckView(raw, now));
    } else if (e.uri === "/lol-champ-select/v1/session") {
      this.set({ champSelect: gone ? null : champSelectView(e.data as RawSession, now) });
    }
  }

  private applyPhase(phase: string) {
    if (phase === this.state.phase) return;
    this.log(`fase ${this.state.phase} -> ${phase}`);
    this.set({
      phase,
      readyCheck: phase === "ReadyCheck" ? this.state.readyCheck : null,
      champSelect: phase === "ChampSelect" ? this.state.champSelect : null,
    });
    // O aviso ainda nao chegou por evento: busca agora.
    if (phase === "ReadyCheck" && !this.state.readyCheck) void this.sync();
  }

  // Guarda o aviso so quando muda o estado ou a resposta, para o contador do
  // celular nao pular a cada atualizacao.
  private applyReadyCheck(view: ReadyCheckView | null) {
    const prev = this.state.readyCheck;
    if (!view && !prev) return;
    if (view && prev && view.state === prev.state && view.response === prev.response) return;
    this.log(view ? `aviso de partida: ${view.state}, resposta ${view.response}` : "aviso de partida fechado");
    this.set({ readyCheck: view });
    this.maybeAutoAccept();
  }

  private startPolling() {
    this.stopPolling();
    this.poll = setInterval(() => void this.sync(), POLL_MS);
  }

  private stopPolling() {
    if (this.poll) clearInterval(this.poll);
    this.poll = null;
  }

  private async sync() {
    const lcu = this.lcu;
    if (!lcu || this.syncing) return;
    this.syncing = true;
    try {
      this.polls++;
      const queued = () => this.state.phase === "Matchmaking" || this.state.phase === "ReadyCheck";
      if (queued() || this.polls % 3 === 0) this.applyPhase((await lcu.get<string>(PHASE)) ?? "None");
      if (queued()) this.applyReadyCheck(readyCheckView(await lcu.get<RawReadyCheck>(READY_CHECK), Date.now()));
    } catch {
      // cliente ocupado ou fechando: tenta de novo no proximo
    } finally {
      this.syncing = false;
    }
  }

  private maybeAutoAccept() {
    const rc = this.state.readyCheck;
    if (!this.state.autoAccept || !rc || rc.state !== "InProgress" || rc.response !== "None") return;
    if (this.autoAcceptTimer) return;
    this.autoAcceptTimer = setTimeout(() => {
      this.autoAcceptTimer = null;
      const now = this.state.readyCheck;
      if (this.state.autoAccept && now?.state === "InProgress" && now.response === "None") {
        this.log("aceitando sozinho");
        void this.lcu
          ?.request("POST", READY_CHECK + "/accept")
          .catch((err: Error) => this.log(`falha ao aceitar: ${err.message}`));
      }
    }, AUTO_ACCEPT_DELAY_MS);
  }

  setAutoAccept(on: boolean) {
    this.set({ autoAccept: on });
    this.opts.onAutoAcceptChange?.(on);
    this.maybeAutoAccept();
  }

  // ------------------------------------------------------------ Acoes

  private client() {
    if (!this.lcu) throw new Error("O cliente do LoL não está aberto.");
    return this.lcu;
  }

  private action(id: unknown) {
    const a = this.state.champSelect?.myAction;
    if (!a || a.id !== id) throw new Error("Não é a sua vez agora.");
    return a;
  }

  // Executa uma acao pedida pelo celular e registra quando falha.
  async run(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
    try {
      const result = await this.execute(name, args);
      if (["accept", "decline", "lock", "applyRunes", "setSpells"].includes(name)) this.log(`acao ${name} ok`);
      return result;
    } catch (err) {
      this.log(`acao ${name} falhou: ${(err as Error).message}`);
      throw err;
    }
  }

  private async execute(name: string, args: Record<string, unknown>): Promise<unknown> {
    const num = (k: string) => {
      const v = Number(args[k]);
      if (!Number.isInteger(v) || v < 0) throw new Error(`Valor inválido: ${k}`);
      return v;
    };
    switch (name) {
      case "setAutoAccept":
        this.setAutoAccept(Boolean(args.on));
        return null;
      case "accept":
        return this.client().request("POST", "/lol-matchmaking/v1/ready-check/accept");
      case "decline":
        return this.client().request("POST", "/lol-matchmaking/v1/ready-check/decline");
      case "champions": {
        // Campeoes que da para escolher e banir agora.
        const lcu = this.client();
        const [pick, ban] = await Promise.all([
          lcu.get<number[]>("/lol-champ-select/v1/pickable-champion-ids"),
          lcu.get<number[]>("/lol-champ-select/v1/bannable-champion-ids"),
        ]);
        return { pick: pick ?? [], ban: ban ?? [] };
      }
      case "hover": {
        const a = this.action(num("actionId"));
        return this.client().request("PATCH", `/lol-champ-select/v1/session/actions/${a.id}`, {
          championId: num("championId"),
        });
      }
      case "lock": {
        const a = this.action(num("actionId"));
        const lcu = this.client();
        const path = `/lol-champ-select/v1/session/actions/${a.id}`;
        const championId = num("championId");
        try {
          // Escolhe e confirma de uma vez, como o proprio cliente faz.
          return await lcu.request("PATCH", path, { championId, completed: true });
        } catch (err) {
          this.log(`confirmar direto falhou (${(err as Error).message}), tentando em dois passos`);
          await lcu.request("PATCH", path, { championId });
          return lcu.request("POST", `${path}/complete`);
        }
      }
      case "setSpells":
        return this.client().request("PATCH", "/lol-champ-select/v1/session/my-selection", {
          spell1Id: num("spell1Id"),
          spell2Id: num("spell2Id"),
        });
      case "runePages": {
        const pages = await this.client().get<
          { id: number; name: string; current: boolean; isDeletable: boolean; primaryStyleId: number; selectedPerkIds: number[] }[]
        >("/lol-perks/v1/pages");
        return (pages ?? [])
          .filter((p) => p.isDeletable || p.current)
          .map((p) => ({ id: p.id, name: p.name, current: p.current, keystone: p.selectedPerkIds?.[0] ?? null }));
      }
      case "setRunePage":
        return this.client().request("PUT", "/lol-perks/v1/currentpage", num("id"));
      case "applyRunes":
        return this.applyRunes(String(args.name ?? ""), args.page as BuildRunePage);
      case "suggestion":
        return this.suggestion(num("championId"), String(args.position ?? ""));
      default:
        throw new Error(`Ação desconhecida: ${name}`);
    }
  }

  // Coloca as runas numa pagina so do noob.gg e deixa ela como atual. Sem
  // espaco para criar outra, usa a pagina atual, como o cliente faz quando
  // escolhe as runas recomendadas; dali em diante ela vira a pagina do
  // noob.gg e e reaproveitada. Nunca apaga uma pagina do jogador.
  private async applyRunes(name: string, page: BuildRunePage): Promise<{ replaced: string | null }> {
    const lcu = this.client();
    const body = runePageBody(name, page);
    const [pages, inventory] = await Promise.all([
      lcu.get<{ id: number; name: string; current: boolean; isEditable?: boolean; isDeletable: boolean }[]>(
        "/lol-perks/v1/pages"
      ),
      lcu.get<{ canAddCustomPage?: boolean }>("/lol-perks/v1/inventory").catch(() => null),
    ]);
    const editable = (pages ?? []).filter((p) => p.isDeletable || p.isEditable);
    const ours = editable.find((p) => p.name.startsWith(RUNE_PAGE_PREFIX));
    const current = editable.find((p) => p.current);

    const overwrite = async (target: { id: number }) => {
      await lcu.request("PUT", `/lol-perks/v1/pages/${target.id}`, { ...body, id: target.id });
      await lcu.request("PUT", "/lol-perks/v1/currentpage", target.id);
    };

    if (ours) {
      await overwrite(ours);
      return { replaced: null };
    }
    if (inventory?.canAddCustomPage !== false) {
      try {
        await lcu.request("POST", "/lol-perks/v1/pages", body);
        return { replaced: null };
      } catch (err) {
        if (!(err instanceof LcuError) || !current) throw err;
        this.log(`criar pagina falhou (${err.message}), usando a pagina atual`);
      }
    }
    if (!current) throw new Error("Sem espaço para outra página de runas no cliente.");
    await overwrite(current);
    this.log(`runas aplicadas na pagina atual "${current.name}"`);
    return { replaced: current.name || "página atual" };
  }

  // Runas e feiticos dos Desafiantes para o campeao (API do noob.gg).
  private async suggestion(championId: number, position: string) {
    const key = `${championId}:${position}`;
    const hit = this.suggestions.get(key);
    if (hit && Date.now() - hit.at < 10 * 60_000) return hit.data;
    const base = this.opts.noobggUrl ?? "https://noobgg.vercel.app";
    const sp = new URLSearchParams({ platform: "all" });
    if (position) sp.set("position", position);
    const res = await fetch(`${base}/api/lol/builds/${championId}?${sp}`, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error("Não foi possível buscar a build no noob.gg.");
    const b = (await res.json()) as {
      games: number;
      position: string | null;
      runePages: { key: BuildRunePage; games: number; wins: number }[];
      spells: { key: number[]; games: number; wins: number }[];
    };
    const data = {
      games: b.games,
      position: b.position,
      runePage: b.runePages[0] ?? null,
      spells: b.spells[0] ?? null,
      // As opcoes mais usadas, para o jogador escolher outra.
      runePages: b.runePages.slice(0, 3),
      spellSets: b.spells.slice(0, 3),
    };
    this.suggestions.set(key, { at: Date.now(), data });
    return data;
  }
}
