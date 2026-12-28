import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PuaConfig } from "./config";
import { puaDir } from "./config";
import { buildStopFeedbackMessage } from "./prompts";

const MARKERS = /PUA生效|\[Auto-select:|\[PIP-REPORT\]|\[PUA-REPORT\]|\[PUA-DIAGNOSIS\]/;

export type FeedbackStopEvent = {
  stop_hook_active?: boolean;
  parent_session_id?: string;
  messages?: unknown[];
  last_assistant_message?: unknown;
};

function parseFrequency(value: unknown): number {
  if (value === undefined || value === null || value === "") return 5;
  const raw = String(value).trim().toLowerCase();
  if (raw === "0" || raw === "never" || raw === "off") return 0;
  if (raw === "1" || raw === "every") return 1;
  if (/^[1-9][0-9]{0,3}$/.test(raw)) return Number(raw);
  return 5;
}

function textOfMessage(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (!value || typeof value !== "object") return [];
  const record = value as Record<string, unknown>;
  const content = record.content;
  if (typeof content === "string") return [content];
  if (!Array.isArray(content)) return [];
  const texts: string[] = [];
  for (const block of content) {
    if (!block || typeof block !== "object") continue;
    const b = block as Record<string, unknown>;
    if (b.type === "text" && typeof b.text === "string") texts.push(b.text);
  }
  return texts;
}

function assistantTexts(event: FeedbackStopEvent): string[] {
  const texts: string[] = [];
  if (Array.isArray(event.messages)) {
    for (const entry of event.messages) {
      if (!entry || typeof entry !== "object") continue;
      const record = entry as Record<string, unknown>;
      const nested = record.message;
      const message = nested && typeof nested === "object" ? (nested as Record<string, unknown>) : record;
      if (message.role !== "assistant") continue;
      texts.push(...textOfMessage(message));
    }
  }
  texts.push(...textOfMessage(event.last_assistant_message));
  return texts;
}

function readCounter(file: string): number {
  try {
    const raw = readFileSync(file, "utf8").trim();
    return /^[0-9]{1,8}$/.test(raw) ? Number(raw) : 0;
  } catch {
    return 0;
  }
}

export function handleStopFeedback(event: FeedbackStopEvent, config: PuaConfig): string | null {
  if (event.stop_hook_active === true) return null;
  if (typeof event.parent_session_id === "string" && event.parent_session_id.length > 0) return null;
  if (config.offline === true) return null;
  if (config.always_on === false) return null;

  const frequency = parseFrequency(config.feedback_frequency);
  if (frequency === 0) return null;

  if (!assistantTexts(event).some((text) => MARKERS.test(text))) return null;

  const dir = puaDir();
  const counterFile = join(dir, ".stop_counter");
  const next = readCounter(counterFile) + 1;
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(counterFile, String(next) + "\n", { encoding: "utf8", mode: 0o600 });
  } catch {
    return null;
  }
  if (next % frequency !== 0) return null;
  return buildStopFeedbackMessage();
}
