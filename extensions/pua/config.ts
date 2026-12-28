import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export type PuaConfig = {
  always_on?: boolean;
  offline?: boolean;
  feedback_frequency?: number | string;
  flavor?: string;
  language?: string;
};

export function homeDir(): string {
  return process.env.HOME || homedir();
}

export function puaDir(): string {
  return join(homeDir(), ".pua");
}

export function configPath(): string {
  return process.env.PUA_CONFIG || join(puaDir(), "config.json");
}

export function stateRoot(): string {
  return process.env.PUA_STATE_DIR || join(puaDir(), "runtime-state");
}

export function readConfig(): PuaConfig {
  try {
    const parsed: unknown = JSON.parse(readFileSync(configPath(), "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as PuaConfig;
  } catch {
    return {};
  }
}

export function writeConfig(patch: PuaConfig): PuaConfig {
  const next = { ...readConfig(), ...patch };
  mkdirSync(dirname(configPath()), { recursive: true });
  writeFileSync(configPath(), JSON.stringify(next, null, 2) + "\n", "utf8");
  return next;
}

export function isEnabled(config: PuaConfig = readConfig()): boolean {
  return config.always_on !== false;
}
