import { EventEmitter } from "events";
import { Lcu, LcuError } from "./lcu";

// Cliente do LoL simulado, para testar a tela do celular sem o jogo aberto
// (npm run agent -- --demo). Segue o roteiro: fila, partida encontrada,
// selecao com banimento e escolha, preparacao.

export function demoClient(): Lcu {
  const ev = new EventEmitter();
  let phase = "Matchmaking";
  let ready: Record<string, unknown> | null = null;
  const pages = [{ id: 1, name: "Minha página", current: true, isDeletable: true, primaryStyleId: 8100, selectedPerkIds: [8112] }];
  const session = {
    localPlayerCellId: 2,
    myTeam: [
      { cellId: 0, championId: 0, championPickIntent: 0, assignedPosition: "top" },
      { cellId: 1, championId: 64, championPickIntent: 0, assignedPosition: "jungle" },
      { cellId: 2, championId: 0, championPickIntent: 0, assignedPosition: "middle", spell1Id: 4, spell2Id: 14 },
      { cellId: 3, championId: 0, championPickIntent: 222, assignedPosition: "bottom" },
      { cellId: 4, championId: 0, championPickIntent: 0, assignedPosition: "utility" },
    ],
    theirTeam: [5, 6, 7, 8, 9].map((cellId) => ({ cellId, championId: cellId === 6 ? 121 : 0 })),
    actions: [
      [{ id: 10, actorCellId: 2, championId: 0, completed: false, isAllyAction: true, isInProgress: true, type: "ban" }],
      [{ id: 11, actorCellId: 2, championId: 0, completed: false, isAllyAction: true, isInProgress: false, type: "pick" }],
    ],
    timer: { phase: "BAN_PICK", adjustedTimeLeftInPhase: 30_000 },
  };
  const emit = (uri: string, data: unknown, eventType = "Update") => ev.emit("event", { uri, eventType, data });
  const setPhase = (p: string) => {
    phase = p;
    emit("/lol-gameflow/v1/gameflow-phase", p);
  };
  const sendSession = () => emit("/lol-champ-select/v1/session", structuredClone(session));
  const action = (id: number) => session.actions.flat().find((a) => a.id === id)!;

  // Partida encontrada 8 s depois de abrir (e de novo depois de recusar).
  const findMatch = () =>
    setTimeout(() => {
      setPhase("ReadyCheck");
      ready = { state: "InProgress", playerResponse: "None", timer: 0 };
      emit("/lol-matchmaking/v1/ready-check", ready);
    }, 8000);
  findMatch();

  const lcu = Object.assign(ev, {
    connect: async () => {},
    close: () => {},
    async get(path: string) {
      if (path === "/lol-summoner/v1/current-summoner") return { gameName: "Demo" };
      if (path === "/lol-gameflow/v1/gameflow-phase") return phase;
      if (path === "/lol-matchmaking/v1/ready-check") return ready;
      if (path === "/lol-champ-select/v1/session") return phase === "ChampSelect" ? session : null;
      if (path.endsWith("pickable-champion-ids")) return [1, 7, 61, 103, 112, 134, 157, 245, 517, 777, 893, 64, 222];
      if (path.endsWith("bannable-champion-ids")) return [1, 7, 61, 103, 112, 134, 157, 245, 517, 777, 893, 238, 91];
      if (path === "/lol-perks/v1/pages") return pages;
      if (path === "/lol-perks/v1/inventory") return { canAddCustomPage: pages.length < 2 };
      return null;
    },
    async request(method: string, path: string, body?: unknown) {
      if (path.endsWith("/ready-check/accept")) {
        ready = { state: "InProgress", playerResponse: "Accepted", timer: 3 };
        emit("/lol-matchmaking/v1/ready-check", ready);
        setTimeout(() => {
          setPhase("ChampSelect");
          emit("/lol-matchmaking/v1/ready-check", null, "Delete");
          sendSession();
        }, 4000);
        return null;
      }
      if (path.endsWith("/ready-check/decline")) {
        ready = { state: "InProgress", playerResponse: "Declined", timer: 0 };
        emit("/lol-matchmaking/v1/ready-check", ready);
        setTimeout(() => {
          setPhase("Matchmaking");
          emit("/lol-matchmaking/v1/ready-check", null, "Delete");
          findMatch();
        }, 2500);
        return null;
      }
      const m = path.match(/actions\/(\d+)(\/complete)?$/);
      if (m) {
        const a = action(Number(m[1]));
        if (method === "PATCH") a.championId = (body as { championId: number }).championId;
        if (m[2] || (body as { completed?: boolean } | undefined)?.completed) {
          a.completed = true;
          a.isInProgress = false;
          if (a.type === "ban") {
            action(11).isInProgress = true;
          } else {
            session.myTeam[2].championId = a.championId;
            session.timer = { phase: "FINALIZATION", adjustedTimeLeftInPhase: 45_000 };
          }
        }
        if (a.type === "pick" && !a.completed) session.myTeam[2].championPickIntent = a.championId;
        session.timer.adjustedTimeLeftInPhase = Math.max(5_000, session.timer.adjustedTimeLeftInPhase - 3_000);
        sendSession();
        return null;
      }
      if (path.endsWith("/my-selection")) {
        const b = body as { spell1Id: number; spell2Id: number };
        Object.assign(session.myTeam[2], b);
        sendSession();
        return null;
      }
      if (path === "/lol-perks/v1/pages" && method === "POST") {
        if (pages.length >= 2) throw new LcuError(400, "Max pages reached");
        pages.forEach((p) => (p.current = false));
        pages.push({ id: Date.now(), ...(body as { name: string }), current: true, isDeletable: true, primaryStyleId: 0, selectedPerkIds: [] });
        return null;
      }
      const put = path.match(/\/lol-perks\/v1\/pages\/(\d+)$/);
      if (put && method === "PUT") {
        const page = pages.find((p) => p.id === Number(put[1]));
        if (page) Object.assign(page, { name: (body as { name: string }).name });
        return null;
      }
      if (path === "/lol-perks/v1/currentpage" && method === "PUT") {
        pages.forEach((p) => (p.current = p.id === body));
        return null;
      }
      const del = path.match(/\/lol-perks\/v1\/pages\/(\d+)$/);
      if (del && method === "DELETE") {
        pages.splice(pages.findIndex((p) => p.id === Number(del[1])), 1);
        return null;
      }
      return null;
    },
  });
  return lcu as unknown as Lcu;
}
