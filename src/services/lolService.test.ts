import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LolAccount } from "@prisma/client";

// Banco falso em memoria com so as operacoes que syncLolAccount usa.
const db = vi.hoisted(() => {
  const state = {
    matches: new Map<string, { participants: unknown[] }>(),
    accountUpdates: [] as Record<string, unknown>[],
  };
  const prisma = {
    lolMatch: {
      findMany: async ({
        where,
        select,
      }: {
        where: { id: { in: string[] } };
        select: { participants?: { where: { puuid: string } } };
      }) =>
        where.id.in
          .filter((id) => state.matches.has(id))
          .map((id) => {
            const wanted = select.participants?.where.puuid;
            if (!wanted) return { id };
            const all = state.matches.get(id)!.participants as { puuid: string }[];
            return { id, participants: all.filter((p) => p.puuid === wanted) };
          }),
      createMany: async ({ data }: { data: { id: string }[] }) => {
        let count = 0;
        for (const m of data) {
          if (!state.matches.has(m.id)) {
            state.matches.set(m.id, { participants: [] });
            count++;
          }
        }
        return { count };
      },
    },
    lolParticipant: {
      deleteMany: async ({ where }: { where: { matchId: { in: string[] } } }) => {
        for (const id of where.matchId.in) state.matches.get(id)!.participants.length = 0;
        return { count: 0 };
      },
      createMany: async ({ data }: { data: { matchId: string }[] }) => {
        for (const p of data) state.matches.get(p.matchId)?.participants.push(p);
        return { count: data.length };
      },
    },
    $transaction: (ops: Promise<unknown>[]) => Promise.all(ops),
    lolAccount: {
      update: async ({ data }: { data: Record<string, unknown> }) => {
        state.accountUpdates.push(data);
        return { ...data };
      },
    },
  };
  return { state, prisma };
});

vi.mock("../db", () => ({ prisma: db.prisma }));

import { storeMissingMatches, syncLolAccount } from "./lolService";
import { RiotAuthError, RiotClient, RiotNotFoundError } from "../riot/riotClient";
import { fakeMatch, fakeParticipant } from "../riot/testFixtures";

function account(overrides: Partial<LolAccount> = {}): LolAccount {
  return {
    id: "acc1",
    userId: "u1",
    riotIdKey: "zero respect#0000",
    gameName: "zero respect",
    tagLine: "0000",
    platform: "br1",
    puuid: null,
    summonerLevel: null,
    profileIconId: null,
    ranks: null,
    isActive: true,
    refreshRequested: true,
    consecutiveFailures: 0,
    lastError: null,
    lastErrorAt: null,
    lastSyncedAt: null,
    createdAt: new Date(),
    ...overrides,
  };
}

function fakeClient(matchIds: string[], opts: { missing?: string[]; failWith?: Error } = {}) {
  const fetched: string[] = [];
  const client = {
    getAccountByRiotId: async () => ({ puuid: "p1", gameName: "Zero Respect", tagLine: "0000" }),
    getSummonerByPuuid: async () => {
      if (opts.failWith) throw opts.failWith;
      return { puuid: "p1", summonerLevel: 321, profileIconId: 29 };
    },
    getLeagueEntriesByPuuid: async () => [
      {
        queueType: "RANKED_SOLO_5x5",
        tier: "GOLD",
        rank: "II",
        leaguePoints: 40,
        wins: 30,
        losses: 25,
        summonerId: "ignorado",
      },
    ],
    getMatchIds: async () => matchIds,
    getMatch: async (_platform: string, id: string) => {
      fetched.push(id);
      if (opts.missing?.includes(id)) throw new RiotNotFoundError(`Partida ${id}`);
      return fakeMatch(id, [fakeParticipant("p1"), fakeParticipant("p2", { teamId: 200, win: false })]);
    },
  };
  return { client: client as unknown as RiotClient, fetched };
}

beforeEach(() => {
  db.state.matches.clear();
  db.state.accountUpdates.length = 0;
});

describe("syncLolAccount", () => {
  it("resolves the PUUID on the first sync and saves every new match", async () => {
    const { client, fetched } = fakeClient(["BR1_3", "BR1_2", "BR1_1"]);
    const { newMatches } = await syncLolAccount(account(), client);

    expect(newMatches).toBe(3);
    expect(fetched).toEqual(["BR1_3", "BR1_2", "BR1_1"]);
    expect(db.state.matches.get("BR1_1")?.participants).toHaveLength(2);

    const update = db.state.accountUpdates.at(-1)!;
    expect(update).toMatchObject({
      puuid: "p1",
      gameName: "Zero Respect", // grafia oficial vinda da Riot
      summonerLevel: 321,
      profileIconId: 29,
      consecutiveFailures: 0,
      refreshRequested: false,
      lastError: null,
    });
    expect(update.ranks).toEqual([
      { queueType: "RANKED_SOLO_5x5", tier: "GOLD", rank: "II", leaguePoints: 40, wins: 30, losses: 25 },
    ]);
  });

  it("only downloads matches that are not stored yet", async () => {
    db.state.matches.set("BR1_1", { participants: [{ matchId: "BR1_1", puuid: "p1" }] });
    db.state.matches.set("BR1_2", { participants: [{ matchId: "BR1_2", puuid: "p1" }] });
    const { client, fetched } = fakeClient(["BR1_3", "BR1_2", "BR1_1"]);

    const { newMatches } = await syncLolAccount(account({ puuid: "p1" }), client);

    expect(fetched).toEqual(["BR1_3"]);
    expect(newMatches).toBe(1);
  });

  it("skips matches the Riot API no longer has", async () => {
    const { client } = fakeClient(["BR1_2", "BR1_1"], { missing: ["BR1_2"] });
    const { newMatches } = await syncLolAccount(account({ puuid: "p1" }), client);
    expect(newMatches).toBe(1);
  });

  it("records the error on the account and rethrows", async () => {
    const { client } = fakeClient([], { failWith: new RiotAuthError(403) });

    await expect(syncLolAccount(account({ puuid: "p1" }), client)).rejects.toBeInstanceOf(RiotAuthError);

    const update = db.state.accountUpdates.at(-1)!;
    expect(update.consecutiveFailures).toEqual({ increment: 1 });
    expect(String(update.lastError)).toMatch(/expiram a cada 24h/);
  });
});

describe("isValidMatchId", () => {
  it("accepts Riot match ids only", async () => {
    const { isValidMatchId } = await import("./lolService");
    expect(isValidMatchId("BR1_3313584960")).toBe(true);
    expect(isValidMatchId("EUW1_7012345678")).toBe(true);
    expect(isValidMatchId("BR1_1; DROP TABLE x")).toBe(false);
    expect(isValidMatchId("3313584960")).toBe(false);
    expect(isValidMatchId(null)).toBe(false);
  });
});

describe("mapActiveGame", () => {
  it("splits the live game into teams with bans and runes", async () => {
    const { mapActiveGame } = await import("./lolService");
    const p = (puuid: string | null, teamId: number, championId: number) => ({
      puuid,
      riotId: puuid ? `${puuid}#br1` : undefined,
      teamId,
      championId,
      spell1Id: 4,
      spell2Id: 11,
      bot: puuid === null,
      perks: { perkIds: [8010, 9111], perkStyle: 8000, perkSubStyle: 8400 },
    });
    const live = mapActiveGame({
      gameId: 1,
      gameMode: "CLASSIC",
      gameQueueConfigId: 420,
      gameStartTime: 0,
      gameLength: 0,
      participants: [p("a", 100, 64), p("b", 200, 67), p(null, 200, 1)],
      bannedChampions: [
        { championId: 157, teamId: 100, pickTurn: 2 },
        { championId: 238, teamId: 100, pickTurn: 1 },
        { championId: -1, teamId: 200, pickTurn: 6 },
      ],
    });

    expect(live.queueName).toBe("Ranqueada Solo/Duo");
    expect(live.startedAt).toBeNull(); // ainda na tela de carregamento
    expect(live.teams[0].bans).toEqual([238, 157]);
    expect(live.teams[1].bans).toEqual([]);
    expect(live.teams[1].participants.map((x) => x.puuid)).toEqual(["b", null]);
    expect(live.teams[0].participants[0]).toMatchObject({
      riotId: "a#br1",
      summonerSpells: [4, 11],
      keystoneId: 8010,
      secondaryStyleId: 8400,
      bot: false,
    });
  });
});

describe("storeMissingMatches", () => {
  it("downloads again a stored match saved with another key's PUUIDs", async () => {
    // Salva com a chave antiga: o jogador era "old1".
    db.state.matches.set("BR1_1", { participants: [{ matchId: "BR1_1", puuid: "old1" }] });
    db.state.matches.set("BR1_2", { participants: [{ matchId: "BR1_2", puuid: "p1" }] });
    const { client, fetched } = fakeClient(["BR1_1", "BR1_2"]);

    await storeMissingMatches(client, "br1", ["BR1_1", "BR1_2"], { puuid: "p1" });

    expect(fetched).toEqual(["BR1_1"]);
    const players = db.state.matches.get("BR1_1")!.participants as { puuid: string }[];
    expect(players.map((p) => p.puuid)).toEqual(["p1", "p2"]);
  });

  it("keeps stored matches as they are without a PUUID", async () => {
    db.state.matches.set("BR1_1", { participants: [{ matchId: "BR1_1", puuid: "old1" }] });
    const { client, fetched } = fakeClient(["BR1_1"]);
    await storeMissingMatches(client, "br1", ["BR1_1"]);
    expect(fetched).toEqual([]);
  });
});
