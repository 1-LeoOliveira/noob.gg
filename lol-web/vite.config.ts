import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Em desenvolvimento, as chamadas /api vao para o backend Express (o mesmo
// processo do worker, que tem a RIOT_API_KEY). Para apontar para outra porta:
// API_URL=http://localhost:3001 npm run dev
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": process.env.API_URL ?? "http://localhost:3000",
    },
  },
});
