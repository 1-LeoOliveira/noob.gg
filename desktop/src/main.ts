import { app, BrowserWindow, Menu, nativeImage, shell, Tray } from "electron";
import fs from "fs";
import path from "path";
import { Agent } from "./agent";
import { RemoteServer, startServer } from "./server";
import { SettingsStore } from "./settings";

// App do noob.gg no Windows: fica na bandeja, acompanha o cliente do LoL e
// deixa o celular (na mesma Wi-Fi) aceitar a partida e escolher campeao e
// runas. A janela mostra o QR code para parear.

const ROOT = path.join(__dirname, "..");
let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => showWindow());
  app.whenReady().then(start);
}

let server: RemoteServer;
let agent: Agent;

async function start() {
  const settings = new SettingsStore(app.getPath("userData"));
  agent = new Agent({
    autoAccept: settings.value.autoAccept,
    onAutoAcceptChange: (on) => settings.update({ autoAccept: on }),
    log: writeLog,
  });
  agent.on("change", () => updateTray());
  agent.start();
  server = await startServer(agent, settings, path.join(ROOT, "ui-dist"));

  const icon = nativeImage.createFromPath(path.join(ROOT, "assets", "tray.png"));
  tray = new Tray(icon);
  tray.setToolTip("noob.gg");
  tray.on("click", () => showWindow());
  updateTray();

  // Aberto pelo atalho de inicializacao: so a bandeja.
  if (!process.argv.includes("--hidden")) showWindow();
}

// Registro do que o app viu do cliente (fases, aviso de partida), para
// entender quando algo nao aparece no celular. Recomeca quando passa de 256 KB.
function logFile() {
  return path.join(app.getPath("userData"), "noobgg.log");
}

function writeLog(line: string) {
  try {
    const file = logFile();
    if (fs.existsSync(file) && fs.statSync(file).size > 256 * 1024) fs.writeFileSync(file, "");
    fs.appendFileSync(file, `${new Date().toLocaleString("pt-BR")} ${line}\n`);
  } catch {
    // sem registro: o app segue funcionando
  }
}

function updateTray() {
  if (!tray) return;
  const s = agent.state;
  tray.setToolTip(s.client === "connected" ? `noob.gg · LoL aberto` : "noob.gg · esperando o LoL");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: s.client === "connected" ? `LoL aberto${s.summoner ? ` · ${s.summoner}` : ""}` : "Esperando o LoL abrir", enabled: false },
      { type: "separator" },
      { label: "Mostrar QR code", click: () => showWindow() },
      {
        label: "Aceitar partida automaticamente",
        type: "checkbox",
        checked: s.autoAccept,
        click: (item) => agent.setAutoAccept(item.checked),
      },
      {
        label: "Abrir com o Windows",
        type: "checkbox",
        checked: app.getLoginItemSettings().openAtLogin,
        click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked, args: ["--hidden"] }),
      },
      { label: "Abrir registro", click: () => void shell.openPath(logFile()) },
      { type: "separator" },
      {
        label: "Sair",
        click: () => {
          quitting = true;
          app.quit();
        },
      },
    ])
  );
}

function showWindow() {
  if (win) {
    win.show();
    win.focus();
    return;
  }
  win = new BrowserWindow({
    width: 440,
    height: 720,
    minWidth: 380,
    title: "noob.gg",
    backgroundColor: "#0d0e10",
    autoHideMenuBar: true,
    icon: path.join(ROOT, "assets", "icon.png"),
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  void win.loadURL(`http://127.0.0.1:${server.port}/desktop`);
  // Links externos abrem no navegador.
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: "deny" };
  });
  // Fechar a janela so esconde: o app continua na bandeja.
  win.on("close", (e) => {
    if (!quitting) {
      e.preventDefault();
      win?.hide();
    }
  });
  win.on("closed", () => (win = null));
}

app.on("window-all-closed", () => {
  // Continua na bandeja.
});

app.on("before-quit", () => {
  quitting = true;
  agent?.stop();
  server?.close();
});
