import { NextFunction, Request, Response, Router } from "express";
import {
  addLolAccount,
  getLolMatches,
  InvalidPlatformError,
  InvalidRiotIdError,
  listLolAccounts,
  removeLolAccount,
  requestLolRefresh,
  getLiveGame,
  getStoredMatches,
  isValidMatchId,
  searchPlayer,
} from "../services/lolService";
import { isCloudDeployment } from "../utils/runtime";
import { getEncounters, isValidPuuid } from "../services/lolEncounters";
import { getPlayerStats } from "../services/lolStats";
import { getScan, MAX_SCAN_DEPTH, scanStep, startScan } from "../services/lolScan";
import { getLadder, getLadderLive, InvalidQueueError } from "../services/lolLadder";
import { getBuildsOverview, getChampionBuilds } from "../services/lolBuilds";
import { getPatchNotes } from "../services/lolPatchNotes";
import { log } from "../utils/logger";
import {
  isValidPlatform,
  RiotAuthError,
  RiotConfigError,
  RiotNotFoundError,
  RiotRateLimitError,
} from "../riot/riotClient";
import { requireAuth } from "./auth";

export const lolRouter = Router();

function userId(req: Request): string {
  return (req as Request & { userId: string }).userId;
}

function asyncHandler(fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res, next).catch(next);
  };
}

function handleRiotError(err: unknown, res: Response) {
  if (err instanceof InvalidRiotIdError || err instanceof InvalidPlatformError || err instanceof InvalidQueueError) {
    return res.status(400).json({ error: err.message });
  }
  if (err instanceof RiotNotFoundError) {
    return res.status(404).json({ error: err.message });
  }
  if (err instanceof RiotRateLimitError) {
    return res.status(429).json({ error: err.message });
  }
  if (err instanceof RiotConfigError) {
    return res.status(503).json({ error: err.message });
  }
  // A chave e do servidor, nao do usuario logado: 502 em vez de 401, para o
  // site nao achar que a sessao caiu.
  if (err instanceof RiotAuthError) {
    return res.status(502).json({ error: err.message });
  }
  return res.status(502).json({ error: err instanceof Error ? err.message : "Erro desconhecido" });
}

function intParam(raw: unknown, fallback: number, min: number, max: number) {
  const n = typeof raw === "string" ? Number(raw) : NaN;
  if (!Number.isInteger(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

// As rotas de pesquisa sao publicas (e o site noob.gg), sem login. Para uma
// pessoa so nao gastar sozinha o limite da chave da Riot, cada IP tem um
// teto de chamadas por minuto. Na Vercel o contador vive em cada instancia
// da funcao, entao e uma protecao aproximada, nao exata.
const IP_LIMIT = Number(process.env.LOL_IP_LIMIT_PER_MIN) || 60;
const IP_WINDOW_MS = 60_000;
const ipHits = new Map<string, number[]>();

export function clientIp(req: Request): string {
  const fwd = req.headers["x-forwarded-for"];
  const first = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(",")[0]?.trim();
  return first || req.ip || "desconhecido";
}

const searchAuth = (req: Request, res: Response, next: NextFunction) => {
  const ip = clientIp(req);
  const now = Date.now();
  const hits = (ipHits.get(ip) ?? []).filter((t) => now - t < IP_WINDOW_MS);
  if (hits.length >= IP_LIMIT) {
    const retryAfter = Math.ceil((hits[0] + IP_WINDOW_MS - now) / 1000);
    res.setHeader("Retry-After", String(retryAfter));
    return res.status(429).json({ error: `Muitas pesquisas seguidas. Tente de novo em ${retryAfter}s.` });
  }
  hits.push(now);
  ipHits.set(ip, hits);
  if (ipHits.size > 5000) ipHits.clear();
  next();
};

lolRouter.get(
  "/search/:riotId",
  searchAuth,
  asyncHandler(async (req, res) => {
    const queue = intParam(req.query.queue, -1, 0, 100000);
    const platform = typeof req.query.platform === "string" ? req.query.platform : "br1";
    try {
      res.json(
        await searchPlayer(req.params.riotId, platform, {
          start: intParam(req.query.start, 0, 0, 1000),
          count: intParam(req.query.count, 10, 1, 20),
          queue: queue >= 0 ? queue : undefined,
        })
      );
    } catch (err) {
      handleRiotError(err, res);
    }
  })
);

// POST /api/lol/encounters  { "puuid": "...", "others": ["...", "..."] }
// Para cada jogador em "others": as partidas salvas em que ele e o jogador
// pesquisado se encontraram (mesmo time ou contra). Tambem devolve os
// jogadores mais frequentes e quantas partidas do pesquisado estao no banco.
lolRouter.post(
  "/encounters",
  searchAuth,
  asyncHandler(async (req, res) => {
    const { puuid, others } = req.body ?? {};
    if (!isValidPuuid(puuid)) {
      return res.status(400).json({ error: "Campo 'puuid' invalido." });
    }
    if (others !== undefined && !Array.isArray(others)) {
      return res.status(400).json({ error: "Campo 'others' deve ser uma lista de puuids." });
    }
    res.json(await getEncounters(puuid, others ?? []));
  })
);

// POST /api/lol/matches  { "puuid": "...", "ids": ["BR1_...", ...] }
// Partidas ja salvas, do ponto de vista de "puuid" (ate 100 por vez).
lolRouter.post(
  "/matches",
  searchAuth,
  asyncHandler(async (req, res) => {
    const { puuid, ids } = req.body ?? {};
    if (!isValidPuuid(puuid)) {
      return res.status(400).json({ error: "Campo 'puuid' invalido." });
    }
    if (!Array.isArray(ids) || !ids.every(isValidMatchId)) {
      return res.status(400).json({ error: "Campo 'ids' deve ser uma lista de ids de partida (ex.: BR1_123)." });
    }
    res.json(await getStoredMatches(puuid, ids));
  })
);

// GET /api/lol/stats/:puuid?platform=br1&queue=420
// Estatisticas sobre todas as partidas salvas do jogador (nao consulta a Riot).
lolRouter.get(
  "/stats/:puuid",
  searchAuth,
  asyncHandler(async (req, res) => {
    const { puuid } = req.params;
    if (!isValidPuuid(puuid)) {
      return res.status(400).json({ error: "PUUID invalido." });
    }
    const platform = String(req.query.platform ?? "br1").toLowerCase();
    if (!isValidPlatform(platform)) {
      return res.status(400).json({ error: "Servidor invalido." });
    }
    const queue = intParam(req.query.queue, -1, 0, 100000);
    res.json(await getPlayerStats(puuid, platform, queue >= 0 ? queue : undefined));
  })
);

// GET /api/lol/live/:puuid?platform=br1
// Partida em andamento do jogador ({ game: null } se nao esta jogando).
lolRouter.get(
  "/live/:puuid",
  searchAuth,
  asyncHandler(async (req, res) => {
    const { puuid } = req.params;
    if (!isValidPuuid(puuid)) {
      return res.status(400).json({ error: "PUUID invalido." });
    }
    try {
      res.json(await getLiveGame(puuid, String(req.query.platform ?? "br1")));
    } catch (err) {
      handleRiotError(err, res);
    }
  })
);

// GET /api/lol/ladder/br1?queue=RANKED_SOLO_5x5
// Ranking dos Desafiantes do servidor (ate 300 jogadores). Os nomes chegam aos
// poucos: enquanto pendingNames > 0, o site pede de novo depois de retryInMs.
lolRouter.get(
  "/ladder/:platform",
  searchAuth,
  asyncHandler(async (req, res) => {
    const queue = typeof req.query.queue === "string" ? req.query.queue : "RANKED_SOLO_5x5";
    try {
      res.json(await getLadder(req.params.platform, queue));
    } catch (err) {
      handleRiotError(err, res);
    }
  })
);

// GET /api/lol/ladder/br1/live?queue=RANKED_SOLO_5x5
// Quem do ranking esta em partida agora. Conferido aos poucos: o site pede de
// novo depois de retryInMs (rapido enquanto pending > 0, senao a cada minuto).
lolRouter.get(
  "/ladder/:platform/live",
  searchAuth,
  asyncHandler(async (req, res) => {
    const queue = typeof req.query.queue === "string" ? req.query.queue : "RANKED_SOLO_5x5";
    try {
      res.json(await getLadderLive(req.params.platform, queue));
    } catch (err) {
      handleRiotError(err, res);
    }
  })
);

// GET /api/lol/builds?platform=all&position=MIDDLE
// Campeoes com partidas dos Desafiantes no patch atual (br1, kr, euw1, na1),
// com as rotas de cada um; position filtra uma rota.
lolRouter.get(
  "/builds",
  searchAuth,
  asyncHandler(async (req, res) => {
    const platform = typeof req.query.platform === "string" ? req.query.platform : "all";
    try {
      const position = typeof req.query.position === "string" ? req.query.position : undefined;
      res.json(await getBuildsOverview(platform, position));
    } catch (err) {
      handleRiotError(err, res);
    }
  })
);

// GET /api/lol/patch-notes
// Campeoes da ultima nota de atualizacao da Riot, com buff, nerf ou ajuste.
lolRouter.get(
  "/patch-notes",
  searchAuth,
  asyncHandler(async (_req, res) => {
    try {
      res.json(await getPatchNotes());
    } catch (err) {
      log.warn("Nota de atualizacao indisponivel", { error: err instanceof Error ? err.message : String(err) });
      res.status(502).json({ error: "Nao foi possivel ler a nota de atualizacao da Riot agora." });
    }
  })
);

// GET /api/lol/builds/103?platform=kr&position=MIDDLE
// Build dos Desafiantes com um campeao: itens, botas, runas, feiticos e as
// ultimas partidas.
lolRouter.get(
  "/builds/:championId",
  searchAuth,
  asyncHandler(async (req, res) => {
    const championId = Number(req.params.championId);
    if (!Number.isInteger(championId) || championId <= 0) {
      return res.status(400).json({ error: "Campeao invalido." });
    }
    const platform = typeof req.query.platform === "string" ? req.query.platform : "all";
    const position = typeof req.query.position === "string" ? req.query.position : undefined;
    try {
      res.json(await getChampionBuilds(championId, platform, position));
    } catch (err) {
      handleRiotError(err, res);
    }
  })
);

// POST /api/lol/scan  { "puuid": "...", "platform": "br1", "depth": 200 }
// Comeca a baixar em segundo plano as ultimas `depth` partidas do jogador.
lolRouter.post(
  "/scan",
  searchAuth,
  asyncHandler(async (req, res) => {
    const { puuid, platform = "br1", depth } = req.body ?? {};
    if (!isValidPuuid(puuid)) {
      return res.status(400).json({ error: "Campo 'puuid' invalido." });
    }
    if (typeof platform !== "string" || !isValidPlatform(platform)) {
      return res.status(400).json({ error: "Campo 'platform' invalido." });
    }
    const n = Number(depth);
    if (!Number.isInteger(n) || n < 1) {
      return res.status(400).json({ error: `Campo 'depth' deve ser um numero de 1 a ${MAX_SCAN_DEPTH}.` });
    }
    try {
      // Na nuvem a analise anda em etapas (ver scanStep); local, em segundo plano.
      if (isCloudDeployment()) return res.json(await scanStep(puuid, platform, n));
      res.status(202).json(startScan(puuid, platform, n));
    } catch (err) {
      handleRiotError(err, res);
    }
  })
);

// GET /api/lol/scan/:puuid - andamento da analise
lolRouter.get(
  "/scan/:puuid",
  searchAuth,
  asyncHandler(async (req, res) => {
    res.json(getScan(req.params.puuid));
  })
);

// Daqui para baixo: contas acompanhadas, sempre com login.
lolRouter.use(requireAuth);

// GET /api/lol/accounts
lolRouter.get(
  "/accounts",
  asyncHandler(async (req, res) => {
    res.json(await listLolAccounts(userId(req)));
  })
);

// POST /api/lol/accounts  { "riotId": "zero respect#0000", "platform": "br1" }
lolRouter.post(
  "/accounts",
  asyncHandler(async (req, res) => {
    const { riotId, platform } = req.body ?? {};
    if (!riotId || typeof riotId !== "string") {
      return res.status(400).json({ error: "Campo 'riotId' e obrigatorio (ex.: \"nome#tag\")." });
    }
    if (platform !== undefined && typeof platform !== "string") {
      return res.status(400).json({ error: "Campo 'platform' deve ser texto (ex.: \"br1\")." });
    }
    try {
      res.status(201).json(await addLolAccount(userId(req), riotId, platform ?? "br1"));
    } catch (err) {
      handleRiotError(err, res);
    }
  })
);

// GET /api/lol/accounts/:riotId/matches?start=0&count=20&queue=420
// :riotId no formato "nome-tag" (ex.: /api/lol/accounts/zero%20respect-0000/matches)
lolRouter.get(
  "/accounts/:riotId/matches",
  asyncHandler(async (req, res) => {
    const queue = intParam(req.query.queue, -1, 0, 100000);
    try {
      const result = await getLolMatches(userId(req), req.params.riotId, {
        start: intParam(req.query.start, 0, 0, 10000),
        count: intParam(req.query.count, 20, 1, 50),
        queue: queue >= 0 ? queue : undefined,
      });
      if (!result) return res.status(404).json({ error: "Conta do LoL nao cadastrada." });
      res.json(result);
    } catch (err) {
      handleRiotError(err, res);
    }
  })
);

// POST /api/lol/accounts/:riotId/refresh
lolRouter.post(
  "/accounts/:riotId/refresh",
  asyncHandler(async (req, res) => {
    try {
      const result = await requestLolRefresh(userId(req), req.params.riotId);
      if (!result) return res.status(404).json({ error: "Conta do LoL nao cadastrada." });
      res.json(result);
    } catch (err) {
      handleRiotError(err, res);
    }
  })
);

// DELETE /api/lol/accounts/:riotId
lolRouter.delete(
  "/accounts/:riotId",
  asyncHandler(async (req, res) => {
    try {
      const removed = await removeLolAccount(userId(req), req.params.riotId);
      if (!removed) return res.status(404).json({ error: "Conta do LoL nao cadastrada." });
      res.status(204).send();
    } catch (err) {
      handleRiotError(err, res);
    }
  })
);
