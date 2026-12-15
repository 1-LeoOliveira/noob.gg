import { execFile } from "child_process";
import { EventEmitter } from "events";
import { readFile } from "fs/promises";
import https from "https";
import WebSocket from "ws";

// Conexao com o cliente do LoL (LCU): uma API local, so no proprio PC, com
// porta e senha novas a cada vez que o cliente abre. Nao e oficial: a Riot
// tolera (Blitz, Porofessor e outros usam), mas pode mudar sem aviso.

export interface ClientAuth {
  port: number;
  password: string;
}

// "LeagueClient:1234:54321:senha:https"
export function parseLockfile(text: string): ClientAuth | null {
  const parts = text.trim().split(":");
  if (parts.length < 5) return null;
  const port = Number(parts[2]);
  return Number.isInteger(port) && port > 0 && parts[3] ? { port, password: parts[3] } : null;
}

// Linha de comando do LeagueClientUx.exe: --app-port=54321 --remoting-auth-token=senha
export function parseCommandLine(text: string): ClientAuth | null {
  const port = text.match(/--app-port=(\d+)/)?.[1];
  const password = text.match(/--remoting-auth-token=([\w-]+)/)?.[1];
  return port && password ? { port: Number(port), password } : null;
}

const LOCKFILES = [
  "C:\\Riot Games\\League of Legends\\lockfile",
  "D:\\Riot Games\\League of Legends\\lockfile",
];

function processCommandLine(): Promise<string> {
  return new Promise((resolve) => {
    execFile(
      "powershell.exe",
      [
        "-NoProfile",
        "-Command",
        "Get-CimInstance Win32_Process -Filter \"Name='LeagueClientUx.exe'\" | Select-Object -ExpandProperty CommandLine",
      ],
      { windowsHide: true, timeout: 8000 },
      (_err, stdout) => resolve(stdout ?? "")
    );
  });
}

// Acha o cliente aberto: pela linha de comando do processo (funciona com o
// jogo instalado em qualquer pasta) ou pelo lockfile na pasta padrao.
export async function findClient(): Promise<ClientAuth | null> {
  if (process.platform === "win32") {
    const auth = parseCommandLine(await processCommandLine());
    if (auth) return auth;
  }
  for (const file of LOCKFILES) {
    try {
      const auth = parseLockfile(await readFile(file, "utf8"));
      if (auth) return auth;
    } catch {
      // sem o arquivo: o cliente esta fechado ou instalado em outra pasta
    }
  }
  return null;
}

export class LcuError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message);
    this.name = "LcuError";
  }
}

export interface LcuEvent {
  uri: string;
  eventType: "Create" | "Update" | "Delete";
  data: unknown;
}

// Eventos que o app acompanha.
const SUBSCRIPTIONS = [
  "OnJsonApiEvent_lol-gameflow_v1_gameflow-phase",
  "OnJsonApiEvent_lol-matchmaking_v1_ready-check",
  "OnJsonApiEvent_lol-matchmaking_v1_search",
  "OnJsonApiEvent_lol-champ-select_v1_session",
];

export class Lcu extends EventEmitter {
  private agent = new https.Agent({ rejectUnauthorized: false, keepAlive: true });
  private ws: WebSocket | null = null;

  constructor(private auth: ClientAuth) {
    super();
  }

  private get authHeader() {
    return "Basic " + Buffer.from(`riot:${this.auth.password}`).toString("base64");
  }

  request<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    return new Promise((resolve, reject) => {
      const req = https.request(
        {
          host: "127.0.0.1",
          port: this.auth.port,
          path,
          method,
          agent: this.agent,
          timeout: 10_000,
          headers: {
            Authorization: this.authHeader,
            Accept: "application/json",
            ...(payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {}),
          },
        },
        (res) => {
          let text = "";
          res.setEncoding("utf8");
          res.on("data", (c) => (text += c));
          res.on("end", () => {
            const status = res.statusCode ?? 0;
            let json: unknown = null;
            try {
              json = text ? JSON.parse(text) : null;
            } catch {
              json = text;
            }
            if (status >= 200 && status < 300) resolve(json as T);
            else {
              const msg = (json as { message?: string } | null)?.message ?? `O cliente respondeu ${status}`;
              reject(new LcuError(status, msg));
            }
          });
        }
      );
      req.on("timeout", () => req.destroy(new Error("O cliente do LoL demorou para responder.")));
      req.on("error", reject);
      if (payload) req.write(payload);
      req.end();
    });
  }

  // GET que devolve null quando o recurso nao existe (ex.: sem selecao).
  async get<T>(path: string): Promise<T | null> {
    try {
      return await this.request<T>("GET", path);
    } catch (err) {
      if (err instanceof LcuError && err.status === 404) return null;
      throw err;
    }
  }

  // Abre o canal de eventos. Resolve quando conecta; emite "event" e "close".
  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`wss://127.0.0.1:${this.auth.port}/`, "wamp", {
        headers: { Authorization: this.authHeader },
        rejectUnauthorized: false,
      });
      this.ws = ws;
      let open = false;
      ws.on("open", () => {
        open = true;
        for (const s of SUBSCRIPTIONS) ws.send(JSON.stringify([5, s]));
        resolve();
      });
      ws.on("message", (raw) => {
        try {
          const msg = JSON.parse(raw.toString());
          // [8, "OnJsonApiEvent_...", { uri, eventType, data }]
          if (Array.isArray(msg) && msg[0] === 8 && msg[2]) this.emit("event", msg[2] as LcuEvent);
        } catch {
          // mensagem que nao e JSON: ignora
        }
      });
      ws.on("error", (err) => {
        if (!open) reject(err);
      });
      ws.on("close", () => {
        this.ws = null;
        if (open) this.emit("close");
      });
    });
  }

  close() {
    this.ws?.close();
    this.agent.destroy();
  }
}
