import axios from "axios";
import { log } from "../utils/logger";

// Cliente da API oficial da Riot Games (developer.riotgames.com).
//
// A API tem dois tipos de "host":
// - plataforma (br1, na1, euw1...): dados ligados ao servidor - nivel,
//   icone, elo (Summoner-V4, League-V4);
// - regional (americas, europe, asia, sea): Riot ID e partidas
//   (Account-V1, Match-V5).
// O BR usa br1 + americas.

export type RegionalRoute = "americas" | "europe" | "asia" | "sea";

interface PlatformRouting {
  // Rota usada pelo Match-V5.
  match: RegionalRoute;
  // Rota usada pelo Account-V1, que nao existe em "sea" (usa "asia").
  account: Exclude<RegionalRoute, "sea">;
}

export const PLATFORMS: Record<string, PlatformRouting> = {
  br1: { match: "americas", account: "americas" },
  la1: { match: "americas", account: "americas" },
  la2: { match: "americas", account: "americas" },
  na1: { match: "americas", account: "americas" },
  euw1: { match: "europe", account: "europe" },
  eun1: { match: "europe", account: "europe" },
  tr1: { match: "europe", account: "europe" },
  ru: { match: "europe", account: "europe" },
  me1: { match: "europe", account: "europe" },
  kr: { match: "asia", account: "asia" },
  jp1: { match: "asia", account: "asia" },
  oc1: { match: "sea", account: "asia" },
  sg2: { match: "sea", account: "asia" },
  tw2: { match: "sea", account: "asia" },
  vn2: { match: "sea", account: "asia" },
};

export function isValidPlatform(platform: string): boolean {
  return Object.prototype.hasOwnProperty.call(PLATFORMS, platform);
}

// ---------------------------------------------------------------- Riot ID

export interface RiotId {
  gameName: string;
  tagLine: string;
}

// Nome: 3 a 16 caracteres (letras de qualquer idioma, numeros, espacos).
// Tag: 3 a 5 letras/numeros.
const GAME_NAME_PATTERN = /^[\p{L}\p{N} _.]{3,16}$/u;
const TAG_LINE_PATTERN = /^[\p{L}\p{N}]{3,5}$/u;

// Aceita "nome#tag" (como aparece no jogo) e "nome-tag" (como aparece em URLs,
// ex.: op.gg/lol/summoners/br/zero%20respect-0000).
export function parseRiotId(raw: string): RiotId | null {
  const value = raw.trim();
  const sep = value.includes("#") ? value.lastIndexOf("#") : value.lastIndexOf("-");
  if (sep <= 0) return null;

  const gameName = value.slice(0, sep).trim();
  const tagLine = value.slice(sep + 1).trim();
  if (!GAME_NAME_PATTERN.test(gameName) || !TAG_LINE_PATTERN.test(tagLine)) {
    return null;
  }
  return { gameName, tagLine };
}

// Chave normalizada para busca no banco: Riot IDs nao diferenciam maiusculas.
export function riotIdKey({ gameName, tagLine }: RiotId): string {
  return `${gameName.trim().toLowerCase()}#${tagLine.trim().toLowerCase()}`;
}

// ------------------------------------------------------------------ Erros

export class RiotConfigError extends Error {
  constructor() {
    super(
      "RIOT_API_KEY nao configurada. Gere uma chave em developer.riotgames.com e coloque no arquivo .env."
    );
    this.name = "RiotConfigError";
  }
}

export class RiotAuthError extends Error {
  constructor(status: number) {
    super(
      `A Riot recusou a chave da API (status ${status}). Chaves de desenvolvimento expiram a cada 24h: ` +
        "gere uma nova em developer.riotgames.com e atualize RIOT_API_KEY no .env."
    );
    this.name = "RiotAuthError";
  }
}

export class RiotNotFoundError extends Error {
  constructor(what: string) {
    super(`${what} nao encontrado na Riot.`);
    this.name = "RiotNotFoundError";
  }
}

export class RiotRateLimitError extends Error {
  constructor() {
    super("Limite de requisicoes da API da Riot atingido. Tente novamente em alguns minutos.");
    this.name = "RiotRateLimitError";
  }
}

// -------------------------------------------------------- Limite de taxa

export interface RateWindow {
  limit: number;
  windowMs: number;
}

// Limites da chave de desenvolvimento: 20 req/s e 100 req a cada 2 min.
export const DEV_KEY_LIMITS: RateWindow[] = [
  { limit: 20, windowMs: 1_000 },
  { limit: 100, windowMs: 120_000 },
];

// Formato: "20:1,100:120" (requisicoes:segundos, separados por virgula).
export function parseRateLimits(raw: string | undefined): RateWindow[] {
  if (!raw || !raw.trim()) return DEV_KEY_LIMITS;
  const windows = raw.split(",").map((part) => {
    const [limit, seconds] = part.split(":").map((n) => Number(n.trim()));
    if (!Number.isInteger(limit) || limit <= 0 || !(seconds > 0)) {
      throw new Error(`RIOT_RATE_LIMIT invalido: "${raw}". Use o formato "20:1,100:120".`);
    }
    return { limit, windowMs: seconds * 1000 };
  });
  return windows;
}

type Sleep = (ms: number) => Promise<void>;
const realSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Janela deslizante: guarda o horario das ultimas requisicoes e espera o
// necessario para nunca passar de nenhum dos limites. Evita tomar 429 em vez
// de reagir a ele.
export class RateLimiter {
  private timestamps: number[] = [];
  private readonly maxWindowMs: number;

  constructor(
    private readonly windows: RateWindow[],
    private readonly now: () => number = Date.now,
    private readonly sleep: Sleep = realSleep
  ) {
    this.maxWindowMs = Math.max(...windows.map((w) => w.windowMs));
  }

  async acquire(): Promise<void> {
    for (;;) {
      const now = this.now();
      this.timestamps = this.timestamps.filter((t) => now - t < this.maxWindowMs);

      let waitMs = 0;
      for (const w of this.windows) {
        const inWindow = this.timestamps.filter((t) => now - t < w.windowMs);
        if (inWindow.length >= w.limit) {
          // Espera ate a requisicao mais antiga daquele grupo sair da janela.
          const oldest = inWindow[inWindow.length - w.limit];
          waitMs = Math.max(waitMs, oldest + w.windowMs - now);
        }
      }

      if (waitMs <= 0) {
        this.timestamps.push(now);
        return;
      }
      await this.sleep(waitMs + 10);
    }
  }

  // Quantas requisicoes cabem agora sem esperar e, se nenhuma couber, quanto
  // falta para abrir vaga. Nao reserva nada. Com share < 1, conta so aquela
  // fatia de cada janela (tarefa de fundo que deixa o resto para as pesquisas).
  capacity(share = 1): { free: number; waitMs: number } {
    const now = this.now();
    let free = Infinity;
    let waitMs = 0;
    for (const w of this.windows) {
      const limit = Math.max(1, Math.floor(w.limit * share));
      const inWindow = this.timestamps.filter((t) => now - t < w.windowMs);
      free = Math.min(free, limit - inWindow.length);
      if (inWindow.length >= limit) {
        const oldest = inWindow[inWindow.length - limit];
        waitMs = Math.max(waitMs, oldest + w.windowMs - now);
      }
    }
    return { free: Math.max(free, 0), waitMs };
  }
}

// ------------------------------------------------------------------ Tipos

// So os campos usados pelo projeto; a resposta real da Riot tem muitos mais.
export interface RiotAccountDto {
  puuid: string;
  gameName: string;
  tagLine: string;
}

export interface RiotSummonerDto {
  puuid: string;
  profileIconId: number;
  summonerLevel: number;
}

export interface RiotChampionMasteryDto {
  championId: number;
  championLevel: number;
  championPoints: number;
  lastPlayTime: number; // epoch em ms
}

// Spectator-V5: a partida em andamento de um jogador.
export interface RiotActiveGameParticipantDto {
  puuid: string | null; // null para bots
  riotId?: string; // "nome#tag"
  teamId: number;
  championId: number;
  spell1Id: number;
  spell2Id: number;
  bot?: boolean;
  perks?: { perkIds: number[]; perkStyle: number; perkSubStyle: number };
}

export interface RiotActiveGameDto {
  gameId: number;
  gameMode: string;
  gameQueueConfigId?: number;
  gameStartTime: number; // epoch em ms (0 enquanto carrega)
  gameLength: number; // segundos
  participants: RiotActiveGameParticipantDto[];
  bannedChampions?: { championId: number; teamId: number; pickTurn: number }[];
}

export interface RiotLeagueEntryDto {
  queueType: string; // "RANKED_SOLO_5x5" | "RANKED_FLEX_SR" | ...
  tier: string; // "GOLD"
  rank: string; // "II"
  leaguePoints: number;
  wins: number;
  losses: number;
}

// League-V4: a liga de Desafiante (ou Grao-Mestre, Mestre) de uma fila. A
// Riot so manda o puuid de cada jogador, sem o Riot ID.
export interface RiotLeagueItemDto {
  puuid: string;
  leaguePoints: number;
  wins: number;
  losses: number;
  hotStreak?: boolean;
  inactive?: boolean;
}

export interface RiotLeagueListDto {
  tier: string; // "CHALLENGER"
  queue: string;
  entries: RiotLeagueItemDto[];
}

export interface RiotMatchParticipantDto {
  puuid: string;
  riotIdGameName?: string;
  riotIdTagline?: string;
  teamId: number;
  teamPosition?: string;
  individualPosition?: string;
  championId: number;
  championName: string;
  champLevel: number;
  win: boolean;
  kills: number;
  deaths: number;
  assists: number;
  totalMinionsKilled: number;
  neutralMinionsKilled: number;
  goldEarned: number;
  totalDamageDealtToChampions: number;
  visionScore: number;
  item0: number;
  item1: number;
  item2: number;
  item3: number;
  item4: number;
  item5: number;
  item6: number;
  summoner1Id: number;
  summoner2Id: number;
  largestMultiKill: number;
  gameEndedInEarlySurrender?: boolean;
  perks?: {
    statPerks?: { offense: number; flex: number; defense: number };
    styles?: { style: number; selections?: { perk: number }[] }[];
  };
}

export interface RiotMatchDto {
  metadata: { matchId: string; participants: string[] };
  info: {
    gameCreation: number;
    gameStartTimestamp?: number;
    gameEndTimestamp?: number;
    gameDuration: number;
    gameMode: string;
    gameVersion: string;
    queueId: number;
    platformId: string;
    participants: RiotMatchParticipantDto[];
  };
}

// Match-V5 timeline: um quadro por minuto com a posicao de cada jogador e os
// eventos (habilidade upada, item comprado...). So os campos usados.
export interface RiotTimelineEventDto {
  type: string;
  timestamp: number;
  participantId?: number;
  skillSlot?: number;
  levelUpType?: string;
  itemId?: number;
  beforeId?: number;
}

export interface RiotTimelineDto {
  metadata: { matchId: string; participants: string[] };
  info: {
    frameInterval?: number;
    participants?: { participantId: number; puuid: string }[];
    frames: {
      timestamp: number;
      participantFrames: Record<string, { participantId?: number; position?: { x: number; y: number } }>;
      events: RiotTimelineEventDto[];
    }[];
  };
}

// ---------------------------------------------------------------- Cliente

export interface HttpResponse {
  status: number;
  data: unknown;
  headers: Record<string, string | undefined>;
}

export type HttpGet = (url: string, headers: Record<string, string>) => Promise<HttpResponse>;

const axiosGet: HttpGet = async (url, headers) => {
  const res = await axios.get(url, { headers, timeout: 15000, validateStatus: () => true });
  return { status: res.status, data: res.data, headers: res.headers as Record<string, string | undefined> };
};

export interface RiotClientOptions {
  apiKey: string;
  httpGet?: HttpGet;
  limits?: RateWindow[];
  sleep?: Sleep;
  now?: () => number;
  maxRetries?: number;
  // Espera maxima aceita num 429 antes de desistir com RiotRateLimitError.
  // Na Vercel cada chamada tem 30s; esperar 100s do Retry-After derrubaria a funcao.
  maxRetryWaitMs?: number;
}

export interface MatchIdsQuery {
  start?: number;
  count?: number;
  queue?: number;
  startTime?: number; // epoch em segundos
}

export class RiotClient {
  private readonly httpGet: HttpGet;
  private readonly limiter: RateLimiter;
  private readonly sleep: Sleep;
  private readonly maxRetries: number;

  constructor(private readonly options: RiotClientOptions) {
    this.httpGet = options.httpGet ?? axiosGet;
    this.sleep = options.sleep ?? realSleep;
    this.limiter = new RateLimiter(options.limits ?? DEV_KEY_LIMITS, options.now, this.sleep);
    this.maxRetries = options.maxRetries ?? 3;
  }

  // Intervalo medio entre requisicoes para um trabalho de fundo usar so uma
  // fracao (share) do limite da chave, deixando folga para as pesquisas.
  limiterCapacity(share = 1) {
    return this.limiter.capacity(share);
  }

  backgroundIntervalMs(share = 0.7): number {
    const limits = this.options.limits ?? DEV_KEY_LIMITS;
    const slowest = Math.max(...limits.map((w) => w.windowMs / w.limit));
    return slowest / share;
  }

  private routing(platform: string): PlatformRouting {
    const routing = PLATFORMS[platform];
    if (!routing) throw new Error(`Servidor "${platform}" desconhecido.`);
    return routing;
  }

  // noRetry: num 429 desiste na hora (RiotRateLimitError) em vez de esperar o
  // Retry-After. Para tarefas de fundo que podem tentar de novo depois.
  private async request<T>(host: string, path: string, notFoundLabel: string, noRetry = false): Promise<T> {
    const url = `https://${host}.api.riotgames.com${path}`;

    for (let attempt = 0; ; attempt++) {
      await this.limiter.acquire();
      const res = await this.httpGet(url, { "X-Riot-Token": this.options.apiKey });

      if (res.status === 200) return res.data as T;
      if (res.status === 404) throw new RiotNotFoundError(notFoundLabel);
      if (res.status === 401 || res.status === 403) throw new RiotAuthError(res.status);

      if (res.status === 429 && noRetry) throw new RiotRateLimitError();
      const retriable = res.status === 429 || res.status >= 500;
      if (!retriable || attempt >= this.maxRetries) {
        if (res.status === 429) throw new RiotRateLimitError();
        throw new Error(`Resposta inesperada da API da Riot (status ${res.status}) em ${path}.`);
      }

      // No 429 a Riot diz quantos segundos esperar no header Retry-After.
      const retryAfter = Number(res.headers["retry-after"]);
      const delayMs =
        res.status === 429 && retryAfter > 0 ? retryAfter * 1000 : 1000 * 2 ** attempt;
      if (delayMs > (this.options.maxRetryWaitMs ?? Infinity)) {
        if (res.status === 429) throw new RiotRateLimitError();
        throw new Error(`Resposta inesperada da API da Riot (status ${res.status}) em ${path}.`);
      }
      log.warn("API da Riot pediu para esperar, tentando de novo", {
        status: res.status,
        path,
        attempt: attempt + 1,
        delayMs,
      });
      await this.sleep(delayMs);
    }
  }

  getAccountByRiotId(platform: string, { gameName, tagLine }: RiotId) {
    const host = this.routing(platform).account;
    return this.request<RiotAccountDto>(
      host,
      `/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(gameName)}/${encodeURIComponent(tagLine)}`,
      `Jogador "${gameName}#${tagLine}"`
    );
  }

  getAccountByPuuid(platform: string, puuid: string, opts: { noRetry?: boolean } = {}) {
    const host = this.routing(platform).account;
    return this.request<RiotAccountDto>(
      host,
      `/riot/account/v1/accounts/by-puuid/${encodeURIComponent(puuid)}`,
      "Conta do jogador",
      opts.noRetry
    );
  }

  getChallengerLeague(platform: string, queue: string) {
    this.routing(platform);
    return this.request<RiotLeagueListDto>(
      platform,
      `/lol/league/v4/challengerleagues/by-queue/${encodeURIComponent(queue)}`,
      "Liga de Desafiante"
    );
  }

  getSummonerByPuuid(platform: string, puuid: string) {
    this.routing(platform);
    return this.request<RiotSummonerDto>(
      platform,
      `/lol/summoner/v4/summoners/by-puuid/${encodeURIComponent(puuid)}`,
      "Invocador"
    );
  }

  getLeagueEntriesByPuuid(platform: string, puuid: string) {
    this.routing(platform);
    return this.request<RiotLeagueEntryDto[]>(
      platform,
      `/lol/league/v4/entries/by-puuid/${encodeURIComponent(puuid)}`,
      "Elo do jogador"
    );
  }

  getTopMasteries(platform: string, puuid: string, count = 5) {
    this.routing(platform);
    return this.request<RiotChampionMasteryDto[]>(
      platform,
      `/lol/champion-mastery/v4/champion-masteries/by-puuid/${encodeURIComponent(puuid)}/top?count=${count}`,
      "Maestria do jogador"
    );
  }

  // Partida em andamento, ou null se o jogador nao esta jogando agora
  // (a Riot responde 404 nesse caso).
  async getActiveGame(
    platform: string,
    puuid: string,
    opts: { noRetry?: boolean } = {}
  ): Promise<RiotActiveGameDto | null> {
    this.routing(platform);
    try {
      return await this.request<RiotActiveGameDto>(
        platform,
        `/lol/spectator/v5/active-games/by-summoner/${encodeURIComponent(puuid)}`,
        "Partida ao vivo",
        opts.noRetry
      );
    } catch (err) {
      if (err instanceof RiotNotFoundError) return null;
      throw err;
    }
  }

  getMatchIds(platform: string, puuid: string, query: MatchIdsQuery = {}) {
    const host = this.routing(platform).match;
    const params = new URLSearchParams();
    params.set("start", String(query.start ?? 0));
    params.set("count", String(Math.min(Math.max(query.count ?? 20, 1), 100)));
    if (query.queue !== undefined) params.set("queue", String(query.queue));
    if (query.startTime !== undefined) params.set("startTime", String(query.startTime));
    return this.request<string[]>(
      host,
      `/lol/match/v5/matches/by-puuid/${encodeURIComponent(puuid)}/ids?${params}`,
      "Historico de partidas"
    );
  }

  getMatchTimeline(platform: string, matchId: string) {
    const host = this.routing(platform).match;
    return this.request<RiotTimelineDto>(
      host,
      `/lol/match/v5/matches/${encodeURIComponent(matchId)}/timeline`,
      `Linha do tempo da partida ${matchId}`
    );
  }

  getMatch(platform: string, matchId: string) {
    const host = this.routing(platform).match;
    return this.request<RiotMatchDto>(
      host,
      `/lol/match/v5/matches/${encodeURIComponent(matchId)}`,
      `Partida ${matchId}`
    );
  }
}

// Um cliente por processo, para o limitador de taxa valer para todas as
// chamadas (todas usam a mesma chave).
let sharedClient: RiotClient | null = null;
let sharedKey: string | undefined;

export function isRiotConfigured(): boolean {
  return Boolean(process.env.RIOT_API_KEY?.trim());
}

export function getRiotClient(): RiotClient {
  const apiKey = process.env.RIOT_API_KEY?.trim();
  if (!apiKey) throw new RiotConfigError();
  if (!sharedClient || sharedKey !== apiKey) {
    sharedClient = new RiotClient({
      apiKey,
      limits: parseRateLimits(process.env.RIOT_RATE_LIMIT),
      maxRetryWaitMs: process.env.VERCEL === "1" ? 8_000 : undefined,
    });
    sharedKey = apiKey;
  }
  return sharedClient;
}
