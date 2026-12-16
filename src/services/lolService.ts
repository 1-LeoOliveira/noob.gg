import fs from "fs";
import path from "path";
import dotenv from "dotenv";
import type { LolAccount, LolMatch, LolParticipant } from "@prisma/client";
import { prisma } from "../db";
import {
  getRiotClient,
  isRiotConfigured,
  isValidPlatform,
  parseRiotId,
  RiotActiveGameDto,
  RiotAuthError,
  RiotClient,
  RiotLeagueEntryDto,
  RiotNotFoundError,
  RiotRateLimitError,
  riotIdKey,
} from "../riot/riotClient";
import { MappedMatch, mapMatch, queueName, summarizeMatches } from "../riot/matchMapper";
import { log } from "../utils/logger";
import { isCloudDeployment } from "../utils/runtime";

export class InvalidRiotIdError extends Error {
  constructor(raw: string) {
    super(
      `Riot ID "${raw}" invalido. Use o formato nome#tag (ex.: "zero respect#0000") ou nome-tag.`
    );
    this.name = "InvalidRiotIdError";
  }
}

export class InvalidPlatformError extends Error {
  constructor(platform: string) {
    super(`Servidor "${platform}" invalido. Exemplos: br1, na1, euw1, kr.`);
    this.name = "InvalidPlatformError";
  }
}

// Quantas partidas buscar por coleta. Na primeira coleta de uma conta, sao as
// N mais recentes; depois so entram as que ainda nao estao no banco (igual ao
// botao "Atualizar" do op.gg).
function matchesPerSync() {
  const n = Number(process.env.RIOT_MATCHES_PER_SYNC);
  return Number.isInteger(n) && n > 0 ? Math.min(n, 100) : 20;
}

function parseOrThrow(raw: string) {
  const riotId = parseRiotId(raw);
  if (!riotId) throw new InvalidRiotIdError(raw);
  return riotId;
}

// A chave de desenvolvimento da Riot expira a cada 24h. Relendo o .env a cada
// ciclo, basta colar a chave nova no arquivo, sem reiniciar o worker.
export function reloadRiotKeyFromEnvFile() {
  try {
    const parsed = dotenv.parse(fs.readFileSync(path.resolve(process.cwd(), ".env")));
    if (parsed.RIOT_API_KEY !== undefined) {
      process.env.RIOT_API_KEY = parsed.RIOT_API_KEY;
    }
  } catch {
    // Sem arquivo .env: vale o que estiver nas variaveis de ambiente.
  }
}

// ------------------------------------------------------------- Formatacao

function pickRank(entry: RiotLeagueEntryDto) {
  return {
    queueType: entry.queueType,
    tier: entry.tier,
    rank: entry.rank,
    leaguePoints: entry.leaguePoints,
    wins: entry.wins,
    losses: entry.losses,
  };
}

function toAccountView(a: LolAccount) {
  return {
    riotId: `${a.gameName}#${a.tagLine}`,
    // Formato usado nas URLs desta API (igual ao op.gg): "nome-tag".
    slug: `${a.gameName}-${a.tagLine}`,
    gameName: a.gameName,
    tagLine: a.tagLine,
    platform: a.platform,
    summonerLevel: a.summonerLevel,
    profileIconId: a.profileIconId,
    ranks: a.ranks ?? [],
    lastSyncedAt: a.lastSyncedAt,
    refreshRequested: a.refreshRequested,
    consecutiveFailures: a.consecutiveFailures,
    lastError: a.lastError,
    lastErrorAt: a.lastErrorAt,
    createdAt: a.createdAt,
  };
}

const POSITION_ORDER = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"];

function positionIndex(position: string | null) {
  const i = position ? POSITION_ORDER.indexOf(position) : -1;
  return i === -1 ? POSITION_ORDER.length : i;
}

function toParticipantView(p: LolParticipant, durationSeconds: number) {
  const minutes = durationSeconds / 60;
  return {
    puuid: p.puuid,
    riotId: p.gameName && p.tagLine ? `${p.gameName}#${p.tagLine}` : null,
    teamId: p.teamId,
    position: p.position,
    championId: p.championId,
    championName: p.championName,
    champLevel: p.champLevel,
    win: p.win,
    kills: p.kills,
    deaths: p.deaths,
    assists: p.assists,
    kda: (p.kills + p.assists) / Math.max(p.deaths, 1),
    cs: p.cs,
    csPerMinute: minutes > 0 ? p.cs / minutes : 0,
    gold: p.gold,
    damageToChampions: p.damageToChampions,
    visionScore: p.visionScore,
    items: p.items,
    summonerSpells: p.summonerSpells,
    keystoneId: p.keystoneId,
    primaryStyleId: p.primaryStyleId,
    secondaryStyleId: p.secondaryStyleId,
    largestMultiKill: p.largestMultiKill,
  };
}

type ParticipantWithMatch = LolParticipant & {
  match: LolMatch & { participants: LolParticipant[] };
};

// Monta a lista de partidas (do ponto de vista de um jogador) com os dois
// times e o resumo, a partir das linhas de LolParticipant desse jogador.
function buildMatchList(rows: ParticipantWithMatch[]) {
  const matches = rows.map((row) => {
    const { match } = row;
    const teams = [100, 200].map((teamId) => {
      const players = match.participants
        .filter((p) => p.teamId === teamId)
        .sort((a, b) => positionIndex(a.position) - positionIndex(b.position));
      return {
        teamId,
        win: players[0]?.win ?? false,
        participants: players.map((p) => toParticipantView(p, match.durationSeconds)),
      };
    });
    return {
      id: match.id,
      queueId: match.queueId,
      queueName: queueName(match.queueId, match.gameMode),
      gameMode: match.gameMode,
      gameVersion: match.gameVersion,
      gameStartAt: match.gameStartAt,
      durationSeconds: match.durationSeconds,
      isRemake: match.isRemake,
      win: row.win,
      player: toParticipantView(row, match.durationSeconds),
      teams,
    };
  });

  const summary = summarizeMatches(
    rows.map((r) => ({
      win: r.win,
      kills: r.kills,
      deaths: r.deaths,
      assists: r.assists,
      championName: r.championName,
      isRemake: r.match.isRemake,
    }))
  );

  return { summary, matches };
}

// --------------------------------------------------------------- Coleta

// A Riot criptografa o PUUID de um jeito para cada chave. Depois de trocar a
// chave, as partidas salvas ainda tem os PUUIDs antigos: o jogador pesquisado
// nao aparece nelas. Com `puuid`, uma partida salva sem esse jogador conta
// como desatualizada e e baixada de novo, com os jogadores regravados.
export async function storeMissingMatches(
  client: RiotClient,
  platform: string,
  ids: string[],
  opts: { collected?: boolean; puuid?: string } = {}
) {
  if (ids.length === 0) return 0;
  const { missing, stale } = await findMissingMatches(ids, opts.puuid);
  if (missing.length === 0) return 0;

  // Pede todas ao mesmo tempo; o limitador do cliente segura o ritmo dentro
  // dos limites da chave.
  const fetched = await Promise.all(
    missing.map(async (matchId) => {
      try {
        return mapMatch(await client.getMatch(platform, matchId));
      } catch (err) {
        if (err instanceof RiotNotFoundError) {
          log.warn("Partida listada pela Riot mas sem detalhes, ignorando", { matchId });
          return null;
        }
        throw err;
      }
    })
  );
  const matches = fetched.filter((m): m is MappedMatch => m !== null);
  if (matches.length === 0) return 0;

  // Grava tudo em duas consultas, numa transacao: a partida so entra junto
  // com os 10 jogadores. skipDuplicates cobre outra busca ou conta
  // acompanhada que tenha salvo a mesma partida no meio do caminho.
  // Uma partida desatualizada troca os jogadores inteiros na mesma transacao.
  const restored = matches.filter((m) => stale.has(m.id)).map((m) => m.id);
  const results = await prisma.$transaction([
    ...(restored.length > 0 ? [prisma.lolParticipant.deleteMany({ where: { matchId: { in: restored } } })] : []),
    prisma.lolMatch.createMany({
      data: matches.map(({ participants: _participants, ...match }) => ({
        ...match,
        collected: opts.collected ?? false,
      })),
      skipDuplicates: true,
    }),
    prisma.lolParticipant.createMany({
      data: matches.flatMap((m) => m.participants.map((p) => ({ ...p, matchId: m.id }))),
      skipDuplicates: true,
    }),
  ]);
  return results[results.length - 2].count;
}

// Quais partidas da lista faltam no banco. Com `puuid`, tambem as salvas em
// que esse jogador nao aparece (PUUID de outra chave): essas vem em `stale`.
export async function findMissingMatches(ids: string[], puuid?: string) {
  if (ids.length === 0) return { missing: [] as string[], stale: new Set<string>() };
  const existing = puuid
    ? await prisma.lolMatch.findMany({
        where: { id: { in: ids } },
        select: { id: true, participants: { where: { puuid }, select: { id: true } } },
      })
    : await prisma.lolMatch.findMany({ where: { id: { in: ids } }, select: { id: true } });
  const known = new Set<string>();
  const stale = new Set<string>();
  for (const m of existing as { id: string; participants?: unknown[] }[]) {
    if (puuid && m.participants && m.participants.length === 0) stale.add(m.id);
    else known.add(m.id);
  }
  return { missing: ids.filter((id) => !known.has(id)), stale };
}

// Busca na Riot o que mudou desde a ultima coleta e salva no banco. So o
// worker local (ou uma acao direta do usuario rodando local) chama isso.
export async function syncLolAccount(account: LolAccount, client: RiotClient = getRiotClient()) {
  const { platform } = account;
  try {
    let { puuid, gameName, tagLine } = account;
    if (!puuid) {
      const riotAccount = await client.getAccountByRiotId(platform, { gameName, tagLine });
      puuid = riotAccount.puuid;
      // A Riot devolve o nome com as maiusculas certas.
      gameName = riotAccount.gameName;
      tagLine = riotAccount.tagLine;
    }

    const summoner = await client.getSummonerByPuuid(platform, puuid);
    const leagues = await client.getLeagueEntriesByPuuid(platform, puuid);
    const ids = await client.getMatchIds(platform, puuid, { count: matchesPerSync() });

    const newMatches = await storeMissingMatches(client, platform, ids, { puuid });

    const updated = await prisma.lolAccount.update({
      where: { id: account.id },
      data: {
        puuid,
        gameName,
        tagLine,
        summonerLevel: summoner.summonerLevel,
        profileIconId: summoner.profileIconId,
        ranks: leagues.map(pickRank),
        consecutiveFailures: 0,
        lastError: null,
        lastErrorAt: null,
        refreshRequested: false,
        lastSyncedAt: new Date(),
      },
    });

    return { account: updated, newMatches };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await prisma.lolAccount.update({
      where: { id: account.id },
      data: {
        consecutiveFailures: { increment: 1 },
        lastError: message,
        lastErrorAt: new Date(),
      },
    });
    log.error("Falha ao coletar conta do LoL", {
      riotId: `${account.gameName}#${account.tagLine}`,
      error: message,
    });
    throw err;
  }
}

// ------------------------------------------------------------- Operacoes

export async function addLolAccount(userId: string, rawRiotId: string, platform = "br1") {
  const riotId = parseOrThrow(rawRiotId);
  const plat = platform.trim().toLowerCase();
  if (!isValidPlatform(plat)) throw new InvalidPlatformError(platform);

  const key = riotIdKey(riotId);
  const existing = await prisma.lolAccount.findUnique({
    where: { userId_riotIdKey: { userId, riotIdKey: key } },
  });
  if (existing) {
    if (!existing.isActive) {
      const reactivated = await prisma.lolAccount.update({
        where: { id: existing.id },
        data: { isActive: true, refreshRequested: true },
      });
      return toAccountView(reactivated);
    }
    return toAccountView(existing);
  }

  if (isCloudDeployment()) {
    const created = await prisma.lolAccount.create({
      data: {
        userId,
        riotIdKey: key,
        gameName: riotId.gameName,
        tagLine: riotId.tagLine,
        platform: plat,
        refreshRequested: true,
      },
    });
    return toAccountView(created);
  }

  // Local: confirma que o jogador existe antes de cadastrar.
  const client = getRiotClient();
  const riotAccount = await client.getAccountByRiotId(plat, riotId);
  const created = await prisma.lolAccount.create({
    data: {
      userId,
      riotIdKey: key,
      gameName: riotAccount.gameName,
      tagLine: riotAccount.tagLine,
      platform: plat,
      puuid: riotAccount.puuid,
    },
  });

  try {
    const { account } = await syncLolAccount(created, client);
    return toAccountView(account);
  } catch {
    // A conta foi cadastrada; o erro ficou salvo nela (lastError) e o
    // proximo ciclo do worker tenta de novo.
    const withError = await prisma.lolAccount.findUniqueOrThrow({ where: { id: created.id } });
    return toAccountView(withError);
  }
}

async function findActiveAccount(userId: string, rawRiotId: string) {
  const riotId = parseOrThrow(rawRiotId);
  const account = await prisma.lolAccount.findUnique({
    where: { userId_riotIdKey: { userId, riotIdKey: riotIdKey(riotId) } },
  });
  return account && account.isActive ? account : null;
}

export async function listLolAccounts(userId: string) {
  const accounts = await prisma.lolAccount.findMany({
    where: { userId, isActive: true },
    orderBy: { createdAt: "asc" },
  });
  return accounts.map(toAccountView);
}

export interface MatchListQuery {
  start: number;
  count: number;
  queue?: number;
}

export async function getLolMatches(userId: string, rawRiotId: string, query: MatchListQuery) {
  const account = await findActiveAccount(userId, rawRiotId);
  if (!account) return null;

  if (!account.puuid) {
    // Cadastrada pela nuvem e ainda nao coletada pelo worker local.
    return { account: toAccountView(account), summary: summarizeMatches([]), matches: [] };
  }

  const rows = await prisma.lolParticipant.findMany({
    where: {
      puuid: account.puuid,
      ...(query.queue !== undefined ? { match: { queueId: query.queue } } : {}),
    },
    include: { match: { include: { participants: true } } },
    orderBy: { match: { gameStartAt: "desc" } },
    skip: query.start,
    take: query.count,
  });

  return { account: toAccountView(account), ...buildMatchList(rows) };
}

// Botao "atualizar agora". Na nuvem so marca o pedido; local coleta na hora.
export async function requestLolRefresh(userId: string, rawRiotId: string) {
  const account = await findActiveAccount(userId, rawRiotId);
  if (!account) return null;

  if (isCloudDeployment()) {
    await prisma.lolAccount.update({ where: { id: account.id }, data: { refreshRequested: true } });
    return { requested: true, newMatches: 0 };
  }

  const { newMatches } = await syncLolAccount(account);
  return { requested: false, newMatches };
}

export async function removeLolAccount(userId: string, rawRiotId: string) {
  const account = await findActiveAccount(userId, rawRiotId);
  if (!account) return false;
  await prisma.lolAccount.update({ where: { id: account.id }, data: { isActive: false } });
  return true;
}

// So o worker local chama isso: percorre as contas ativas de todos os usuarios.
export async function refreshAllLolAccounts() {
  if (isCloudDeployment()) {
    log.warn("refreshAllLolAccounts chamado na nuvem - ignorado (so o worker local coleta).");
    return [];
  }

  reloadRiotKeyFromEnvFile();
  if (!isRiotConfigured()) {
    log.info("RIOT_API_KEY nao configurada - pulando coleta do LoL.");
    return [];
  }

  const accounts = await prisma.lolAccount.findMany({ where: { isActive: true } });
  const results: { riotId: string; ok: boolean; newMatches?: number; error?: string }[] = [];

  for (const account of accounts) {
    const riotId = `${account.gameName}#${account.tagLine}`;
    try {
      const { newMatches } = await syncLolAccount(account);
      results.push({ riotId, ok: true, newMatches });
    } catch (err) {
      results.push({ riotId, ok: false, error: err instanceof Error ? err.message : String(err) });
      // Chave expirada ou limite estourado: as proximas contas falhariam do
      // mesmo jeito, entao para aqui e tenta tudo de novo no proximo ciclo.
      if (err instanceof RiotAuthError || err instanceof RiotRateLimitError) break;
    }
  }

  return results;
}

// ---------------------------------------------------------------- Busca

export interface SearchQuery {
  start: number;
  count: number;
  queue?: number;
}

// Pesquisa qualquer jogador pelo Riot ID, como o op.gg: consulta a Riot na
// hora, guarda no banco as partidas que faltam e devolve tudo pronto para a
// tela. Uma busca repetida gasta so 4 requisicoes (conta, nivel, elo e lista
// de partidas), porque as partidas ja vem do banco.
export const MAX_HISTORY = 30;

export async function searchPlayer(rawRiotId: string, platform: string, query: SearchQuery) {
  const riotId = parseOrThrow(rawRiotId);
  const plat = platform.trim().toLowerCase();
  if (!isValidPlatform(plat)) throw new InvalidPlatformError(platform);

  // O historico mostra so as ultimas MAX_HISTORY partidas: menos chamadas a
  // Riot por pesquisa.
  const count = Math.max(0, Math.min(query.count, MAX_HISTORY - query.start));
  const client = getRiotClient();
  const account = await client.getAccountByRiotId(plat, riotId);
  const [summoner, leagues, masteries, ids] = await Promise.all([
    client.getSummonerByPuuid(plat, account.puuid),
    client.getLeagueEntriesByPuuid(plat, account.puuid),
    // A maestria e enfeite (fundo do perfil): se falhar, a pesquisa segue.
    client.getTopMasteries(plat, account.puuid, 5).catch((err) => {
      log.warn("Nao foi possivel buscar a maestria", { error: (err as Error).message });
      return [];
    }),
    count > 0
      ? client.getMatchIds(plat, account.puuid, { start: query.start, count, queue: query.queue })
      : Promise.resolve([] as string[]),
  ]);

  await storeMissingMatches(client, plat, ids, { puuid: account.puuid });

  const rows = await prisma.lolParticipant.findMany({
    where: { puuid: account.puuid, matchId: { in: ids } },
    include: { match: { include: { participants: true } } },
    orderBy: { match: { gameStartAt: "desc" } },
  });

  return {
    player: {
      riotId: `${account.gameName}#${account.tagLine}`,
      gameName: account.gameName,
      tagLine: account.tagLine,
      platform: plat,
      puuid: account.puuid,
      summonerLevel: summoner.summonerLevel,
      profileIconId: summoner.profileIconId,
      ranks: leagues.map(pickRank),
      masteries: masteries.map((m) => ({
        championId: m.championId,
        level: m.championLevel,
        points: m.championPoints,
        lastPlayedAt: new Date(m.lastPlayTime).toISOString(),
      })),
    },
    ...buildMatchList(rows),
    // A Riot devolveu a pagina cheia e ainda cabe outra: provavelmente ha mais.
    hasMore: count > 0 && ids.length === count && query.start + count < MAX_HISTORY,
  };
}

// -------------------------------------------------- Partidas por id

const MATCH_ID_PATTERN = /^[A-Z0-9]{2,6}_\d{5,15}$/;

export function isValidMatchId(id: unknown): id is string {
  return typeof id === "string" && MATCH_ID_PATTERN.test(id);
}

// Partidas ja salvas no banco, do ponto de vista de um jogador (ex.: as
// partidas em que ele encontrou outra pessoa). Nao consulta a Riot.
export async function getStoredMatches(puuid: string, ids: string[]) {
  const wanted = [...new Set(ids.filter(isValidMatchId))].slice(0, 100);
  if (wanted.length === 0) return { matches: [] };

  const rows = await prisma.lolParticipant.findMany({
    where: { puuid, matchId: { in: wanted } },
    include: { match: { include: { participants: true } } },
    orderBy: { match: { gameStartAt: "desc" } },
  });
  return { matches: buildMatchList(rows).matches };
}

// -------------------------------------------------- Partida ao vivo

export function mapActiveGame(game: RiotActiveGameDto) {
  const participants = game.participants.map((p) => ({
    puuid: p.puuid,
    riotId: p.riotId ?? null,
    teamId: p.teamId,
    championId: p.championId,
    summonerSpells: [p.spell1Id, p.spell2Id],
    keystoneId: p.perks?.perkIds?.[0] ?? null,
    primaryStyleId: p.perks?.perkStyle ?? null,
    secondaryStyleId: p.perks?.perkSubStyle ?? null,
    bot: Boolean(p.bot),
  }));
  const queueId = game.gameQueueConfigId ?? 0;
  return {
    gameId: game.gameId,
    queueId,
    queueName: queueName(queueId, game.gameMode),
    // gameStartTime fica 0 na tela de carregamento.
    startedAt: game.gameStartTime > 0 ? new Date(game.gameStartTime).toISOString() : null,
    teams: [100, 200].map((teamId) => ({
      teamId,
      participants: participants.filter((p) => p.teamId === teamId),
      bans: (game.bannedChampions ?? [])
        .filter((b) => b.teamId === teamId && b.championId > 0)
        .sort((a, b) => a.pickTurn - b.pickTurn)
        .map((b) => b.championId),
    })),
  };
}

export async function getLiveGame(puuid: string, platform: string) {
  const plat = platform.trim().toLowerCase();
  if (!isValidPlatform(plat)) throw new InvalidPlatformError(platform);
  const game = await getRiotClient().getActiveGame(plat, puuid);
  return { game: game ? mapActiveGame(game) : null };
}
