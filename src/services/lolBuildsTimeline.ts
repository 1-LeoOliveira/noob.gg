// Agregacoes que usam a linha do tempo das partidas (habilidades, ordem de
// compra, caminho da selva) e os confrontos de rota. Funcoes puras: a
// consulta ao banco fica em lolBuilds.

export interface TimelineGame {
  win: boolean;
  teamId: number;
  skillOrder: string | null;
  itemOrder: number[];
  startItems: number[];
  earlyPath: number[];
}

export interface Count<K> {
  key: K;
  games: number;
  wins: number;
}

function count<T extends { win: boolean }, K>(rows: T[], keyOf: (r: T) => K | null, id: (k: K) => string, top: number) {
  const map = new Map<string, Count<K>>();
  for (const r of rows) {
    const k = keyOf(r);
    if (k === null) continue;
    const c = map.get(id(k)) ?? { key: k, games: 0, wins: 0 };
    c.games++;
    if (r.win) c.wins++;
    map.set(id(k), c);
  }
  return [...map.values()].sort((a, b) => b.games - a.games || b.wins - a.wins).slice(0, top);
}

// ------------------------------------------------------------- Habilidades

const SEQUENCE_LEVELS = 15;

// Ordem em que Q, W e E chegam ao maximo (5 pontos). Uma que nao chegou fica
// depois, pela quantidade de pontos. Ex.: "QEW".
export function maxOrder(order: string) {
  const fifth = new Map<string, number>();
  const points = new Map<string, number>();
  [...order].forEach((k, i) => {
    points.set(k, (points.get(k) ?? 0) + 1);
    if (points.get(k) === 5 && !fifth.has(k)) fifth.set(k, i);
  });
  return ["Q", "W", "E"]
    .sort(
      (a, b) =>
        (fifth.get(a) ?? Infinity) - (fifth.get(b) ?? Infinity) ||
        (points.get(b) ?? 0) - (points.get(a) ?? 0) ||
        order.indexOf(a) - order.indexOf(b)
    )
    .join("");
}

// A ordem de pontos mais comum, nivel a nivel: em cada nivel, a habilidade
// mais escolhida por quem fez igual ate ali. Sempre e uma ordem que alguem
// usou de verdade.
export function commonSequence(orders: string[], levels = SEQUENCE_LEVELS) {
  let seq = "";
  let pool = orders;
  for (let lvl = 0; lvl < levels; lvl++) {
    const next = new Map<string, number>();
    for (const o of pool) if (o.length > lvl) next.set(o[lvl], (next.get(o[lvl]) ?? 0) + 1);
    const best = [...next.entries()].sort((a, b) => b[1] - a[1])[0];
    if (!best) break;
    seq += best[0];
    pool = pool.filter((o) => o[lvl] === best[0]);
  }
  return seq;
}

export function skillPlan(games: TimelineGame[]) {
  const withSkills = games.filter((g) => (g.skillOrder?.length ?? 0) >= 3) as (TimelineGame & { skillOrder: string })[];
  const priority = count(withSkills.filter((g) => g.skillOrder.length >= 9), (g) => maxOrder(g.skillOrder), String, 2);
  const top = priority[0]?.key;
  const sameMax = withSkills.filter((g) => !top || maxOrder(g.skillOrder) === top);
  return {
    games: withSkills.length,
    start: count(withSkills, (g) => g.skillOrder.slice(0, 3), String, 2),
    priority,
    sequence: commonSequence(sameMax.map((g) => g.skillOrder)),
  };
}

// ------------------------------------------------------------------- Itens

// Sentinelas e lentes ja vem de graca ou nao fazem parte da build.
const TRINKETS = new Set([3340, 3363, 3364]);

export function itemPath(games: TimelineGame[], isBoots: (itemId: number) => boolean) {
  const withItems = games.filter((g) => g.startItems.length > 0 || g.itemOrder.length > 0);
  const legendaries = (g: TimelineGame) => g.itemOrder.filter((id) => !isBoots(id));
  return {
    games: withItems.length,
    starts: count(
      withItems,
      (g) => {
        const start = g.startItems.filter((id) => !TRINKETS.has(id)).sort((a, b) => a - b);
        return start.length > 0 ? start : null;
      },
      (k) => k.join(","),
      2
    ),
    // Os tres primeiros itens completos, na ordem em que foram comprados.
    orders: count(withItems, (g) => (legendaries(g).length >= 3 ? legendaries(g).slice(0, 3) : null), (k) => k.join(">"), 3),
    firstItems: count(withItems, (g) => legendaries(g)[0] ?? null, String, 3),
  };
}

// ------------------------------------------------------------ Caminho (selva)

// Acampamentos de Summoner's Rift em coordenadas do jogo (0 a ~14.800, origem
// no canto da base azul). own = do lado azul; os do vermelho sao inimigos para
// quem joga no azul.
export const CAMPS = [
  { id: "blue", x: 3871, y: 7901, own: true },
  { id: "gromp", x: 2091, y: 8428, own: true },
  { id: "wolves", x: 3781, y: 6444, own: true },
  { id: "raptors", x: 7062, y: 5326, own: true },
  { id: "red", x: 7862, y: 4111, own: true },
  { id: "krugs", x: 8532, y: 2738, own: true },
  { id: "enemy-blue", x: 10932, y: 6991, own: false },
  { id: "enemy-gromp", x: 12704, y: 6444, own: false },
  { id: "enemy-wolves", x: 11008, y: 8387, own: false },
  { id: "enemy-raptors", x: 7852, y: 9563, own: false },
  { id: "enemy-red", x: 7102, y: 10901, own: false },
  { id: "enemy-krugs", x: 6317, y: 12146, own: false },
  { id: "scuttle-top", x: 4400, y: 9700, own: false },
  { id: "scuttle-bot", x: 10500, y: 5100, own: false },
] as const;

const MAP_MAX = { x: 14820, y: 14881 };
const NEAR_CAMP = 1500;
const ROUTE_MINUTES = 4;

// Quem joga no lado vermelho e espelhado para o azul: o mapa e simetrico
// girando 180 graus, entao o acampamento continua o mesmo (o vermelho do
// vermelho vira o vermelho do azul).
export function toBlueSide(x: number, y: number, teamId: number) {
  return teamId === 200 ? { x: MAP_MAX.x - x, y: MAP_MAX.y - y } : { x, y };
}

export function nearestCamp(x: number, y: number) {
  let best: { id: string; d: number } | null = null;
  for (const c of CAMPS) {
    const d = Math.hypot(c.x - x, c.y - y);
    if (d <= NEAR_CAMP && (!best || d < best.d)) best = { id: c.id, d };
  }
  return best?.id ?? null;
}

// Acampamento mais proximo no fim de cada minuto (1 a 4), sem repetir.
export function campRoute(g: TimelineGame) {
  const route: string[] = [];
  for (let m = 0; m < ROUTE_MINUTES && m * 2 + 1 < g.earlyPath.length; m++) {
    const p = toBlueSide(g.earlyPath[m * 2], g.earlyPath[m * 2 + 1], g.teamId);
    const camp = nearestCamp(p.x, p.y);
    if (camp && route[route.length - 1] !== camp) route.push(camp);
  }
  return route;
}

// Caminho mais comum, passo a passo: o acampamento inicial mais comum e, a
// cada passo, o proximo mais comum entre quem fez igual ate ali. games de
// cada passo = quantos seguiram por ele. Para quando menos de minGames seguem.
export function commonRoute(routed: { win: boolean; route: string[] }[], minGames = 3, steps = ROUTE_MINUTES) {
  const out: Count<string>[] = [];
  let pool = routed;
  for (let i = 0; i < steps; i++) {
    const next = count(pool.filter((r) => r.route.length > i), (r) => r.route[i], String, 1)[0];
    if (!next || next.games < Math.min(minGames, routed.length)) break;
    out.push(next);
    pool = pool.filter((r) => r.route[i] === next.key);
  }
  return out;
}

export function junglePath(games: TimelineGame[]) {
  const routed = games
    .filter((g) => g.earlyPath.length >= 4)
    .map((g) => ({ win: g.win, route: campRoute(g) }))
    .filter((g) => g.route.length > 0);
  return {
    games: routed.length,
    starts: count(routed, (g) => g.route[0], String, 3),
    route: commonRoute(routed),
  };
}

// --------------------------------------------------------------- Confrontos

export interface LaneRow {
  matchId: string;
  teamId: number;
  win?: boolean;
  championId: number;
}

// Resultado do campeao contra cada adversario da mesma rota. wins = vitorias
// do campeao. Adversarios com menos de minGames ficam de fora.
export function matchups(mine: LaneRow[], opponents: LaneRow[], minGames = 3) {
  const byMatch = new Map<string, LaneRow[]>();
  for (const o of opponents) byMatch.set(o.matchId, [...(byMatch.get(o.matchId) ?? []), o]);
  const map = new Map<number, Count<number>>();
  for (const m of mine) {
    const opp = (byMatch.get(m.matchId) ?? []).find((o) => o.teamId !== m.teamId);
    if (!opp) continue;
    const c = map.get(opp.championId) ?? { key: opp.championId, games: 0, wins: 0 };
    c.games++;
    if (m.win) c.wins++;
    map.set(opp.championId, c);
  }
  return [...map.values()].filter((c) => c.games >= minGames).sort((a, b) => b.games - a.games);
}
