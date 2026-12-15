import type { RiotMatchDto, RiotMatchParticipantDto } from "./riotClient";

// Converte a resposta crua do Match-V5 (centenas de campos por jogador) no
// formato enxuto que o projeto guarda no banco.

export interface MappedParticipant {
  puuid: string;
  gameName: string | null;
  tagLine: string | null;
  teamId: number;
  position: string | null;
  championId: number;
  championName: string;
  champLevel: number;
  win: boolean;
  kills: number;
  deaths: number;
  assists: number;
  cs: number;
  gold: number;
  damageToChampions: number;
  visionScore: number;
  items: number[];
  summonerSpells: number[];
  keystoneId: number | null;
  primaryStyleId: number | null;
  secondaryStyleId: number | null;
  // Pagina de runas completa: 4 do caminho principal + 2 do secundario.
  runes: number[];
  // Fragmentos: ataque, flexivel, defesa.
  shards: number[];
  largestMultiKill: number;
}

export interface MappedMatch {
  id: string;
  platform: string;
  queueId: number;
  gameMode: string;
  gameVersion: string;
  gameStartAt: Date;
  durationSeconds: number;
  isRemake: boolean;
  participants: MappedParticipant[];
}

// IDs de fila (queueId) mais comuns. Lista completa:
// https://static.developer.riotgames.com/docs/lol/queues.json
const QUEUE_NAMES: Record<number, string> = {
  0: "Personalizada",
  400: "Normal (Escolha)",
  420: "Ranqueada Solo/Duo",
  430: "Normal (As cegas)",
  440: "Ranqueada Flex",
  450: "ARAM",
  490: "Partida rapida",
  700: "Clash",
  830: "Co-op vs IA",
  840: "Co-op vs IA",
  850: "Co-op vs IA",
  900: "ARURF",
  1700: "Arena",
  1900: "URF",
};

export function queueName(queueId: number, gameMode?: string): string {
  return QUEUE_NAMES[queueId] ?? gameMode ?? `Fila ${queueId}`;
}

function mapParticipant(p: RiotMatchParticipantDto): MappedParticipant {
  const [primary, secondary] = p.perks?.styles ?? [];
  const position = p.teamPosition || p.individualPosition || "";
  return {
    puuid: p.puuid,
    gameName: p.riotIdGameName || null,
    tagLine: p.riotIdTagline || null,
    teamId: p.teamId,
    position: position && position !== "Invalid" ? position : null,
    championId: p.championId,
    championName: p.championName,
    champLevel: p.champLevel,
    win: p.win,
    kills: p.kills,
    deaths: p.deaths,
    assists: p.assists,
    cs: (p.totalMinionsKilled ?? 0) + (p.neutralMinionsKilled ?? 0),
    gold: p.goldEarned,
    damageToChampions: p.totalDamageDealtToChampions,
    visionScore: p.visionScore,
    // item6 e o trinket (sentinela).
    items: [p.item0, p.item1, p.item2, p.item3, p.item4, p.item5, p.item6].map((i) => i ?? 0),
    summonerSpells: [p.summoner1Id, p.summoner2Id],
    keystoneId: primary?.selections?.[0]?.perk ?? null,
    primaryStyleId: primary?.style ?? null,
    secondaryStyleId: secondary?.style ?? null,
    runes: [...(primary?.selections ?? []), ...(secondary?.selections ?? [])].map((s) => s.perk),
    shards: p.perks?.statPerks
      ? [p.perks.statPerks.offense, p.perks.statPerks.flex, p.perks.statPerks.defense]
      : [],
    largestMultiKill: p.largestMultiKill ?? 0,
  };
}

export function mapMatch(raw: RiotMatchDto): MappedMatch {
  const { info } = raw;

  // Partidas anteriores ao patch 11.20 nao tem gameEndTimestamp e trazem a
  // duracao em milissegundos; as atuais trazem em segundos.
  const durationSeconds =
    info.gameEndTimestamp !== undefined ? info.gameDuration : Math.round(info.gameDuration / 1000);

  return {
    id: raw.metadata.matchId,
    platform: info.platformId.toLowerCase(),
    queueId: info.queueId,
    gameMode: info.gameMode,
    gameVersion: info.gameVersion,
    gameStartAt: new Date(info.gameStartTimestamp ?? info.gameCreation),
    durationSeconds,
    isRemake: info.participants.some((p) => p.gameEndedInEarlySurrender === true),
    participants: info.participants.map(mapParticipant),
  };
}

// ------------------------------------------------------------ Estatisticas

interface StatsInput {
  win: boolean;
  kills: number;
  deaths: number;
  assists: number;
  championName: string;
  isRemake: boolean;
}

function kda(kills: number, deaths: number, assists: number): number {
  return (kills + assists) / Math.max(deaths, 1);
}

// Resumo no estilo do topo do op.gg: vitorias/derrotas, KDA medio e campeoes
// mais jogados. Remakes nao contam.
export function summarizeMatches(games: StatsInput[]) {
  const valid = games.filter((g) => !g.isRemake);
  const total = valid.length;
  const wins = valid.filter((g) => g.win).length;
  const sum = (key: "kills" | "deaths" | "assists") => valid.reduce((acc, g) => acc + g[key], 0);
  const kills = sum("kills");
  const deaths = sum("deaths");
  const assists = sum("assists");

  const byChampion = new Map<string, { games: number; wins: number; k: number; d: number; a: number }>();
  for (const g of valid) {
    const c = byChampion.get(g.championName) ?? { games: 0, wins: 0, k: 0, d: 0, a: 0 };
    c.games++;
    if (g.win) c.wins++;
    c.k += g.kills;
    c.d += g.deaths;
    c.a += g.assists;
    byChampion.set(g.championName, c);
  }

  const topChampions = [...byChampion.entries()]
    .map(([championName, c]) => ({
      championName,
      games: c.games,
      wins: c.wins,
      winRate: (c.wins / c.games) * 100,
      kda: kda(c.k, c.d, c.a),
    }))
    .sort((a, b) => b.games - a.games || b.winRate - a.winRate)
    .slice(0, 3);

  return {
    games: total,
    wins,
    losses: total - wins,
    winRate: total > 0 ? (wins / total) * 100 : null,
    avgKills: total > 0 ? kills / total : null,
    avgDeaths: total > 0 ? deaths / total : null,
    avgAssists: total > 0 ? assists / total : null,
    kda: total > 0 ? kda(kills, deaths, assists) : null,
    topChampions,
  };
}
