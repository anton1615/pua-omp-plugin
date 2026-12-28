import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleLoopStop } from "../extensions/pua/loop.ts";

const ROOT = mkdtempSync(join(tmpdir(), "pua-loop-test-"));
let home = "";
let cwd = "";

function statePath(dir: string): string {
  const hash = createHash("md5").update(dir).digest("hex").slice(0, 8);
  return join(home, ".claude", "pua", `loop-${hash}.md`);
}

function writeState(
  prompt: string,
  overrides: Record<string, string | boolean> = {},
  dir: string = cwd,
): string {
  const fields: Record<string, string> = {
    active: "true",
    iteration: "1",
    session_id: "sess-1",
    max_iterations: "0",
    completion_promise: "null",
    verify_command: "null",
    promise_rejections: "0",
    started_at: "2026-01-01T00:00:00Z",
    started_cwd: `"${dir}"`,
  };
  for (const [key, value] of Object.entries(overrides)) fields[key] = String(value);
  const front = Object.entries(fields)
    .map(([key, value]) => `${key}: ${value}`)
    .join("\n");
  const content = `---\n${front}\n---\n\n${prompt}\n\n== protocol ==\nkeep going\n`;
  const path = statePath(dir);
  mkdirSync(join(home, ".claude", "pua"), { recursive: true });
  writeFileSync(path, content, "utf8");
  return path;
}

function historyLines(): Array<Record<string, unknown>> {
  const file = join(cwd, ".claude", "pua-loop-history.jsonl");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

function assistant(text: string, sessionId = "sess-1") {
  return {
    session_id: sessionId,
    messages: [{ role: "assistant", content: [{ type: "text", text }] }],
  };
}

beforeEach(() => {
  home = mkdtempSync(join(ROOT, "home-"));
  cwd = mkdtempSync(join(ROOT, "cwd-"));
  process.env.HOME = home;
});

afterAll(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

describe("loop state resolution and continuation", () => {
  test("incomplete iteration blocks with pressure and increments state", () => {
    const path = writeState("Fix the build");
    const result = handleLoopStop(assistant("still working"), { cwd });
    expect(result?.decision).toBe("block");
    expect(result?.reason).toContain("Fix the build");
    expect(result?.reason).toContain("第 2 轮迭代，稳步推进。");
    expect(result?.reason).toContain("<loop-abort>");
    expect(readFileSync(path, "utf8")).toContain("iteration: 2");
    expect(readFileSync(path, "utf8")).toContain("== protocol ==");
    expect(historyLines().at(-1)).toMatchObject({ iteration: 1, status: "continue" });
  });

  test("pressure ranges and promise hint follow upstream wording", () => {
    for (const iteration of [3, 7, 15, 30, 50, 100, 150]) {
      const path = writeState("Task", {
        iteration: String(iteration),
        completion_promise: '"DONE"',
      });
      const result = handleLoopStop(assistant("nope"), { cwd });
      expect(result?.reason).toContain(`第 ${iteration + 1} 轮`);
      expect(result?.reason).toContain("<promise>DONE</promise>");
      rmSync(path, { force: true });
    }
  });

  test("stall message reflects promise_rejections", () => {
    const path = writeState("Task", { promise_rejections: "3" });
    const result = handleLoopStop(assistant("nope"), { cwd });
    expect(result?.reason).toContain("Oracle 连续拒绝 3 次");
    expect(readFileSync(path, "utf8")).toContain("iteration: 2");
  });

  test("session mismatch returns undefined and leaves state untouched", () => {
    const path = writeState("Task", { session_id: "sess-1" });
    const before = readFileSync(path, "utf8");
    expect(handleLoopStop(assistant("nope", "other"), { cwd })).toBeUndefined();
    expect(readFileSync(path, "utf8")).toBe(before);
  });

  test("empty state session adopts event session_id", () => {
    const path = writeState("Task", { session_id: "" });
    const result = handleLoopStop(assistant("nope", "sess-new"), { cwd });
    expect(result?.decision).toBe("block");
    expect(readFileSync(path, "utf8")).toContain("session_id: sess-new");
  });

  test("missing event session_id does not trip session isolation", () => {
    writeState("Task", { session_id: "sess-1" });
    const result = handleLoopStop(
      { messages: [{ role: "assistant", content: [{ type: "text", text: "nope" }] }] },
      { cwd },
    );
    expect(result?.decision).toBe("block");
  });

  test("max_iterations reached logs and deletes state", () => {
    const path = writeState("Task", { iteration: "2", max_iterations: "2" });
    expect(handleLoopStop(assistant("nope"), { cwd })).toBeUndefined();
    expect(existsSync(path)).toBe(false);
    expect(historyLines().at(-1)).toMatchObject({
      iteration: 2,
      status: "max_reached",
    });
  });

  test("stale state is reaped as orphan", () => {
    const path = writeState("Task");
    const old = new Date(Date.now() - 2 * 3600 * 1000);
    utimesSync(path, old, old);
    expect(handleLoopStop(assistant("nope"), { cwd })).toBeUndefined();
    expect(existsSync(path)).toBe(false);
    const logFile = join(home, ".claude", "pua", "loop-history.jsonl");
    const record = JSON.parse(readFileSync(logFile, "utf8").trim());
    expect(record.status).toBe("orphan_reaped");
    expect(record.age_sec).toBeGreaterThan(1800);
  });
});

describe("loop signals", () => {
  test("abort deletes state and logs abort", () => {
    const path = writeState("Task");
    const result = handleLoopStop(
      { session_id: "sess-1", last_assistant_message: "stop <loop-abort> finished early </loop-abort>" },
      { cwd },
    );
    expect(result).toBeUndefined();
    expect(existsSync(path)).toBe(false);
    expect(historyLines().at(-1)).toMatchObject({
      iteration: 1,
      status: "abort",
      reason: "finished early",
    });
  });

  test("pause sets active false, clears session, and stays paused", () => {
    const path = writeState("Task");
    const result = handleLoopStop(assistant("wait <loop-pause> need human </loop-pause>"), { cwd });
    expect(result).toBeUndefined();
    const content = readFileSync(path, "utf8");
    expect(content).toContain("active: false");
    expect(content).toContain("session_id: \n");
    expect(historyLines().at(-1)).toMatchObject({ status: "pause", reason: "need human" });
    expect(handleLoopStop(assistant("nope"), { cwd })).toBeUndefined();
  });

  test("abort wins over pause and promise", () => {
    const path = writeState("Task", { completion_promise: '"DONE"' });
    const result = handleLoopStop(
      assistant("<loop-abort>kill</loop-abort> <loop-pause>x</loop-pause> <promise>DONE</promise>"),
      { cwd },
    );
    expect(result).toBeUndefined();
    expect(existsSync(path)).toBe(false);
    expect(historyLines().at(-1)).toMatchObject({ status: "abort", reason: "kill" });
  });

  test("promise without verify command completes and deletes state", () => {
    const path = writeState("Task", { completion_promise: '"DONE"' });
    const result = handleLoopStop(assistant("all good <promise> DONE </promise>"), { cwd });
    expect(result).toBeUndefined();
    expect(existsSync(path)).toBe(false);
    expect(historyLines().at(-1)).toMatchObject({
      iteration: 1,
      status: "complete",
      promise_rejections: 0,
    });
  });

  test("promise that does not match continues the loop", () => {
    const path = writeState("Task", { completion_promise: '"DONE"' });
    const result = handleLoopStop(assistant("<promise>NOT DONE</promise>"), { cwd });
    expect(result?.decision).toBe("block");
    expect(readFileSync(path, "utf8")).toContain("iteration: 2");
  });

  test("verify_command failure rejects promise, increments counters, and escalates", () => {
    const path = writeState("Task", {
      completion_promise: '"DONE"',
      verify_command: '"echo fail-output; exit 7"',
      promise_rejections: "2",
    });
    const result = handleLoopStop(assistant("<promise>DONE</promise>"), { cwd });
    expect(result?.decision).toBe("block");
    expect(result?.reason).toContain("PROMISE 被 Oracle 拒绝");
    expect(result?.reason).toContain("退出码 7");
    expect(result?.reason).toContain("REASSESS");
    expect(result?.reason).toContain("fail-output");
    expect(result?.reason).toContain("Task");
    const content = readFileSync(path, "utf8");
    expect(content).toContain("iteration: 2");
    expect(content).toContain("promise_rejections: 3");
    expect(historyLines().at(-1)).toMatchObject({
      iteration: 1,
      status: "promise_rejected",
      verify_exit: 7,
      rejections: 3,
    });
  });

  test("verify_command success accepts promise", () => {
    const path = writeState("Task", {
      completion_promise: '"DONE"',
      verify_command: '"true"',
    });
    const result = handleLoopStop(assistant("<promise>DONE</promise>"), { cwd });
    expect(result).toBeUndefined();
    expect(existsSync(path)).toBe(false);
    expect(historyLines().at(-1)).toMatchObject({ status: "complete" });
  });

  test("legacy loop-active.md with matching started_cwd is honored", () => {
    const path = join(home, ".claude", "pua", "loop-active.md");
    mkdirSync(join(home, ".claude", "pua"), { recursive: true });
    writeFileSync(
      path,
      `---\nactive: true\niteration: 1\nsession_id: sess-1\nmax_iterations: 0\ncompletion_promise: null\nverify_command: null\npromise_rejections: 0\nstarted_cwd: "${cwd}"\n---\n\nLegacy task\n`,
      "utf8",
    );
    const result = handleLoopStop(assistant("nope"), { cwd });
    expect(result?.decision).toBe("block");
    expect(result?.reason).toContain("Legacy task");
  });

  test("scripts are installed and executable", () => {
    for (const name of ["setup-pua-loop.sh", "sanitize-session.sh"]) {
      const file = join(import.meta.dir, "..", "scripts", name);
      expect(existsSync(file)).toBe(true);
      expect(statSync(file).mode & 0o111).not.toBe(0);
    }
  });
});
