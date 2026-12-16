// Grava o video do app para PC quadro a quadro.
//
//   node video/render.mjs --out ../lol-web/public/app-demo.mp4
//   node video/render.mjs --stills 5,12,22 --shots <pasta>   (fotos para conferir)
//   node video/sfx.mjs --in ../lol-web/public/app-demo.mp4   (depois: poe os efeitos sonoros)
//
// Sobe um servidor local com o ui-dist (as telas reais do app) e a pagina do
// video, abre o Chrome sem janela, injeta o relogio virtual (shim.js) e pede
// cada quadro (__stage.frame) antes de fotografar. O ffmpeg junta em MP4.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import QRCode from "qrcode";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const UI = path.join(HERE, "..", "ui-dist");
const FPS = 30;

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith("--") ? [...acc, [a.slice(2), all[i + 1]]] : acc), [])
);

// --------------------------------------------------------------- Dados

async function buildData() {
  const token = randomBytes(16).toString("hex");
  const address = "192.168.0.12:5174";
  const pairUrl = `http://${address}/#k=${token}`;
  const qr = await QRCode.toDataURL(pairUrl, { margin: 1, width: 360 });
  // Build da Ahri no meio, do proprio noob.gg (como o app faz).
  const res = await fetch("https://noobgg.vercel.app/api/lol/builds/103?platform=all&position=MIDDLE");
  if (!res.ok) throw new Error(`build da Ahri: ${res.status}`);
  const b = await res.json();
  const suggestion = {
    games: b.games,
    position: b.position,
    runePage: b.runePages[0] ?? null,
    spells: b.spells[0] ?? null,
    runePages: b.runePages.slice(0, 3),
    spellSets: b.spells.slice(0, 3),
  };
  return { token, address, pairUrl, qr, suggestion };
}

// ------------------------------------------------------------ Servidor

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".json": "application/json",
};

function serve() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    let file;
    if (url.pathname.startsWith("/stage/")) file = path.join(HERE, url.pathname.slice(7));
    else if (url.pathname === "/" || url.pathname === "/desktop") file = path.join(UI, "index.html");
    else file = path.join(UI, url.pathname.slice(1));
    const root = url.pathname.startsWith("/stage/") ? HERE : UI;
    if (!path.resolve(file).startsWith(path.resolve(root)) || !fs.existsSync(file)) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "content-type": MIME[path.extname(file)] ?? "application/octet-stream", "cache-control": "no-store" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

// -------------------------------------------------------------- Chrome

function findChrome() {
  const list = [
    process.env.CHROME,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  ].filter(Boolean);
  const hit = list.find((p) => fs.existsSync(p));
  if (!hit) throw new Error("Chrome nao encontrado (defina CHROME).");
  return hit;
}

async function launch() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "noobgg-video-"));
  const proc = spawn(
    findChrome(),
    [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "--hide-scrollbars",
      "--mute-audio",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--window-size=1920,1080",
      "about:blank",
    ],
    { stdio: "ignore" }
  );
  const portFile = path.join(profile, "DevToolsActivePort");
  for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await new Promise((r) => setTimeout(r, 100));
  const port = fs.readFileSync(portFile, "utf8").split("\n")[0].trim();
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = targets.find((t) => t.type === "page");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
  let id = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
    }
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const n = ++id;
      pending.set(n, { resolve, reject });
      ws.send(JSON.stringify({ id: n, method, params }));
    });
  const evaluate = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const close = () => {
    ws.close();
    proc.kill();
    setTimeout(() => fs.rmSync(profile, { recursive: true, force: true }), 1500);
  };
  return { send, evaluate, close };
}

// ---------------------------------------------------------------- Gravar

async function main() {
  const data = await buildData();
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const cdp = await launch();
  try {
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: `window.__DATA = ${JSON.stringify(data)};` });
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: fs.readFileSync(path.join(HERE, "shim.js"), "utf8") });
    await cdp.send("Page.navigate", { url: `${base}/stage/stage.html` });
    for (let i = 0; i < 100; i++) {
      if (await cdp.evaluate("Boolean(window.__stage)").catch(() => false)) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    await cdp.evaluate("__stage.ready()");
    const duration = await cdp.evaluate("__stage.duration");

    const shot = async () =>
      Buffer.from((await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 94 })).data, "base64");

    if (args.stills) {
      const want = args.stills.split(",").map(Number).sort((a, b) => a - b);
      const dir = path.resolve(args.shots ?? path.join(HERE, "shots"));
      fs.mkdirSync(dir, { recursive: true });
      const step = 1 / 10;
      let t = 0;
      for (const s of want) {
        for (; t < s; t = Math.min(s, t + step)) await cdp.evaluate(`__stage.frame(${t})`);
        await cdp.evaluate(`__stage.frame(${s})`);
        const file = path.join(dir, `t${String(s).replace(".", "_")}.jpg`);
        fs.writeFileSync(file, await shot());
        console.log(file);
        t = s;
      }
      return;
    }

    const out = path.resolve(args.out ?? path.join(HERE, "app-demo.mp4"));
    const ff = spawn(
      "ffmpeg",
      ["-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "mjpeg", "-i", "-",
        "-c:v", "libx264", "-preset", "slow", "-crf", "21", "-pix_fmt", "yuv420p", "-movflags", "+faststart", out],
      { stdio: ["pipe", "inherit", "inherit"] }
    );
    const total = Math.round(duration * FPS);
    const began = Date.now();
    for (let f = 0; f < total; f++) {
      await cdp.evaluate(`__stage.frame(${f / FPS})`);
      const img = await shot();
      if (!ff.stdin.write(img)) await new Promise((r) => ff.stdin.once("drain", r));
      if (f % 150 === 0) console.log(`quadro ${f}/${total} · ${Math.round((Date.now() - began) / 1000)} s`);
    }
    ff.stdin.end();
    await new Promise((r) => ff.on("close", r));
    console.log(out);
  } finally {
    cdp.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
