import { describe, expect, it, vi } from "vitest";

vi.mock("../db", () => ({ prisma: {} }));

import {
  aggregateBuilds,
  BuildGame,
  classifyItem,
  ItemCatalog,
  normalizePosition,
  patchOf,
  summarizeChampions,
} from "./lolBuilds";

// Catalogo falso: 3xxx/6xxx completos, 30xx botas, o resto componente.
const catalog: ItemCatalog = (id) =>
  [3006, 3020, 3047].includes(id) ? "boots" : id >= 3000 && id < 7000 ? "legendary" : "other";

function game(win: boolean, items: number[], extra: Partial<BuildGame> = {}): BuildGame {
  return {
    win,
    items: [...items, 0, 0, 0, 0, 0, 0].slice(0, 6).concat(3340),
    summonerSpells: [4, 14],
    keystoneId: 8112,
    primaryStyleId: 8100,
    secondaryStyleId: 8200,
    runes: [8112, 8139, 8138, 8135, 8226, 8210],
    shards: [5008, 5008, 5011],
    ...extra,
  };
}

describe("classifyItem", () => {
  it("tells completed items, boots and components apart", () => {
    expect(classifyItem({ gold: { total: 2900 }, tags: ["Damage"] })).toBe("legendary");
    expect(classifyItem({ gold: { total: 1100 }, tags: ["Boots"] })).toBe("boots");
    expect(classifyItem({ gold: { total: 300 }, tags: ["Boots"] })).toBe("other");
    expect(classifyItem({ gold: { total: 1300 }, tags: ["Damage"], into: ["6655"] })).toBe("other");
    expect(classifyItem({ gold: { total: 2500 }, tags: ["Consumable"] })).toBe("other");
    expect(classifyItem({ gold: { total: 450 }, tags: ["Lane"] })).toBe("other");
    expect(classifyItem(undefined)).toBe("other");
  });
});

describe("patchOf", () => {
  it("keeps the major and minor numbers", () => {
    expect(patchOf("15.24.734.7485")).toBe("15.24");
  });
});

describe("aggregateBuilds", () => {
  it("counts items, the most common trio, boots, runes and spells with wins", () => {
    const games = [
      game(true, [6655, 3020, 4645, 3089, 1058]),
      game(true, [6655, 3020, 4645, 3157]),
      game(false, [6655, 3006, 4645, 3089], { summonerSpells: [14, 4] }),
      game(false, [3157], { runes: [], shards: [] }),
    ];
    const r = aggregateBuilds(games, catalog);

    expect(r.games).toBe(4);
    expect(r.wins).toBe(2);
    // 6655 e 4645 em 3 partidas; o componente 1058 nao conta.
    expect(r.items[0]).toMatchObject({ games: 3, wins: 2 });
    expect(r.items.map((i) => i.key)).not.toContain(1058);
    expect(r.coreBuilds[0]).toMatchObject({ key: [3089, 4645, 6655], games: 2, wins: 1 });
    expect(r.boots[0]).toMatchObject({ key: 3020, games: 2, wins: 2 });
    // Partida sem bota conta como "sem botas" (0).
    expect(r.boots.find((b) => b.key === 0)).toMatchObject({ games: 1, wins: 0 });
    // Paginas sem runas completas (partidas antigas) ficam de fora.
    expect(r.runePages[0]).toMatchObject({ games: 3, wins: 2 });
    // Flash e Teleporte na ordem que for contam como a mesma dupla.
    expect(r.spells[0]).toMatchObject({ key: [4, 14], games: 4 });
  });

  it("returns empty lists without games", () => {
    const r = aggregateBuilds([], catalog);
    expect(r).toMatchObject({ games: 0, wins: 0, items: [], coreBuilds: [], boots: [], runePages: [], spells: [] });
  });
});

describe("summarizeChampions", () => {
  const rows = [
    { championId: 81, position: "BOTTOM", games: 30, wins: 18 },
    { championId: 81, position: "MIDDLE", games: 6, wins: 2 },
    { championId: 81, position: null, games: 1, wins: 1 },
    { championId: 64, position: "JUNGLE", games: 20, wins: 10 },
  ];

  it("adds up every role and lists the roles by games", () => {
    const [ezreal, lee] = summarizeChampions(rows, null);
    expect(ezreal).toMatchObject({ championId: 81, games: 37, wins: 21 });
    expect(ezreal.positions).toEqual([
      { position: "BOTTOM", games: 30 },
      { position: "MIDDLE", games: 6 },
    ]);
    expect(lee).toMatchObject({ championId: 64, games: 20 });
  });

  it("keeps only champions played in the chosen role, with that role's numbers", () => {
    const mids = summarizeChampions(rows, "MIDDLE");
    expect(mids).toHaveLength(1);
    expect(mids[0]).toMatchObject({ championId: 81, games: 6, wins: 2 });
  });

  it("accepts only known roles", () => {
    expect(normalizePosition("middle")).toBe("MIDDLE");
    expect(normalizePosition("ARAM")).toBeNull();
    expect(normalizePosition(undefined)).toBeNull();
  });
});
