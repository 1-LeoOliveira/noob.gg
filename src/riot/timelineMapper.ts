import { RiotTimelineDto } from "./riotClient";

// Resume a linha do tempo de uma partida (Match-V5 timeline) por jogador:
// a ordem das habilidades, os itens comprados, os itens iniciais e por onde
// andou nos primeiros minutos. E o que a pagina de builds usa; o resto da
// linha do tempo (uns 300 KB por partida) nao e guardado.

export const PATH_MINUTES = 5; // posicoes do 1o ao 5o minuto
const START_ITEMS_BEFORE_MS = 90_000; // compras ate 1:30 contam como iniciais
const MAX_SKILLS = 18;
const MAX_ITEMS = 8;
const SKILL_KEYS = ["Q", "W", "E", "R"];

export interface TimelineSummary {
  puuid: string;
  skillOrder: string; // "QEWQQRQ..." na ordem em que upou
  itemOrder: number[]; // itens aceitos por keepItem, na ordem da 1a compra
  startItems: number[]; // tudo que comprou ate 1:30
  earlyPath: number[]; // [x1, y1, x2, y2, ...] no fim de cada minuto
}

export function summarizeTimeline(
  timeline: RiotTimelineDto,
  keepItem: (itemId: number) => boolean
): TimelineSummary[] {
  const ids = new Map<number, string>();
  for (const p of timeline.info.participants ?? []) ids.set(p.participantId, p.puuid);
  timeline.metadata.participants.forEach((puuid, i) => {
    if (!ids.has(i + 1)) ids.set(i + 1, puuid);
  });

  const skills = new Map<number, string>();
  const bought = new Map<number, { itemId: number; at: number }[]>();
  for (const frame of timeline.info.frames) {
    for (const e of frame.events) {
      const pid = e.participantId;
      if (!pid) continue;
      if (e.type === "SKILL_LEVEL_UP" && e.levelUpType !== "EVOLVE" && e.skillSlot) {
        const key = SKILL_KEYS[e.skillSlot - 1];
        if (key) skills.set(pid, (skills.get(pid) ?? "") + key);
      } else if (e.type === "ITEM_PURCHASED" && e.itemId) {
        const list = bought.get(pid) ?? [];
        list.push({ itemId: e.itemId, at: e.timestamp });
        bought.set(pid, list);
      } else if (e.type === "ITEM_UNDO" && e.beforeId) {
        // Desfez uma compra: tira a ultima compra daquele item.
        const list = bought.get(pid) ?? [];
        for (let i = list.length - 1; i >= 0; i--) {
          if (list[i].itemId === e.beforeId) {
            list.splice(i, 1);
            break;
          }
        }
      }
    }
  }

  return [...ids.entries()].map(([pid, puuid]) => {
    const purchases = bought.get(pid) ?? [];
    const itemOrder: number[] = [];
    for (const { itemId } of purchases) {
      if (itemOrder.length < MAX_ITEMS && keepItem(itemId) && !itemOrder.includes(itemId)) itemOrder.push(itemId);
    }
    const earlyPath: number[] = [];
    for (let m = 1; m <= PATH_MINUTES; m++) {
      const pos = timeline.info.frames[m]?.participantFrames[String(pid)]?.position;
      if (!pos) break;
      earlyPath.push(Math.round(pos.x), Math.round(pos.y));
    }
    return {
      puuid,
      skillOrder: (skills.get(pid) ?? "").slice(0, MAX_SKILLS),
      itemOrder,
      startItems: purchases.filter((p) => p.at < START_ITEMS_BEFORE_MS).map((p) => p.itemId),
      earlyPath,
    };
  });
}
