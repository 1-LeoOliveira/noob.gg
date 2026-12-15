import { beforeEach, describe, expect, it, vi } from "vitest";

// Banco falso em memoria: so o que a analise de historico usa.
const db = vi.hoisted(() => {
  const stored = new Set<string>();
  const prisma = {
    lolMatch: {
      findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in.filter((id) => stored.has(id)).map((id) => ({ id })),
      createMany: async ({ data }: { data: { id: string }[] }) => {
        data.forEach((m) => stored.add(m.id));
        return { count: data.length };
      },
    },
    lolParticipant: {
      createMany: async ({ data }: { data: unknown[] }) => ({ count: data.length }),
    },
    $transaction: (ops: Promise<unknown>[]) => Promise.all(ops),
  };
  return { stored, prisma };
});

vi.mock("../db", () => ({ prisma: db.prisma }));

import { MAX_SCAN_DEPTH, runScan, scanStep, ScanStatus } from "./lolScan";
import { RiotAuthError, RiotClient, RiotRateLimitError } from "../riot/riotClient";
import { fakeMatch, fakeParticipant } from "../riot/testFixtures";

// Historico falso com `total` partidas, da mais nova (BR1_total) para a mais velha.
function fakeClient(
  total: number,
  opts: { failOnMatch?: boolean; rateLimitOnMatch?: boolean; capacity?: () => { free: number; waitMs: number } } = {}
) {
  const pages: { start: number; count: number }[] = [];
  const all = Array.from({ length: total }, (_, i) => `BR1_${total - i}`);
  const client = {
    backgroundIntervalMs: () => 1700,
    limiterCapacity: opts.capacity ?? (() => ({ free: 20, waitMs: 0 })),
    getMatchIds: async (_p: string, _puuid: string, q: { start: number; count: number }) => {
      pages.push(q);
      return all.slice(q.start, q.start + q.count);
    },
    getMatch: async (_p: string, id: string) => {
      if (opts.failOnMatch) throw new RiotAuthError(403);
      if (opts.rateLimitOnMatch) throw new RiotRateLimitError();
      return fakeMatch(id, [fakeParticipant("p1")]);
    },
  };
  return { client: client as unknown as RiotClient, pages };
}

function status(depth: number): ScanStatus {
  return {
    puuid: "p1",
    platform: "br1",
    depth,
    phase: "listing",
    listed: 0,
    missing: 0,
    downloaded: 0,
    error: null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
  };
}

const noSleep = async () => {};

beforeEach(() => db.stored.clear());

describe("runScan", () => {
  it("lists in pages of 100 and downloads only what is missing", async () => {
    db.stored.add("BR1_250");
    db.stored.add("BR1_249");
    const { client, pages } = fakeClient(250);
    const s = status(130);

    await runScan(s, client, noSleep);

    expect(pages).toEqual([
      { start: 0, count: 100 },
      { start: 100, count: 30 },
    ]);
    expect(s).toMatchObject({ phase: "done", listed: 130, missing: 128, downloaded: 128, error: null });
    expect(db.stored.size).toBe(130);
    expect(s.finishedAt).not.toBeNull();
  });

  it("stops listing when the history ends", async () => {
    const { client, pages } = fakeClient(40);
    const s = status(300);

    await runScan(s, client, noSleep);

    expect(pages).toEqual([{ start: 0, count: 100 }]);
    expect(s).toMatchObject({ phase: "done", listed: 40, downloaded: 40 });
  });

  it("paces the downloads below the key's limit", async () => {
    const waits: number[] = [];
    const { client } = fakeClient(25);
    await runScan(status(25), client, async (ms) => {
      waits.push(ms);
    });
    // 25 partidas em lotes de 10: espera depois do 1o e do 2o lote, nao do ultimo.
    expect(waits.length).toBe(2);
    expect(waits.every((ms) => ms > 10 * 1700 - 1000)).toBe(true);
  });

  it("records errors such as an expired key", async () => {
    const { client } = fakeClient(5, { failOnMatch: true });
    const s = status(5);
    await runScan(s, client, noSleep);
    expect(s.phase).toBe("error");
    expect(s.error).toMatch(/24h/);
  });

  it("caps how far back a scan can go", () => {
    expect(MAX_SCAN_DEPTH).toBe(1000);
  });
});

describe("scanStep (modo em etapas, para a nuvem)", () => {
  it("downloads everything missing when it fits in the time budget", async () => {
    db.stored.add("BR1_30");
    const { client } = fakeClient(30);

    const s = await scanStep("p1", "br1", 30, { client });

    expect(s).toMatchObject({ mode: "steps", phase: "done", listed: 30, missing: 29, downloaded: 29, remaining: 0 });
    expect(db.stored.size).toBe(30);
  });

  it("stops at the time budget and reports what is left; the next step resumes", async () => {
    const { client } = fakeClient(20);
    let t = 0;
    const now = () => (t += 1000); // cada leitura do relogio avanca 1s

    const first = await scanStep("p1", "br1", 20, { client, budgetMs: 3500, now });
    expect(first.phase).toBe("downloading");
    expect(first.remaining).toBeGreaterThan(0);
    expect(first.downloaded + (first.remaining ?? 0)).toBe(20);

    const second = await scanStep("p1", "br1", 20, { client });
    expect(second).toMatchObject({ phase: "done", missing: first.remaining, remaining: 0 });
    expect(db.stored.size).toBe(20);
  });

  it("waits for the key limit instead of blocking the function", async () => {
    const { client } = fakeClient(10, { capacity: () => ({ free: 0, waitMs: 42_000 }) });

    const s = await scanStep("p1", "br1", 10, { client });

    expect(s).toMatchObject({ phase: "downloading", downloaded: 0, remaining: 10, retryInMs: 42_000 });
  });

  it("treats a Riot 429 as 'try again later', not as a failure", async () => {
    const { client } = fakeClient(5, { rateLimitOnMatch: true });

    const s = await scanStep("p1", "br1", 5, { client });

    expect(s.phase).toBe("downloading");
    expect(s.error).toBeNull();
    expect(s.retryInMs).toBe(10_000);
  });

  it("reports other errors", async () => {
    const { client } = fakeClient(5, { failOnMatch: true });

    const s = await scanStep("p1", "br1", 5, { client });

    expect(s.phase).toBe("error");
    expect(s.error).toBeTruthy();
  });
});
