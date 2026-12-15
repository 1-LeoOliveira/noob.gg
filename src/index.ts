import "dotenv/config";
import { createServer } from "./server";
import { startScheduler } from "./scheduler";

const PORT = Number(process.env.PORT) || 3000;

const app = createServer({ serveStatic: true });

app.listen(PORT, () => {
  console.log(`API rodando em http://localhost:${PORT}`);
  // SCHEDULER=off sobe so a API, sem a coleta agendada (util para um segundo
  // processo de desenvolvimento ao lado do worker principal).
  if (process.env.SCHEDULER === "off") {
    console.log("Agendador desligado (SCHEDULER=off).");
  } else {
    startScheduler();
  }
});
