import { randomBytes } from "crypto";
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import path from "path";

// Configuracoes guardadas no PC: o codigo de pareamento, a porta e o
// "aceitar automaticamente".

export interface Settings {
  token: string;
  port: number;
  autoAccept: boolean;
}

export const DEFAULT_PORT = 4747;

export function newToken() {
  return randomBytes(16).toString("hex");
}

export class SettingsStore {
  private file: string;
  value: Settings;

  constructor(dir: string) {
    mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, "settings.json");
    let saved: Partial<Settings> = {};
    try {
      saved = JSON.parse(readFileSync(this.file, "utf8"));
    } catch {
      // primeira vez
    }
    this.value = {
      token: typeof saved.token === "string" && saved.token.length >= 32 ? saved.token : newToken(),
      port: Number.isInteger(saved.port) ? (saved.port as number) : DEFAULT_PORT,
      autoAccept: saved.autoAccept === true,
    };
    this.save();
  }

  update(patch: Partial<Settings>) {
    this.value = { ...this.value, ...patch };
    this.save();
  }

  private save() {
    writeFileSync(this.file, JSON.stringify(this.value, null, 2));
  }
}
