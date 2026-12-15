import { beforeEach, describe, expect, it, vi } from "vitest";

// Banco falso em memoria: so o que a coleta usa.
const db = vi.hoisted(() => {
  const cursors = new Map<string, { puuid: string; platform: string; checkedAt: Date }>();
  const stored = new Map<
    string,
    { id: string; platform?: string; collected: boolean; gameStartAt: Date; timelineAt?: Date | null }
  >();
  const updates: { where: unknown; data: Record<string, unknown> }[] = [];
  const prisma = {
    lolCollectCursor: {
      findMany: async ({ where }: { where: { puuid: { in: string[] } } }) =>
        where.puuid.in.filter((p) => cursors.has(p)).map((p) => cursors.get(p)),
      upsert: async ({ where, create }: { where: { puuid: string }; create: { platform: string; checkedAt: Date } }) => {
        const row = { puuid: where.puuid, platform: create.platform, checkedAt: create.checkedAt };
        cursors.set(where.puuid, row);
        return row;
      },
    },
    lolMatch: {
      findMany: async ({ where, take }: { where: { id?: { in: string[] }; platform?: string }; take?: number }) =>
        where.id
          ? where.id.in.filter((id) => stored.has(id)).map((id) => ({ id }))
          : [...stored.values()]
              .filter((m) => m.collected && !m.timelineAt && (m.platform ?? "br1") === where.platform)
              .sort((a, b) => b.gameStartAt.getTime() - a.gameStartAt.getTime())
              .slice(0, take)
              .map((m) => ({ id: m.id })),
      update: async ({ where, data }: { where: { id: string }; data: { timelineAt: Date } }) => {
        const m = stored.get(where.id);
        if (m) m.timelineAt = data.timelineAt;
        return m;
      },
      createMany: async ({ data }: { data: { id: string; collected: boolean; gameStartAt: Date }[] }) => {
        data.forEach((m) => stored.set(m.id, m));
        return { count: data.length };
      },
      deleteMany: async ({ where }: { where: { collected: boolean; gameStartAt: { lt: Date } } }) => {
        let count = 0;
        for (const [id, m] of stored) {
          if (m.collected === where.collected && m.gameStartAt < where.gameStartAt.lt) {
            stored.delete(id);
            count++;
          }
        }
        return { count };
      },
    },
    lolParticipant: {
      createMany: async ({ data }: { data: unknown[] }) => ({ count: data.length }),
      updateMany: async (args: { where: unknown; data: Record<string, unknown> }) => {
        updates.push(args);
        return { count: 1 };
      },
    },
    $transaction: (ops: Promise<unknown>[]) => Promise.all(ops),
  };
  return { cursors, stored, updates, prisma };
});

vi.mock("../db", () => ({ prisma: db.prisma }));
const ladder = vi.hoisted(() => ({ puuids: [] as string[] }));
// Cada servidor tem os seus jogadores (no br1, "a", "b", "c"; no kr, "kr:a"...).
vi.mock("./lolLadder", () => ({
  ladderPuuids: async (_c: unknown, platform: string) =>
    platform === "br1" ? ladder.puuids : ladder.puuids.map((p) => `${platform}:${p}`),
}));

import {
  collectAll,
  collectPlatform,
  collectTimelines,
  KEEP_COLLECTED_MS,
  pruneCollected,
  RECHECK_AFTER_MS,
} from "./lolCollect";
import { RiotClient, RiotNotFoundError } from "../riot/riotClient";
import { fakeMatch, fakeParticipant } from "../riot/testFixtures";

const HOUR = 60 * 60_000;

function fakeClient(matchesOf: (puuid: string) => string[]) {
  const calls: { puuid: string; startTime?: number; queue?: number }[] = [];
  const client = {
    getMatchIds: async (_p: string, puuid: string, q: { startTime?: number; queue?: number }) => {
      calls.push({ puuid, startTime: q.startTime, queue: q.queue });
      return matchesOf(puuid);
    },
    getMatch: async (_p: string, id: string) => fakeMatch(id, [fakeParticipant("x")]),
  };
  return { client: client as unknown as RiotClient, calls };
}

beforeEach(() => {
  db.cursors.clear();
  db.stored.clear();
  db.updates.length = 0;
  ladder.puuids = ["a", "b", "c"];
});

describe("collectPlatform", () => {
  it("checks every player once, saves new Solo/Duo matches as collected and sets cursors", async () => {
    const t = 10_000 * HOUR;
    const { client, calls } = fakeClient((p) => [`BR1_${p}1`, "BR1_shared"]);
    const r = await collectPlatform(client, "br1", { deadline: Infinity, now: () => t });

    expect(r).toMatchObject({ checked: 3, newMatches: 4, waiting: 0 });
    expect(calls.map((c) => c.queue)).toEqual([420, 420, 420]);
    // Primeira vez: ultimos 3 dias.
    expect(calls[0].startTime).toBe(Math.floor((t - 72 * HOUR) / 1000));
    expect([...db.stored.values()].every((m) => m.collected)).toBe(true);
    expect(db.cursors.get("a")?.checkedAt.getTime()).toBe(t);
  });

  it("skips players checked within the last hour and starts from the cursor", async () => {
    const t = 10_000 * HOUR;
    db.cursors.set("a", { puuid: "a", platform: "br1", checkedAt: new Date(t - 10 * 60_000) });
    db.cursors.set("b", { puuid: "b", platform: "br1", checkedAt: new Date(t - 2 * HOUR) });
    const { client, calls } = fakeClient(() => []);
    await collectPlatform(client, "br1", { deadline: Infinity, now: () => t });

    // c nunca foi verificado: vem antes de b; a fica para depois.
    expect(calls.map((c) => c.puuid)).toEqual(["c", "b"]);
    expect(calls[1].startTime).toBe(Math.floor((t - 2 * HOUR - 30 * 60_000) / 1000));
    expect(RECHECK_AFTER_MS).toBe(HOUR);
  });

  it("stops at the deadline and reports who is still waiting", async () => {
    let t = 0;
    const { client } = fakeClient(() => {
      t += 1000;
      return [];
    });
    const r = await collectPlatform(client, "br1", { deadline: 1500, now: () => t });
    expect(r).toMatchObject({ checked: 2, waiting: 1 });
  });
});

describe("collectAll", () => {
  it("takes turns between servers until nobody is waiting", async () => {
    const { client, calls } = fakeClient(() => []);
    const totals = await collectAll(client, ["br1", "kr"], { deadline: Date.now() + 60_000 });
    expect(totals.map((x) => [x.platform, x.checked, x.waiting])).toEqual([
      ["br1", 3, 0],
      ["kr", 3, 0],
    ]);
    expect(calls).toHaveLength(6);
  });
});

describe("pruneCollected", () => {
  it("deletes only old collected matches", async () => {
    const now = Date.now();
    const old = new Date(now - KEEP_COLLECTED_MS - HOUR);
    db.stored.set("old-collected", { id: "old-collected", collected: true, gameStartAt: old });
    db.stored.set("old-searched", { id: "old-searched", collected: false, gameStartAt: old });
    db.stored.set("new-collected", { id: "new-collected", collected: true, gameStartAt: new Date(now) });
    expect(await pruneCollected(now)).toBe(1);
    expect([...db.stored.keys()].sort()).toEqual(["new-collected", "old-searched"]);
  });
});

describe("collectTimelines", () => {
  const tl = (id: string) => ({
    metadata: { matchId: id, participants: ["p1"] },
    info: {
      frames: [
        {
          timestamp: 0,
          participantFrames: {},
          events: [
            { type: "SKILL_LEVEL_UP", timestamp: 1, participantId: 1, skillSlot: 1, levelUpType: "NORMAL" },
            { type: "ITEM_PURCHASED", timestamp: 2, participantId: 1, itemId: 3006 },
          ],
        },
      ],
    },
  });

  it("reads the newest collected matches first, saves each player's summary and marks the match", async () => {
    const t = 10_000 * HOUR;
    db.stored.set("BR1_old", { id: "BR1_old", collected: true, gameStartAt: new Date(t - 2 * HOUR) });
    db.stored.set("BR1_new", { id: "BR1_new", collected: true, gameStartAt: new Date(t - HOUR) });
    db.stored.set("BR1_site", { id: "BR1_site", collected: false, gameStartAt: new Date(t) });
    const asked: string[] = [];
    const client = {
      getMatchTimeline: async (_p: string, id: string) => {
        asked.push(id);
        if (id === "BR1_old") throw new RiotNotFoundError("sem linha do tempo");
        return tl(id);
      },
    } as unknown as RiotClient;

    const r = await collectTimelines(client, "br1", { deadline: Infinity, keepItem: () => true, now: () => t });

    expect(r).toEqual({ platform: "br1", timelines: 2, pending: false });
    expect(asked).toEqual(["BR1_new", "BR1_old"]);
    expect(db.updates).toEqual([
      {
        where: { matchId: "BR1_new", puuid: "p1" },
        data: { skillOrder: "Q", itemOrder: [3006], startItems: [3006], earlyPath: [] },
      },
    ]);
    expect(db.stored.get("BR1_old")?.timelineAt).toEqual(new Date(t));
    expect(db.stored.get("BR1_site")?.timelineAt).toBeUndefined();
  });

  it("stops at the deadline and reports what is left", async () => {
    db.stored.set("BR1_1", { id: "BR1_1", collected: true, gameStartAt: new Date(0) });
    const client = { getMatchTimeline: async () => tl("BR1_1") } as unknown as RiotClient;
    const r = await collectTimelines(client, "br1", { deadline: 0, keepItem: () => true, now: () => 1 });
    expect(r).toEqual({ platform: "br1", timelines: 0, pending: true });
  });
});
