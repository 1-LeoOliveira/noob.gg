import "dotenv/config";
import { prisma } from "../db";
import { DEV_KEY_LIMITS, parseRateLimits, RiotAuthError, RiotClient } from "../riot/riotClient";
import { itemCatalog } from "../services/lolBuilds";
import { BUILD_PLATFORMS, collectAll, pruneCollected } from "../services/lolCollect";

// Coleta de builds dos Desafiantes. Uso:
//   npm run collect:builds -- --minutes 25 --platforms br1,kr --share 0.6
//
// --minutes   quanto tempo rodar (padrao 25)
// --platforms servidores (padrao br1,kr,euw1,na1)
// --timelines-only  so le linhas do tempo das partidas ja guardadas.
// --share     fatia da chave da Riot usada aqui (padrao 0.6). O resto fica
//             para o site, que usa a mesma chave ao mesmo tempo.

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  const apiKey = process.env.RIOT_API_KEY?.trim();
  if (!apiKey) throw new Error("RIOT_API_KEY nao configurada.");

  const minutes = Number(arg("minutes") ?? 25);
  const share = Math.min(Math.max(Number(arg("share") ?? 0.6), 0.1), 1);
  const platforms = (arg("platforms") ?? BUILD_PLATFORMS.join(","))
    .split(",")
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);

  const base = process.env.RIOT_RATE_LIMIT ? parseRateLimits(process.env.RIOT_RATE_LIMIT) : DEV_KEY_LIMITS;
  const client = new RiotClient({
    apiKey,
    limits: base.map((w) => ({ ...w, limit: Math.max(1, Math.floor(w.limit * share)) })),
  });

  const started = Date.now();
  console.log(`Coletando ${platforms.join(", ")} por ate ${minutes} min (${Math.round(share * 100)}% da chave).`);
  // Na ordem de compra entram so os itens completos e as botas.
  const catalog = await itemCatalog();
  const totals = await collectAll(client, platforms, {
    deadline: started + minutes * 60_000,
    keepItem: (id) => catalog(id) !== "other",
    timelinesOnly: process.argv.includes("--timelines-only"),
  });
  const pruned = await pruneCollected();

  for (const t of totals) {
    console.log(
      `${t.platform}: ${t.checked} jogadores verificados, ${t.newMatches} partidas novas, ${t.timelines} linhas do tempo, ${t.waiting} esperando`
    );
  }
  console.log(`${pruned} partidas antigas apagadas. Tempo: ${Math.round((Date.now() - started) / 60_000)} min.`);
}

main()
  .catch((err) => {
    if (err instanceof RiotAuthError) {
      console.error(
        "A chave da Riot foi recusada. A chave de desenvolvimento expira a cada 24 horas: gere outra no portal da Riot e atualize o segredo RIOT_API_KEY."
      );
    } else {
      console.error(err);
    }
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
