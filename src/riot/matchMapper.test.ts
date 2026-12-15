import { describe, expect, it } from "vitest";
import { mapMatch, queueName, summarizeMatches } from "./matchMapper";
import { fakeMatch, fakeParticipant } from "./testFixtures";

describe("mapMatch", () => {
  it("keeps the fields the app shows", () => {
    const m = mapMatch(
      fakeMatch("BR1_1", [
        fakeParticipant("a"),
        fakeParticipant("b", { teamId: 200, win: false, teamPosition: "", individualPosition: "Invalid" }),
      ])
    );

    expect(m.id).toBe("BR1_1");
    expect(m.platform).toBe("br1");
    expect(m.queueId).toBe(420);
    expect(m.durationSeconds).toBe(1800);
    expect(m.gameStartAt.toISOString()).toBe("2026-12-01T20:01:00.000Z");
    expect(m.isRemake).toBe(false);

    const [a, b] = m.participants;
    expect(a).toMatchObject({
      puuid: "a",
      gameName: "jogador a",
      tagLine: "BR1",
      championName: "Ahri",
      position: "MIDDLE",
      cs: 212, // tropas + monstros
      items: [6655, 3020, 4645, 0, 0, 0, 3340],
      summonerSpells: [4, 14],
      keystoneId: 8112,
      primaryStyleId: 8100,
      secondaryStyleId: 8200,
      runes: [8112, 8139, 8138, 8135, 8226, 8210],
      shards: [5008, 5008, 5011],
    });
    expect(b.position).toBeNull();
    expect(b.win).toBe(false);
  });

  it("converts old matches whose duration came in milliseconds", () => {
    const m = mapMatch(
      fakeMatch("BR1_2", [fakeParticipant("a")], { gameEndTimestamp: undefined, gameDuration: 1_500_000 })
    );
    expect(m.durationSeconds).toBe(1500);
  });

  it("leaves runes empty when the match has no rune data", () => {
    const m = mapMatch(fakeMatch("BR1_4", [fakeParticipant("a", { perks: undefined })]));
    expect(m.participants[0]).toMatchObject({ runes: [], shards: [], keystoneId: null });
  });

  it("flags remakes", () => {
    const m = mapMatch(fakeMatch("BR1_3", [fakeParticipant("a", { gameEndedInEarlySurrender: true })]));
    expect(m.isRemake).toBe(true);
  });
});

describe("queueName", () => {
  it("names known queues and falls back to the game mode", () => {
    expect(queueName(420)).toBe("Ranqueada Solo/Duo");
    expect(queueName(450)).toBe("ARAM");
    expect(queueName(9999, "SOMEMODE")).toBe("SOMEMODE");
    expect(queueName(9999)).toBe("Fila 9999");
  });
});

describe("summarizeMatches", () => {
  const game = (championName: string, win: boolean, k: number, d: number, a: number, isRemake = false) => ({
    championName,
    win,
    kills: k,
    deaths: d,
    assists: a,
    isRemake,
  });

  it("returns empty stats with no games", () => {
    const s = summarizeMatches([]);
    expect(s.games).toBe(0);
    expect(s.winRate).toBeNull();
    expect(s.kda).toBeNull();
    expect(s.topChampions).toEqual([]);
  });

  it("computes win rate, KDA and top champions, ignoring remakes", () => {
    const s = summarizeMatches([
      game("Ahri", true, 10, 2, 8),
      game("Ahri", false, 2, 6, 4),
      game("Zed", true, 12, 3, 3),
      game("Lux", false, 0, 0, 0, true), // remake
    ]);

    expect(s.games).toBe(3);
    expect(s.wins).toBe(2);
    expect(s.losses).toBe(1);
    expect(s.winRate).toBeCloseTo(66.667, 2);
    expect(s.kda).toBeCloseTo((24 + 15) / 11, 5);
    expect(s.topChampions.map((c) => c.championName)).toEqual(["Ahri", "Zed"]);
    expect(s.topChampions[0]).toMatchObject({ games: 2, wins: 1, winRate: 50 });
  });

  it("treats zero deaths as one for KDA", () => {
    expect(summarizeMatches([game("Ahri", true, 5, 0, 5)]).kda).toBe(10);
  });
});
