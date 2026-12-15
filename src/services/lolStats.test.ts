import { describe, expect, it, vi } from "vitest";

vi.mock("../db", () => ({ prisma: {} }));

import { computeStats, localSlot, ROLLING_WINDOW, StatsRow } from "./lolStats";

const SP = "America/Sao_Paulo";

// Partida de 25 min comecando no horario UTC informado.
function row(iso: string, win: boolean, extra: Partial<StatsRow> = {}): StatsRow {
  return {
    matchId: `BR1_${iso}`,
    championId: 64,
    championName: "LeeSin",
    position: "JUNGLE",
    win,
    kills: 5,
    deaths: 2,
    assists: 5,
    cs: 150,
    gold: 10000,
    damageToChampions: 15000,
    visionScore: 25,
    gameStartAt: new Date(iso),
    durationSeconds: 25 * 60,
    queueId: 420,
    isRemake: false,
    teamKills: 20n,
    teamDamage: 60000n,
    ...extra,
  };
}

describe("localSlot", () => {
  it("uses the server's time zone (Brasilia is UTC-3)", () => {
    // Terca 15/12/2026 01:30 UTC = segunda 14/12 22:30 em Brasilia.
    expect(localSlot(new Date("2026-12-15T01:30:00Z"), SP)).toEqual({ weekday: 0, hour: 22 });
    expect(localSlot(new Date("2026-12-13T15:00:00Z"), SP)).toEqual({ weekday: 6, hour: 12 });
  });
});

describe("computeStats", () => {
  it("averages per game and per minute, ignoring remakes", () => {
    const s = computeStats(
      [
        row("2026-12-14T23:00:00Z", true),
        row("2026-12-14T23:30:00Z", false),
        row("2026-12-14T23:58:00Z", true, { isRemake: true, kills: 99 }),
      ],
      SP
    );
    expect(s.games).toBe(2);
    expect(s.overview).toMatchObject({ wins: 1, losses: 1, winRate: 50, kills: 5, kda: 5 });
    expect(s.overview.killParticipation).toBeCloseTo(50); // (5+5)/20
    expect(s.overview.damageShare).toBeCloseTo(25); // 15000/60000
    expect(s.overview.csPerMinute).toBeCloseTo(6); // 150 / 25 min
  });

  it("builds the weekday x hour grid, periods and durations", () => {
    const s = computeStats(
      [
        row("2026-12-15T01:30:00Z", true), // seg 22h
        row("2026-12-15T02:30:00Z", false), // seg 23h
        row("2026-12-13T15:00:00Z", true, { durationSeconds: 36 * 60 }), // dom 12h
      ],
      SP
    );
    expect(s.activity.heatmap[0][22]).toBe(1);
    expect(s.activity.heatmap[0][23]).toBe(1);
    expect(s.activity.heatmap[6][12]).toBe(1);
    expect(s.activity.weekdays[0]).toMatchObject({ games: 2, wins: 1, winRate: 50 });
    expect(s.activity.periods.find((p) => p.id === "night")).toMatchObject({ games: 2 });
    expect(s.activity.periods.find((p) => p.id === "afternoon")).toMatchObject({ games: 1 });
    expect(s.durations.find((d) => d.id === "25-30")?.games).toBe(2);
    expect(s.durations.find((d) => d.id === "gt35")?.games).toBe(1);
  });

  it("splits play sessions and measures results after a win or a loss", () => {
    // Sessao 1: V, D, D (intervalos de 5 min). Sessao 2 (dia seguinte): V.
    const s = computeStats(
      [
        row("2026-12-14T20:00:00Z", true),
        row("2026-12-14T20:30:00Z", false),
        row("2026-12-14T21:00:00Z", false),
        row("2026-12-15T20:00:00Z", true),
      ],
      SP
    );
    expect(s.sessions.count).toBe(2);
    expect(s.sessions.avgGames).toBe(2);
    expect(s.sessions.byPosition[0]).toMatchObject({ position: 1, games: 2, wins: 2 });
    expect(s.sessions.byPosition[2]).toMatchObject({ position: 3, games: 1, wins: 0 });
    expect(s.sessions.afterWin).toMatchObject({ games: 1, wins: 0 });
    expect(s.sessions.afterLoss).toMatchObject({ games: 1, wins: 0 });
    expect(s.streaks).toEqual({ longestWin: 1, longestLoss: 2, current: 1 });
  });

  it("tracks the rolling win rate once there are enough games", () => {
    const rows = Array.from({ length: ROLLING_WINDOW + 4 }, (_, i) =>
      row(new Date(Date.UTC(2026, 10, 1 + i, 20)).toISOString(), i % 2 === 0)
    );
    const s = computeStats(rows, SP);
    expect(s.rolling.points).toHaveLength(5);
    expect(s.rolling.points[0].winRate).toBe(50);
  });

  it("ranks champions by games played", () => {
    const s = computeStats(
      [
        row("2026-12-01T20:00:00Z", true, { championId: 412, championName: "Thresh" }),
        row("2026-12-02T20:00:00Z", false),
        row("2026-12-03T20:00:00Z", true),
      ],
      SP
    );
    expect(s.champions.map((c) => [c.name, c.games, Math.round(c.winRate)])).toEqual([
      ["LeeSin", 2, 50],
      ["Thresh", 1, 100],
    ]);
  });

  it("handles a player with no stored games", () => {
    const s = computeStats([], SP);
    expect(s.games).toBe(0);
    expect(s.overview.winRate).toBe(0);
    expect(s.rolling.points).toEqual([]);
  });
});
