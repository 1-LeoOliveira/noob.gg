import { NextFunction, Request, Response, Router } from "express";
import {
  InvalidCredentialsError,
  registerUser,
  signToken,
  UsernameTakenError,
  verifyCredentials,
  verifyToken,
  WeakCredentialsError,
} from "../services/authService";

export const authRouter = Router();

const COOKIE_NAME = "flowtrack_token";
const COOKIE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // 30 dias, bate com o JWT

function asyncHandler(fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res, next).catch(next);
  };
}

function setAuthCookie(res: Response, token: string) {
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production" || process.env.VERCEL === "1",
    maxAge: COOKIE_MAX_AGE_MS,
    path: "/",
  });
}

function readCredentials(req: Request) {
  const { username, password } = req.body ?? {};
  if (!username || typeof username !== "string" || !password || typeof password !== "string") {
    return null;
  }
  return { username, password };
}

authRouter.post(
  "/register",
  asyncHandler(async (req, res) => {
    const creds = readCredentials(req);
    if (!creds) {
      return res.status(400).json({ error: "Usuario e senha sao obrigatorios." });
    }
    try {
      const user = await registerUser(creds.username, creds.password);
      const token = signToken(user.id);
      setAuthCookie(res, token);
      res.status(201).json({ username: user.username });
    } catch (err) {
      if (err instanceof WeakCredentialsError || err instanceof UsernameTakenError) {
        return res.status(400).json({ error: err.message });
      }
      throw err;
    }
  })
);

authRouter.post(
  "/login",
  asyncHandler(async (req, res) => {
    const creds = readCredentials(req);
    if (!creds) {
      return res.status(400).json({ error: "Usuario e senha sao obrigatorios." });
    }
    try {
      const user = await verifyCredentials(creds.username, creds.password);
      const token = signToken(user.id);
      setAuthCookie(res, token);
      res.json({ username: user.username });
    } catch (err) {
      if (err instanceof InvalidCredentialsError) {
        return res.status(401).json({ error: err.message });
      }
      throw err;
    }
  })
);

authRouter.post("/logout", (_req, res) => {
  res.clearCookie(COOKIE_NAME, { path: "/" });
  res.status(204).send();
});

authRouter.get("/me", (req, res) => {
  const token = req.cookies?.[COOKIE_NAME];
  const payload = token ? verifyToken(token) : null;
  if (!payload) {
    return res.status(401).json({ error: "Nao autenticado." });
  }
  res.json({ userId: payload.sub });
});

// Middleware usado pelas rotas de perfis: exige login e expoe req.userId.
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = req.cookies?.[COOKIE_NAME];
  const payload = token ? verifyToken(token) : null;
  if (!payload) {
    return res.status(401).json({ error: "Nao autenticado." });
  }
  (req as Request & { userId: string }).userId = payload.sub;
  next();
}
