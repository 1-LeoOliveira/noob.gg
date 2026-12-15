import type { Match } from "./api";

export const PLATFORMS = [
  { id: "br1", label: "BR" },
  { id: "la1", label: "LAN" },
  { id: "la2", label: "LAS" },
  { id: "na1", label: "NA" },
  { id: "euw1", label: "EUW" },
  { id: "eun1", label: "EUNE" },
  { id: "kr", label: "KR" },
  { id: "jp1", label: "JP" },
] as const;

export function platformLabel(id: string) {
  return PLATFORMS.find((p) => p.id === id)?.label ?? id.toUpperCase();
}

const TIERS: Record<string, string> = {
  IRON: "Ferro",
  BRONZE: "Bronze",
  SILVER: "Prata",
  GOLD: "Ouro",
  PLATINUM: "Platina",
  EMERALD: "Esmeralda",
  DIAMOND: "Diamante",
  MASTER: "Mestre",
  GRANDMASTER: "Grão-Mestre",
  CHALLENGER: "Desafiante",
};

const APEX = new Set(["MASTER", "GRANDMASTER", "CHALLENGER"]);

export function tierLabel(tier: string, rank: string) {
  const name = TIERS[tier] ?? tier;
  return APEX.has(tier) ? name : `${name} ${rank}`;
}

export const QUEUE_LABELS: Record<string, string> = {
  RANKED_SOLO_5x5: "Ranqueada Solo/Duo",
  RANKED_FLEX_SR: "Ranqueada Flex",
};

// Mesma lista do backend (src/riot/matchMapper.ts).
const QUEUE_NAMES: Record<number, string> = {
  0: "Personalizada",
  400: "Normal (Escolha)",
  420: "Ranqueada Solo/Duo",
  430: "Normal (Às cegas)",
  440: "Ranqueada Flex",
  450: "ARAM",
  490: "Partida rápida",
  700: "Clash",
  900: "ARURF",
  1700: "Arena",
  1900: "URF",
};

export function queueName(queueId: number) {
  return QUEUE_NAMES[queueId] ?? "Outro modo";
}

const rtf = new Intl.RelativeTimeFormat("pt-BR", { numeric: "auto" });

export function timeAgo(iso: string, now = Date.now()) {
  const diffSec = (new Date(iso).getTime() - now) / 1000;
  const abs = Math.abs(diffSec);
  if (abs < 3600) return rtf.format(Math.round(diffSec / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(diffSec / 3600), "hour");
  if (abs < 86400 * 30) return rtf.format(Math.round(diffSec / 86400), "day");
  return new Date(iso).toLocaleDateString("pt-BR");
}

export function duration(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function kdaRatio(k: number, d: number, a: number) {
  if (d === 0) return k + a > 0 ? "Perfeito" : "0,00";
  return ((k + a) / d).toFixed(2).replace(".", ",");
}

export function oneDecimal(n: number) {
  return n.toFixed(1).replace(".", ",");
}

export function thousands(n: number) {
  return n.toLocaleString("pt-BR");
}

export function percent(n: number) {
  return `${Math.round(n)}%`;
}

const MULTIKILL: Record<number, string> = {
  2: "Double Kill",
  3: "Triple Kill",
  4: "Quadra Kill",
  5: "Penta Kill",
};

export function multikillLabel(n: number) {
  return MULTIKILL[Math.min(n, 5)] ?? null;
}

// Resumo das partidas carregadas (vitorias, KDA, campeoes mais jogados).
// Calculado aqui porque a lista cresce com "Carregar mais".
export function summarize(matches: Match[]) {
  const valid = matches.filter((m) => !m.isRemake);
  const wins = valid.filter((m) => m.win).length;
  let k = 0;
  let d = 0;
  let a = 0;
  let kp = 0;
  const champs = new Map<number, { name: string; games: number; wins: number; k: number; d: number; a: number }>();
  for (const m of valid) {
    const p = m.player;
    k += p.kills;
    d += p.deaths;
    a += p.assists;
    kp += killParticipation(m);
    const c = champs.get(p.championId) ?? { name: p.championName, games: 0, wins: 0, k: 0, d: 0, a: 0 };
    c.games++;
    if (m.win) c.wins++;
    c.k += p.kills;
    c.d += p.deaths;
    c.a += p.assists;
    champs.set(p.championId, c);
  }
  const n = valid.length;
  return {
    games: n,
    wins,
    losses: n - wins,
    winRate: n ? (wins / n) * 100 : 0,
    avg: n ? { k: k / n, d: d / n, a: a / n } : { k: 0, d: 0, a: 0 },
    kda: kdaRatio(k, d, a),
    killParticipation: n ? kp / n : 0,
    topChampions: [...champs.entries()]
      .map(([championId, c]) => ({ championId, ...c, winRate: (c.wins / c.games) * 100 }))
      .sort((x, y) => y.games - x.games || y.winRate - x.winRate)
      .slice(0, 3),
  };
}

const compact = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 });

// 1413523 -> "1,4 mi"
export function compactNumber(n: number) {
  return compact.format(n);
}

// Participacao em abates: (abates + assistencias) / abates do time.
export function killParticipation(m: Match) {
  const team = m.teams.find((t) => t.teamId === m.player.teamId);
  const teamKills = team ? team.participants.reduce((sum, p) => sum + p.kills, 0) : 0;
  return teamKills > 0 ? ((m.player.kills + m.player.assists) / teamKills) * 100 : 0;
}

export const ROLES = [
  { id: "TOP", short: "TOP", label: "Topo" },
  { id: "JUNGLE", short: "JG", label: "Selva" },
  { id: "MIDDLE", short: "MID", label: "Meio" },
  { id: "BOTTOM", short: "ADC", label: "Atirador" },
  { id: "UTILITY", short: "SUP", label: "Suporte" },
] as const;

// Quantas partidas (sem remakes) em cada funcao. ARAM e afins nao tem funcao.
export function roleShare(matches: Match[]) {
  const counts = new Map<string, number>();
  let total = 0;
  for (const m of matches) {
    const pos = m.player.position;
    if (m.isRemake || !pos || !ROLES.some((r) => r.id === pos)) continue;
    counts.set(pos, (counts.get(pos) ?? 0) + 1);
    total++;
  }
  return { total, roles: ROLES.map((r) => ({ ...r, games: counts.get(r.id) ?? 0 })) };
}
