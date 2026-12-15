import { prisma } from "../db";
import { RiotClient } from "../riot/riotClient";
import { log } from "../utils/logger";
import { ladderPuuids } from "./lolLadder";
import { storeMissingMatches } from "./lolService";

// Coleta de builds: baixa as partidas ranqueadas Solo/Duo recentes dos
// Desafiantes de cada servidor. Roda fora do site (GitHub Actions ou o PC),
// porque leva bem mais que o tempo de uma funcao da Vercel.
//
// Cada jogador tem um cursor (LolCollectCursor) com a hora da ultima
// verificacao: a proxima pede so as partidas depois dela. Quem nunca foi
// verificado vem primeiro, depois quem esta ha mais tempo sem verificar.

export const BUILD_PLATFORMS = ["br1", "kr", "euw1", "na1"] as const;
export const BUILD_QUEUE = 420;

// Primeira verificacao de um jogador: partidas dos ultimos 3 dias.
const FIRST_LOOKBACK_MS = 3 * 24 * 60 * 60_000;
// Margem na volta: pega partidas que terminaram durante a ultima verificacao.
const OVERLAP_MS = 30 * 60_000;
// Ninguem e verificado de novo antes disso.
export const RECHECK_AFTER_MS = 60 * 60_000;
const IDS_PER_PLAYER = 20;
// Partidas coletadas mais antigas que isso sao apagadas: cada partida ocupa
// perto de 15 KB com os 10 jogadores, e o banco gratis do Neon tem 0,5 GB.
// As das pesquisas do site ficam.
export const KEEP_COLLECTED_MS = 7 * 24 * 60 * 60_000;

export interface CollectResult {
  platform: string;
  checked: number; // jogadores verificados
  newMatches: number;
  waiting: number; // jogadores que ainda precisam de verificacao
}

export async function collectPlatform(
  client: RiotClient,
  platform: string,
  opts: { deadline: number; now?: () => number }
): Promise<CollectResult> {
  const now = opts.now ?? Date.now;
  const puuids = await ladderPuuids(client, platform, "RANKED_SOLO_5x5", now());
  const cursors = await prisma.lolCollectCursor.findMany({ where: { puuid: { in: puuids } } });
  const checkedAt = new Map(cursors.map((c) => [c.puuid, c.checkedAt.getTime()]));

  const rank = new Map(puuids.map((p, i) => [p, i]));
  const due = puuids
    .filter((p) => !checkedAt.has(p) || now() - (checkedAt.get(p) as number) >= RECHECK_AFTER_MS)
    .sort((a, b) => {
      const ca = checkedAt.get(a) ?? -Infinity;
      const cb = checkedAt.get(b) ?? -Infinity;
      return ca - cb || (rank.get(a) as number) - (rank.get(b) as number);
    });

  const result: CollectResult = { platform, checked: 0, newMatches: 0, waiting: due.length };
  for (const puuid of due) {
    if (now() >= opts.deadline) break;
    const started = now();
    const last = checkedAt.get(puuid);
    const from = last !== undefined ? last - OVERLAP_MS : started - FIRST_LOOKBACK_MS;
    const ids = await client.getMatchIds(platform, puuid, {
      queue: BUILD_QUEUE,
      startTime: Math.floor(from / 1000),
      count: IDS_PER_PLAYER,
    });
    result.newMatches += await storeMissingMatches(client, platform, ids, { collected: true });
    await prisma.lolCollectCursor.upsert({
      where: { puuid },
      create: { puuid, platform, checkedAt: new Date(started) },
      update: { platform, checkedAt: new Date(started) },
    });
    result.checked++;
    result.waiting--;
  }
  return result;
}

// Apaga as partidas coletadas antigas (os 10 jogadores vao junto, em cascata).
export async function pruneCollected(now = Date.now()) {
  const { count } = await prisma.lolMatch.deleteMany({
    where: { collected: true, gameStartAt: { lt: new Date(now - KEEP_COLLECTED_MS) } },
  });
  if (count > 0) log.info("Partidas coletadas antigas apagadas", { count });
  return count;
}

// Reveza entre os servidores em fatias de tempo, para todos andarem juntos,
// ate acabar o tempo ou nao sobrar ninguem para verificar.
export async function collectAll(
  client: RiotClient,
  platforms: readonly string[],
  opts: { deadline: number; sliceMs?: number; now?: () => number }
) {
  const now = opts.now ?? Date.now;
  const slice = opts.sliceMs ?? 3 * 60_000;
  const totals = new Map<string, CollectResult>();
  let pending = new Set(platforms);

  while (pending.size > 0 && now() < opts.deadline) {
    for (const platform of [...pending]) {
      if (now() >= opts.deadline) break;
      const r = await collectPlatform(client, platform, {
        deadline: Math.min(opts.deadline, now() + slice),
        now,
      });
      const t = totals.get(platform) ?? { platform, checked: 0, newMatches: 0, waiting: 0 };
      t.checked += r.checked;
      t.newMatches += r.newMatches;
      t.waiting = r.waiting;
      totals.set(platform, t);
      log.info("Coleta de builds", { ...r });
      if (r.waiting === 0) pending.delete(platform);
    }
    pending = new Set([...pending]);
  }
  return [...totals.values()];
}
