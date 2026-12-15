import { timingSafeEqual } from "crypto";
import { readFile } from "fs/promises";
import http from "http";
import { networkInterfaces, NetworkInterfaceInfo } from "os";
import path from "path";
import QRCode from "qrcode";
import { WebSocket, WebSocketServer } from "ws";
import { Agent } from "./agent";
import { newToken, SettingsStore } from "./settings";

// Servidor na rede local: entrega a tela do celular e um canal (WebSocket)
// por onde ela recebe o estado e pede acoes. So entra quem tem o codigo do
// QR (fica no endereco depois do #, que o navegador nao manda ao servidor).
// /desktop e /api/local/* so respondem para o proprio PC.

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
};

const VIRTUAL = /vethernet|virtualbox|vmware|hyper-v|wsl|loopback|docker|tailscale|zerotier|bluetooth/i;

// Enderecos do PC na rede local, os da Wi-Fi e cabo primeiro.
export function lanAddresses(ifaces: NodeJS.Dict<NetworkInterfaceInfo[]>) {
  const out: { name: string; address: string }[] = [];
  for (const [name, list] of Object.entries(ifaces)) {
    for (const i of list ?? []) {
      if (i.family !== "IPv4" || i.internal) continue;
      if (!/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(i.address)) continue;
      out.push({ name, address: i.address });
    }
  }
  const score = (n: string) => (VIRTUAL.test(n) ? 2 : /wi-?fi|wlan|wireless/i.test(n) ? 0 : 1);
  return out.sort((a, b) => score(a.name) - score(b.name)).map((a) => a.address);
}

function sameToken(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function isLocal(req: http.IncomingMessage) {
  const ip = req.socket.remoteAddress ?? "";
  return ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
}

export interface RemoteServer {
  port: number;
  pairUrl: () => string | null;
  close: () => void;
}

export async function startServer(
  agent: Agent,
  settings: SettingsStore,
  uiDir: string,
  host = "0.0.0.0"
): Promise<RemoteServer> {
  const wss = new WebSocketServer({ noServer: true });
  const clients = new Set<WebSocket>();
  let port = settings.value.port;

  const pairUrl = () => {
    const ip = lanAddresses(networkInterfaces())[0];
    return ip ? `http://${ip}:${port}/#k=${settings.value.token}` : null;
  };

  const send = (ws: WebSocket, msg: unknown) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  };
  agent.on("change", (state) => {
    for (const ws of clients) send(ws, { type: "state", state, now: Date.now() });
  });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    try {
      if (url.pathname.startsWith("/api/local/")) {
        if (!isLocal(req)) {
          res.writeHead(403).end();
          return;
        }
        if (url.pathname === "/api/local/rotate" && req.method === "POST") {
          // Novo codigo: os celulares pareados precisam ler o QR de novo.
          settings.update({ token: newToken() });
          for (const ws of clients) ws.close(4001, "Novo código");
        }
        const link = pairUrl();
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(
          JSON.stringify({
            token: settings.value.token,
            pairUrl: link,
            addresses: lanAddresses(networkInterfaces()).map((ip) => `http://${ip}:${port}`),
            qr: link ? await QRCode.toDataURL(link, { margin: 1, width: 360 }) : null,
          })
        );
        return;
      }
      if (url.pathname === "/desktop" && !isLocal(req)) {
        res.writeHead(403).end();
        return;
      }
      // Arquivos da tela (o resto cai no index.html).
      const rel = url.pathname === "/" || url.pathname === "/desktop" ? "index.html" : url.pathname.slice(1);
      const file = path.resolve(uiDir, rel);
      if (!file.startsWith(path.resolve(uiDir))) {
        res.writeHead(404).end();
        return;
      }
      let body: Buffer;
      let ext = path.extname(file);
      try {
        body = await readFile(file);
      } catch {
        body = await readFile(path.join(uiDir, "index.html"));
        ext = ".html";
      }
      res.writeHead(200, {
        "Content-Type": TYPES[ext] ?? "application/octet-stream",
        "Cache-Control": ext === ".html" ? "no-store" : "public, max-age=31536000, immutable",
      });
      res.end(body);
    } catch {
      res.writeHead(500).end();
    }
  });

  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", "http://x");
    const token = url.searchParams.get("k") ?? "";
    if (url.pathname !== "/ws" || !sameToken(token, settings.value.token)) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      clients.add(ws);
      send(ws, { type: "state", state: agent.state, now: Date.now() });
      ws.on("message", async (raw) => {
        let msg: { type?: string; id?: number; name?: string; args?: Record<string, unknown> };
        try {
          msg = JSON.parse(raw.toString());
        } catch {
          return;
        }
        if (msg.type !== "action" || typeof msg.name !== "string") return;
        try {
          const data = await agent.run(msg.name, msg.args ?? {});
          send(ws, { type: "result", id: msg.id, ok: true, data });
        } catch (err) {
          send(ws, { type: "result", id: msg.id, ok: false, error: err instanceof Error ? err.message : String(err) });
        }
      });
      ws.on("close", () => clients.delete(ws));
    });
  });

  // Mantem a conexao viva (a Wi-Fi do celular derruba conexoes paradas).
  const ping = setInterval(() => {
    for (const ws of clients) if (ws.readyState === WebSocket.OPEN) ws.ping();
  }, 20_000);

  // Usa a porta salva; se estiver ocupada, tenta as seguintes.
  for (let attempt = 0; ; attempt++) {
    try {
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, host, () => {
          server.off("error", reject);
          resolve();
        });
      });
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EADDRINUSE" || attempt >= 10) throw err;
      port++;
    }
  }
  if (port !== settings.value.port) settings.update({ port });

  return {
    port,
    pairUrl,
    close: () => {
      clearInterval(ping);
      for (const ws of clients) ws.close();
      server.close();
    },
  };
}
