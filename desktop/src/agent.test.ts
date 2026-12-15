import { EventEmitter } from "events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Agent } from "./agent";
import { Lcu, LcuError } from "./lcu";

// Cliente do LoL falso: responde GETs de uma tabela e grava os pedidos.
function fakeClient(gets: Record<string, unknown>, fail?: (method: string, path: string) => boolean) {
  const calls: [string, string, unknown?][] = [];
  const lcu = Object.assign(new EventEmitter(), {
    connect: async () => {},
    close: () => {},
    get: async (path: string) => (path in gets ? gets[path] : null),
    request: async (method: string, path: string, body?: unknown) => {
      calls.push([method, path, body]);
      if (fail?.(method, path)) throw new LcuError(400, "falhou");
      return null;
    },
  });
  return { lcu: lcu as unknown as Lcu, calls };
}

async function started(gets: Record<string, unknown>, opts: { autoAccept?: boolean; fail?: (m: string, p: string) => boolean } = {}) {
  const { lcu, calls } = fakeClient(gets, opts.fail);
  const agent = new Agent({
    autoAccept: opts.autoAccept ?? false,
    findClient: async () => ({ port: 1, password: "x" }),
    connect: () => lcu,
  });
  const ready = new Promise((r) => agent.once("change", r));
  agent.start();
  await ready;
  return { agent, lcu, calls };
}

afterEach(() => vi.useRealTimers());

const session = {
  localPlayerCellId: 0,
  myTeam: [{ cellId: 0, championId: 0, assignedPosition: "middle" }],
  theirTeam: [],
  actions: [[{ id: 7, actorCellId: 0, championId: 0, completed: false, isInProgress: true, type: "pick" }]],
  timer: { phase: "BAN_PICK", adjustedTimeLeftInPhase: 30000 },
};

describe("Agent", () => {
  it("loads who is playing and the current phase", async () => {
    const { agent } = await started({
      "/lol-summoner/v1/current-summoner": { gameName: "Leo" },
      "/lol-gameflow/v1/gameflow-phase": "ChampSelect",
      "/lol-champ-select/v1/session": session,
    });
    expect(agent.state).toMatchObject({ client: "connected", summoner: "Leo", phase: "ChampSelect" });
    expect(agent.state.champSelect?.myAction?.id).toBe(7);
    agent.stop();
  });

  it("accepts the match by itself when auto accept is on", async () => {
    const { agent, lcu, calls } = await started({ "/lol-gameflow/v1/gameflow-phase": "Matchmaking" }, { autoAccept: true });
    vi.useFakeTimers();
    lcu.emit("event", { uri: "/lol-gameflow/v1/gameflow-phase", eventType: "Update", data: "ReadyCheck" });
    lcu.emit("event", {
      uri: "/lol-matchmaking/v1/ready-check",
      eventType: "Update",
      data: { state: "InProgress", playerResponse: "None", timer: 0 },
    });
    expect(calls).toEqual([]);
    vi.advanceTimersByTime(2000);
    expect(calls).toEqual([["POST", "/lol-matchmaking/v1/ready-check/accept", undefined]]);
    agent.stop();
  });

  it("finds the match by asking the client when no ready-check event comes", async () => {
    vi.useFakeTimers();
    const gets: Record<string, unknown> = { "/lol-gameflow/v1/gameflow-phase": "Matchmaking" };
    const { agent, calls } = await started(gets, { autoAccept: true });
    gets["/lol-gameflow/v1/gameflow-phase"] = "ReadyCheck";
    gets["/lol-matchmaking/v1/ready-check"] = { state: "InProgress", playerResponse: "None", timer: 1 };
    await vi.advanceTimersByTimeAsync(1000);
    expect(agent.state.phase).toBe("ReadyCheck");
    expect(agent.state.readyCheck).toMatchObject({ state: "InProgress", response: "None" });
    // O contador nao muda quando o cliente so atualiza o tempo.
    const endsAt = agent.state.readyCheck?.endsAt;
    gets["/lol-matchmaking/v1/ready-check"] = { state: "InProgress", playerResponse: "None", timer: 2 };
    await vi.advanceTimersByTimeAsync(1000);
    expect(agent.state.readyCheck?.endsAt).toBe(endsAt);
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toEqual([["POST", "/lol-matchmaking/v1/ready-check/accept", undefined]]);
    agent.stop();
  });

  it("reads the ready check carried by the queue search event", async () => {
    const { agent, lcu } = await started({ "/lol-gameflow/v1/gameflow-phase": "ReadyCheck" });
    lcu.emit("event", {
      uri: "/lol-matchmaking/v1/search",
      eventType: "Update",
      data: { searchState: "Found", readyCheck: { state: "InProgress", playerResponse: "None", timer: 0 } },
    });
    expect(agent.state.readyCheck).toMatchObject({ state: "InProgress", response: "None" });
    agent.stop();
  });

  it("does not accept by itself when auto accept is off", async () => {
    const { agent, lcu, calls } = await started({});
    vi.useFakeTimers();
    lcu.emit("event", {
      uri: "/lol-matchmaking/v1/ready-check",
      eventType: "Update",
      data: { state: "InProgress", playerResponse: "None", timer: 0 },
    });
    vi.advanceTimersByTime(5000);
    expect(calls).toEqual([]);
    agent.stop();
  });

  it("hovers and locks only the player's own action", async () => {
    const { agent, calls } = await started({
      "/lol-gameflow/v1/gameflow-phase": "ChampSelect",
      "/lol-champ-select/v1/session": session,
    });
    await agent.run("lock", { actionId: 7, championId: 103 });
    expect(calls).toEqual([["PATCH", "/lol-champ-select/v1/session/actions/7", { championId: 103, completed: true }]]);
    await expect(agent.run("lock", { actionId: 8, championId: 103 })).rejects.toThrow("Não é a sua vez");
    await expect(agent.run("deleteEverything")).rejects.toThrow("Ação desconhecida");
    agent.stop();
  });

  it("locks in two steps when the client refuses the one-step lock", async () => {
    const { agent, calls } = await started(
      { "/lol-gameflow/v1/gameflow-phase": "ChampSelect", "/lol-champ-select/v1/session": session },
      { fail: (m, _p) => m === "PATCH" && calls.length === 1 }
    );
    await agent.run("lock", { actionId: 7, championId: 103 });
    expect(calls.map((c) => c.slice(0, 2))).toEqual([
      ["PATCH", "/lol-champ-select/v1/session/actions/7"],
      ["PATCH", "/lol-champ-select/v1/session/actions/7"],
      ["POST", "/lol-champ-select/v1/session/actions/7/complete"],
    ]);
    agent.stop();
  });

  const page = { primaryStyleId: 8000, secondaryStyleId: 8200, runes: [1, 2, 3, 4, 5, 6], shards: [7, 8, 9] };

  it("reuses its own rune page and never deletes one", async () => {
    const pages = [
      { id: 1, name: "noob.gg Ahri", current: false, isDeletable: true },
      { id: 2, name: "Minha", current: true, isDeletable: true },
    ];
    const { agent, calls } = await started({ "/lol-perks/v1/pages": pages, "/lol-perks/v1/inventory": { canAddCustomPage: false } });
    expect(await agent.run("applyRunes", { name: "Ezreal", page })).toEqual({ replaced: null });
    expect(calls).toEqual([
      [
        "PUT",
        "/lol-perks/v1/pages/1",
        expect.objectContaining({ id: 1, name: "noob.gg Ezreal", selectedPerkIds: [1, 2, 3, 4, 5, 6, 7, 8, 9] }),
      ],
      ["PUT", "/lol-perks/v1/currentpage", 1],
    ]);
    agent.stop();
  });

  it("creates a page when there is room, else uses the current one", async () => {
    const pages = [{ id: 2, name: "Pyke", current: true, isDeletable: true }];
    const roomy = await started({ "/lol-perks/v1/pages": pages, "/lol-perks/v1/inventory": { canAddCustomPage: true } });
    await roomy.agent.run("applyRunes", { name: "Ezreal", page });
    expect(roomy.calls.map((c) => c.slice(0, 2))).toEqual([["POST", "/lol-perks/v1/pages"]]);
    roomy.agent.stop();

    const full = await started({ "/lol-perks/v1/pages": pages, "/lol-perks/v1/inventory": { canAddCustomPage: false } });
    expect(await full.agent.run("applyRunes", { name: "Ezreal", page })).toEqual({ replaced: "Pyke" });
    expect(full.calls.map((c) => c.slice(0, 2))).toEqual([
      ["PUT", "/lol-perks/v1/pages/2"],
      ["PUT", "/lol-perks/v1/currentpage"],
    ]);
    full.agent.stop();
  });
});
