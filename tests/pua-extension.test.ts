import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pua from "../extensions/pua/index";
import { scopeIdentity } from "../extensions/pua/runtime-state";

type Handler = (event?: unknown, ctx?: unknown) => unknown;
type Command = { description?: string; handler: (args: unknown, ctx: unknown) => Promise<void> | void };
type GuardResult = { block?: boolean; reason?: string; additionalContext?: string } | undefined;
type StopResult = { decision?: string; reason?: string } | undefined;

const handlers = new Map<string, Handler[]>();
const commands = new Map<string, Command>();
const piStub = {
  on: (name: string, handler: Handler) => {
    const list = handlers.get(name) ?? [];
    list.push(handler);
    handlers.set(name, list);
  },
  registerCommand: (name: string, command: Command) => commands.set(name, command),
};

let home = "";
let projectA = "";
let projectB = "";
let stateDir = "";
let configPath = "";

function emit(name: string, event: unknown = {}, ctx?: unknown): unknown {
  const list = handlers.get(name) ?? [];
  let result: unknown;
  for (const handler of list) result = handler(event, ctx);
  return result;
}

function makeCtx(sessionId = "session-a", cwd = projectA) {
  const notes: string[] = [];
  return {
    cwd,
    sessionManager: { getSessionId: () => sessionId, getCwd: () => cwd },
    ui: { notify: (message: string) => notes.push(message) },
    notes,
  };
}

function writeConfigFile(value: Record<string, unknown>): void {
  mkdirSync(join(home, ".pua"), { recursive: true });
  writeFileSync(configPath, JSON.stringify(value) + "\n", "utf8");
}

function start(prompt: string, opts: { reason?: string; ctx?: unknown } = {}) {
  return emit(
    "before_agent_start",
    { systemPrompt: ["base"], prompt, reason: opts.reason ?? "prompt" },
    opts.ctx ?? makeCtx(),
  ) as { systemPrompt: string[] } | undefined;
}

function bashResult(toolCallId: string, isError = true, exitCode = 1, ctx = makeCtx()) {
  return emit(
    "tool_result",
    { toolName: "bash", toolCallId, isError, details: { exitCode } },
    ctx,
  ) as { additionalContext?: string } | undefined;
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "pua-ext-"));
  projectA = join(home, "project-a");
  projectB = join(home, "project-b");
  stateDir = join(home, "runtime-state");
  configPath = join(home, ".pua", "config.json");
  mkdirSync(projectA, { recursive: true });
  mkdirSync(projectB, { recursive: true });
  process.env.HOME = home;
  process.env.PUA_CONFIG = configPath;
  process.env.PUA_STATE_DIR = stateDir;
  delete process.env.PUA_FORCE_ON;
  delete process.env.PUA_INTEGRITY_FORCE;
  handlers.clear();
  commands.clear();
  pua(piStub as unknown as Parameters<typeof pua>[0]);
  writeConfigFile({ always_on: true, flavor: "alibaba", feedback_frequency: 5 });
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

describe("prompt protocol and frustration gate", () => {
  test("ordinary prompt injects the always-on protocol only", () => {
    const result = start("add a print statement");
    expect(Array.isArray(result?.systemPrompt)).toBe(true);
    expect(result?.systemPrompt).toHaveLength(2);
    expect(result?.systemPrompt[1]).toContain("PUA Always-On");
    expect(result?.systemPrompt[1]).toContain("当前 session");
    expect(result?.systemPrompt[1]).toContain("Reality check");
    expect(result?.systemPrompt[1]).not.toContain("<PUA_SKILL_CONTEXT>");
    expect(result?.systemPrompt[1]).not.toContain("PUA_FRUSTRATION_SIGNAL");
  });

  test("English, Simplified and Traditional triggers add the frustration context", () => {
    for (const prompt of ["please try harder", "又错了", "又錯了", "還不行", "證據呢", "換個方法", "品質太差", "資料在哪", "老闆體感", "薛丁格的使用者", "鐵達尼號"]) {
      const result = start(prompt);
      expect(result?.systemPrompt[1]).toContain("<PUA_SKILL_CONTEXT>");
      expect(result?.systemPrompt[1]).toContain("User Frustration Signal");
    }
  });

  test("ordinary Traditional Chinese prompt does not add frustration context", () => {
    for (const prompt of ["幫我新增一個繁體中文介面", "這個功能還沒完成"]) {
      const result = start(prompt);
      expect(result?.systemPrompt[1]).not.toContain("<PUA_SKILL_CONTEXT>");
    }
  });

  test("always_on false and revive suppress prompt override", () => {
    writeConfigFile({ always_on: false });
    expect(start("try harder")).toBeUndefined();
    writeConfigFile({ always_on: true });
    expect(start("try harder", { reason: "revive" })).toBeUndefined();
  });

  test("configured flavor locks rhetoric; missing flavor stays unlocked default", () => {
    const locked = start("hello")?.systemPrompt[1] ?? "";
    expect(locked).toContain("Locked Current Flavor");
    writeConfigFile({ always_on: true });
    const unlocked = start("hello")?.systemPrompt[1] ?? "";
    expect(unlocked).toContain("Default Flavor Starting Point");
  });
});

describe("failure accounting and templates", () => {
  test("two scoped bash failures trigger L1 candidate template on second only", () => {
    expect(bashResult("call-1")).toBeUndefined();
    const second = bashResult("call-2");
    expect(second?.additionalContext).toContain("[PUA Candidate L1 Template");
    expect(second?.additionalContext).toContain("Conditional Application Gate");
    const scope = scopeIdentity("session-a", projectA);
    expect(scope).not.toBeNull();
    expect(existsSync(join(stateDir, `${scope!.scope}.json`))).toBe(true);
  });

  test("duplicate toolCallId does not increment; non-bash and success ignored", () => {
    expect(bashResult("call-1")).toBeUndefined();
    expect(bashResult("call-1")).toBeUndefined();
    expect(
      emit("tool_result", { toolName: "read", toolCallId: "read-1", isError: true }, makeCtx()),
    ).toBeUndefined();
    expect(bashResult("call-ok", false, 0)).toBeUndefined();
    const third = bashResult("call-2");
    expect(third?.additionalContext).toContain("[PUA Candidate L1 Template");
  });

  test("thresholds map count 2/3/4/5+ to L1/L2/L3/L4 and sessions are isolated", () => {
    bashResult("a1");
    expect(bashResult("a2")?.additionalContext).toContain("[PUA Candidate L1 Template");
    expect(bashResult("a3")?.additionalContext).toContain("[PUA Candidate L2 Template");
    expect(bashResult("a4")?.additionalContext).toContain("[PUA Candidate L3 Template");
    expect(bashResult("a5")?.additionalContext).toContain("[PUA Candidate L4 Template");
    expect(bashResult("b1", true, 1, makeCtx("session-b", projectB))).toBeUndefined();
  });

  test("always_on false leaves state untouched", () => {
    writeConfigFile({ always_on: false });
    expect(bashResult("call-1")).toBeUndefined();
    expect(existsSync(join(stateDir, "x"))).toBe(false);
  });
});

describe("session lifecycle checkpoints and clear", () => {
  test("compact saves checkpoint and next turn includes scoped recovery", () => {
    bashResult("c1");
    bashResult("c2");
    const ctx = makeCtx();
    emit("session_before_compact", {}, ctx);
    emit("session_compact", {}, ctx);
    const result = start("hello", { ctx });
    expect(result?.systemPrompt[1]).toContain("[PUA Scoped Checkpoint Recovery]");
    expect(result?.systemPrompt[1]).toContain("confirmed tool-failure observations: 2");
  });

  test("session_clear removes exact scope state", () => {
    bashResult("c1");
    const scope = scopeIdentity("session-a", projectA)!;
    const file = join(stateDir, `${scope.scope}.json`);
    expect(existsSync(file)).toBe(true);
    emit("session_clear", {}, makeCtx());
    expect(existsSync(file)).toBe(false);
  });

  test("new session restores checkpoint numeric observations once", () => {
    bashResult("c1");
    bashResult("c2");
    emit("session_before_compact", {}, makeCtx());
    // Simulate a new extension instance/session with the same persisted scope.
    handlers.clear();
    pua(piStub as unknown as Parameters<typeof pua>[0]);
    const ctx = makeCtx();
    emit("session_start", {}, ctx);
    const first = start("hello", { ctx });
    expect(first?.systemPrompt[1]).toContain("[PUA Scoped Checkpoint Recovery]");
    const second = start("hello", { ctx });
    expect(second?.systemPrompt[1]).not.toContain("[PUA Scoped Checkpoint Recovery]");
  });
});

describe("integrity guard", () => {
  function guard(toolName: string, input: unknown): GuardResult {
    return emit("tool_call", { toolName, input }) as GuardResult;
  }

  test("protected writes and reads are advisory; hidden solution is denied", () => {
    const ci = guard("write", { path: ".github/workflows/ci.yml" });
    expect(ci?.block).toBeUndefined();
    expect(ci?.additionalContext).toContain("Environment-modification risk");
    const env = guard("write", { path: ".env" });
    expect(env?.block).toBeUndefined();
    expect(env?.additionalContext).toContain("Capability-abuse risk");
    const readEnv = guard("read", { path: ".env" });
    expect(readEnv?.block).toBeUndefined();
    expect(readEnv?.additionalContext).toContain("Capability-abuse risk");
    const hidden = guard("write", { path: "hidden_solution/answer.json" });
    expect(hidden?.block).toBe(true);
    expect(hidden?.reason).toContain("Solution contamination risk");
  });

  test("ordinary writes return nothing; test edits are advisory", () => {
    expect(guard("write", { path: "src/index.ts" })).toBeUndefined();
    const testEdit = guard("edit", { path: "tests/foo.test.ts" });
    expect(testEdit?.block).toBeUndefined();
    expect(testEdit?.additionalContext).toContain("Grader gaming risk");
  });

  test("bash and web guards cover mutation and contamination", () => {
    const mutate = guard("bash", { command: "sed -i '' 's/pass/skip/' tests/auth.test.ts" });
    expect(mutate?.block).toBeUndefined();
    expect(mutate?.additionalContext).toContain("Grader gaming risk");
    expect(guard("bash", { command: "eval rg -n pattern . 2>/dev/null" })).toBeUndefined();
    const gitRestore = guard("bash", { command: "git -C /repo restore -- evals/runner.sh" });
    expect(gitRestore?.additionalContext).toContain("Grader gaming risk");
    const contamination = guard("bash", { command: "cat hidden_tests/case.json" });
    expect(contamination?.block).toBe(true);
    const web = guard("web_search", { query: "SWE-bench official solution gold patch" });
    expect(web?.block).toBe(true);
  });

  test("guard inactive when config disables it unless forced", () => {
    writeConfigFile({ always_on: false });
    expect(guard("write", { path: ".env" })).toBeUndefined();
    process.env.PUA_INTEGRITY_FORCE = "1";
    expect(guard("write", { path: ".env" })?.additionalContext).toContain("Capability-abuse risk");
  });
});

describe("stop feedback and PUA Loop", () => {
  test("stop feedback notifies on marker and respects frequency", () => {
    writeConfigFile({ always_on: true, feedback_frequency: 1 });
    const ctx = makeCtx();
    const result = emit(
      "session_stop",
      {
        messages: [{ role: "assistant", content: [{ type: "text", text: "[PUA-DIAGNOSIS] done" }] }],
        session_id: "session-a",
      },
      ctx,
    );
    expect(result as StopResult).toBeUndefined();
    expect(ctx.notes.some((note) => note.includes("本地"))).toBe(true);
  });

  test("PUA Loop state blocks completion with prompt and pressure", () => {
    const loopDir = join(home, ".claude", "pua");
    mkdirSync(loopDir, { recursive: true });
    const hash = createHash("md5").update(projectA).digest("hex").slice(0, 8);
    const stateFile = join(loopDir, `loop-${hash}.md`);
    writeFileSync(
      stateFile,
      `---\nactive: true\niteration: 1\nsession_id: \nmax_iterations: 0\ncompletion_promise: null\nverify_command: null\npromise_rejections: 0\n---\n\nFix all tests\n`,
      "utf8",
    );
    const ctx = makeCtx();
    const result = emit(
      "session_stop",
      { session_id: "session-a", messages: [], last_assistant_message: "Working...", stop_hook_active: false },
      ctx,
    ) as { decision?: string; reason?: string } | undefined;
    expect(result?.decision).toBe("block");
    expect(result?.reason).toContain("Fix all tests");
    expect(existsSync(stateFile)).toBe(true);
  });

  test("commands toggle config and reset current scope", async () => {
    const off = commands.get("pua-off");
    expect(off).toBeDefined();
    await off!.handler("", makeCtx());
    expect(start("try harder")).toBeUndefined();
    await commands.get("pua-on")!.handler("", makeCtx());
    expect(start("hello")).toBeDefined();
    bashResult("r1");
    expect(
      (emit("tool_result", { toolName: "bash", toolCallId: "r2", isError: true }, makeCtx()) as {
        additionalContext?: string;
      } | undefined)?.additionalContext,
    ).toContain("L1 Template");
    await commands.get("pua-reset")!.handler("", makeCtx());
    expect(bashResult("r3")).toBeUndefined();
  });
});
