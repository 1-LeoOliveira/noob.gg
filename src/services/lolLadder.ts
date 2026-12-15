import { prisma } from "../db";
import {
  getRiotClient,
  isValidPlatform,
  RiotClient,
  RiotLeagueItemDto,
  RiotNotFoundError,
  RiotRateLimitError,
} from "../riot/riotClient";
import { log } from "../utils/logger";
import { InvalidPlatformError } from "./lolService";

// Ranking dos Desafiantes por servidor e fila.
//
// A Riot entrega a liga inteira numa chamada (League-V4), mas so com o puuid
// de cada jogador. O Riot ID custa uma chamada por jogador (Account-V1), entao:
// - a liga fica guardada por LADDER_TTL_MS e e buscada de novo quando alguem
//   abre o ranking depois disso;
// - os nomes ficam salvos (LolRiotName) e os que faltam sao resolvidos aos
//   poucos, a cada pedido, usando so metade da chave (LADDER_SHARE). O
//   site pede de novo enquanto houver nomes faltando (pendingNames).

export const LADDER_QUEUES = ["RANKED_SOLO_5x5", "RANKED_FLEX_SR"] as const;
export type LadderQueue = (typeof LADDER_QUEUES)[number];

export const LADDER_SIZE = 300;
const LADDER_TTL_MS = 10 * 60_000;
// Nome resolvido ha mais tempo que isso e conferido de novo (quando sobra vaga).
const NAME_TTL_MS = 30 * 24 * 60 * 60_000;
// Fatia da chave que o ranking pode usar para buscar nomes; o resto fica para
// quem esta pesquisando um jogador (com a chave de desenvolvimento, 50 das 100
// chamadas a cada 2 minutos).
const LADDER_SHARE = 0.5;
const NAMES_PER_BATCH = 10;
const MAX_NAMES_PER_CALL = 30;
// Tempo maximo gasto resolvendo nomes num pedido: a lista aparece rapido e os
// nomes seguintes chegam nos proximos pedidos.
const NAME_BUDGET_MS = 2_500;

export class InvalidQueueError extends Error {
  constructor(queue: string) {
    super(`Fila "${queue}" invalida. Use RANKED_SOLO_5x5 ou RANKED_FLEX_SR.`);
    this.name = "InvalidQueueError";
  }
}

export function isLadderQueue(queue: string): queue is LadderQueue {
  return (LADDER_QUEUES as readonly string[]).includes(queue);
}

interface StoredEntry {
  puuid: string;
  leaguePoints: number;
  wins: number;
  losses: number;
  hotStreak: boolean;
}

export interface LadderEntry extends StoredEntry {
  rank: number;
  gameName: string | null;
  tagLine: string | null;
  riotId: string | null;
  winRate: number;
}

export interface LadderResult {
  platform: string;
  queue: LadderQueue;
  fetchedAt: string;
  entries: LadderEntry[];
  // Quantos jogadores ainda estao sem nome; o site pede de novo depois de
  // retryInMs enquanto for maior que zero.
  pendingNames: number;
  retryInMs: number;
}

// Ordem do jogo: PDL e, no empate, quem tem mais vitorias.
export function rankEntries(items: RiotLeagueItemDto[]): StoredEntry[] {
  return items
    .filter((e) => e.puuid)
    .map((e) => ({
      puuid: e.puuid,
      leaguePoints: e.leaguePoints,
      wins: e.wins,
      losses: e.losses,
      hotStreak: Boolean(e.hotStreak),
    }))
    .sort((a, b) => b.leaguePoints - a.leaguePoints || b.wins - a.wins || a.losses - b.losses)
    .slice(0, LADDER_SIZE);
}

async function loadLadder(client: RiotClient, platform: string, queue: LadderQueue, now: number) {
  const id = `${platform}:${queue}`;
  const cached = await prisma.lolLadder.findUnique({ where: { id } });
  if (cached && now - cached.fetchedAt.getTime() < LADDER_TTL_MS) {
    return { entries: cached.entries as unknown as StoredEntry[], fetchedAt: cached.fetchedAt };
  }
  try {
    const league = await client.getChallengerLeague(platform, queue);
    const entries = rankEntries(league.entries ?? []);
    const fetchedAt = new Date(now);
    const data = { platform, queue, entries: entries as unknown as object, fetchedAt };
    await prisma.lolLadder.upsert({ where: { id }, create: { id, ...data }, update: data });
    return { entries, fetchedAt };
  } catch (err) {
    // Sem vaga na chave agora: mostra a lista antiga em vez de erro.
    if (cached && err instanceof RiotRateLimitError) {
      return { entries: cached.entries as unknown as StoredEntry[], fetchedAt: cached.fetchedAt };
    }
    throw err;
  }
}

// So os puuids do ranking (para a coleta de builds), sem buscar nomes.
export async function ladderPuuids(
  client: RiotClient,
  platform: string,
  queue: LadderQueue = "RANKED_SOLO_5x5",
  now = Date.now()
): Promise<string[]> {
  const { entries } = await loadLadder(client, platform, queue, now);
  return entries.map((e) => e.puuid);
}

type NameRow = { gameName: string; tagLine: string; updatedAt: Date };

// Nomes que ja apareceram em partidas salvas saem de graca do banco.
async function namesFromMatches(puuids: string[]) {
  if (puuids.length === 0) return [];
  const rows = await prisma.lolParticipant.findMany({
    where: { puuid: { in: puuids }, gameName: { not: null }, tagLine: { not: null } },
    select: { puuid: true, gameName: true, tagLine: true },
    orderBy: { match: { gameStartAt: "desc" } },
    distinct: ["puuid"],
  });
  return rows
    .filter((r) => r.gameName && r.tagLine)
    .map((r) => ({ puuid: r.puuid, gameName: r.gameName as string, tagLine: r.tagLine as string }));
}

export async function getLadder(
  rawPlatform: string,
  rawQueue: string,
  opts: { client?: RiotClient; now?: () => number } = {}
): Promise<LadderResult> {
  const platform = rawPlatform.trim().toLowerCase();
  if (!isValidPlatform(platform)) throw new InvalidPlatformError(rawPlatform);
  if (!isLadderQueue(rawQueue)) throw new InvalidQueueError(rawQueue);
  const queue = rawQueue;
  const now = opts.now ?? Date.now;
  const client = opts.client ?? getRiotClient();
  const began = now();

  const { entries, fetchedAt } = await loadLadder(client, platform, queue, began);
  const puuids = entries.map((e) => e.puuid);

  const names = new Map<string, NameRow>();
  const saved = await prisma.lolRiotName.findMany({ where: { puuid: { in: puuids } } });
  saved.forEach((r) => names.set(r.puuid, r));

  let missing = puuids.filter((p) => !names.has(p));
  if (missing.length > 0) {
    const found = await namesFromMatches(missing);
    if (found.length > 0) {
      await prisma.lolRiotName.createMany({ data: found, skipDuplicates: true });
      found.forEach((r) => names.set(r.puuid, { ...r, updatedAt: new Date(began) }));
      missing = missing.filter((p) => !names.has(p));
    }
  }

  // Primeiro quem esta sem nome, na ordem do ranking; depois nomes antigos.
  const stale = puuids.filter((p) => {
    const n = names.get(p);
    return n && began - n.updatedAt.getTime() > NAME_TTL_MS;
  });
  const queueToResolve = [...missing, ...stale].slice(0, MAX_NAMES_PER_CALL);
  const notFound = new Set<string>();
  let retryInMs = 0;

  // O prazo conta a partir daqui: buscar a liga na Riot ja leva alguns segundos.
  const namesFrom = now();
  let i = 0;
  while (i < queueToResolve.length && now() - namesFrom < NAME_BUDGET_MS) {
    const { free, waitMs } = client.limiterCapacity(LADDER_SHARE);
    const room = Math.min(free, NAMES_PER_BATCH);
    if (room < 1) {
      retryInMs = Math.max(waitMs, 3_000);
      break;
    }
    const batch = queueToResolve.slice(i, i + room);
    i += batch.length;
    const results = await Promise.allSettled(batch.map((p) => client.getAccountByPuuid(platform, p, { noRetry: true })));
    let limited = false;
    const resolved: { puuid: string; gameName: string; tagLine: string }[] = [];
    for (let k = 0; k < results.length; k++) {
      const r = results[k];
      if (r.status === "fulfilled") {
        const { gameName, tagLine } = r.value;
        if (gameName && tagLine) resolved.push({ puuid: batch[k], gameName, tagLine });
      } else if (r.reason instanceof RiotNotFoundError) {
        notFound.add(batch[k]);
      } else if (r.reason instanceof RiotRateLimitError) {
        limited = true;
      } else {
        log.warn("Falha ao buscar o nome de um jogador do ranking", {
          platform,
          error: r.reason instanceof Error ? r.reason.message : String(r.reason),
        });
      }
    }
    // Grava o lote de uma vez: novos num insert so, antigos atualizados juntos.
    const fresh = resolved.filter((r) => !names.has(r.puuid));
    const renamed = resolved.filter((r) => names.has(r.puuid));
    await Promise.all([
      fresh.length > 0 ? prisma.lolRiotName.createMany({ data: fresh, skipDuplicates: true }) : null,
      ...renamed.map((r) =>
        prisma.lolRiotName.update({
          where: { puuid: r.puuid },
          data: { gameName: r.gameName, tagLine: r.tagLine },
        })
      ),
    ]);
    const at = new Date(now());
    resolved.forEach((r) => names.set(r.puuid, { gameName: r.gameName, tagLine: r.tagLine, updatedAt: at }));
    if (limited) {
      retryInMs = 10_000;
      break;
    }
  }

  const pendingNames = puuids.filter((p) => !names.has(p) && !notFound.has(p)).length;
  if (pendingNames > 0 && retryInMs === 0) retryInMs = 2_000;

  return {
    platform,
    queue,
    fetchedAt: fetchedAt.toISOString(),
    entries: entries.map((e, idx) => {
      const n = names.get(e.puuid);
      const games = e.wins + e.losses;
      return {
        ...e,
        rank: idx + 1,
        gameName: n?.gameName ?? null,
        tagLine: n?.tagLine ?? null,
        riotId: n ? `${n.gameName}#${n.tagLine}` : null,
        winRate: games > 0 ? e.wins / games : 0,
      };
    }),
    pendingNames,
    retryInMs: pendingNames > 0 ? retryInMs : 0,
  };
}
