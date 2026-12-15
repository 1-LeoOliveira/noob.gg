import axios from "axios";
import { prisma } from "../db";
import { isValidPlatform } from "../riot/riotClient";
import { itemPath, junglePath, matchups, skillPlan, TimelineGame } from "./lolBuildsTimeline";
import { BUILD_PLATFORMS, BUILD_QUEUE } from "./lolCollect";
import { InvalidPlatformError } from "./lolService";

// Builds dos Desafiantes: agrega as partidas Solo/Duo coletadas (lolCollect)
// dos jogadores que estao hoje no ranking de cada servidor, no patch atual.
// Nao chama a API da Riot: so o banco e o Data Dragon (itens).

const POSITIONS = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"] as const;
// Com menos partidas que isso no patch atual, soma o patch anterior.
const MIN_GAMES_FOR_ONE_PATCH = 10;
const MAX_ROWS = 1500;
const RECENT_GAMES = 20;
// Confrontos: partidas do campeao lidas e minimo de partidas por adversario.
const MAX_MATCHUP_GAMES = 2000;
const MIN_MATCHUP_GAMES = 3;

// ------------------------------------------------------- Itens (Data Dragon)

export type ItemKind = "legendary" | "boots" | "other";
export type ItemCatalog = (itemId: number) => ItemKind;

interface DDItem {
  gold?: { total?: number; purchasable?: boolean };
  tags?: string[];
  into?: string[];
  consumed?: boolean;
}

// Item completo: nao vira outro item, custa 2000+ e nao e bota nem consumivel.
// Bota: qualquer bota que nao seja a basica (300 de ouro).
export function classifyItem(item: DDItem | undefined): ItemKind {
  if (!item) return "other";
  const tags = item.tags ?? [];
  const total = item.gold?.total ?? 0;
  if (tags.includes("Boots")) return total > 300 ? "boots" : "other";
  if (tags.includes("Consumable") || tags.includes("Trinket") || item.consumed) return "other";
  if ((item.into?.length ?? 0) > 0) return "other";
  return total >= 2000 ? "legendary" : "other";
}

let catalogCache: { at: number; catalog: ItemCatalog } | null = null;
const CATALOG_TTL_MS = 6 * 60 * 60_000;

export async function itemCatalog(): Promise<ItemCatalog> {
  if (catalogCache && Date.now() - catalogCache.at < CATALOG_TTL_MS) return catalogCache.catalog;
  const dd = "https://ddragon.leagueoflegends.com";
  const { data: versions } = await axios.get<string[]>(`${dd}/api/versions.json`, { timeout: 8000 });
  const { data: file } = await axios.get<{ data: Record<string, DDItem> }>(
    `${dd}/cdn/${versions[0]}/data/en_US/item.json`,
    { timeout: 8000 }
  );
  const kinds = new Map<number, ItemKind>();
  for (const [id, item] of Object.entries(file.data)) kinds.set(Number(id), classifyItem(item));
  const catalog: ItemCatalog = (id) => kinds.get(id) ?? "other";
  catalogCache = { at: Date.now(), catalog };
  return catalog;
}

// ---------------------------------------------------------------- Agregacao

export interface BuildGame {
  win: boolean;
  items: number[]; // 7 posicoes; a ultima e o trinket
  summonerSpells: number[];
  keystoneId: number | null;
  primaryStyleId: number | null;
  secondaryStyleId: number | null;
  runes: number[];
  shards: number[];
}

export interface Tally<K> {
  key: K;
  games: number;
  wins: number;
}

function tally<K>(games: BuildGame[], keysOf: (g: BuildGame) => K[], keyId: (k: K) => string, top: number) {
  const map = new Map<string, Tally<K>>();
  for (const g of games) {
    for (const k of keysOf(g)) {
      const id = keyId(k);
      const t = map.get(id) ?? { key: k, games: 0, wins: 0 };
      t.games++;
      if (g.win) t.wins++;
      map.set(id, t);
    }
  }
  return [...map.values()].sort((a, b) => b.games - a.games || b.wins - a.wins).slice(0, top);
}

function combos3(items: number[]): number[][] {
  const out: number[][] = [];
  for (let i = 0; i < items.length; i++)
    for (let j = i + 1; j < items.length; j++)
      for (let k = j + 1; k < items.length; k++) out.push([items[i], items[j], items[k]]);
  return out;
}

// Junta as partidas de um campeao numa rota: itens completos mais usados, o
// trio de itens que mais aparece junto (sem a ordem de compra, que exigiria
// a linha do tempo da partida), botas, paginas de runas e feiticos.
export function aggregateBuilds(games: BuildGame[], catalog: ItemCatalog) {
  const legendaries = (g: BuildGame) =>
    [...new Set(g.items.slice(0, 6).filter((id) => id > 0 && catalog(id) === "legendary"))].sort((a, b) => a - b);
  // 0 = terminou a partida sem bota (alguns campeoes trocam a bota por outro item).
  const boots = (g: BuildGame) => [g.items.slice(0, 6).find((id) => id > 0 && catalog(id) === "boots") ?? 0];

  return {
    games: games.length,
    wins: games.filter((g) => g.win).length,
    coreBuilds: tally(games, (g) => combos3(legendaries(g)), (k) => k.join(","), 3),
    items: tally(games, legendaries, String, 10),
    boots: tally(games, boots, String, 3),
    runePages: tally(
      games,
      (g) =>
        g.runes.length === 6
          ? [
              {
                primaryStyleId: g.primaryStyleId,
                secondaryStyleId: g.secondaryStyleId,
                runes: g.runes,
                shards: g.shards,
              },
            ]
          : [],
      (k) => `${k.runes.join(",")}|${k.shards.join(",")}`,
      3
    ),
    spells: tally(
      games,
      (g) => [[...g.summonerSpells].sort((a, b) => a - b)],
      (k) => k.join(","),
      3
    ),
  };
}

// --------------------------------------------------------------- Consultas

export function patchOf(gameVersion: string) {
  return gameVersion.split(".").slice(0, 2).join(".");
}

function resolvePlatforms(raw: string): string[] {
  const p = raw.trim().toLowerCase();
  if (p === "" || p === "all") return [...BUILD_PLATFORMS];
  if (!isValidPlatform(p) || !(BUILD_PLATFORMS as readonly string[]).includes(p)) {
    throw new InvalidPlatformError(raw);
  }
  return [p];
}

interface LadderInfo {
  rank: number;
  leaguePoints: number;
  platform: string;
}

// Jogadores no ranking hoje (lista guardada pelo ranking, sem chamar a Riot).
async function ladderPlayers(platforms: string[]) {
  const rows = await prisma.lolLadder.findMany({
    where: { id: { in: platforms.map((p) => `${p}:RANKED_SOLO_5x5`) } },
  });
  const players = new Map<string, LadderInfo>();
  for (const row of rows) {
    const entries = row.entries as unknown as { puuid: string; leaguePoints: number }[];
    entries.forEach((e, i) => players.set(e.puuid, { rank: i + 1, leaguePoints: e.leaguePoints, platform: row.platform }));
  }
  return players;
}

// Patch atual e o anterior, pela partida coletada mais recente.
async function recentPatches(platforms: string[]): Promise<string[]> {
  const latest = await prisma.lolMatch.findFirst({
    where: { platform: { in: platforms }, queueId: BUILD_QUEUE, collected: true },
    orderBy: { gameStartAt: "desc" },
    select: { gameVersion: true },
  });
  if (!latest) return [];
  const current = patchOf(latest.gameVersion);
  const previous = await prisma.lolMatch.findFirst({
    where: {
      platform: { in: platforms },
      queueId: BUILD_QUEUE,
      collected: true,
      NOT: { gameVersion: { startsWith: `${current}.` } },
    },
    orderBy: { gameStartAt: "desc" },
    select: { gameVersion: true },
  });
  return previous ? [current, patchOf(previous.gameVersion)] : [current];
}

function matchFilter(platforms: string[], patches: string[]) {
  return {
    platform: { in: platforms },
    queueId: BUILD_QUEUE,
    isRemake: false,
    OR: patches.map((p) => ({ gameVersion: { startsWith: `${p}.` } })),
  };
}

export interface ChampionRoleRow {
  championId: number;
  position: string | null;
  games: number;
  wins: number;
}

export function normalizePosition(raw: string | undefined): string | null {
  const p = raw?.trim().toUpperCase();
  return p && (POSITIONS as readonly string[]).includes(p) ? p : null;
}

// Junta as contagens por campeao e rota. Com uma rota escolhida, so ficam os
// campeoes jogados nela, com os numeros daquela rota.
export function summarizeChampions(rows: ChampionRoleRow[], position: string | null) {
  const map = new Map<
    number,
    { championId: number; games: number; wins: number; positions: { position: string; games: number }[] }
  >();
  for (const r of rows) {
    const c = map.get(r.championId) ?? { championId: r.championId, games: 0, wins: 0, positions: [] };
    if (!position || r.position === position) {
      c.games += r.games;
      c.wins += r.wins;
    }
    if (r.position && (POSITIONS as readonly string[]).includes(r.position)) {
      c.positions.push({ position: r.position, games: r.games });
    }
    map.set(r.championId, c);
  }
  return [...map.values()]
    .filter((c) => c.games > 0)
    .map((c) => ({ ...c, positions: c.positions.sort((a, b) => b.games - a.games) }))
    .sort((a, b) => b.games - a.games);
}

// Lista de campeoes com partidas dos Desafiantes no patch atual, com a rota
// em que cada um foi jogado. rawPosition filtra uma rota (TOP, JUNGLE...).
export async function getBuildsOverview(rawPlatform: string, rawPosition?: string) {
  const platforms = resolvePlatforms(rawPlatform);
  const position = normalizePosition(rawPosition);
  const [players, patches] = await Promise.all([ladderPlayers(platforms), recentPatches(platforms)]);
  if (patches.length === 0 || players.size === 0) {
    return { platforms, position, patch: null, games: 0, champions: [] };
  }
  const where = {
    puuid: { in: [...players.keys()] },
    match: matchFilter(platforms, patches.slice(0, 1)),
  };
  const [all, won] = await Promise.all([
    prisma.lolParticipant.groupBy({ by: ["championId", "position"], where, _count: { _all: true } }),
    prisma.lolParticipant.groupBy({
      by: ["championId", "position"],
      where: { ...where, win: true },
      _count: { _all: true },
    }),
  ]);
  const key = (r: { championId: number; position: string | null }) => `${r.championId}:${r.position}`;
  const wins = new Map(won.map((w) => [key(w), w._count._all]));
  const champions = summarizeChampions(
    all.map((r) => ({
      championId: r.championId,
      position: r.position,
      games: r._count._all,
      wins: wins.get(key(r)) ?? 0,
    })),
    position
  );
  return {
    platforms,
    position,
    patch: patches[0],
    games: champions.reduce((n, c) => n + c.games, 0),
    champions,
  };
}

// Partidas da linha do tempo (so as coletadas tem): habilidades, ordem de
// compra e, na selva, o caminho dos primeiros minutos.
function timelineSummary(games: TimelineGame[], position: string | null, catalog: ItemCatalog) {
  const withTimeline = games.filter((g) => g.skillOrder !== null);
  return {
    games: withTimeline.length,
    skills: skillPlan(withTimeline),
    items: itemPath(withTimeline, (id) => catalog(id) === "boots"),
    jungle: position === "JUNGLE" ? junglePath(withTimeline) : null,
  };
}

// Resultado do campeao contra cada adversario da rota. Usa todos os jogadores
// das partidas coletadas (sao todas de elo Desafiante), nao so quem esta no
// ranking, para ter mais partidas por confronto.
async function laneMatchups(championId: number, position: string, platforms: string[], patches: string[]) {
  const match = { ...matchFilter(platforms, patches), collected: true };
  const mine = await prisma.lolParticipant.findMany({
    where: { championId, position, match },
    select: { matchId: true, teamId: true, win: true, championId: true },
    orderBy: { match: { gameStartAt: "desc" } },
    take: MAX_MATCHUP_GAMES,
  });
  if (mine.length === 0) return { games: 0, wins: 0, opponents: [] };
  const opponents = await prisma.lolParticipant.findMany({
    where: { matchId: { in: mine.map((m) => m.matchId) }, position, NOT: { championId } },
    select: { matchId: true, teamId: true, championId: true },
  });
  return {
    games: mine.length,
    wins: mine.filter((m) => m.win).length,
    opponents: matchups(mine, opponents, MIN_MATCHUP_GAMES),
  };
}

export async function getChampionBuilds(
  championId: number,
  rawPlatform: string,
  rawPosition: string | undefined,
  opts: { catalog?: ItemCatalog } = {}
) {
  const platforms = resolvePlatforms(rawPlatform);
  const [players, allPatches, catalog] = await Promise.all([
    ladderPlayers(platforms),
    recentPatches(platforms),
    opts.catalog ? Promise.resolve(opts.catalog) : itemCatalog(),
  ]);
  const empty = {
    championId,
    platforms,
    patches: allPatches.slice(0, 1),
    position: null as string | null,
    positions: [] as { position: string; games: number }[],
    ...aggregateBuilds([], catalog),
    timeline: timelineSummary([], null, catalog),
    matchups: { games: 0, wins: 0, opponents: [] as { key: number; games: number; wins: number }[] },
    recent: [] as unknown[],
  };
  if (allPatches.length === 0 || players.size === 0) return empty;

  const load = (patches: string[]) =>
    prisma.lolParticipant.findMany({
      where: { championId, puuid: { in: [...players.keys()] }, match: matchFilter(platforms, patches) },
      include: { match: { select: { id: true, platform: true, gameStartAt: true, durationSeconds: true } } },
      orderBy: { match: { gameStartAt: "desc" } },
      take: MAX_ROWS,
    });

  let patches = allPatches.slice(0, 1);
  let rows = await load(patches);
  if (rows.length < MIN_GAMES_FOR_ONE_PATCH && allPatches.length > 1) {
    patches = allPatches;
    rows = await load(patches);
  }
  if (rows.length === 0) return { ...empty, patches };

  const byPosition = new Map<string, number>();
  for (const r of rows) if (r.position) byPosition.set(r.position, (byPosition.get(r.position) ?? 0) + 1);
  const positions = [...byPosition.entries()]
    .filter(([p]) => (POSITIONS as readonly string[]).includes(p))
    .map(([position, games]) => ({ position, games }))
    .sort((a, b) => b.games - a.games);

  const wanted = rawPosition?.toUpperCase();
  const position = positions.find((p) => p.position === wanted)?.position ?? positions[0]?.position ?? null;
  const chosen = position ? rows.filter((r) => r.position === position) : rows;

  const [names, lane] = await Promise.all([
    prisma.lolRiotName.findMany({
      where: { puuid: { in: [...new Set(chosen.slice(0, RECENT_GAMES).map((r) => r.puuid))] } },
    }),
    position ? laneMatchups(championId, position, platforms, patches) : Promise.resolve(empty.matchups),
  ]);
  const nameOf = new Map(names.map((n) => [n.puuid, `${n.gameName}#${n.tagLine}`]));

  return {
    championId,
    platforms,
    patches,
    position,
    positions,
    ...aggregateBuilds(chosen, catalog),
    timeline: timelineSummary(chosen, position, catalog),
    matchups: lane,
    recent: chosen.slice(0, RECENT_GAMES).map((r) => {
      const ladder = players.get(r.puuid);
      return {
        matchId: r.match.id,
        platform: r.match.platform,
        gameStartAt: r.match.gameStartAt.toISOString(),
        durationSeconds: r.match.durationSeconds,
        riotId: nameOf.get(r.puuid) ?? (r.gameName && r.tagLine ? `${r.gameName}#${r.tagLine}` : null),
        ladderRank: ladder?.rank ?? null,
        leaguePoints: ladder?.leaguePoints ?? null,
        win: r.win,
        kills: r.kills,
        deaths: r.deaths,
        assists: r.assists,
        cs: r.cs,
        items: r.items,
        summonerSpells: r.summonerSpells,
        keystoneId: r.keystoneId,
        secondaryStyleId: r.secondaryStyleId,
      };
    }),
  };
}
