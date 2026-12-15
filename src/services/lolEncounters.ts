import { prisma } from "../db";

// "Ja joguei com esse cara?": cruza as partidas salvas no banco de um jogador
// com os outros participantes, separando quem estava no mesmo time de quem
// estava contra. So enxerga partidas que ja estao no banco (as carregadas na
// tela e as baixadas pela analise de historico).

export interface EncounterRow {
  puuid: string;
  matchId: string;
  gameStartAt: Date;
  queueId: number;
  isRemake: boolean;
  sameTeam: boolean;
  win: boolean; // resultado do jogador pesquisado
  championId: number; // campeao do outro jogador
  championName: string;
}

export interface Encounter {
  matchId: string;
  gameStartAt: string;
  queueId: number;
  isRemake: boolean;
  sameTeam: boolean;
  win: boolean;
  championId: number;
  championName: string;
}

export function groupEncounters(rows: EncounterRow[]): Record<string, Encounter[]> {
  const out: Record<string, Encounter[]> = {};
  for (const r of rows) {
    (out[r.puuid] ??= []).push({
      matchId: r.matchId,
      gameStartAt: r.gameStartAt.toISOString(),
      queueId: r.queueId,
      isRemake: r.isRemake,
      sameTeam: r.sameTeam,
      win: r.win,
      championId: r.championId,
      championName: r.championName,
    });
  }
  for (const list of Object.values(out)) {
    list.sort((a, b) => b.gameStartAt.localeCompare(a.gameStartAt));
  }
  return out;
}

export interface FrequentRow {
  puuid: string;
  riotId: string | null;
  together: bigint | number;
  togetherWins: bigint | number;
  against: bigint | number;
  againstWins: bigint | number;
  matchIds: string[];
}

export function mapFrequent(rows: FrequentRow[]) {
  return rows.map((r) => ({
    puuid: r.puuid,
    riotId: r.riotId,
    together: { games: Number(r.together), wins: Number(r.togetherWins) },
    against: { games: Number(r.against), wins: Number(r.againstWins) },
    matchIds: r.matchIds ?? [],
  }));
}

const PUUID_PATTERN = /^[A-Za-z0-9_-]{20,100}$/;

export function isValidPuuid(puuid: unknown): puuid is string {
  return typeof puuid === "string" && PUUID_PATTERN.test(puuid);
}

export async function getEncounters(puuid: string, others: string[]) {
  const wanted = [...new Set(others.filter((p) => isValidPuuid(p) && p !== puuid))].slice(0, 500);

  const [rows, frequent, stored] = await Promise.all([
    wanted.length === 0
      ? Promise.resolve([] as EncounterRow[])
      : prisma.$queryRaw<EncounterRow[]>`
          SELECT o.puuid,
                 o."matchId",
                 m."gameStartAt",
                 m."queueId",
                 m."isRemake",
                 (o."teamId" = me."teamId") AS "sameTeam",
                 me.win,
                 o."championId",
                 o."championName"
            FROM "LolParticipant" me
            JOIN "LolParticipant" o ON o."matchId" = me."matchId" AND o.puuid <> me.puuid
            JOIN "LolMatch" m ON m.id = me."matchId"
           WHERE me.puuid = ${puuid}
             AND o.puuid = ANY(${wanted})`,
    // Quem mais apareceu nas partidas salvas (remakes nao contam).
    prisma.$queryRaw<FrequentRow[]>`
      SELECT o.puuid,
             (array_agg(o."gameName" || '#' || o."tagLine" ORDER BY m."gameStartAt" DESC))[1] AS "riotId",
             COUNT(*) FILTER (WHERE o."teamId" = me."teamId") AS together,
             COUNT(*) FILTER (WHERE o."teamId" = me."teamId" AND me.win) AS "togetherWins",
             COUNT(*) FILTER (WHERE o."teamId" <> me."teamId") AS against,
             COUNT(*) FILTER (WHERE o."teamId" <> me."teamId" AND me.win) AS "againstWins",
             array_agg(o."matchId" ORDER BY m."gameStartAt" DESC) AS "matchIds"
        FROM "LolParticipant" me
        JOIN "LolParticipant" o ON o."matchId" = me."matchId" AND o.puuid <> me.puuid
        JOIN "LolMatch" m ON m.id = me."matchId"
       WHERE me.puuid = ${puuid}
         AND NOT m."isRemake"
       GROUP BY o.puuid
      HAVING COUNT(*) >= 2
       ORDER BY COUNT(*) DESC, COUNT(*) FILTER (WHERE o."teamId" = me."teamId") DESC
       LIMIT 10`,
    prisma.lolParticipant.count({ where: { puuid } }),
  ]);

  return {
    storedMatches: stored,
    encounters: groupEncounters(rows),
    frequent: mapFrequent(frequent),
  };
}
