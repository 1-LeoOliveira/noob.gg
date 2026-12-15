import os from "os";
import path from "path";
import { Agent } from "./agent";
import { demoClient } from "./demo";
import { startServer } from "./server";
import { SettingsStore } from "./settings";

// Roda o noob.gg do PC sem a janela (para testes): npm run agent
// Com --demo, usa um cliente do LoL simulado.
async function main() {
  const settings = new SettingsStore(path.join(os.homedir(), ".noobgg-desktop"));
  const agent = new Agent({
    autoAccept: settings.value.autoAccept,
    onAutoAcceptChange: (on) => settings.update({ autoAccept: on }),
    noobggUrl: process.env.NOOBGG_URL,
    log: (line) => console.log(new Date().toISOString(), line),
    ...(process.argv.includes("--demo")
      ? { findClient: async () => ({ port: 0, password: "" }), connect: () => demoClient() }
      : {}),
  });
  agent.on("change", (s) => console.log(new Date().toISOString(), s.client, s.phase, s.summoner ?? ""));
  agent.start();
  // NOOBGG_HOST=127.0.0.1 deixa so o proprio PC entrar (testes).
  const server = await startServer(agent, settings, path.join(__dirname, "..", "ui-dist"), process.env.NOOBGG_HOST);
  console.log(`Pronto na porta ${server.port}. No PC: http://127.0.0.1:${server.port}/desktop`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
