import { describe, expect, it } from "vitest";
import {
  campRoute,
  commonRoute,
  commonSequence,
  itemPath,
  junglePath,
  matchups,
  maxOrder,
  nearestCamp,
  skillPlan,
  TimelineGame,
  toBlueSide,
} from "./lolBuildsTimeline";

const game = (over: Partial<TimelineGame>): TimelineGame => ({
  win: true,
  teamId: 100,
  skillOrder: null,
  itemOrder: [],
  startItems: [],
  earlyPath: [],
  ...over,
});

describe("skills", () => {
  it("orders the basic abilities by when they were maxed", () => {
    expect(maxOrder("QEWQQRQEQEEREWWW")).toBe("QEW");
    // Ninguem chegou ao maximo: vai pela quantidade de pontos.
    expect(maxOrder("QWEQE")).toBe("QEW");
  });

  it("follows the most common choice level by level", () => {
    expect(commonSequence(["QEW", "QEW", "QWE", "EQW"], 3)).toBe("QEW");
    expect(commonSequence(["QW", "QE", "QE"], 5)).toBe("QE");
  });

  it("sums up start, priority and the full order", () => {
    const plan = skillPlan([
      game({ skillOrder: "QEWQQRQEQEEREWWW" }),
      game({ skillOrder: "QEWQQRQEQEEREWWW", win: false }),
      game({ skillOrder: "QWEWWRWWQRQQEEEE" }),
      game({ skillOrder: "Q" }),
    ]);
    expect(plan.games).toBe(3);
    expect(plan.start[0]).toEqual({ key: "QEW", games: 2, wins: 1 });
    expect(plan.priority[0]).toEqual({ key: "QEW", games: 2, wins: 1 });
    expect(plan.sequence).toBe("QEWQQRQEQEEREWW");
  });
});

describe("itemPath", () => {
  it("counts start items without trinkets and the order of the first three items", () => {
    const boots = (id: number) => id === 3006;
    const path = itemPath(
      [
        game({ startItems: [2003, 1055, 3340], itemOrder: [6672, 3006, 3031, 3036] }),
        game({ startItems: [1055, 2003], itemOrder: [6672, 3031, 3036], win: false }),
        game({ startItems: [1036], itemOrder: [3031] }),
      ],
      boots
    );
    expect(path.starts[0]).toEqual({ key: [1055, 2003], games: 2, wins: 1 });
    expect(path.orders).toEqual([{ key: [6672, 3031, 3036], games: 2, wins: 1 }]);
    expect(path.firstItems[0]).toEqual({ key: 6672, games: 2, wins: 1 });
  });
});

describe("jungle path", () => {
  it("mirrors the red side onto the blue side", () => {
    // Vermelho do lado vermelho vira o vermelho do lado azul.
    const p = toBlueSide(7102, 10901, 200);
    expect(nearestCamp(p.x, p.y)).toBe("red");
    expect(nearestCamp(7400, 7400)).toBeNull(); // meio do mapa
  });

  it("turns the minute positions into a camp route", () => {
    const blueStart = game({ earlyPath: [3900, 7900, 2100, 8400, 3800, 6400, 3800, 6400] });
    expect(campRoute(blueStart)).toEqual(["blue", "gromp", "wolves"]);
    const redSideRed = game({ teamId: 200, earlyPath: [7102, 10901, 6317, 12146, 7852, 9563] });
    expect(campRoute(redSideRed)).toEqual(["red", "krugs", "raptors"]);
  });

  it("follows the most common next camp among those who went the same way", () => {
    const r = (route: string[]) => ({ win: true, route });
    const steps = commonRoute([r(["red", "krugs"]), r(["red", "krugs"]), r(["red", "raptors"]), r(["blue", "gromp"])], 2);
    expect(steps.map((s) => [s.key, s.games])).toEqual([
      ["red", 3],
      ["krugs", 2],
    ]);
  });

  it("counts starts and routes", () => {
    const red = [7862, 4111, 8532, 2738, 7062, 5326];
    const path = junglePath([
      game({ earlyPath: red }),
      game({ earlyPath: red, win: false }),
      game({ earlyPath: red }),
      game({ earlyPath: [3871, 7901, 2091, 8428] }),
      game({ earlyPath: [] }),
    ]);
    expect(path.games).toBe(4);
    expect(path.starts[0]).toEqual({ key: "red", games: 3, wins: 2 });
    expect(path.route).toEqual([
      { key: "red", games: 3, wins: 2 },
      { key: "krugs", games: 3, wins: 2 },
      { key: "raptors", games: 3, wins: 2 },
    ]);
  });
});

describe("matchups", () => {
  it("counts the champion's results against the lane opponent", () => {
    const mine = [
      { matchId: "1", teamId: 100, win: true, championId: 81 },
      { matchId: "2", teamId: 200, win: false, championId: 81 },
      { matchId: "3", teamId: 100, win: true, championId: 81 },
      { matchId: "4", teamId: 100, win: true, championId: 81 },
    ];
    const opponents = [
      { matchId: "1", teamId: 200, championId: 222 },
      { matchId: "2", teamId: 100, championId: 222 },
      { matchId: "3", teamId: 200, championId: 222 },
      { matchId: "4", teamId: 200, championId: 51 },
    ];
    expect(matchups(mine, opponents, 1)).toEqual([
      { key: 222, games: 3, wins: 2 },
      { key: 51, games: 1, wins: 1 },
    ]);
    expect(matchups(mine, opponents, 2)).toEqual([{ key: 222, games: 3, wins: 2 }]);
  });
});
