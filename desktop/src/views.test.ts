import { describe, expect, it } from "vitest";
import { champSelectView, readyCheckView, runePageBody } from "./views";
import { parseCommandLine, parseLockfile } from "./lcu";

describe("client discovery", () => {
  it("reads the lockfile and the process command line", () => {
    expect(parseLockfile("LeagueClient:1234:54321:abc-DEF_1:https")).toEqual({ port: 54321, password: "abc-DEF_1" });
    expect(parseLockfile("")).toBeNull();
    expect(
      parseCommandLine('"C:/Riot Games/LeagueClientUx.exe" "--remoting-auth-token=s3cr3t" "--app-port=61000" --x')
    ).toEqual({ port: 61000, password: "s3cr3t" });
    expect(parseCommandLine("")).toBeNull();
  });
});

describe("readyCheckView", () => {
  it("counts down from when the check appeared", () => {
    expect(readyCheckView({ state: "InProgress", playerResponse: "None", timer: 4 }, 1000)).toEqual({
      state: "InProgress",
      response: "None",
      endsAt: 9000,
    });
    expect(readyCheckView({ state: "Invalid" }, 0)).toBeNull();
    expect(readyCheckView(null, 0)).toBeNull();
  });
});

describe("champSelectView", () => {
  const session = {
    localPlayerCellId: 1,
    myTeam: [
      { cellId: 0, championId: 64, assignedPosition: "jungle", gameName: "Ally" },
      { cellId: 1, championId: 0, championPickIntent: 103, assignedPosition: "middle", spell1Id: 4, spell2Id: 14 },
    ],
    theirTeam: [{ cellId: 5, championId: 0 }],
    actions: [
      [
        { id: 1, actorCellId: 1, championId: 238, completed: true, isAllyAction: true, isInProgress: false, type: "ban" },
        { id: 2, actorCellId: 5, championId: 157, completed: true, isAllyAction: false, isInProgress: false, type: "ban" },
      ],
      [{ id: 3, actorCellId: 0, championId: 64, completed: true, isAllyAction: true, isInProgress: false, type: "pick" }],
      [{ id: 4, actorCellId: 1, championId: 103, completed: false, isAllyAction: true, isInProgress: true, type: "pick" }],
    ],
    timer: { phase: "BAN_PICK", adjustedTimeLeftInPhase: 25_000 },
  };

  it("finds the player's open action, bans, teams and timer", () => {
    const v = champSelectView(session, 1000)!;
    expect(v.phase).toBe("BAN_PICK");
    expect(v.endsAt).toBe(26_000);
    expect(v.myAction).toEqual({ id: 4, type: "pick", championId: 103, inProgress: true });
    expect(v.pickLocked).toBe(false);
    expect(v.bans).toEqual({ ally: [238], enemy: [157] });
    expect(v.position).toBe("MIDDLE");
    expect(v.spells).toEqual([4, 14]);
    expect(v.myTeam.map((p) => [p.position, p.isMe, p.name])).toEqual([
      ["JUNGLE", false, "Ally"],
      ["MIDDLE", true, null],
    ]);
  });

  it("knows it is the player's turn even when the client does not say so", () => {
    const quiet = {
      ...session,
      actions: [
        session.actions[0],
        session.actions[1],
        [{ ...session.actions[2][0], isInProgress: false }],
      ],
    };
    expect(champSelectView(quiet, 0)!.myAction?.inProgress).toBe(true);
    // Antes da vez (o grupo anterior ainda aberto) e no planejamento: ainda nao.
    const waiting = { ...quiet, actions: [[{ ...session.actions[1][0], completed: false }], quiet.actions[2]] };
    expect(champSelectView(waiting, 0)!.myAction?.inProgress).toBe(false);
    expect(champSelectView({ ...quiet, timer: { phase: "PLANNING" } }, 0)!.myAction?.inProgress).toBe(false);
  });

  it("marks the pick as locked once it is completed", () => {
    const done = { ...session, actions: [[{ ...session.actions[2][0], completed: true, isInProgress: false }]] };
    const v = champSelectView(done, 0)!;
    expect(v.myAction).toBeNull();
    expect(v.pickLocked).toBe(true);
  });
});

describe("runePageBody", () => {
  it("puts the six runes before the three shards", () => {
    expect(
      runePageBody("Ezreal", {
        primaryStyleId: 8000,
        secondaryStyleId: 8200,
        runes: [8010, 9111, 9104, 8299, 8226, 8210],
        shards: [5005, 5008, 5011],
      })
    ).toEqual({
      name: "noob.gg Ezreal",
      primaryStyleId: 8000,
      subStyleId: 8200,
      selectedPerkIds: [8010, 9111, 9104, 8299, 8226, 8210, 5005, 5008, 5011],
      current: true,
    });
    expect(() => runePageBody("x", { primaryStyleId: 8000, secondaryStyleId: 8200, runes: [], shards: [] })).toThrow();
  });
});
