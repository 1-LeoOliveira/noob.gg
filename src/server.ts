import express, { NextFunction, Request, Response } from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import path from "path";
import { authRouter } from "./routes/auth";
import { profilesRouter } from "./routes/profiles";
import { lolRouter } from "./routes/lol";
import { log } from "./utils/logger";

interface CreateServerOptions {
  // So faz sentido em dev local: na Vercel, a pasta public/ e servida pela
  // propria CDN, nao existe dentro do bundle da funcao serverless - tentar
  // usar express.static la derruba a funcao pra qualquer rota sem match.
  serveStatic?: boolean;
}

export function createServer(options: CreateServerOptions = {}) {
  const app = express();

  app.use(cors());
  app.use(express.json());
  app.use(cookieParser());

  if (options.serveStatic) {
    app.use(express.static(path.join(__dirname, "../public")));
  }

  app.get("/health", (_req, res) => res.json({ status: "ok" }));

  app.get("/api", (_req, res) => {
    res.json({
      name: "FlowTrack API",
      endpoints: {
        "GET /health": "verifica se a API esta rodando",
        "POST /api/auth/register": "cria uma conta, body: { username, password }",
        "POST /api/auth/login": "autentica, body: { username, password }",
        "POST /api/auth/logout": "encerra a sessao",
        "GET /api/auth/me": "verifica se esta autenticado",
        "GET /api/profiles": "lista os perfis monitorados pelo usuario logado",
        "POST /api/profiles": 'cadastra um perfil, body: { "username": "..." }',
        "GET /api/profiles/:username/history?range=30m|1h|24h|7d": "historico de seguidores",
        "POST /api/profiles/:username/refresh": "pede uma coleta manual",
        "DELETE /api/profiles/:username": "para de monitorar o perfil",
        "GET /api/lol/search/:nome-tag?platform=br1&start=0&count=10&queue=420":
          "pesquisa qualquer jogador na Riot (local: sem login)",
        "GET /api/lol/accounts":"lista as contas do LoL acompanhadas",
        "POST /api/lol/accounts": 'cadastra uma conta, body: { "riotId": "nome#tag", "platform": "br1" }',
        "GET /api/lol/accounts/:nome-tag/matches?start=0&count=20&queue=420": "historico de partidas",
        "POST /api/lol/accounts/:nome-tag/refresh": "pede uma coleta manual das partidas",
        "DELETE /api/lol/accounts/:nome-tag": "para de acompanhar a conta",
      },
    });
  });

  app.use("/api/auth", authRouter);
  app.use("/api/profiles", profilesRouter);
  app.use("/api/lol", lolRouter);

  // Rede de seguranca: qualquer erro nao tratado num handler cai aqui em vez
  // de derrubar o processo inteiro.
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    log.error("Erro nao tratado numa rota", {
      method: req.method,
      path: req.path,
      error: err instanceof Error ? err.message : String(err),
    });
    res.status(500).json({ error: err instanceof Error ? err.message : "Erro interno do servidor." });
  });

  return app;
}
