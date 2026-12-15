import cron from "node-cron";
import { refreshAllProfiles } from "./services/profileService";
import { refreshAllLolAccounts } from "./services/lolService";
import { log } from "./utils/logger";

export function startScheduler() {
  const schedule = process.env.CRON_SCHEDULE || "0 3 * * *";

  if (!cron.validate(schedule)) {
    throw new Error(`CRON_SCHEDULE invalido: "${schedule}"`);
  }

  cron.schedule(schedule, async () => {
    log.info("Iniciando coleta diaria de seguidores");
    const results = await refreshAllProfiles();
    const ok = results.filter((r) => r.ok).length;
    const failed = results.length - ok;
    log.info("Coleta finalizada", { ok, failed });
    for (const r of results.filter((r) => !r.ok)) {
      log.warn("Falha na coleta", { username: r.username, error: r.error });
    }

    try {
      const lol = await refreshAllLolAccounts();
      if (lol.length > 0) {
        log.info("Coleta do LoL finalizada", {
          ok: lol.filter((r) => r.ok).length,
          failed: lol.filter((r) => !r.ok).length,
          newMatches: lol.reduce((acc, r) => acc + (r.newMatches ?? 0), 0),
        });
      }
      for (const r of lol.filter((r) => !r.ok)) {
        log.warn("Falha na coleta do LoL", { riotId: r.riotId, error: r.error });
      }
    } catch (err) {
      log.error("Erro inesperado na coleta do LoL", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  log.info("Agendador configurado", { schedule });
}
