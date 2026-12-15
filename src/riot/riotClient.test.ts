import { describe, expect, it } from "vitest";
import {
  HttpResponse,
  parseRateLimits,
  parseRiotId,
  RateLimiter,
  RiotAuthError,
  RiotClient,
  riotIdKey,
  RiotNotFoundError,
  RiotRateLimitError,
} from "./riotClient";

describe("parseRiotId", () => {
  it("accepts name#tag and name-tag", () => {
    expect(parseRiotId("zero respect#0000")).toEqual({ gameName: "zero respect", tagLine: "0000" });
    expect(parseRiotId("zero respect-0000")).toEqual({ gameName: "zero respect", tagLine: "0000" });
    expect(parseRiotId("  Faker#KR1 ")).toEqual({ gameName: "Faker", tagLine: "KR1" });
  });

  it("accepts accented names", () => {
    expect(parseRiotId("Joãozinho#BR1")).toEqual({ gameName: "Joãozinho", tagLine: "BR1" });
  });

  it("rejects malformed ids", () => {
    expect(parseRiotId("semtag")).toBeNull();
    expect(parseRiotId("#0000")).toBeNull();
    expect(parseRiotId("ab#0000")).toBeNull(); // nome curto demais
    expect(parseRiotId("nome#12")).toBeNull(); // tag curta demais
    expect(parseRiotId("nome#123456")).toBeNull(); // tag longa demais
  });

  it("builds a case-insensitive key", () => {
    expect(riotIdKey({ gameName: "Zero Respect", tagLine: "BR1" })).toBe("zero respect#br1");
  });
});

describe("parseRateLimits", () => {
  it("defaults to the development key limits", () => {
    expect(parseRateLimits(undefined)).toEqual([
      { limit: 20, windowMs: 1000 },
      { limit: 100, windowMs: 120000 },
    ]);
  });

  it("parses custom limits and rejects garbage", () => {
    expect(parseRateLimits("500:10, 30000:600")).toEqual([
      { limit: 500, windowMs: 10000 },
      { limit: 30000, windowMs: 600000 },
    ]);
    expect(() => parseRateLimits("abc")).toThrow(/RIOT_RATE_LIMIT/);
  });
});

function fakeClock() {
  let now = 0;
  const sleeps: number[] = [];
  return {
    now: () => now,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      now += ms;
    },
    advance: (ms: number) => {
      now += ms;
    },
    sleeps,
  };
}

describe("RateLimiter", () => {
  it("reports free capacity and the wait when full", async () => {
    const clock = { t: 0, now: () => clock.t, sleep: async (ms: number) => void (clock.t += ms) };
    const limiter = new RateLimiter([{ limit: 2, windowMs: 1000 }], clock.now, clock.sleep);
    expect(limiter.capacity()).toEqual({ free: 2, waitMs: 0 });
    await limiter.acquire();
    clock.t = 100;
    await limiter.acquire();
    clock.t = 300;
    expect(limiter.capacity()).toEqual({ free: 0, waitMs: 700 });
  });

  it("reports only a share of each window when asked", async () => {
    const clock = { t: 0, now: () => clock.t, sleep: async (ms: number) => void (clock.t += ms) };
    const limiter = new RateLimiter(
      [
        { limit: 20, windowMs: 1000 },
        { limit: 100, windowMs: 120_000 },
      ],
      clock.now,
      clock.sleep
    );
    expect(limiter.capacity(0.5)).toEqual({ free: 10, waitMs: 0 });
    for (let i = 0; i < 48; i++) {
      clock.t += 1000;
      await limiter.acquire();
    }
    // 48 das 50 da metade da janela longa ja foram usadas.
    expect(limiter.capacity(0.5).free).toBe(2);
    expect(limiter.capacity().free).toBe(19);
  });

  it("waits once a window is full", async () => {
    const clock = fakeClock();
    const limiter = new RateLimiter([{ limit: 2, windowMs: 1000 }], clock.now, clock.sleep);

    await limiter.acquire();
    await limiter.acquire();
    expect(clock.sleeps).toEqual([]);

    await limiter.acquire(); // terceira dentro do mesmo segundo
    expect(clock.sleeps.length).toBe(1);
    expect(clock.now()).toBeGreaterThanOrEqual(1000);
  });

  it("respects the slowest of several windows", async () => {
    const clock = fakeClock();
    const limiter = new RateLimiter(
      [
        { limit: 10, windowMs: 1000 },
        { limit: 3, windowMs: 60000 },
      ],
      clock.now,
      clock.sleep
    );
    for (let i = 0; i < 3; i++) await limiter.acquire();
    await limiter.acquire();
    expect(clock.now()).toBeGreaterThanOrEqual(60000);
  });
});

function clientWith(responses: HttpResponse[]) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const clock = fakeClock();
  const client = new RiotClient({
    apiKey: "RGAPI-test",
    httpGet: async (url, headers) => {
      calls.push({ url, headers });
      const next = responses.shift();
      if (!next) throw new Error("sem resposta preparada");
      return next;
    },
    now: clock.now,
    sleep: clock.sleep,
  });
  return { client, calls, clock };
}

const ok = (data: unknown): HttpResponse => ({ status: 200, data, headers: {} });

describe("RiotClient", () => {
  it("resolves a Riot ID on the regional host with the API key header", async () => {
    const { client, calls } = clientWith([ok({ puuid: "p1", gameName: "zero respect", tagLine: "0000" })]);
    const acc = await client.getAccountByRiotId("br1", { gameName: "zero respect", tagLine: "0000" });

    expect(acc.puuid).toBe("p1");
    expect(calls[0].url).toBe(
      "https://americas.api.riotgames.com/riot/account/v1/accounts/by-riot-id/zero%20respect/0000"
    );
    expect(calls[0].headers["X-Riot-Token"]).toBe("RGAPI-test");
  });

  it("uses the platform host for summoner data and sea/asia routing for SEA servers", async () => {
    const { client, calls } = clientWith([ok({}), ok([]), ok({})]);
    await client.getSummonerByPuuid("br1", "p1");
    await client.getMatchIds("vn2", "p1", { count: 5, queue: 420 });
    await client.getAccountByRiotId("vn2", { gameName: "abc", tagLine: "VN2" });

    expect(calls[0].url).toContain("https://br1.api.riotgames.com/lol/summoner/v4/summoners/by-puuid/p1");
    expect(calls[1].url).toBe(
      "https://sea.api.riotgames.com/lol/match/v5/matches/by-puuid/p1/ids?start=0&count=5&queue=420"
    );
    expect(calls[2].url).toContain("https://asia.api.riotgames.com/riot/account/");
  });

  it("maps 404 and 401/403 to typed errors", async () => {
    const { client } = clientWith([
      { status: 404, data: {}, headers: {} },
      { status: 403, data: {}, headers: {} },
    ]);
    await expect(client.getMatch("br1", "BR1_1")).rejects.toBeInstanceOf(RiotNotFoundError);
    await expect(client.getMatch("br1", "BR1_1")).rejects.toBeInstanceOf(RiotAuthError);
  });

  it("waits Retry-After on 429 and retries", async () => {
    const { client, clock, calls } = clientWith([
      { status: 429, data: {}, headers: { "retry-after": "7" } },
      ok(["BR1_1"]),
    ]);
    const ids = await client.getMatchIds("br1", "p1");
    expect(ids).toEqual(["BR1_1"]);
    expect(calls.length).toBe(2);
    expect(clock.sleeps).toContain(7000);
  });

  it("gives up after repeated 429s", async () => {
    const tooMany = { status: 429, data: {}, headers: { "retry-after": "1" } };
    const { client } = clientWith([tooMany, tooMany, tooMany, tooMany]);
    await expect(client.getMatchIds("br1", "p1")).rejects.toBeInstanceOf(RiotRateLimitError);
  });

  it("gives up instead of sleeping past maxRetryWaitMs (Vercel time limit)", async () => {
    const sleeps: number[] = [];
    const client = new RiotClient({
      apiKey: "RGAPI-test",
      httpGet: async () => ({ status: 429, data: {}, headers: { "retry-after": "100" } }),
      sleep: async (ms) => void sleeps.push(ms),
      maxRetryWaitMs: 8000,
    });
    await expect(client.getMatchIds("br1", "p1")).rejects.toBeInstanceOf(RiotRateLimitError);
    expect(sleeps.filter((ms) => ms >= 100_000)).toEqual([]);
  });

  it("gives up at once on 429 when asked not to retry (ranking names)", async () => {
    const { client, clock, calls } = clientWith([
      { status: 429, data: {}, headers: { "retry-after": "54" } },
      ok({ puuid: "p1", gameName: "a", tagLine: "b" }),
    ]);
    await expect(client.getAccountByPuuid("br1", "p1", { noRetry: true })).rejects.toBeInstanceOf(RiotRateLimitError);
    expect(calls.length).toBe(1);
    expect(clock.sleeps).toEqual([]);
  });

  it("reads the Challenger league and an account by puuid from the right hosts", async () => {
    const { client, calls } = clientWith([ok({ entries: [] }), ok({ puuid: "p1", gameName: "a", tagLine: "b" })]);
    await client.getChallengerLeague("kr", "RANKED_SOLO_5x5");
    await client.getAccountByPuuid("euw1", "p1");
    expect(calls[0].url).toBe("https://kr.api.riotgames.com/lol/league/v4/challengerleagues/by-queue/RANKED_SOLO_5x5");
    expect(calls[1].url).toBe("https://europe.api.riotgames.com/riot/account/v1/accounts/by-puuid/p1");
  });

  it("rejects unknown platforms", async () => {
    const { client } = clientWith([]);
    expect(() => client.getMatch("xx9", "X_1")).toThrow(/desconhecido/);
  });
});

describe("RiotClient.backgroundIntervalMs", () => {
  it("leaves headroom below the slowest window", () => {
    const dev = new RiotClient({ apiKey: "k" });
    // 100 req / 120 s = 1 a cada 1,2 s; usando 70% => 1 a cada ~1,71 s.
    expect(dev.backgroundIntervalMs()).toBeCloseTo(1714.29, 1);

    const prod = new RiotClient({ apiKey: "k", limits: parseRateLimits("500:10,30000:600") });
    expect(prod.backgroundIntervalMs()).toBeCloseTo((10000 / 500) / 0.7, 5);
  });
});

describe("RiotClient mastery and live game", () => {
  it("asks the platform host for the top masteries", async () => {
    const { client, calls } = clientWith([ok([{ championId: 64, championLevel: 131 }])]);
    const top = await client.getTopMasteries("br1", "p1", 5);
    expect(top[0].championId).toBe(64);
    expect(calls[0].url).toBe(
      "https://br1.api.riotgames.com/lol/champion-mastery/v4/champion-masteries/by-puuid/p1/top?count=5"
    );
  });

  it("returns null when the player is not in a game (404)", async () => {
    const { client, calls } = clientWith([{ status: 404, data: {}, headers: {} }]);
    expect(await client.getActiveGame("br1", "p1")).toBeNull();
    expect(calls[0].url).toBe("https://br1.api.riotgames.com/lol/spectator/v5/active-games/by-summoner/p1");
  });

  it("still fails on a bad key while looking for a live game", async () => {
    const { client } = clientWith([{ status: 403, data: {}, headers: {} }]);
    await expect(client.getActiveGame("br1", "p1")).rejects.toBeInstanceOf(RiotAuthError);
  });
});
