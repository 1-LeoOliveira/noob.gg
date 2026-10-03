import { describe, expect, it } from "vitest";
import { computeCandles, computeProfileStats } from "./statsService";

function snap(followers: number, hoursFromNow: number) {
  return { followers, fetchedAt: new Date(Date.now() + hoursFromNow * 3600 * 1000) };
}

// Ancorado num horario fixo (meia-noite exata) para os limites dos buckets
// de computeCandles ficarem previsiveis no teste.
function snapAt(followers: number, isoBase: string, minutesFromBase: number) {
  return { followers, fetchedAt: new Date(new Date(isoBase).getTime() + minutesFromBase * 60 * 1000) };
}

describe("computeProfileStats", () => {
  it("returns zeroed stats for no data points", () => {
    const stats = computeProfileStats([]);
    expect(stats.dataPoints).toBe(0);
    expect(stats.current).toBeNull();
  });

  it("handles a single data point", () => {
    const stats = computeProfileStats([snap(1000, 0)]);
    expect(stats.dataPoints).toBe(1);
    expect(stats.current).toBe(1000);
    expect(stats.absoluteChange).toBe(0);
    expect(stats.trendPerHour).toBeNull();
  });

  it("computes change, min/max and best/worst interval", () => {
    const stats = computeProfileStats([snap(100, 0), snap(120, 1), snap(110, 2), snap(140, 3)]);
    expect(stats.start).toBe(100);
    expect(stats.current).toBe(140);
    expect(stats.absoluteChange).toBe(40);
    expect(stats.percentChange).toBeCloseTo(40, 5);
    expect(stats.min).toBe(100);
    expect(stats.max).toBe(140);
    expect(stats.bestChange).toBe(30); // 110 -> 140
    expect(stats.worstChange).toBe(-10); // 120 -> 110
  });

  it("fits a positive linear trend and projects forward", () => {
    // Crescimento perfeitamente linear: +10 seguidores por hora.
    const stats = computeProfileStats([snap(100, 0), snap(110, 1), snap(120, 2), snap(130, 3)]);
    expect(stats.trendPerHour).toBeCloseTo(10, 5);
    expect(stats.volatility).toBeCloseTo(0, 5);
    expect(stats.projection24h).toBeCloseTo(130 + 10 * 24, 1);
    expect(stats.projection7d).toBeCloseTo(130 + 10 * 24 * 7, 1);
  });
});

describe("computeCandles", () => {
  const base = "2026-01-01T00:00:00.000Z";

  it("returns an empty list with no data", () => {
    expect(computeCandles([], 60)).toEqual([]);
  });

  it("groups snapshots into hourly OHLC buckets", () => {
    const snapshots = [
      snapAt(100, base, 0), // 00:00 -> bucket 1
      snapAt(110, base, 20), // 00:20 -> bucket 1
      snapAt(90, base, 40), // 00:40 -> bucket 1
      snapAt(95, base, 65), // 01:05 -> bucket 2
      snapAt(105, base, 90), // 01:30 -> bucket 2
    ];

    const candles = computeCandles(snapshots, 60);

    expect(candles).toHaveLength(2);
    expect(candles[0]).toEqual({
      periodStart: "2026-01-01T00:00:00.000Z",
      open: 100,
      high: 110,
      low: 90,
      close: 90,
    });
    expect(candles[1]).toEqual({
      periodStart: "2026-01-01T01:00:00.000Z",
      open: 95,
      high: 105,
      low: 95,
      close: 105,
    });
  });

  it("returns candles sorted chronologically regardless of input order", () => {
    const snapshots = [snapAt(200, base, 90), snapAt(100, base, 0)];
    const candles = computeCandles(snapshots, 60);
    expect(candles.map((c) => c.open)).toEqual([100, 200]);
  });
});
