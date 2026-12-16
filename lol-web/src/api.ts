// Tipos da resposta de GET /api/lol/search/:riotId (src/services/lolService.ts).

export interface Rank {
  queueType: string;
  tier: string;
  rank: string;
  leaguePoints: number;
  wins: number;
  losses: number;
}

export interface Player {
  riotId: string;
  gameName: string;
  tagLine: string;
  platform: string;
  puuid: string;
  summonerLevel: number;
  profileIconId: number;
  ranks: Rank[];
  masteries: Mastery[];
}

export interface Mastery {
  championId: number;
  level: number;
  points: number;
  lastPlayedAt: string;
}

export interface LiveParticipant {
  puuid: string | null;
  riotId: string | null;
  teamId: number;
  championId: number;
  summonerSpells: number[];
  keystoneId: number | null;
  primaryStyleId: number | null;
  secondaryStyleId: number | null;
  bot: boolean;
}

export interface LiveGame {
  gameId: number;
  queueId: number;
  queueName: string;
  startedAt: string | null;
  teams: { teamId: number; participants: LiveParticipant[]; bans: number[] }[];
}

export interface Participant {
  puuid: string;
  riotId: string | null;
  teamId: number;
  position: string | null;
  championId: number;
  championName: string;
  champLevel: number;
  win: boolean;
  kills: number;
  deaths: number;
  assists: number;
  kda: number;
  cs: number;
  csPerMinute: number;
  gold: number;
  damageToChampions: number;
  visionScore: number;
  items: number[];
  summonerSpells: number[];
  keystoneId: number | null;
  primaryStyleId: number | null;
  secondaryStyleId: number | null;
  largestMultiKill: number;
}

export interface Team {
  teamId: number;
  win: boolean;
  participants: Participant[];
}

export interface Match {
  id: string;
  queueId: number;
  queueName: string;
  gameMode: string;
  gameVersion: string;
  gameStartAt: string;
  durationSeconds: number;
  isRemake: boolean;
  win: boolean;
  player: Participant;
  teams: Team[];
}

export interface SearchResult {
  player: Player;
  matches: Match[];
  hasMore: boolean;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

export const PAGE_SIZE = 10;
// O servidor so devolve as ultimas 30 partidas de cada jogador.
export const MAX_HISTORY = 30;

export async function searchPlayer(
  riotId: string,
  platform: string,
  opts: { start?: number; queue?: number; signal?: AbortSignal } = {}
): Promise<SearchResult> {
  // Na URL o Riot ID vai como "nome-tag", igual ao op.gg.
  const slug = riotId.replace("#", "-");
  const params = new URLSearchParams({
    platform,
    start: String(opts.start ?? 0),
    count: String(PAGE_SIZE),
  });
  if (opts.queue !== undefined) params.set("queue", String(opts.queue));

  let res: Response;
  try {
    res = await fetch(`/api/lol/search/${encodeURIComponent(slug)}?${params}`, {
      signal: opts.signal,
    });
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new ApiError("Nao foi possivel falar com a API. O backend esta rodando?", 0);
  }

  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      body?.error ??
      (res.status >= 500
        ? "A API respondeu com erro. Confira se o backend esta rodando (npm run dev na raiz)."
        : `Erro ${res.status}`);
    throw new ApiError(message, res.status);
  }
  return body as SearchResult;
}

// ------------------------------------------------- Encontros e analise

export interface Encounter {
  matchId: string;
  gameStartAt: string;
  queueId: number;
  isRemake: boolean;
  sameTeam: boolean;
  win: boolean; // resultado do jogador pesquisado
  championId: number; // campeao do outro jogador
  championName: string;
}

export interface FrequentPlayer {
  puuid: string;
  riotId: string | null;
  together: { games: number; wins: number };
  against: { games: number; wins: number };
  matchIds: string[];
}

export interface EncountersResult {
  storedMatches: number;
  encounters: Record<string, Encounter[]>;
  frequent: FrequentPlayer[];
}

export interface ScanStatus {
  puuid: string;
  depth: number;
  phase: "listing" | "downloading" | "done" | "error";
  listed: number;
  missing: number;
  downloaded: number;
  error: string | null;
  // No site publicado (Vercel) a analise anda em etapas que o navegador pede.
  mode?: "background" | "steps";
  remaining?: number;
  retryInMs?: number;
}

async function postJson<T>(url: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(data?.error ?? `Erro ${res.status}`, res.status);
  return data as T;
}

export function fetchEncounters(puuid: string, others: string[], signal?: AbortSignal) {
  return postJson<EncountersResult>("/api/lol/encounters", { puuid, others }, signal);
}

export function startScan(puuid: string, platform: string, depth: number) {
  return postJson<ScanStatus>("/api/lol/scan", { puuid, platform, depth });
}

export async function getScan(puuid: string): Promise<ScanStatus | null> {
  const res = await fetch(`/api/lol/scan/${encodeURIComponent(puuid)}`);
  if (!res.ok) return null;
  return res.json();
}

// Partidas ja salvas no banco, do ponto de vista de "puuid" (nao gasta a chave).
export function fetchStoredMatches(puuid: string, ids: string[], signal?: AbortSignal) {
  return postJson<{ matches: Match[] }>("/api/lol/matches", { puuid, ids }, signal);
}

// Partida em andamento ({ game: null } se o jogador nao esta jogando).
export async function fetchLiveGame(puuid: string, platform: string, signal?: AbortSignal) {
  const res = await fetch(`/api/lol/live/${encodeURIComponent(puuid)}?platform=${encodeURIComponent(platform)}`, { signal });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(body.error ?? `Erro ${res.status}`, res.status);
  return body as { game: LiveGame | null };
}

// ------------------------------------------------------- Estatisticas

export interface WinTally {
  games: number;
  wins: number;
  winRate: number;
}

export interface PlayerStats {
  timeZone: string;
  timeZoneLabel: string;
  games: number;
  firstGameAt: string | null;
  lastGameAt: string | null;
  overview: {
    wins: number;
    losses: number;
    winRate: number;
    kills: number;
    deaths: number;
    assists: number;
    kda: number;
    killParticipation: number;
    damageShare: number;
    csPerMinute: number;
    damagePerMinute: number;
    visionPerMinute: number;
    goldPerMinute: number;
    avgDurationSeconds: number;
  };
  activity: {
    heatmap: number[][]; // [dia 0=segunda][hora]
    heatmapWins: number[][];
    weekdays: WinTally[];
    periods: (WinTally & { id: string; label: string; from: number; to: number })[];
  };
  durations: (WinTally & { id: string; label: string })[];
  roles: (WinTally & { position: string })[];
  champions: {
    championId: number;
    name: string;
    games: number;
    wins: number;
    winRate: number;
    kda: number;
    kills: number;
    deaths: number;
    assists: number;
    csPerMinute: number;
    damagePerMinute: number;
  }[];
  sessions: {
    count: number;
    avgGames: number;
    byPosition: (WinTally & { position: number })[];
    afterWin: WinTally;
    afterLoss: WinTally;
  };
  streaks: { longestWin: number; longestLoss: number; current: number };
  rolling: { window: number; points: { matchId: string; at: string; winRate: number }[] };
}

export async function fetchStats(puuid: string, platform: string, queue: number | undefined, signal?: AbortSignal) {
  const sp = new URLSearchParams({ platform });
  if (queue !== undefined) sp.set("queue", String(queue));
  const res = await fetch(`/api/lol/stats/${encodeURIComponent(puuid)}?${sp}`, { signal });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(body.error ?? `Erro ${res.status}`, res.status);
  return body as PlayerStats;
}

// ------------------------------------------------------------- Ranking

export type LadderQueue = "RANKED_SOLO_5x5" | "RANKED_FLEX_SR";

export interface LadderEntry {
  rank: number;
  puuid: string;
  gameName: string | null;
  tagLine: string | null;
  riotId: string | null;
  leaguePoints: number;
  wins: number;
  losses: number;
  winRate: number; // 0 a 1
  hotStreak: boolean;
}

export interface LadderResult {
  platform: string;
  queue: LadderQueue;
  fetchedAt: string;
  entries: LadderEntry[];
  // Jogadores ainda sem nome: pedir de novo depois de retryInMs.
  pendingNames: number;
  retryInMs: number;
}

export async function fetchLadder(platform: string, queue: LadderQueue, signal?: AbortSignal) {
  let res: Response;
  try {
    res = await fetch(`/api/lol/ladder/${encodeURIComponent(platform)}?queue=${queue}`, { signal });
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new ApiError("Não foi possível falar com a API.", 0);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(body?.error ?? `Erro ${res.status}`, res.status);
  return body as LadderResult;
}

export interface LadderLiveResult {
  platform: string;
  queue: LadderQueue;
  // Jogadores do ranking em partida agora (gameStartAt null enquanto carrega).
  live: { puuid: string; gameStartAt: string | null }[];
  // Ainda sem conferir: pedir de novo depois de retryInMs.
  pending: number;
  retryInMs: number;
}

export async function fetchLadderLive(platform: string, queue: LadderQueue, signal?: AbortSignal) {
  let res: Response;
  try {
    res = await fetch(`/api/lol/ladder/${encodeURIComponent(platform)}/live?queue=${queue}`, { signal });
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new ApiError("Não foi possível falar com a API.", 0);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(body?.error ?? `Erro ${res.status}`, res.status);
  return body as LadderLiveResult;
}

// -------------------------------------------------------------- Builds

export interface BuildsOverview {
  platforms: string[];
  position: string | null;
  patch: string | null;
  games: number;
  // Com uma rota escolhida, games e wins sao so daquela rota.
  champions: { championId: number; games: number; wins: number; positions: { position: string; games: number }[] }[];
}

export interface BuildTally<K> {
  key: K;
  games: number;
  wins: number;
}

export interface RunePage {
  primaryStyleId: number | null;
  secondaryStyleId: number | null;
  runes: number[];
  shards: number[];
}

export interface BuildGameRow {
  matchId: string;
  platform: string;
  gameStartAt: string;
  durationSeconds: number;
  riotId: string | null;
  ladderRank: number | null;
  leaguePoints: number | null;
  win: boolean;
  kills: number;
  deaths: number;
  assists: number;
  cs: number;
  items: number[];
  summonerSpells: number[];
  keystoneId: number | null;
  secondaryStyleId: number | null;
}

export interface ChampionBuilds {
  championId: number;
  platforms: string[];
  patches: string[];
  position: string | null;
  positions: { position: string; games: number }[];
  games: number;
  wins: number;
  coreBuilds: BuildTally<number[]>[];
  items: BuildTally<number>[];
  boots: BuildTally<number>[];
  runePages: BuildTally<RunePage>[];
  spells: BuildTally<number[]>[];
  // Da linha do tempo das partidas (so as coletadas a tem): games pode ser
  // menor que o total enquanto a coleta le as partidas antigas.
  timeline: {
    games: number;
    skills: {
      games: number;
      start: BuildTally<string>[]; // "QEW": os tres primeiros pontos
      priority: BuildTally<string>[]; // "QEW": ordem em que chegam ao maximo
      sequence: string; // ordem mais comum, nivel a nivel (ate o 15)
    };
    items: {
      games: number;
      starts: BuildTally<number[]>[];
      orders: BuildTally<number[]>[]; // tres primeiros itens completos, em ordem
      firstItems: BuildTally<number>[];
    };
    // So na selva: acampamento no fim de cada minuto (1 a 4), do lado azul.
    jungle: {
      games: number;
      starts: BuildTally<string>[];
      // Passo a passo; games = quantos seguiram por aquele passo.
      route: BuildTally<string>[];
    } | null;
  };
  // Contra cada adversario da mesma rota (wins = vitorias deste campeao).
  matchups: { games: number; wins: number; opponents: BuildTally<number>[] };
  recent: BuildGameRow[];
}

export type PatchChange = "buff" | "nerf" | "adjust";

export interface PatchNotes {
  patch: string; // nome publico, ex.: "26.24"
  url: string;
  fetchedAt: string;
  champions: { id: string; name: string; change: PatchChange; abilities: string[] }[];
}

async function getApi<T>(url: string, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { signal });
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new ApiError("Não foi possível falar com a API.", 0);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(body?.error ?? `Erro ${res.status}`, res.status);
  return body as T;
}

export function fetchBuildsOverview(platform: string, position?: string, signal?: AbortSignal) {
  const sp = new URLSearchParams({ platform });
  if (position) sp.set("position", position);
  return getApi<BuildsOverview>(`/api/lol/builds?${sp}`, signal);
}

// A nota muda a cada duas semanas: uma busca por sessao basta.
let patchNotes: Promise<PatchNotes> | null = null;

export function fetchPatchNotes() {
  if (!patchNotes) {
    patchNotes = getApi<PatchNotes>("/api/lol/patch-notes");
    patchNotes.catch(() => {
      patchNotes = null;
    });
  }
  return patchNotes;
}

export function fetchChampionBuilds(championId: number, platform: string, position?: string, signal?: AbortSignal) {
  const sp = new URLSearchParams({ platform });
  if (position) sp.set("position", position);
  return getApi<ChampionBuilds>(`/api/lol/builds/${championId}?${sp}`, signal);
}
