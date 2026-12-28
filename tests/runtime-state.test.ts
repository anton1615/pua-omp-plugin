import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import * as runtime from "../extensions/pua/runtime-state";

const ROOT = mkdtempSync(join(tmpdir(), "pua-runtime-state-test-"));
let HOME = "";
let STATE = "";
let CWD_A = "";
let CWD_B = "";

function reHome(): void {
  HOME = mkdtempSync(join(ROOT, "home-"));
  STATE = mkdtempSync(join(ROOT, "state-"));
  process.env.HOME = HOME;
  process.env.PUA_STATE_DIR = STATE;
  CWD_A = mkdtempSync(join(ROOT, "cwd-a-"));
  CWD_B = mkdtempSync(join(ROOT, "cwd-b-"));
}

beforeEach(() => {
  reHome();
});

afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

describe("scopeIdentity", () => {
  test("is deterministic and hashes session + canonical cwd", () => {
    const a = runtime.scopeIdentity("sess-1", CWD_A);
    const b = runtime.scopeIdentity("sess-1", CWD_A);
    expect(a).not.toBeNull();
    expect(a).toEqual(b);
    expect(a!.scope).toMatch(/^[0-9a-f]{64}$/);
    expect(a!.shortScope).toBe(a!.scope.slice(0, 12));
    expect(a!.canonicalCwd).toBe(CWD_A);
    const viaParent = runtime.scopeIdentity("sess-1", join(CWD_A, "..", "cwd-a-"));
    const base = CWD_A.split("/").pop()!;
    const sibling = runtime.scopeIdentity("sess-1", join(CWD_A, "..", base));
    expect(sibling?.scope).toBe(a!.scope);
    expect(viaParent).not.toBeNull();
  });

  test("separates sessions and workspaces", () => {
    const s1 = runtime.scopeIdentity("sess-1", CWD_A)!;
    const s2 = runtime.scopeIdentity("sess-2", CWD_A)!;
    const w2 = runtime.scopeIdentity("sess-1", CWD_B)!;
    expect(s1.scope).not.toBe(s2.scope);
    expect(s1.scope).not.toBe(w2.scope);
  });

  test("rejects missing/blank identity", () => {
    expect(runtime.scopeIdentity(undefined, CWD_A)).toBeNull();
    expect(runtime.scopeIdentity("", CWD_A)).toBeNull();
    expect(runtime.scopeIdentity("   ", CWD_A)).toBeNull();
    expect(runtime.scopeIdentity("sess", "")).toBeNull();
    expect(runtime.scopeIdentity(null, null)).toBeNull();
  });
});

describe("pressureLevel", () => {
  test("maps failure counts to levels", () => {
    expect(runtime.pressureLevel(0)).toBe(0);
    expect(runtime.pressureLevel(1)).toBe(0);
    expect(runtime.pressureLevel(2)).toBe(1);
    expect(runtime.pressureLevel(3)).toBe(2);
    expect(runtime.pressureLevel(4)).toBe(3);
    expect(runtime.pressureLevel(5)).toBe(4);
    expect(runtime.pressureLevel(50)).toBe(4);
  });
});

describe("recordToolFailure", () => {
  test("counts bash failures with toolCallId dedupe", () => {
    const first = runtime.recordToolFailure({
      sessionId: "s1",
      cwd: CWD_A,
      toolName: "bash",
      toolCallId: "call-1",
      isError: true,
    });
    expect(first.action).toBe("updated");
    expect(first.count).toBe(1);
    expect(first.level).toBe(0);

    const dup = runtime.recordToolFailure({
      sessionId: "s1",
      cwd: CWD_A,
      toolName: "Bash",
      toolCallId: "call-1",
      exitCode: 1,
    });
    expect(dup.action).toBe("duplicate");
    expect(dup.count).toBe(1);
    expect(dup.level).toBe(0);

    for (const id of ["call-2", "call-3", "call-4", "call-5"]) {
      runtime.recordToolFailure({
        sessionId: "s1",
        cwd: CWD_A,
        toolName: "Bash",
        toolCallId: id,
        exitCode: 2,
      });
    }
    const state = runtime.readScopeState("s1", CWD_A)!;
    expect(state.failure_count).toBe(5);
    expect(state.peak_pressure_level).toBe(4);
    expect(state.processed_tool_use_ids).toHaveLength(5);
    expect(state.processed_tool_use_ids.every((v) => /^[0-9a-f]{64}$/.test(v))).toBe(true);
    expect(state.created_at).toBeString();
    expect(state.updated_at).toBeString();
  });

  test("ignores non-bash, success, interrupted, and missing inputs", () => {
    const nonBash = runtime.recordToolFailure({
      sessionId: "s1",
      cwd: CWD_A,
      toolName: "Read",
      toolCallId: "c1",
      isError: true,
    });
    expect(nonBash.action).toBe("ignored");
    expect(nonBash.count).toBe(0);

    const success = runtime.recordToolFailure({
      sessionId: "s1",
      cwd: CWD_A,
      toolName: "bash",
      toolCallId: "c2",
      isError: false,
      exitCode: 0,
    });
    expect(success.action).toBe("ignored");

    const interrupted = runtime.recordToolFailure({
      sessionId: "s1",
      cwd: CWD_A,
      toolName: "bash",
      toolCallId: "c3",
      isError: true,
      interrupted: true,
    });
    expect(interrupted.action).toBe("ignored");

    const noSession = runtime.recordToolFailure({
      sessionId: "",
      cwd: CWD_A,
      toolName: "bash",
      toolCallId: "c4",
      isError: true,
    });
    expect(noSession.action).toBe("ignored");
    expect(noSession.count).toBe(0);
    expect(noSession.level).toBe(0);

    const noCallId = runtime.recordToolFailure({
      sessionId: "s1",
      cwd: CWD_A,
      toolName: "bash",
      toolCallId: "   ",
      isError: true,
    });
    expect(noCallId.action).toBe("ignored");
    expect(runtime.readScopeState("s1", CWD_A)).toBeNull();
  });

  test("records nonzero numeric exitCode as failure", () => {
    const res = runtime.recordToolFailure({
      sessionId: "s1",
      cwd: CWD_A,
      toolName: "Bash",
      toolCallId: "nonzero",
      exitCode: 127,
    });
    expect(res.action).toBe("updated");
    expect(res.count).toBe(1);
  });

  test("keeps scopes separate by session and cwd", () => {
    runtime.recordToolFailure({
      sessionId: "s1",
      cwd: CWD_A,
      toolName: "bash",
      toolCallId: "a",
      isError: true,
    });
    runtime.recordToolFailure({
      sessionId: "s1",
      cwd: CWD_B,
      toolName: "bash",
      toolCallId: "b",
      isError: true,
    });
    expect(runtime.readScopeState("s1", CWD_A)!.failure_count).toBe(1);
    expect(runtime.readScopeState("s1", CWD_B)!.failure_count).toBe(1);
    expect(runtime.readScopeState("s2", CWD_A)).toBeNull();
  });
});

describe("checkpoint and restore", () => {
  test("saves and restores numeric checkpoint facts", () => {
    for (const id of ["c1", "c2", "c3"]) {
      runtime.recordToolFailure({
        sessionId: "s1",
        cwd: CWD_A,
        toolName: "bash",
        toolCallId: id,
        isError: true,
      });
    }
    const saved = runtime.saveCheckpoint("s1", CWD_A);
    expect(saved.action).toBe("saved");
    expect(saved.count).toBe(3);
    expect(saved.level).toBe(2);

    const state = runtime.readScopeState("s1", CWD_A)!;
    expect(state.checkpoint?.kind).toBe("tool_observation_only");
    expect(state.checkpoint?.failure_count).toBe(3);
    expect(state.checkpoint?.peak_pressure_level).toBe(2);

    const restored = runtime.restoreCheckpoint("s1", CWD_A);
    expect(restored).toEqual({
      action: "restored",
      count: 3,
      peakLevel: 2,
      scope: state.scope_fingerprint.slice(0, 12),
    });
  });

  test("restores from a checkpoint even after new failures accumulate", () => {
    runtime.recordToolFailure({
      sessionId: "s1",
      cwd: CWD_A,
      toolName: "bash",
      toolCallId: "c1",
      isError: true,
    });
    runtime.saveCheckpoint("s1", CWD_A);
    for (const id of ["c2", "c3"]) {
      runtime.recordToolFailure({
        sessionId: "s1",
        cwd: CWD_A,
        toolName: "bash",
        toolCallId: id,
        isError: true,
      });
    }
    const restored = runtime.restoreCheckpoint("s1", CWD_A);
    expect(restored.action).toBe("restored");
    expect(restored.count).toBe(1);
    expect(restored.peakLevel).toBe(0);
  });

  test("ignores restore without state or checkpoint, and invalid identity", () => {
    expect(runtime.restoreCheckpoint("s1", CWD_A).action).toBe("ignored");
    runtime.recordToolFailure({
      sessionId: "s1",
      cwd: CWD_A,
      toolName: "bash",
      toolCallId: "c1",
      isError: true,
    });
    expect(runtime.restoreCheckpoint("s1", CWD_A).action).toBe("ignored");
    expect(runtime.restoreCheckpoint("", CWD_A).action).toBe("ignored");
    expect(runtime.saveCheckpoint(undefined, CWD_A).action).toBe("ignored");
  });
});

describe("clearScope and resetScope", () => {
  test("removes only the target scope file", () => {
    runtime.recordToolFailure({
      sessionId: "s1",
      cwd: CWD_A,
      toolName: "bash",
      toolCallId: "a",
      isError: true,
    });
    runtime.recordToolFailure({
      sessionId: "s1",
      cwd: CWD_B,
      toolName: "bash",
      toolCallId: "b",
      isError: true,
    });
    const idA = runtime.scopeIdentity("s1", CWD_A)!;
    const idB = runtime.scopeIdentity("s1", CWD_B)!;
    expect(existsSync(join(STATE, `${idA.scope}.json`))).toBe(true);

    const cleared = runtime.clearScope("s1", CWD_A);
    expect(cleared.action).toBe("cleared");
    expect(cleared.scope).toBe(idA.shortScope);
    expect(existsSync(join(STATE, `${idA.scope}.json`))).toBe(false);
    expect(existsSync(join(STATE, `${idB.scope}.json`))).toBe(true);

    const reset = runtime.resetScope("s1", CWD_B);
    expect(reset.action).toBe("cleared");
    expect(existsSync(join(STATE, `${idB.scope}.json`))).toBe(false);
  });

  test("clearing a missing scope returns cleared without creating directories", () => {
    process.env.PUA_STATE_DIR = join(ROOT, "does-not-exist-yet");
    const res = runtime.clearScope("s1", CWD_A);
    expect(res.action).toBe("cleared");
    expect(existsSync(join(ROOT, "does-not-exist-yet"))).toBe(false);
    expect(runtime.clearScope("", CWD_A).action).toBe("ignored");
  });
});

describe("state file format and locking", () => {
  test("writes compact JSON with normalized schema", () => {
    runtime.recordToolFailure({
      sessionId: "s1",
      cwd: CWD_A,
      toolName: "bash",
      toolCallId: "fmt",
      isError: true,
    });
    const id = runtime.scopeIdentity("s1", CWD_A)!;
    const raw = readFileSync(join(STATE, `${id.scope}.json`), "utf8");
    const parsed = JSON.parse(raw);
    expect(parsed.schema_version).toBe(1);
    expect(parsed.scope_fingerprint).toBe(id.scope);
    expect(parsed.processed_tool_use_ids).toHaveLength(1);
    expect(Object.keys(parsed).sort()).toEqual([
      "created_at",
      "failure_count",
      "peak_pressure_level",
      "processed_tool_use_ids",
      "schema_version",
      "scope_fingerprint",
      "updated_at",
    ]);
    // no leftover temp/lock files after the operation
    expect(readdirSync(STATE).filter((n) => n.endsWith(".tmp") || n.endsWith(".lock"))).toEqual([]);
  });

  test("honors an existing fresh lock by ignoring the write, and clears stale locks", () => {
    const id = runtime.scopeIdentity("s1", CWD_A)!;
    const lock = join(STATE, `${id.scope}.lock`);
    mkdirSync(STATE, { recursive: true });
    const { openSync, closeSync, utimesSync } = require("node:fs");
    const fd = openSync(lock, "wx", 0o600);
    closeSync(fd);
    const ignored = runtime.recordToolFailure({
      sessionId: "s1",
      cwd: CWD_A,
      toolName: "bash",
      toolCallId: "locked",
      isError: true,
    });
    expect(ignored.action).toBe("ignored");

    // make the lock stale and retry
    const old = new Date(Date.now() - 60_000);
    utimesSync(lock, old, old);
    const recovered = runtime.recordToolFailure({
      sessionId: "s1",
      cwd: CWD_A,
      toolName: "bash",
      toolCallId: "locked",
      isError: true,
    });
    expect(recovered.action).toBe("updated");
  });
});
