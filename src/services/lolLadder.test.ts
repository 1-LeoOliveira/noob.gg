import { beforeEach, describe, expect, it } from "vitest";
import { vi } from "vitest";

// Banco falso em memoria: so o que o ranking usa.
const db = vi.hoisted(() => {
  const ladders = new Map<string, { id: string; entries: unknown; fetchedAt: Date }>();
  const names = new Map<string, { puuid: string; gameName: string; tagLine: string; updatedAt: Date }>();
  const participants: { puuid: string; gameName: string | null; tagLine: string | null }[] = [];
  type Live = { puuid: string; gameId: string | null; gameStartAt: Date | null; checkedAt: Date };
  const live = new Map<string, Live>();
  const prisma = {
    $transaction: async (ops: Promise<unknown>[]) => Promise.all(ops),
    lolLiveStatus: {
      findMany: async ({ where }: { where: { puuid: { in: string[] } } }) =>
        where.puuid.in.filter((p) => live.has(p)).map((p) => live.get(p)),
      deleteMany: async ({ where }: { where: { puuid: { in: string[] } } }) => {
        where.puuid.in.forEach((p) => live.delete(p));
        return { count: where.puuid.in.length };
      },
      createMany: async ({ data }: { data: Live[] }) => {
        data.forEach((d) => live.set(d.puuid, d));
        return { count: data.length };
      },
    },
    lolLadder: {
      findUnique: async ({ where }: { where: { id: string } }) => ladders.get(where.id) ?? null,
      upsert: async ({ where, create }: { where: { id: string }; create: { entries: unknown; fetchedAt: Date } }) => {
        const row = { id: where.id, entries: create.entries, fetchedAt: create.fetchedAt };
        ladders.set(where.id, row);
        return row;
      },
    },
    lolRiotName: {
      findMany: async ({ where }: { where: { puuid: { in: string[] } } }) =>
        where.puuid.in.filter((p) => names.has(p)).map((p) => names.get(p)),
      createMany: async ({ data }: { data: { puuid: string; gameName: string; tagLine: string }[] }) => {
        data.forEach((d) => !names.has(d.puuid) && names.set(d.puuid, { ...d, updatedAt: new Date() }));
        return { count: data.length };
      },
      update: async ({ where, data }: { where: { puuid: string }; data: { gameName: string; tagLine: string } }) => {
        const row = { puuid: where.puuid, ...data, updatedAt: new Date() };
        names.set(where.puuid, row);
        return row;
      },
    },
    lolParticipant: {
      findMany: async ({ where }: { where: { puuid: { in: string[] } } }) =>
        participants.filter((p) => where.puuid.in.includes(p.puuid) && p.gameName && p.tagLine),
    },
  };
  return { ladders, names, participants, live, prisma };
});

vi.mock("../db", () => ({ prisma: db.prisma }));

import { getLadder, getLadderLive, InvalidQueueError, LADDER_SIZE, rankEntries } from "./lolLadder";
import { InvalidPlatformError } from "./lolService";
import { RiotClient, RiotNotFoundError, RiotRateLimitError } from "../riot/riotClient";

function league(n: number) {
  // Lista fora de ordem, como a Riot manda.
  return Array.from({ length: n }, (_, i) => ({
    puuid: `p${i}`,
    leaguePoints: 1000 + ((i * 37) % n),
    wins: 100 + i,
    losses: 80,
    hotStreak: i % 2 === 0,
  }));
}

function fakeClient(
  opts: {
    size?: number;
    free?: number;
    missingAccounts?: string[];
    rateLimitLeague?: boolean;
    rateLimitAccounts?: boolean;
    // Partidas em andamento: cada uma com os puuids dos jogadores.
    games?: string[][];
    rateLimitLive?: boolean;
  } = {}
) {
  const calls = { league: 0, accounts: [] as string[], shares: [] as number[], live: [] as string[] };
  let free = opts.free ?? 100;
  const client = {
    limiterCapacity: (share: number) => {
      calls.shares.push(share);
      return { free, waitMs: free > 0 ? 0 : 4000 };
    },
    getChallengerLeague: async () => {
      calls.league++;
      if (opts.rateLimitLeague) throw new RiotRateLimitError();
      return { tier: "CHALLENGER", queue: "RANKED_SOLO_5x5", entries: league(opts.size ?? 20) };
    },
    getAccountByPuuid: async (_platform: string, puuid: string) => {
      calls.accounts.push(puuid);
      free--;
      if (opts.rateLimitAccounts) throw new RiotRateLimitError();
      if (opts.missingAccounts?.includes(puuid)) throw new RiotNotFoundError("Conta");
      return { puuid, gameName: `Nome ${puuid}`, tagLine: "BR1" };
    },
    getActiveGame: async (_platform: string, puuid: string) => {
      calls.live.push(puuid);
      free--;
      if (opts.rateLimitLive) throw new RiotRateLimitError();
      const idx = (opts.games ?? []).findIndex((g) => g.includes(puuid));
      if (idx < 0) return null;
      return {
        gameId: 1000 + idx,
        gameStartTime: 1_000_000,
        gameLength: 0,
        participants: [...opts.games![idx], "outsider"].map((p) => ({ puuid: p })),
      };
    },
  };
  return { client: client as unknown as RiotClient, calls };
}

beforeEach(() => {
  db.ladders.clear();
  db.names.clear();
  db.participants.length = 0;
  db.live.clear();
});

describe("rankEntries", () => {
  it("sorts by LP, then wins, and keeps the top 300", () => {
    const items = league(LADDER_SIZE + 50);
    const ranked = rankEntries(items);
    expect(ranked).toHaveLength(LADDER_SIZE);
    for (let i = 1; i < ranked.length; i++) {
      expect(ranked[i - 1].leaguePoints).toBeGreaterThanOrEqual(ranked[i].leaguePoints);
    }
    const tie = rankEntries([
      { puuid: "a", leaguePoints: 900, wins: 10, losses: 5 },
      { puuid: "b", leaguePoints: 900, wins: 20, losses: 5 },
    ]);
    expect(tie.map((e) => e.puuid)).toEqual(["b", "a"]);
  });
});

describe("getLadder", () => {
  it("rejects an unknown platform or queue", async () => {
    const { client } = fakeClient();
    await expect(getLadder("xx9", "RANKED_SOLO_5x5", { client })).rejects.toBeInstanceOf(InvalidPlatformError);
    await expect(getLadder("br1", "ARAM", { client })).rejects.toBeInstanceOf(InvalidQueueError);
  });

  it("returns ranked entries with names and win rate", async () => {
    const { client, calls } = fakeClient({ size: 12 });
    const result = await getLadder("BR1", "RANKED_SOLO_5x5", { client });

    expect(result.platform).toBe("br1");
    expect(result.entries).toHaveLength(12);
    expect(result.entries.map((e) => e.rank)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
    expect(result.entries[0].riotId).toMatch(/^Nome p\d+#BR1$/);
    const top = result.entries[0];
    expect(top.winRate).toBeCloseTo(top.wins / (top.wins + top.losses));
    expect(result.pendingNames).toBe(0);
    expect(result.retryInMs).toBe(0);
    expect(calls.accounts).toHaveLength(12);
  });

  it("reuses the cached league and saved names on the next call", async () => {
    const { client, calls } = fakeClient({ size: 8 });
    await getLadder("br1", "RANKED_SOLO_5x5", { client });
    await getLadder("br1", "RANKED_SOLO_5x5", { client });
    expect(calls.league).toBe(1);
    expect(calls.accounts).toHaveLength(8);
  });

  it("fetches the league again once the cache is old", async () => {
    let t = 1_000_000;
    const { client, calls } = fakeClient({ size: 3 });
    await getLadder("br1", "RANKED_SOLO_5x5", { client, now: () => t });
    t += 11 * 60_000;
    await getLadder("br1", "RANKED_SOLO_5x5", { client, now: () => t });
    expect(calls.league).toBe(2);
  });

  it("takes names from saved matches before calling the Riot API", async () => {
    db.participants.push({ puuid: "p0", gameName: "Salvo", tagLine: "0001" });
    const { client, calls } = fakeClient({ size: 3 });
    const result = await getLadder("br1", "RANKED_SOLO_5x5", { client });
    expect(result.entries.find((e) => e.puuid === "p0")?.riotId).toBe("Salvo#0001");
    expect(calls.accounts).not.toContain("p0");
  });

  it("uses only half of the key and reports names still pending", async () => {
    const { client, calls } = fakeClient({ size: 30, free: 10 });
    const result = await getLadder("br1", "RANKED_SOLO_5x5", { client });
    expect(calls.shares.every((s) => s === 0.5)).toBe(true);
    expect(calls.accounts).toHaveLength(10);
    expect(result.pendingNames).toBe(20);
    expect(result.retryInMs).toBeGreaterThan(0);
    // Os primeiros do ranking sao resolvidos primeiro.
    expect(result.entries.slice(0, 10).every((e) => e.riotId)).toBe(true);
  });

  it("checks names saved long ago again and keeps the new one", async () => {
    db.names.set("p0", { puuid: "p0", gameName: "Antigo", tagLine: "OLD", updatedAt: new Date(0) });
    const { client, calls } = fakeClient({ size: 2 });
    const result = await getLadder("br1", "RANKED_SOLO_5x5", { client });
    expect(calls.accounts).toContain("p0");
    expect(result.entries.find((e) => e.puuid === "p0")?.riotId).toBe("Nome p0#BR1");
  });

  it("stops on a rate limit and asks to try again later", async () => {
    const { client } = fakeClient({ size: 5, rateLimitAccounts: true });
    const result = await getLadder("br1", "RANKED_SOLO_5x5", { client });
    expect(result.pendingNames).toBe(5);
    expect(result.retryInMs).toBe(10_000);
  });

  it("does not wait forever for an account the Riot API does not know", async () => {
    const { client } = fakeClient({ size: 4, missingAccounts: ["p2"] });
    const result = await getLadder("br1", "RANKED_SOLO_5x5", { client });
    expect(result.entries.find((e) => e.puuid === "p2")?.riotId).toBeNull();
    expect(result.pendingNames).toBe(0);
  });

  it("serves the old league when the key is out of calls", async () => {
    let t = 1_000_000;
    const first = fakeClient({ size: 3 });
    await getLadder("br1", "RANKED_SOLO_5x5", { client: first.client, now: () => t });
    t += 20 * 60_000;
    const limited = fakeClient({ size: 3, rateLimitLeague: true });
    const result = await getLadder("br1", "RANKED_SOLO_5x5", { client: limited.client, now: () => t });
    expect(result.entries).toHaveLength(3);
    await expect(
      getLadder("br1", "RANKED_FLEX_SR", { client: limited.client, now: () => t })
    ).rejects.toBeInstanceOf(RiotRateLimitError);
  });
});

describe("getLadderLive", () => {
  const T = 1_000_000;

  it("marks every ladder player found in a game, paying one call per game", async () => {
    // Um no primeiro lote de conferencia e outro no segundo.
    const order = rankEntries(league(15)).map((e) => e.puuid);
    const pair = [order[0], order[12]];
    const { client, calls } = fakeClient({ size: 15, games: [pair] });
    const result = await getLadderLive("br1", "RANKED_SOLO_5x5", { client, now: () => T });
    expect(result.live.map((l) => l.puuid)).toEqual(pair);
    expect(result.live[0].gameStartAt).toBe(new Date(1_000_000).toISOString());
    // Quem saiu marcado pela partida de outro nao custa chamada.
    expect(calls.live).toHaveLength(14);
    expect(calls.live).not.toContain(order[12]);
    expect(db.live.has("outsider")).toBe(false);
    expect(result.pending).toBe(0);
    expect(result.retryInMs).toBe(60_000);
  });

  it("uses a small share of the key and checks the top of the ladder first", async () => {
    const { client, calls } = fakeClient({ size: 30, free: 8 });
    const result = await getLadderLive("br1", "RANKED_SOLO_5x5", { client, now: () => T });
    expect(calls.shares.every((s) => s === 0.3)).toBe(true);
    expect(calls.live).toHaveLength(8);
    const top8 = (await getLadder("br1", "RANKED_SOLO_5x5", { client, now: () => T })).entries
      .slice(0, 8)
      .map((e) => e.puuid);
    expect(calls.live).toEqual(top8);
    expect(result.pending).toBe(22);
    expect(result.retryInMs).toBeGreaterThanOrEqual(3_000);
  });

  it("does not check again until the saved answer is old", async () => {
    let t = T;
    const first = fakeClient({ size: 4, games: [["p2"]] });
    await getLadderLive("br1", "RANKED_SOLO_5x5", { client: first.client, now: () => t });
    t += 60_000;
    const again = fakeClient({ size: 4 });
    const result = await getLadderLive("br1", "RANKED_SOLO_5x5", { client: again.client, now: () => t });
    expect(again.calls.live).toHaveLength(0);
    expect(result.live.map((l) => l.puuid)).toEqual(["p2"]);
  });

  it("drops the flag once the game is over", async () => {
    let t = T;
    const first = fakeClient({ size: 3, games: [["p0"]] });
    await getLadderLive("br1", "RANKED_SOLO_5x5", { client: first.client, now: () => t });
    t += 20 * 60_000;
    const later = fakeClient({ size: 3 });
    const result = await getLadderLive("br1", "RANKED_SOLO_5x5", { client: later.client, now: () => t });
    expect(later.calls.live).toContain("p0");
    expect(result.live).toEqual([]);
  });

  it("stops on a rate limit and keeps the players pending", async () => {
    const { client } = fakeClient({ size: 5, rateLimitLive: true });
    const result = await getLadderLive("br1", "RANKED_SOLO_5x5", { client, now: () => T });
    expect(result.pending).toBe(5);
    expect(result.retryInMs).toBe(10_000);
    expect(result.live).toEqual([]);
  });
});
