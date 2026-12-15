import { describe, expect, it } from "vitest";
import { RiotTimelineDto } from "./riotClient";
import { summarizeTimeline } from "./timelineMapper";

type Ev = RiotTimelineDto["info"]["frames"][number]["events"][number];

function timeline(events: Ev[][], positions: Record<number, { x: number; y: number }>[] = []): RiotTimelineDto {
  const frames = Array.from({ length: Math.max(events.length, positions.length) }, (_, i) => ({
    timestamp: i * 60_000,
    events: events[i] ?? [],
    participantFrames: Object.fromEntries(
      Object.entries(positions[i] ?? {}).map(([pid, position]) => [pid, { participantId: Number(pid), position }])
    ),
  }));
  return {
    metadata: { matchId: "BR1_1", participants: ["p1", "p2"] },
    info: { participants: [{ participantId: 1, puuid: "p1" }, { participantId: 2, puuid: "p2" }], frames },
  };
}

const level = (pid: number, slot: number, at = 100_000, type = "NORMAL"): Ev => ({
  type: "SKILL_LEVEL_UP",
  timestamp: at,
  participantId: pid,
  skillSlot: slot,
  levelUpType: type,
});
const buy = (pid: number, itemId: number, at: number): Ev => ({ type: "ITEM_PURCHASED", timestamp: at, participantId: pid, itemId });

describe("summarizeTimeline", () => {
  it("keeps each player's skill order, ignoring evolutions", () => {
    const [p1, p2] = summarizeTimeline(
      timeline([[level(1, 1), level(1, 3), level(2, 2)], [level(1, 2), level(1, 1, 200_000, "EVOLVE"), level(1, 4)]]),
      () => true
    );
    expect(p1.skillOrder).toBe("QEWR");
    expect(p2.skillOrder).toBe("W");
  });

  it("lists start items, the kept items in order of first purchase, and undoes purchases", () => {
    const [p1] = summarizeTimeline(
      timeline([
        [buy(1, 1055, 5_000), buy(1, 2003, 6_000), buy(1, 2003, 7_000), { type: "ITEM_UNDO", timestamp: 8_000, participantId: 1, beforeId: 2003 }],
        [buy(1, 3006, 400_000), buy(1, 6672, 600_000), buy(1, 3006, 700_000), buy(1, 3031, 900_000)],
      ]),
      (id) => id >= 3000
    );
    expect(p1.startItems).toEqual([1055, 2003]);
    expect(p1.itemOrder).toEqual([3006, 6672, 3031]);
  });

  it("records the position at the end of each of the first minutes", () => {
    const [p1, p2] = summarizeTimeline(
      timeline([], [{ 1: { x: 500, y: 500 } }, { 1: { x: 7800.4, y: 4000 } }, { 1: { x: 8400, y: 2600 } }]),
      () => true
    );
    expect(p1.earlyPath).toEqual([7800, 4000, 8400, 2600]);
    expect(p2.earlyPath).toEqual([]);
  });
});
