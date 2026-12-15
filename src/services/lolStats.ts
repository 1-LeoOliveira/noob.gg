import { prisma } from "../db";

// Estatisticas de um jogador calculadas sobre TODAS as partidas dele salvas
// no banco (a pesquisa salva as recentes; "Analisar mais 100 partidas" vai
// mais fundo). Remakes ficam de fora de tudo.

// Fuso de cada servidor, para "a que horas joga" fazer sentido para quem joga
// nele. Servidores que cobrem varios fusos usam o mais populoso.
export const PLATFORM_TIMEZONES: Record<string, { tz: string; label: string }> = {
  br1: { tz: "America/Sao_Paulo", label: "horário de Brasília" },
  la1: { tz: "America/Mexico_City", label: "horário da Cidade do México" },
  la2: { tz: "America/Santiago", label: "horário de Santiago" },
  na1: { tz: "America/New_York", label: "horário de Nova York" },
  euw1: { tz: "Europe/Paris", label: "horário da Europa Central" },
  eun1: { tz: "Europe/Warsaw", label: "horário da Europa Central" },
  tr1: { tz: "Europe/Istanbul", label: "horário de Istambul" },
  ru: { tz: "Europe/Moscow", label: "horário de Moscou" },
  me1: { tz: "Asia/Dubai", label: "horário de Dubai" },
  kr: { tz: "Asia/Seoul", label: "horário de Seul" },
  jp1: { tz: "Asia/Tokyo", label: "horário de Tóquio" },
  oc1: { tz: "Australia/Sydney", label: "horário de Sydney" },
  sg2: { tz: "Asia/Singapore", label: "horário de Singapura" },
  tw2: { tz: "Asia/Taipei", label: "horário de Taipé" },
  vn2: { tz: "Asia/Ho_Chi_Minh", label: "horário do Vietnã" },
};

export interface StatsRow {
  matchId: string;
  championId: number;
  championName: string;
  position: string | null;
  win: boolean;
  kills: number;
  deaths: number;
  assists: number;
  cs: number;
  gold: number;
  damageToChampions: number;
  visionScore: number;
  gameStartAt: Date;
  durationSeconds: number;
  queueId: number;
  isRemake: boolean;
  teamKills: number | bigint;
  teamDamage: number | bigint;
}

interface Tally {
  games: number;
  wins: number;
}

const tally = (): Tally => ({ games: 0, wins: 0 });
const add = (t: Tally, win: boolean) => {
  t.games++;
  if (win) t.wins++;
};
const rate = (t: Tally) => (t.games ? (t.wins / t.games) * 100 : 0);
const withRate = (t: Tally) => ({ ...t, winRate: rate(t) });

// Uma sessao acaba quando o intervalo entre o fim de uma partida e o inicio
// da proxima passa disso (fila + selecao de campeoes cabem folgados).
export const SESSION_GAP_MS = 40 * 60 * 1000;
export const ROLLING_WINDOW = 20;

export const DAY_PERIODS = [
  { id: "dawn", label: "Madrugada", from: 0, to: 6 },
  { id: "morning", label: "Manhã", from: 6, to: 12 },
  { id: "afternoon", label: "Tarde", from: 12, to: 18 },
  { id: "night", label: "Noite", from: 18, to: 24 },
] as const;

export const DURATION_BUCKETS = [
  { id: "lt20", label: "Até 20 min", max: 20 },
  { id: "20-25", label: "20 a 25 min", max: 25 },
  { id: "25-30", label: "25 a 30 min", max: 30 },
  { id: "30-35", label: "30 a 35 min", max: 35 },
  { id: "gt35", label: "Mais de 35 min", max: Infinity },
] as const;

const WEEKDAYS: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

// Dia da semana (0 = segunda) e hora local de um instante num fuso.
export function localSlot(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    hour: "numeric",
    hourCycle: "h23",
  }).formatToParts(date);
  const weekday = WEEKDAYS[parts.find((p) => p.type === "weekday")?.value ?? "Mon"] ?? 0;
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
  return { weekday, hour };
}

export function computeStats(allRows: StatsRow[], timeZone: string) {
  // Mais antiga primeiro: sessoes, sequencias e a forma recente dependem da ordem.
  const rows = allRows
    .filter((r) => !r.isRemake)
    .sort((a, b) => a.gameStartAt.getTime() - b.gameStartAt.getTime());

  const total = tally();
  let kills = 0;
  let deaths = 0;
  let assists = 0;
  let kpSum = 0;
  let dmgShareSum = 0;
  let minutes = 0;
  let cs = 0;
  let damage = 0;
  let vision = 0;
  let gold = 0;

  const heat = Array.from({ length: 7 }, () => Array.from({ length: 24 }, tally));
  const weekdays = Array.from({ length: 7 }, tally);
  const periods = DAY_PERIODS.map(tally);
  const durations = DURATION_BUCKETS.map(tally);
  const roles = new Map<string, Tally>();
  const champs = new Map<
    number,
    Tally & { name: string; kills: number; deaths: number; assists: number; cs: number; damage: number; minutes: number }
  >();

  const sessionPos = new Map<number, Tally>(); // 1a, 2a, 3a, 4a+ partida da sessao
  const afterWin = tally();
  const afterLoss = tally();
  let sessions = 0;
  let prevEnd = -Infinity;
  let prevWin: boolean | null = null;
  let posInSession = 0;

  let bestWin = 0;
  let bestLoss = 0;
  let run = 0; // >0 vitorias seguidas, <0 derrotas seguidas

  const rolling: { matchId: string; at: string; winRate: number }[] = [];
  const window: boolean[] = [];

  for (const r of rows) {
    const mins = r.durationSeconds / 60;
    const teamKills = Number(r.teamKills);
    const teamDamage = Number(r.teamDamage);

    add(total, r.win);
    kills += r.kills;
    deaths += r.deaths;
    assists += r.assists;
    kpSum += teamKills > 0 ? (r.kills + r.assists) / teamKills : 0;
    dmgShareSum += teamDamage > 0 ? r.damageToChampions / teamDamage : 0;
    minutes += mins;
    cs += r.cs;
    damage += r.damageToChampions;
    vision += r.visionScore;
    gold += r.gold;

    const { weekday, hour } = localSlot(r.gameStartAt, timeZone);
    add(heat[weekday][hour], r.win);
    add(weekdays[weekday], r.win);
    add(periods[DAY_PERIODS.findIndex((p) => hour >= p.from && hour < p.to)], r.win);
    add(durations[DURATION_BUCKETS.findIndex((b) => mins < b.max)], r.win);

    if (r.position) {
      const t = roles.get(r.position) ?? tally();
      add(t, r.win);
      roles.set(r.position, t);
    }

    const c = champs.get(r.championId) ?? {
      ...tally(),
      name: r.championName,
      kills: 0,
      deaths: 0,
      assists: 0,
      cs: 0,
      damage: 0,
      minutes: 0,
    };
    add(c, r.win);
    c.kills += r.kills;
    c.deaths += r.deaths;
    c.assists += r.assists;
    c.cs += r.cs;
    c.damage += r.damageToChampions;
    c.minutes += mins;
    champs.set(r.championId, c);

    // Sessoes: mesma sessao se comecou pouco depois do fim da anterior.
    const start = r.gameStartAt.getTime();
    if (start - prevEnd > SESSION_GAP_MS) {
      sessions++;
      posInSession = 1;
      prevWin = null;
    } else {
      posInSession++;
    }
    const pos = Math.min(posInSession, 4);
    const pt = sessionPos.get(pos) ?? tally();
    add(pt, r.win);
    sessionPos.set(pos, pt);
    if (prevWin === true) add(afterWin, r.win);
    if (prevWin === false) add(afterLoss, r.win);
    prevWin = r.win;
    prevEnd = start + r.durationSeconds * 1000;

    // Sequencias
    run = r.win ? (run > 0 ? run + 1 : 1) : run < 0 ? run - 1 : -1;
    bestWin = Math.max(bestWin, run);
    bestLoss = Math.max(bestLoss, -run);

    // Forma recente: taxa de vitoria nas ultimas ROLLING_WINDOW partidas.
    window.push(r.win);
    if (window.length > ROLLING_WINDOW) window.shift();
    if (window.length === ROLLING_WINDOW) {
      rolling.push({
        matchId: r.matchId,
        at: r.gameStartAt.toISOString(),
        winRate: (window.filter(Boolean).length / ROLLING_WINDOW) * 100,
      });
    }
  }

  const n = total.games;
  const avg = (v: number) => (n ? v / n : 0);
  const perMin = (v: number) => (minutes > 0 ? v / minutes : 0);

  return {
    games: n,
    firstGameAt: rows[0]?.gameStartAt.toISOString() ?? null,
    lastGameAt: rows[n - 1]?.gameStartAt.toISOString() ?? null,
    overview: {
      wins: total.wins,
      losses: n - total.wins,
      winRate: rate(total),
      kills: avg(kills),
      deaths: avg(deaths),
      assists: avg(assists),
      kda: (kills + assists) / Math.max(deaths, 1),
      killParticipation: avg(kpSum) * 100,
      damageShare: avg(dmgShareSum) * 100,
      csPerMinute: perMin(cs),
      damagePerMinute: perMin(damage),
      visionPerMinute: perMin(vision),
      goldPerMinute: perMin(gold),
      avgDurationSeconds: avg(minutes * 60),
    },
    activity: {
      heatmap: heat.map((day) => day.map((t) => t.games)),
      heatmapWins: heat.map((day) => day.map((t) => t.wins)),
      weekdays: weekdays.map(withRate),
      periods: DAY_PERIODS.map((p, i) => ({ id: p.id, label: p.label, from: p.from, to: p.to, ...withRate(periods[i]) })),
    },
    durations: DURATION_BUCKETS.map((b, i) => ({ id: b.id, label: b.label, ...withRate(durations[i]) })),
    roles: [...roles.entries()].map(([position, t]) => ({ position, ...withRate(t) })),
    champions: [...champs.entries()]
      .map(([championId, c]) => ({
        championId,
        name: c.name,
        games: c.games,
        wins: c.wins,
        winRate: rate(c),
        kda: (c.kills + c.assists) / Math.max(c.deaths, 1),
        kills: c.kills / c.games,
        deaths: c.deaths / c.games,
        assists: c.assists / c.games,
        csPerMinute: c.minutes > 0 ? c.cs / c.minutes : 0,
        damagePerMinute: c.minutes > 0 ? c.damage / c.minutes : 0,
      }))
      .sort((a, b) => b.games - a.games || b.winRate - a.winRate),
    sessions: {
      count: sessions,
      avgGames: sessions ? n / sessions : 0,
      byPosition: [1, 2, 3, 4].map((position) => ({ position, ...withRate(sessionPos.get(position) ?? tally()) })),
      afterWin: withRate(afterWin),
      afterLoss: withRate(afterLoss),
    },
    streaks: {
      longestWin: bestWin,
      longestLoss: bestLoss,
      current: run, // >0 vitorias seguidas, <0 derrotas seguidas
    },
    rolling: { window: ROLLING_WINDOW, points: rolling },
  };
}

export type PlayerStats = ReturnType<typeof computeStats>;

export async function getPlayerStats(puuid: string, platform: string, queue?: number) {
  const zone = PLATFORM_TIMEZONES[platform] ?? PLATFORM_TIMEZONES.br1;
  const queueParam = queue ?? null;
  const rows = await prisma.$queryRaw<StatsRow[]>`
    SELECT me."matchId", me."championId", me."championName", me.position, me.win,
           me.kills, me.deaths, me.assists, me.cs, me.gold, me."damageToChampions",
           me."visionScore", m."gameStartAt", m."durationSeconds", m."queueId", m."isRemake",
           SUM(t.kills) AS "teamKills", SUM(t."damageToChampions") AS "teamDamage"
      FROM "LolParticipant" me
      JOIN "LolMatch" m ON m.id = me."matchId"
      JOIN "LolParticipant" t ON t."matchId" = me."matchId" AND t."teamId" = me."teamId"
     WHERE me.puuid = ${puuid}
       AND (${queueParam}::int IS NULL OR m."queueId" = ${queueParam}::int)
     GROUP BY me.id, m.id`;

  return { timeZone: zone.tz, timeZoneLabel: zone.label, ...computeStats(rows, zone.tz) };
}
