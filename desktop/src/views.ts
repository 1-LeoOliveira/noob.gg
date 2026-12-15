// Converte o que o cliente do LoL manda (formato da LCU) no estado simples
// que o celular mostra. Funcoes puras, testadas sem o cliente.

// ------------------------------------------------------- Aviso de partida

export interface RawReadyCheck {
  state?: string; // InProgress, EveryoneReady, StrangerNotReady, Invalid
  playerResponse?: string; // None, Accepted, Declined
  timer?: number; // segundos desde que apareceu
}

export interface ReadyCheckView {
  state: string;
  response: "None" | "Accepted" | "Declined";
  endsAt: number; // quando o aviso some (epoch ms)
}

// O aviso fica na tela por uns 12 segundos.
export const READY_CHECK_SECONDS = 12;

export function readyCheckView(raw: RawReadyCheck | null, now: number): ReadyCheckView | null {
  if (!raw || !raw.state || raw.state === "Invalid") return null;
  const response = raw.playerResponse === "Accepted" || raw.playerResponse === "Declined" ? raw.playerResponse : "None";
  return {
    state: raw.state,
    response,
    endsAt: now + Math.max(0, READY_CHECK_SECONDS - (raw.timer ?? 0)) * 1000,
  };
}

// ---------------------------------------------------- Selecao de campeoes

interface RawAction {
  id: number;
  actorCellId: number;
  championId: number;
  completed: boolean;
  isAllyAction?: boolean;
  isInProgress: boolean;
  type: string; // pick, ban, ten_bans_reveal
}

interface RawPlayer {
  cellId: number;
  championId: number;
  championPickIntent?: number;
  assignedPosition?: string; // top, jungle, middle, bottom, utility ou ""
  spell1Id?: number;
  spell2Id?: number;
  gameName?: string;
}

export interface RawSession {
  actions?: RawAction[][];
  localPlayerCellId?: number;
  myTeam?: RawPlayer[];
  theirTeam?: RawPlayer[];
  timer?: { phase?: string; adjustedTimeLeftInPhase?: number; isInfinite?: boolean };
}

export interface ChampSelectPlayer {
  cellId: number;
  championId: number; // escolhido ou em destaque (0 = nenhum)
  intentId: number; // intencao mostrada antes da vez (0 = nenhuma)
  position: string | null; // TOP, JUNGLE, MIDDLE, BOTTOM, UTILITY
  isMe: boolean;
  name: string | null;
}

export interface ChampSelectView {
  phase: string; // PLANNING, BAN_PICK, FINALIZATION, GAME_STARTING
  endsAt: number | null;
  myTeam: ChampSelectPlayer[];
  theirTeam: ChampSelectPlayer[];
  bans: { ally: number[]; enemy: number[] };
  // Acao do jogador ainda nao concluida: a em andamento ou a proxima.
  myAction: { id: number; type: "pick" | "ban"; championId: number; inProgress: boolean } | null;
  pickLocked: boolean;
  spells: [number, number];
  position: string | null;
}

const POSITIONS: Record<string, string> = {
  top: "TOP",
  jungle: "JUNGLE",
  middle: "MIDDLE",
  bottom: "BOTTOM",
  utility: "UTILITY",
};

function player(p: RawPlayer, me: number): ChampSelectPlayer {
  return {
    cellId: p.cellId,
    championId: p.championId ?? 0,
    intentId: p.championPickIntent ?? 0,
    position: POSITIONS[(p.assignedPosition ?? "").toLowerCase()] ?? null,
    isMe: p.cellId === me,
    name: p.gameName || null,
  };
}

export function champSelectView(raw: RawSession | null, now: number): ChampSelectView | null {
  if (!raw || raw.localPlayerCellId === undefined) return null;
  const me = raw.localPlayerCellId;
  const groups = raw.actions ?? [];
  const actions = groups.flat();
  const mine = actions.filter((a) => a.actorCellId === me && (a.type === "pick" || a.type === "ban"));
  const open = mine.filter((a) => !a.completed);
  const current = open.find((a) => a.isInProgress) ?? open[0] ?? null;
  // A vez e do primeiro grupo de acoes ainda aberto. O cliente nem sempre
  // marca isInProgress, entao isso tambem conta como "sua vez".
  const turn = raw.timer?.phase === "BAN_PICK" ? groups.find((g) => g.some((a) => !a.completed)) : undefined;
  const myTurn = Boolean(current && (current.isInProgress || turn?.some((a) => a.id === current.id)));
  const bans = actions.filter((a) => a.type === "ban" && a.completed && a.championId > 0);
  const self = (raw.myTeam ?? []).find((p) => p.cellId === me);
  const timer = raw.timer ?? {};
  return {
    phase: timer.phase ?? "",
    endsAt: timer.isInfinite || timer.adjustedTimeLeftInPhase === undefined ? null : now + timer.adjustedTimeLeftInPhase,
    myTeam: (raw.myTeam ?? []).map((p) => player(p, me)),
    theirTeam: (raw.theirTeam ?? []).map((p) => player(p, me)),
    bans: {
      ally: bans.filter((a) => a.isAllyAction).map((a) => a.championId),
      enemy: bans.filter((a) => !a.isAllyAction).map((a) => a.championId),
    },
    myAction: current
      ? {
          id: current.id,
          type: current.type as "pick" | "ban",
          championId: current.championId,
          inProgress: myTurn,
        }
      : null,
    pickLocked: mine.some((a) => a.type === "pick" && a.completed),
    spells: [self?.spell1Id ?? 0, self?.spell2Id ?? 0],
    position: self ? (POSITIONS[(self.assignedPosition ?? "").toLowerCase()] ?? null) : null,
  };
}

// ------------------------------------------------------------------ Runas

export interface BuildRunePage {
  primaryStyleId: number | null;
  secondaryStyleId: number | null;
  runes: number[]; // 4 do caminho principal + 2 do secundario
  shards: number[]; // ataque, flex, defesa
}

export const RUNE_PAGE_PREFIX = "noob.gg";

// Corpo da pagina para o cliente: 6 runas e depois os 3 fragmentos.
export function runePageBody(name: string, page: BuildRunePage) {
  if (!page.primaryStyleId || !page.secondaryStyleId || page.runes.length !== 6 || page.shards.length !== 3) {
    throw new Error("Pagina de runas incompleta.");
  }
  return {
    name: `${RUNE_PAGE_PREFIX} ${name}`.slice(0, 25),
    primaryStyleId: page.primaryStyleId,
    subStyleId: page.secondaryStyleId,
    selectedPerkIds: [...page.runes, ...page.shards],
    current: true,
  };
}
