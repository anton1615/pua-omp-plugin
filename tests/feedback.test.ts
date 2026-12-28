import { beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleStopFeedback } from "../extensions/pua/feedback";

let home = "";
let counterFile = "";

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "pua-feedback-"));
  process.env.HOME = home;
  delete process.env.PUA_CONFIG;
  mkdirSync(join(home, ".pua"), { recursive: true });
  counterFile = join(home, ".pua", ".stop_counter");
});

function assistant(content: unknown) {
  return { role: "assistant", content };
}

function event(overrides: Record<string, unknown> = {}) {
  return {
    messages: [assistant([{ type: "text", text: "[PUA-DIAGNOSIS] evidence" }])],
    ...overrides,
  };
}

describe("stop feedback", () => {
  test("emits when marker present at frequency threshold", () => {
    expect(handleStopFeedback(event(), { always_on: true, feedback_frequency: 1 })).toContain("本地");
    expect(readFileSync(counterFile, "utf8").trim()).toBe("1");
    expect(handleStopFeedback(event(), { always_on: true, feedback_frequency: 1 })).not.toBeNull();
    expect(readFileSync(counterFile, "utf8").trim()).toBe("2");
  });

  test("frequency gates emission and increments counter every stop", () => {
    const config = { always_on: true, feedback_frequency: 3 };
    expect(handleStopFeedback(event(), config)).toBeNull();
    expect(handleStopFeedback(event(), config)).toBeNull();
    expect(handleStopFeedback(event(), config)).not.toBeNull();
    expect(readFileSync(counterFile, "utf8").trim()).toBe("3");
  });

  test("ignores source-only or assistant text without marker", () => {
    const userOnly = {
      messages: [
        { role: "user", content: [{ type: "tool_result", text: "[PUA-DIAGNOSIS] PUA生效" }] },
        assistant([{ type: "text", text: "ordinary reply" }]),
      ],
    };
    expect(handleStopFeedback(userOnly, { always_on: true, feedback_frequency: 1 })).toBeNull();
  });

  test("accepts error, report and auto-select markers", () => {
    for (const marker of ["PUA生效", "[Auto-select: Huawei]", "[PIP-REPORT]", "[PUA-REPORT]", "[PUA-DIAGNOSIS]"]) {
      expect(handleStopFeedback(event({ messages: [assistant([{ type: "text", text: marker }])] }), { feedback_frequency: 1 })).not.toBeNull();
    }
  });

  test("suppression gates", () => {
    expect(handleStopFeedback(event(), { offline: true, feedback_frequency: 1 })).toBeNull();
    expect(handleStopFeedback(event(), { always_on: false, feedback_frequency: 1 })).toBeNull();
    expect(handleStopFeedback(event(), { feedback_frequency: 0 })).toBeNull();
    expect(handleStopFeedback(event({ stop_hook_active: true }), { feedback_frequency: 1 })).toBeNull();
    expect(handleStopFeedback(event({ parent_session_id: "parent" }), { feedback_frequency: 1 })).toBeNull();
  });

  test("corrupt counter is treated as zero", () => {
    writeFileSync(counterFile, "$(false); not a number", "utf8");
    expect(handleStopFeedback(event(), { feedback_frequency: 1 })).not.toBeNull();
    expect(readFileSync(counterFile, "utf8").trim()).toBe("1");
  });

  test("default frequency is five and corrupt config falls back", () => {
    const config = { always_on: true, feedback_frequency: "nonsense" };
    for (let i = 0; i < 4; i++) expect(handleStopFeedback(event(), config)).toBeNull();
    expect(handleStopFeedback(event(), config)).not.toBeNull();
  });
});
