import { describe, expect, it, vi } from "vitest";

vi.mock("../db", () => ({ prisma: {} }));

import { groupEncounters, isValidPuuid, mapFrequent } from "./lolEncounters";

const row = (puuid: string, matchId: string, day: number, sameTeam: boolean, win = true) => ({
  puuid,
  matchId,
  gameStartAt: new Date(Date.UTC(2026, 11, day)),
  queueId: 420,
  isRemake: false,
  sameTeam,
  win,
  championId: 67,
  championName: "Vayne",
});

describe("groupEncounters", () => {
  it("groups by player, newest first", () => {
    const grouped = groupEncounters([
      row("a", "BR1_1", 1, true),
      row("b", "BR1_2", 2, false, false),
      row("a", "BR1_3", 9, false),
    ]);

    expect(Object.keys(grouped).sort()).toEqual(["a", "b"]);
    expect(grouped.a.map((e) => e.matchId)).toEqual(["BR1_3", "BR1_1"]);
    expect(grouped.b[0]).toMatchObject({
      matchId: "BR1_2",
      sameTeam: false,
      win: false,
      championName: "Vayne",
      gameStartAt: "2026-12-02T00:00:00.000Z",
    });
  });

  it("returns an empty object for no rows", () => {
    expect(groupEncounters([])).toEqual({});
  });
});

describe("mapFrequent", () => {
  it("turns Postgres bigint counts into numbers", () => {
    expect(
      mapFrequent([
        {
          puuid: "a",
          riotId: "Sol#herr",
          together: 9n,
          togetherWins: 3n,
          against: 0n,
          againstWins: 0n,
          matchIds: ["BR1_2", "BR1_1"],
        },
      ])
    ).toEqual([
      {
        puuid: "a",
        riotId: "Sol#herr",
        together: { games: 9, wins: 3 },
        against: { games: 0, wins: 0 },
        matchIds: ["BR1_2", "BR1_1"],
      },
    ]);
  });
});

describe("isValidPuuid", () => {
  it("accepts Riot PUUIDs and rejects anything else", () => {
    expect(
      isValidPuuid("ZWuNht4cssSsxNbCXQ8e8z-79fnw-Vm07__y6wOmE7BPlrdxxbUgrFRRFUpfeebioQ0OTAVzd4RrWA")
    ).toBe(true);
    expect(isValidPuuid("abc")).toBe(false);
    expect(isValidPuuid("x'; DROP TABLE \"LolMatch\"; --xxxxxxxxxxxx")).toBe(false);
    expect(isValidPuuid(42)).toBe(false);
  });
});
