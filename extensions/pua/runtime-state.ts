import { createHash } from "node:crypto";
import {
  chmodSync,
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { stateRoot } from "./config";

export type RuntimeIdentity = { scope: string; shortScope: string; canonicalCwd: string };

export type RuntimeCheckpoint = {
  saved_at: string;
  kind: "tool_observation_only";
  failure_count: number;
  peak_pressure_level: number;
};

export type RuntimeState = {
  schema_version: 1;
  scope_fingerprint: string;
  failure_count: number;
  peak_pressure_level: number;
  processed_tool_use_ids: string[];
  created_at: string;
  updated_at: string;
  checkpoint?: RuntimeCheckpoint;
};

const SCHEMA_VERSION = 1 as const;
const MAX_PROCESSED_IDS = 128;
const MAX_FAILURE_COUNT = 1_000_000;
const LOCK_TIMEOUT_MS = 1000;
const STALE_LOCK_MS = 30_000;
const LOCK_RETRY_MS = 25;
const HEX_SHA256 = /^[0-9a-f]{64}$/;

function utcTimestamp(): string {
  return new Date().toISOString();
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function scopeIdentity(sessionId?: string | null, cwd?: string | null): RuntimeIdentity | null {
  try {
    if (!nonEmptyString(sessionId) || !nonEmptyString(cwd)) return null;
    let canonicalCwd: string;
    try {
      canonicalCwd = realpathSync(cwd);
    } catch {
      canonicalCwd = resolve(cwd);
    }
    const material = `pua-runtime-v${SCHEMA_VERSION}\0${sessionId}\0${canonicalCwd}`;
    const scope = sha256Hex(material);
    return { scope, shortScope: scope.slice(0, 12), canonicalCwd };
  } catch {
    return null;
  }
}

export function pressureLevel(count: number): number {
  if (count >= 5) return 4;
  if (count === 4) return 3;
  if (count === 3) return 2;
  if (count === 2) return 1;
  return 0;
}

function clampInt(value: unknown, fallback = 0): number {
  if (typeof value === "boolean") return fallback;
  let number: number;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return fallback;
    number = Math.trunc(value);
  } else if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length === 0) return fallback;
    number = Number(trimmed);
    if (!Number.isFinite(number)) return fallback;
    number = Math.trunc(number);
  } else {
    return fallback;
  }
  return Math.max(0, Math.min(number, MAX_FAILURE_COUNT));
}

function defaultState(scope: string): RuntimeState {
  const now = utcTimestamp();
  return {
    schema_version: SCHEMA_VERSION,
    scope_fingerprint: scope,
    failure_count: 0,
    peak_pressure_level: 0,
    processed_tool_use_ids: [],
    created_at: now,
    updated_at: now,
  };
}

function normalizeState(raw: unknown, scope: string): RuntimeState {
  const state = defaultState(scope);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return state;
  const record = raw as Record<string, unknown>;

  state.failure_count = clampInt(record.failure_count);
  state.peak_pressure_level = Math.max(
    pressureLevel(state.failure_count),
    Math.min(4, clampInt(record.peak_pressure_level)),
  );
  if (typeof record.created_at === "string") state.created_at = record.created_at;

  const processed = record.processed_tool_use_ids;
  if (Array.isArray(processed)) {
    state.processed_tool_use_ids = processed
      .slice(-MAX_PROCESSED_IDS)
      .filter((value): value is string => typeof value === "string" && HEX_SHA256.test(value));
  }

  const checkpoint = record.checkpoint;
  if (checkpoint && typeof checkpoint === "object" && !Array.isArray(checkpoint)) {
    const cp = checkpoint as Record<string, unknown>;
    if (typeof cp.saved_at === "string") {
      state.checkpoint = {
        saved_at: cp.saved_at,
        kind: "tool_observation_only",
        failure_count: clampInt(cp.failure_count),
        peak_pressure_level: Math.min(4, clampInt(cp.peak_pressure_level)),
      };
    }
  }
  return state;
}

function statePath(scope: string): string {
  return join(stateRoot(), `${scope}.json`);
}

function loadState(path: string, scope: string): RuntimeState {
  let raw: unknown = null;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    raw = null;
  }
  return normalizeState(raw, scope);
}

function ensureRoot(root: string): void {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  try {
    chmodSync(root, 0o700);
  } catch {
    // best effort
  }
}

function writeState(path: string, state: RuntimeState): void {
  const root = resolve(path, "..");
  ensureRoot(root);
  const tempPath = join(root, `.${sha256Hex(path).slice(0, 12)}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`);
  let fd: number | null = null;
  try {
    fd = openSync(tempPath, "wx", 0o600);
    try {
      chmodSync(tempPath, 0o600);
    } catch {
      // best effort
    }
    const payload = JSON.stringify(state) + "\n";
    writeSync(fd, payload, 0, "utf8");
    fsyncSync(fd);
    closeSync(fd);
    fd = null;
    renameSync(tempPath, path);
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // ignore
      }
    }
    try {
      unlinkSync(tempPath);
    } catch {
      // ignore
    }
  }
}

function acquireLock(root: string, scope: string): string | null {
  try {
    ensureRoot(root);
    const lockPath = join(root, `${scope}.lock`);
    const deadline = Date.now() + LOCK_TIMEOUT_MS;
    while (Date.now() < deadline) {
      try {
        const fd = openSync(lockPath, "wx", 0o600);
        closeSync(fd);
        return lockPath;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException)?.code;
        if (code === "EEXIST") {
          try {
            if (Date.now() - statSync(lockPath).mtimeMs > STALE_LOCK_MS) {
              unlinkSync(lockPath);
              continue;
            }
          } catch {
            // lock vanished or stat failed; retry
          }
          sleepSync(LOCK_RETRY_MS);
          continue;
        }
        return null;
      }
    }
    return null;
  } catch {
    return null;
  }
}

function releaseLock(lockPath: string | null): void {
  if (!lockPath) return;
  try {
    unlinkSync(lockPath);
  } catch {
    // ignore
  }
}

function toolCallHash(toolCallId: unknown): string | null {
  if (!nonEmptyString(toolCallId)) return null;
  return sha256Hex(toolCallId);
}

function ignoredRecord() {
  return { action: "ignored" as const, count: 0, level: 0, scope: "-" };
}

export function recordToolFailure(input: {
  sessionId?: string | null;
  cwd?: string | null;
  toolName?: string | null;
  toolCallId?: string | null;
  isError?: boolean;
  exitCode?: number | null;
  interrupted?: boolean;
}): { action: "updated" | "duplicate" | "ignored"; count: number; level: number; scope: string } {
  try {
    if (!input || typeof input !== "object") return ignoredRecord();
    if (typeof input.toolName !== "string" || input.toolName.trim().toLowerCase() !== "bash") {
      return ignoredRecord();
    }
    if (input.interrupted === true) return ignoredRecord();
    const failed =
      input.isError === true || (typeof input.exitCode === "number" && input.exitCode !== 0);
    if (!failed) return ignoredRecord();

    const identity = scopeIdentity(input.sessionId, input.cwd);
    const eventHash = toolCallHash(input.toolCallId);
    if (!identity || !eventHash) return ignoredRecord();

    const path = statePath(identity.scope);
    const root = stateRoot();
    const lockPath = acquireLock(root, identity.scope);
    if (!lockPath) return ignoredRecord();
    try {
      const state = loadState(path, identity.scope);
      if (state.processed_tool_use_ids.includes(eventHash)) {
        return {
          action: "duplicate",
          count: state.failure_count,
          level: state.peak_pressure_level,
          scope: identity.shortScope,
        };
      }
      const count = Math.min(state.failure_count + 1, MAX_FAILURE_COUNT);
      const level = pressureLevel(count);
      state.failure_count = count;
      state.peak_pressure_level = Math.max(state.peak_pressure_level, level);
      state.processed_tool_use_ids = [...state.processed_tool_use_ids, eventHash].slice(-MAX_PROCESSED_IDS);
      state.updated_at = utcTimestamp();
      writeState(path, state);
      return { action: "updated", count, level, scope: identity.shortScope };
    } finally {
      releaseLock(lockPath);
    }
  } catch {
    return ignoredRecord();
  }
}

export function saveCheckpoint(
  sessionId?: string | null,
  cwd?: string | null,
): { action: "saved" | "ignored"; count: number; level: number; scope: string } {
  try {
    const identity = scopeIdentity(sessionId, cwd);
    if (!identity) return { action: "ignored", count: 0, level: 0, scope: "-" };
    const path = statePath(identity.scope);
    const root = stateRoot();
    const lockPath = acquireLock(root, identity.scope);
    if (!lockPath) return { action: "ignored", count: 0, level: 0, scope: identity.shortScope };
    try {
      const state = loadState(path, identity.scope);
      const now = utcTimestamp();
      state.checkpoint = {
        saved_at: now,
        kind: "tool_observation_only",
        failure_count: state.failure_count,
        peak_pressure_level: state.peak_pressure_level,
      };
      state.updated_at = now;
      writeState(path, state);
      return {
        action: "saved",
        count: state.failure_count,
        level: state.peak_pressure_level,
        scope: identity.shortScope,
      };
    } finally {
      releaseLock(lockPath);
    }
  } catch {
    return { action: "ignored", count: 0, level: 0, scope: "-" };
  }
}

export function restoreCheckpoint(
  sessionId?: string | null,
  cwd?: string | null,
): { action: "restored" | "ignored"; count: number; peakLevel: number; scope: string } {
  try {
    const identity = scopeIdentity(sessionId, cwd);
    if (!identity) return { action: "ignored", count: 0, peakLevel: 0, scope: "-" };
    const path = statePath(identity.scope);
    if (!existsSync(path)) {
      return { action: "ignored", count: 0, peakLevel: 0, scope: identity.shortScope };
    }
    const state = loadState(path, identity.scope);
    const checkpoint = state.checkpoint;
    if (!checkpoint || typeof checkpoint.saved_at !== "string") {
      return { action: "ignored", count: 0, peakLevel: 0, scope: identity.shortScope };
    }
    return {
      action: "restored",
      count: clampInt(checkpoint.failure_count),
      peakLevel: Math.min(4, clampInt(checkpoint.peak_pressure_level)),
      scope: identity.shortScope,
    };
  } catch {
    return { action: "ignored", count: 0, peakLevel: 0, scope: "-" };
  }
}

export function readScopeState(
  sessionId?: string | null,
  cwd?: string | null,
): RuntimeState | null {
  try {
    const identity = scopeIdentity(sessionId, cwd);
    if (!identity) return null;
    const path = statePath(identity.scope);
    if (!existsSync(path)) return null;
    return loadState(path, identity.scope);
  } catch {
    return null;
  }
}

function clearScopeInternal(
  sessionId?: string | null,
  cwd?: string | null,
): { action: "cleared" | "ignored"; scope: string } {
  try {
    const identity = scopeIdentity(sessionId, cwd);
    if (!identity) return { action: "ignored", scope: "-" };
    const path = statePath(identity.scope);
    if (!existsSync(path)) {
      // Never create the state directory merely because a clear event fired.
      return { action: "cleared", scope: identity.shortScope };
    }
    const lockPath = acquireLock(stateRoot(), identity.scope);
    if (!lockPath) return { action: "ignored", scope: identity.shortScope };
    try {
      try {
        unlinkSync(path);
      } catch {
        // ignore ENOENT/other unlink errors (best effort, mirroring Python)
      }
    } finally {
      releaseLock(lockPath);
    }
    return { action: "cleared", scope: identity.shortScope };
  } catch {
    return { action: "ignored", scope: "-" };
  }
}

export function clearScope(
  sessionId?: string | null,
  cwd?: string | null,
): { action: "cleared" | "ignored"; scope: string } {
  return clearScopeInternal(sessionId, cwd);
}

export function resetScope(
  sessionId?: string | null,
  cwd?: string | null,
): { action: "cleared" | "ignored"; scope: string } {
  return clearScopeInternal(sessionId, cwd);
}
