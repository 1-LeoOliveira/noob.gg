import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: "ui",
  base: "/",
  plugins: [react()],
  build: { outDir: "../ui-dist", emptyOutDir: true },
});
