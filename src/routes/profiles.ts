import { NextFunction, Request, Response, Router } from "express";
import {
  addProfile,
  getProfileHistory,
  InvalidUsernameError,
  listProfiles,
  removeProfile,
  requestRefresh,
} from "../services/profileService";
import { InstagramNotFoundError, InstagramRateLimitError } from "../scraper/instagram";
import { requireAuth } from "./auth";

export const profilesRouter = Router();

profilesRouter.use(requireAuth);

function userId(req: Request): string {
  return (req as Request & { userId: string }).userId;
}

// Janelas de tempo oferecidas no historico, em minutos, e o tamanho de cada
// "vela" (candlestick) nessa janela - ex.: em 24h faz sentido uma vela por
// hora; em 7 dias, uma vela por dia.
const RANGES: Record<string, { minutes: number; bucketMinutes: number }> = {
  "30m": { minutes: 30, bucketMinutes: 30 },
  "1h": { minutes: 60, bucketMinutes: 30 },
  "24h": { minutes: 24 * 60, bucketMinutes: 60 },
  "7d": { minutes: 7 * 24 * 60, bucketMinutes: 24 * 60 },
};

function handleScraperError(err: unknown, res: Response) {
  if (err instanceof InvalidUsernameError) {
    return res.status(400).json({ error: err.message });
  }
  if (err instanceof InstagramNotFoundError) {
    return res.status(404).json({ error: err.message });
  }
  if (err instanceof InstagramRateLimitError) {
    return res.status(429).json({ error: err.message });
  }
  return res.status(502).json({ error: err instanceof Error ? err.message : "Erro desconhecido" });
}

function parseRange(raw: unknown): { minutes: number; bucketMinutes: number } {
  if (typeof raw === "string" && raw in RANGES) {
    return RANGES[raw];
  }
  return RANGES["24h"];
}

// Encaminha rejeicoes de handlers async para o error-handling middleware do
// Express, em vez de virar uma unhandled promise rejection que derruba o
// processo inteiro.
function asyncHandler(fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res, next).catch(next);
  };
}

// POST /api/profiles  { "username": "danimoraisoficial" }
profilesRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const { username } = req.body ?? {};
    if (!username || typeof username !== "string") {
      return res.status(400).json({ error: "Campo 'username' e obrigatorio." });
    }

    try {
      const profile = await addProfile(userId(req), username);
      res.status(201).json(profile);
    } catch (err) {
      handleScraperError(err, res);
    }
  })
);

// GET /api/profiles
profilesRouter.get(
  "/",
  asyncHandler(async (req, res) => {
    const profiles = await listProfiles(userId(req));
    res.json(profiles);
  })
);

// GET /api/profiles/:username/history?range=30m|1h|24h|7d
profilesRouter.get(
  "/:username/history",
  asyncHandler(async (req, res) => {
    const { minutes, bucketMinutes } = parseRange(req.query.range);
    const result = await getProfileHistory(userId(req), req.params.username, minutes, bucketMinutes);
    if (!result) {
      return res.status(404).json({ error: "Perfil nao cadastrado." });
    }
    res.json(result);
  })
);

// POST /api/profiles/:username/refresh
// Na nuvem, so marca o pedido (o worker local atende no proximo ciclo). Local,
// faz a coleta na hora, como sempre.
profilesRouter.post(
  "/:username/refresh",
  asyncHandler(async (req, res) => {
    try {
      const result = await requestRefresh(userId(req), req.params.username);
      res.json(result);
    } catch (err) {
      handleScraperError(err, res);
    }
  })
);

// DELETE /api/profiles/:username
profilesRouter.delete(
  "/:username",
  asyncHandler(async (req, res) => {
    const removed = await removeProfile(userId(req), req.params.username);
    if (!removed) {
      return res.status(404).json({ error: "Perfil nao cadastrado." });
    }
    res.status(204).send();
  })
);
