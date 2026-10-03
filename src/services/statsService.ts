export interface ProfileStats {
  dataPoints: number;
  current: number | null;
  start: number | null;
  absoluteChange: number | null;
  percentChange: number | null;
  min: number | null;
  max: number | null;
  avgChangePerInterval: number | null;
  bestChange: number | null;
  worstChange: number | null;
  volatility: number | null;
  trendPerHour: number | null;
  projection24h: number | null;
  projection7d: number | null;
  // Valor da reta de tendencia no primeiro e no ultimo ponto do periodo,
  // para sobrepor uma linha de regressao no grafico do front-end.
  trendLine: { start: number; end: number } | null;
}

function mean(values: number[]): number {
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

const EMPTY_STATS: ProfileStats = {
  dataPoints: 0,
  current: null,
  start: null,
  absoluteChange: null,
  percentChange: null,
  min: null,
  max: null,
  avgChangePerInterval: null,
  bestChange: null,
  worstChange: null,
  volatility: null,
  trendPerHour: null,
  projection24h: null,
  projection7d: null,
  trendLine: null,
};

export function computeProfileStats(
  snapshots: { followers: number; fetchedAt: Date }[]
): ProfileStats {
  const n = snapshots.length;
  if (n === 0) {
    return { ...EMPTY_STATS };
  }

  const followers = snapshots.map((s) => s.followers);
  const current = followers[n - 1];
  const start = followers[0];
  const absoluteChange = current - start;
  const percentChange = start !== 0 ? (absoluteChange / start) * 100 : null;
  const min = Math.min(...followers);
  const max = Math.max(...followers);

  if (n === 1) {
    return {
      ...EMPTY_STATS,
      dataPoints: 1,
      current,
      start,
      absoluteChange: 0,
      percentChange: 0,
      min,
      max,
    };
  }

  const changes: number[] = [];
  for (let i = 1; i < n; i++) {
    changes.push(followers[i] - followers[i - 1]);
  }
  const avgChangePerInterval = mean(changes);
  const bestChange = Math.max(...changes);
  const worstChange = Math.min(...changes);
  const variance = mean(changes.map((c) => (c - avgChangePerInterval) ** 2));
  const volatility = Math.sqrt(variance);

  // Regressao linear (minimos quadrados) sobre horas desde o primeiro ponto,
  // para estimar a tendencia e projetar valores futuros.
  const firstTime = snapshots[0].fetchedAt.getTime();
  const hours = snapshots.map((s) => (s.fetchedAt.getTime() - firstTime) / (60 * 60 * 1000));
  const meanX = mean(hours);
  const meanY = mean(followers);
  let numerator = 0;
  let denominator = 0;
  for (let i = 0; i < n; i++) {
    numerator += (hours[i] - meanX) * (followers[i] - meanY);
    denominator += (hours[i] - meanX) ** 2;
  }
  const slope = denominator !== 0 ? numerator / denominator : 0;
  const intercept = meanY - slope * meanX;
  const lastX = hours[n - 1];

  return {
    dataPoints: n,
    current,
    start,
    absoluteChange,
    percentChange,
    min,
    max,
    avgChangePerInterval,
    bestChange,
    worstChange,
    volatility,
    trendPerHour: slope,
    projection24h: intercept + slope * (lastX + 24),
    projection7d: intercept + slope * (lastX + 24 * 7),
    trendLine: {
      start: intercept,
      end: intercept + slope * lastX,
    },
  };
}

export interface Candle {
  periodStart: string;
  open: number;
  high: number;
  low: number;
  close: number;
}

// Agrupa os snapshots em "velas" (OHLC) por janela de tempo fixa - ex.: uma
// vela por hora ou uma vela por dia, dependendo do periodo escolhido. Util
// pra ver visualmente onde a variacao foi maior, no estilo grafico de bolsa.
// Pre-condicao: snapshots precisa vir ordenado por fetchedAt crescente (open
// = primeiro valor do bucket, close = ultimo), que e como o Prisma ja retorna.
export function computeCandles(
  snapshots: { followers: number; fetchedAt: Date }[],
  bucketMinutes: number
): Candle[] {
  if (snapshots.length === 0) return [];

  const bucketMs = bucketMinutes * 60 * 1000;
  const buckets = new Map<number, number[]>();

  for (const s of snapshots) {
    const bucketStart = Math.floor(s.fetchedAt.getTime() / bucketMs) * bucketMs;
    const values = buckets.get(bucketStart) ?? [];
    values.push(s.followers);
    buckets.set(bucketStart, values);
  }

  return [...buckets.entries()]
    .sort(([a], [b]) => a - b)
    .map(([bucketStart, values]) => ({
      periodStart: new Date(bucketStart).toISOString(),
      open: values[0],
      high: Math.max(...values),
      low: Math.min(...values),
      close: values[values.length - 1],
    }));
}
