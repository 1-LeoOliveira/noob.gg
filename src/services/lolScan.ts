import { prisma } from "../db";
import { getRiotClient, RiotClient, RiotRateLimitError } from "../riot/riotClient";
import { log } from "../utils/logger";
import { storeMissingMatches } from "./lolService";

// Analise de historico: baixa em segundo plano as partidas mais antigas de um
// jogador, para o "ja joguei com esse cara?" enxergar mais longe que as
// partidas carregadas na tela. Roda no processo local (onde fica a chave) e o
// andamento fica em memoria - reiniciar o servidor descarta o que estava em
// curso, mas o que ja foi salvo no banco fica.

export const MAX_SCAN_DEPTH = 1000;
const IDS_PAGE = 100;
const CHUNK = 10;

export interface ScanStatus {
  puuid: string;
  platform: string;
  depth: number;
  phase: "listing" | "downloading" | "done" | "error";
  listed: number; // partidas encontradas na lista da Riot
  missing: number; // quantas nao estavam no banco
  downloaded: number; // quantas dessas ja foram baixadas
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
  // So no modo em etapas (nuvem): quem chamou deve pedir a proxima etapa.
  mode?: "background" | "steps";
  remaining?: number; // partidas ainda faltando depois desta etapa
  retryInMs?: number; // quanto esperar antes da proxima etapa
}

const jobs = new Map<string, ScanStatus>();

type Sleep = (ms: number) => Promise<void>;
const realSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function getScan(puuid: string): ScanStatus | null {
  return jobs.get(puuid) ?? null;
}

function isRunning(s: ScanStatus | undefined) {
  return s !== undefined && (s.phase === "listing" || s.phase === "downloading");
}

export function startScan(
  puuid: string,
  platform: string,
  depth: number,
  deps: { client?: RiotClient; sleep?: Sleep } = {}
): ScanStatus {
  const current = jobs.get(puuid);
  if (current && isRunning(current)) return current;

  const client = deps.client ?? getRiotClient();
  const status: ScanStatus = {
    puuid,
    platform,
    depth: Math.min(Math.max(depth, 1), MAX_SCAN_DEPTH),
    phase: "listing",
    listed: 0,
    missing: 0,
    downloaded: 0,
    error: null,
    startedAt: new Date().toISOString(),
    finishedAt: null,
  };
  jobs.set(puuid, status);

  void runScan(status, client, deps.sleep ?? realSleep);
  return status;
}

// Exportada para os testes aguardarem o fim.
export async function runScan(status: ScanStatus, client: RiotClient, sleep: Sleep) {
  const interval = client.backgroundIntervalMs();
  try {
    const ids: string[] = [];
    for (let start = 0; start < status.depth; start += IDS_PAGE) {
      const count = Math.min(IDS_PAGE, status.depth - start);
      const page = await client.getMatchIds(status.platform, status.puuid, { start, count });
      ids.push(...page);
      status.listed = ids.length;
      // Acabou o historico ou chegou na profundidade pedida.
      if (page.length < count || start + IDS_PAGE >= status.depth) break;
      await sleep(interval);
    }

    const existing = await prisma.lolMatch.findMany({
      where: { id: { in: ids } },
      select: { id: true },
    });
    const known = new Set(existing.map((m) => m.id));
    const missing = ids.filter((id) => !known.has(id));
    status.missing = missing.length;
    status.phase = "downloading";

    for (let i = 0; i < missing.length; i += CHUNK) {
      const chunk = missing.slice(i, i + CHUNK);
      const began = Date.now();
      await storeMissingMatches(client, status.platform, chunk);
      status.downloaded += chunk.length;
      // Segura o ritmo medio abaixo do limite da chave.
      const wait = interval * chunk.length - (Date.now() - began);
      if (wait > 0 && i + CHUNK < missing.length) await sleep(wait);
    }

    status.phase = "done";
  } catch (err) {
    status.phase = "error";
    status.error = err instanceof Error ? err.message : String(err);
    log.error("Falha na analise de historico do LoL", { puuid: status.puuid, error: status.error });
  } finally {
    status.finishedAt = new Date().toISOString();
  }
}

// ------------------------------------------------------- Modo em etapas
// Na Vercel nao ha processo de fundo: a funcao termina quando responde e cada
// chamada tem no maximo 30s. Ali a analise anda em etapas curtas e sem estado
// no servidor: cada chamada lista o trecho pedido do historico, ve o que falta
// no banco, baixa o quanto couber no tempo e diz quanto ainda falta. O site
// chama de novo ate acabar.

const STEP_CHUNK = 4;
const STEP_BUDGET_MS = 15_000;

export async function scanStep(
  puuid: string,
  platform: string,
  depth: number,
  deps: { client?: RiotClient; budgetMs?: number; now?: () => number } = {}
): Promise<ScanStatus> {
  const client = deps.client ?? getRiotClient();
  const now = deps.now ?? Date.now;
  const budget = deps.budgetMs ?? STEP_BUDGET_MS;
  const began = now();
  const status: ScanStatus = {
    puuid,
    platform,
    depth: Math.min(Math.max(depth, 1), MAX_SCAN_DEPTH),
    phase: "downloading",
    listed: 0,
    missing: 0,
    downloaded: 0,
    error: null,
    startedAt: new Date(began).toISOString(),
    finishedAt: null,
    mode: "steps",
    remaining: 0,
    retryInMs: 0,
  };

  try {
    const ids: string[] = [];
    for (let start = 0; start < status.depth; start += IDS_PAGE) {
      const count = Math.min(IDS_PAGE, status.depth - start);
      const page = await client.getMatchIds(platform, puuid, { start, count });
      ids.push(...page);
      if (page.length < count) break;
    }
    status.listed = ids.length;

    const existing = await prisma.lolMatch.findMany({ where: { id: { in: ids } }, select: { id: true } });
    const known = new Set(existing.map((m) => m.id));
    const missing = ids.filter((id) => !known.has(id));
    status.missing = missing.length;

    let i = 0;
    while (i < missing.length && now() - began < budget) {
      const { free, waitMs } = client.limiterCapacity();
      if (free < 1) {
        status.retryInMs = Math.max(waitMs, 500);
        break;
      }
      const chunk = missing.slice(i, i + Math.min(STEP_CHUNK, free));
      await storeMissingMatches(client, platform, chunk);
      i += chunk.length;
      status.downloaded = i;
    }
    status.remaining = missing.length - i;
  } catch (err) {
    // Limite da chave estourado: nao e erro do usuario, so falta esperar.
    if (err instanceof RiotRateLimitError) {
      status.remaining = Math.max(status.missing - status.downloaded, 1);
      status.retryInMs = 10_000;
      return status;
    }
    status.phase = "error";
    status.error = err instanceof Error ? err.message : String(err);
    log.error("Falha numa etapa da analise de historico do LoL", { puuid, error: status.error });
    return status;
  }

  if (status.remaining === 0) {
    status.phase = "done";
    status.finishedAt = new Date(now()).toISOString();
  }
  return status;
}
