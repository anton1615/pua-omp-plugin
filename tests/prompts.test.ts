import { describe, expect, test } from "bun:test";
import { FLAVORS, type FlavorState } from "../extensions/pua/flavors";
import {
  buildAlwaysOnProtocol,
  buildFailureContext,
  buildFrustrationContext,
  buildRestoreMessage,
  buildStopFeedbackMessage,
  type PromptEnv,
} from "../extensions/pua/prompts";

function flavor(locked: boolean, overrides: Partial<FlavorState> = {}): FlavorState {
  return { ...FLAVORS.alibaba, locked, language: "", ...overrides };
}

const SKILL = "/opt/pua/skills/pua/SKILL.md";

function envWith(state: FlavorState): PromptEnv {
  return { flavor: state, skillPath: SKILL };
}

describe("buildAlwaysOnProtocol", () => {
  test("renders locked protocol with flavor fields", () => {
    const out = buildAlwaysOnProtocol(envWith(flavor(true, { locked: true })));
    expect(out.length).toBeGreaterThan(0);
    expect(out).toContain("<EXTREMELY_IMPORTANT>");
    expect(out).toContain("</EXTREMELY_IMPORTANT>");
    expect(out).toContain("## Locked Current Flavor: alibaba 🟠");
    expect(out).toContain(FLAVORS.alibaba.keywords);
    expect(out).toContain(FLAVORS.alibaba.methodology);
    expect(out).toContain(`- L1: ${FLAVORS.alibaba.l1}`);
    expect(out).toContain(`- L4: ${FLAVORS.alibaba.l4}`);
    expect(out).toContain("Keep the user-selected rhetoric.");
    expect(out).not.toContain("Default Flavor Starting Point");
    expect(out).not.toContain("FLAVOR_STATUS_PLACEHOLDER");
  });

  test("renders unlocked protocol with router and differs from locked", () => {
    const lockedOut = buildAlwaysOnProtocol(envWith(flavor(true)));
    const unlockedOut = buildAlwaysOnProtocol(envWith(flavor(false)));
    expect(unlockedOut.length).toBeGreaterThan(0);
    expect(unlockedOut).toContain("## Default Flavor Starting Point: alibaba 🟠");
    expect(unlockedOut).toContain("Use the existing lightweight router");
    expect(unlockedOut).toContain("Debug/Fix (error, bug, crash, 报错) → Huawei");
    expect(unlockedOut).toContain("supplies only the default starting vocabulary");
    expect(unlockedOut).not.toContain("## Locked Current Flavor");
    expect(unlockedOut).not.toBe(lockedOut);
  });
});

describe("buildRestoreMessage", () => {
  test("includes count, peak level and scope", () => {
    const out = buildRestoreMessage(7, 3, "scope-abc123");
    expect(out).toContain("[PUA Scoped Checkpoint Recovery]");
    expect(out).toContain("scope scope-abc123");
    expect(out).toContain("confirmed tool-failure observations: 7");
    expect(out).toContain("peak pressure level: L3");
    expect(out).toContain("工具观察，不是任务失败/验收结论。");
    expect(out).toContain("does NOT restore");
  });
});

describe("buildFrustrationContext", () => {
  test("renders <PUA_SKILL_CONTEXT> with flavor fields", () => {
    const out = buildFrustrationContext(envWith(flavor(false, { flavor: "ding", ...FLAVORS.ding })));
    expect(out).toContain("<PUA_SKILL_CONTEXT>");
    expect(out).toContain("[PUA Skill Context 📌 — User Frustration Signal]");
    expect(out).toContain("> " + FLAVORS.ding.l1);
    expect(out).toContain("Current flavor: ding 📌");
    expect(out).toContain(FLAVORS.ding.instruction);
    expect(out).toContain("</PUA_SKILL_CONTEXT>");
  });
});

describe("buildFailureContext", () => {
  test("returns null below count 2", () => {
    expect(buildFailureContext(envWith(flavor(true)), 0)).toBeNull();
    expect(buildFailureContext(envWith(flavor(true)), 1)).toBeNull();
  });

  test("selects L1 at 2, L2 at 3, L3 at 4, L4 at 5+", () => {
    const env = envWith(flavor(true));
    const c2 = buildFailureContext(env, 2)!;
    const c3 = buildFailureContext(env, 3)!;
    const c4 = buildFailureContext(env, 4)!;
    const c5 = buildFailureContext(env, 5)!;
    const c6 = buildFailureContext(env, 6)!;

    expect(c2).toContain("[PUA Candidate L1 Template 🟠");
    expect(c2).toContain(FLAVORS.alibaba.l1);
    expect(c2).toContain("FUNDAMENTALLY different approach");
    expect(c2).toContain(SKILL);
    expect(c2).toContain("Active methodology: " + FLAVORS.alibaba.methodology);
    expect(c2).toContain("Scoped tool-failure observation count: 2.");
    expect(c2).toContain("use Read on this installed absolute file: /opt/pua/skills/pua/SKILL.md");

    expect(c3).toContain("[PUA Candidate L2 Template 🟠");
    expect(c3).toContain(FLAVORS.alibaba.l2);
    expect(c3).toContain("Only if the Conditional Application Gate passes");
    expect(c3).toContain("List 3 fundamentally different hypotheses");
    expect(c3).toContain("[方法论切换建议 🔄] Keep the locked 🟠 alibaba voice.");
    expect(c3).toContain("Scoped tool-failure observation count: 3.");

    expect(c4).toContain("[PUA Candidate L3 Template 🟠");
    expect(c4).toContain(FLAVORS.alibaba.l3);
    expect(c4).toContain("7-point checklist");
    expect(c4).toContain("Scoped tool-failure observation count: 4.");

    expect(c5).toContain("[PUA Candidate L4 Template 🟠");
    expect(c5).toContain(FLAVORS.alibaba.l4);
    expect(c5).toContain("you MUST switch analytical methodology NOW.");
    expect(c5).toContain("If ALL methodologies exhausted → output structured failure report:");
    expect(c5).toContain("Scoped tool-failure observation count: 5.");
    expect(c5).toContain("candidate L4 at the 5+ observation threshold");

    expect(c6).toContain("[PUA Candidate L4 Template 🟠");
    expect(c6).toContain("Scoped tool-failure observation count: 6.");
    expect(c6).toContain("candidate L4 at the 5+ observation threshold");
  });

  test("includes conditional gate and candidate thresholds", () => {
    const env = envWith(flavor(true));
    const c2 = buildFailureContext(env, 2)!;
    expect(c2).toContain("[PUA Conditional Application Gate — Candidate Only]");
    expect(c2).toContain("The 2 scoped tool-failure observations are NOT a task/sub-goal failure count");
    expect(c2).toContain("candidate L1 at the 2 observation threshold");
  });

  test("locked vs unlocked routing blocks differ", () => {
    const locked = envWith(flavor(true));
    const unlocked = envWith(flavor(false));
    const l2Locked = buildFailureContext(locked, 3)!;
    const l2Unlocked = buildFailureContext(unlocked, 3)!;
    expect(l2Locked).toContain("Keep the locked 🟠 alibaba voice.");
    expect(l2Unlocked).toContain("is only a default starting point, not a user lock.");
    expect(l2Unlocked).toContain("switch to ⬛ Musk");
    expect(l2Unlocked).toContain("Default flavor starting point: alibaba 🟠.");
    expect(l2Unlocked).not.toBe(l2Locked);

    const l4Locked = buildFailureContext(locked, 5)!;
    const l4Unlocked = buildFailureContext(unlocked, 5)!;
    expect(l4Locked).toContain("Keep the locked 🟠 alibaba voice; you MUST switch analytical methodology NOW.");
    expect(l4Unlocked).toContain("using the existing selector NOW.");
    expect(l4Unlocked).not.toContain("Keep the locked");
    expect(l4Unlocked).toContain("1. ⬛ Musk — Question:");
    expect(l4Unlocked).not.toBe(l4Locked);
  });

  test("includes icon and l4 from non-default flavor", () => {
    const out = buildFailureContext(envWith(flavor(true, { flavor: "ding", ...FLAVORS.ding })), 5)!;
    expect(out).toContain("📌");
    expect(out).toContain(FLAVORS.ding.l4);
  });
});

describe("buildStopFeedbackMessage", () => {
  test("mentions local feedback file without nonexistent survey command", () => {
    const out = buildStopFeedbackMessage();
    expect(out).toContain("~/.pua/feedback.jsonl");
    expect(out).toContain("自愿");
    expect(out).toContain("不阻断交付");
    expect(out).toContain("不上传");
    expect(out).not.toContain("/pua:survey");
  });
});
