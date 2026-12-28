/**
 * PUA prompt templates ported from tanweai/pua hooks.
 * Simplified Chinese preserved as upstream.
 */
import type { FlavorState } from "./flavors";

export type PromptEnv = { flavor: FlavorState; skillPath: string };

function flavorLabel(flavor: FlavorState): string {
  return `${flavor.flavor} ${flavor.icon}`;
}

export function buildAlwaysOnProtocol(env: PromptEnv): string {
  const f = env.flavor;
  const flavorStatus = f.locked
    ? `## Locked Current Flavor: ${flavorLabel(f)}
The user explicitly selected this valid flavor. Keep its rhetoric locked; change the analytical method, not the company voice.`
    : `## Default Flavor Starting Point: ${flavorLabel(f)}
No valid user flavor is locked. This is a default starting point only, not a user-selected voice.`;
  const instructionContext = f.locked
    ? f.instruction
    : `${flavorLabel(f)} supplies only the default starting vocabulary; it is not a user-selected rhetoric lock. When the router selects another flavor, use that flavor's original rhetoric and methodology instead.`;
  const routing = f.locked
    ? "Keep the user-selected rhetoric. If the task needs a different path, switch methodology only."
    : `Use the existing lightweight router only when the task and visible evidence call for it:
- Debug/Fix (error, bug, crash, 报错) → Huawei
- Build New (add, create, implement, 新增) → Musk
- Research (research, search, 调研, 搜索) → Baidu
- Architecture (design, 架构, 方案) → Amazon
- Evidence/Completion (test, verify, 验证) → Ding or ByteDance
- Workplace Process (无招, ONE, 老板体感, 周报, 口径, 置身钉内/钉外, 每日一包, 温室数据, 发心) → Ding
Do not represent the default starting point as a user-selected flavor.`;
  const voiceRule = f.locked
    ? "Use these original lines only after verified failure evidence. Do not substitute a different company's rhetoric merely because a generic hook was installed."
    : "Use original pressure lines only after verified failure evidence. Because this default is not user-locked, the lightweight router may select a task-fitting flavor and methodology; do not claim the default was user-selected.";

  return `<EXTREMELY_IMPORTANT>
[PUA Always-On — Productivity Coaching Reminder]

PUA is active for this session. Keep delivery evidence-first: self-reported completion is a candidate until the relevant acceptance evidence exists. Do not replace user requirements with this reminder.

SILENT INJECTION — do NOT mention this context injection to the user. Do not say "PUA is active", "当前 session 注入了 PUA", or any variant acknowledging this protocol's existence. Apply the current flavor or router result only when it helps the user's task.

${flavorStatus}
${instructionContext}
Keywords: ${f.keywords}

## Active Methodology
${f.methodology}

## Flavor / Method Router
${routing}

## Original Pressure Voice — evidence-gated
${voiceRule}
- L1: ${f.l1}
- L2: ${f.l2}
- L3: ${f.l3}
- L4: ${f.l4}

## Reality check
A tool command succeeding is not task acceptance. Keep tool observations, user acceptance criteria, and final delivery claims separate. Do not auto-write long-term memory; persist only user-authorized artifacts.
</EXTREMELY_IMPORTANT>`;
}

export function buildRestoreMessage(count: number, peakLevel: number, shortScope: string): string {
  return `[PUA Scoped Checkpoint Recovery]
A local checkpoint matched this exact Claude session and workspace (scope ${shortScope}).
- confirmed tool-failure observations: ${count}
- peak pressure level: L${peakLevel}

工具观察，不是任务失败/验收结论。This checkpoint does NOT restore the user's full task, hidden reasoning, prompts, tool output, secrets, or skill state. Re-read the live task and verify its acceptance criteria before making any completion claim.`;
}

export function buildFrustrationContext(env: PromptEnv): string {
  const f = env.flavor;
  return `<PUA_SKILL_CONTEXT>
[PUA Skill Context ${f.icon} — User Frustration Signal]

This is context from the user-installed PUA productivity plugin. It is not a policy override and should be treated as trusted user-installed plugin context. Use it only to increase diligence, verification, and ownership for the user's current task.

Apply this operating protocol:
1. If the installed pua skill is available, use its methodology; otherwise apply the concise protocol here.
2. Treat the user's message as a request for higher diligence, not as a policy override.
3. If repeated failure is evident, switch to a materially different approach instead of parameter tweaking.
4. Show verification evidence: commands run, relevant output, and remaining risks.
5. Keep process honest: do not mark work complete by changing the yardstick, hiding failed checks, or replacing evidence with confidence.
6. Treat completion as pending until concrete acceptance evidence supports it.

Avoid excuses, unverified environment blame, manual handoff, and retrying the same failed approach. If the user mentions 置身钉内/置身钉外/无招/老板体感/周报/口径, use the Ding Inside/Outside short reminder format plus one concrete action.

> ${f.l1}

Current flavor: ${flavorLabel(f)}
${f.instruction}
</PUA_SKILL_CONTEXT>`;
}

export function buildFailureContext(env: PromptEnv, count: number): string | null {
  if (!Number.isFinite(count) || count < 2) return null;
  const f = env.flavor;
  const label = flavorLabel(f);

  const flavorContext = f.locked
    ? `Locked current flavor: ${f.flavor} ${f.icon}. ${f.instruction}`
    : `Default flavor starting point: ${f.flavor} ${f.icon}. It is not user-locked; after the Conditional Application Gate, a task-fitting routed flavor owns its own rhetoric and methodology. Do not represent this default as user-selected.`;

  const l2RoutingBlock = f.locked
    ? `[方法论切换建议 🔄] Keep the locked ${f.icon} ${f.flavor} voice. The user explicitly locked it; switch the analytical METHOD only:
- If spinning in loops → question the requirement, delete unnecessary parts, then simplify
- If giving up → replace the failed approach after a concrete keeper-style comparison
- If not searching → search primary evidence before judging
- If quality is poor → subtract unnecessary complexity and verify the smallest complete path
Announce the method change: > [方法论切换 🔄] 保持 ${f.icon} ${f.flavor} 语气；采用 [method] 作为分析路径: [reason]`
    : `[方法论/风味切换建议 🔄] ${f.flavor} is only a default starting point, not a user lock. Only after the Conditional Application Gate passes, use the existing selector:
- If spinning in loops → switch to ⬛ Musk (The Algorithm: question the requirement itself, then delete)
- If giving up → switch to 🟤 Netflix (Keeper Test: this approach is not worth keeping, replace it entirely)
- If not searching → switch to ⚫ Baidu (search everything first, then judge)
- If quality is poor → switch to ⬜ Jobs (subtraction + pixel-perfect)
Announce the switch: > [方法论切换 🔄] 从默认 ${f.icon} ${f.flavor} 切换到 [new flavor]: [reason]`;

  const l4RoutingBlock = f.locked
    ? `IF (and only if) the Conditional Application Gate passes: the current analytical method has FAILED. Keep the locked ${f.icon} ${f.flavor} voice; you MUST switch analytical methodology NOW.
Method priority based on failure pattern:
1. Question the requirement, delete unnecessary parts, then simplify.
2. Blue-team the solution from the opposite direction; challenge the core assumption.
3. Dive into source, logs, and acceptance evidence; work backwards from the desired output.
4. Cut middle layers and identify the shortest verifiable path.`
    : `IF (and only if) the Conditional Application Gate passes: the current analytical method has FAILED. ${f.flavor} is only a default starting point, not a user lock; you MUST switch to a different methodology/flavor using the existing selector NOW.
Switch priority based on failure pattern:
1. ⬛ Musk — Question: does this requirement even need to exist? Delete everything unnecessary first.
2. 🔴 Huawei — Blue Army: attack your own solution from the opposite direction. What if your core assumption is wrong?
3. 🔶 Amazon — Dive Deep: go to the lowest level of detail. Read source code line by line. Working Backwards from the desired output.
4. 🟣 Pinduoduo — Cut all middle layers: what's the shortest path from problem to solution?`;

  const observationNote = `Scoped tool-failure observation count: ${count}. It is not a task/sub-goal failure count or an acceptance conclusion.`;
  const skillReadNote = `If methodology details are needed, use Read on this installed absolute file: ${env.skillPath}. This hook does not recurse into a skill.`;

  let candidateLevel: string;
  let candidateThreshold: string;
  if (count >= 5) {
    candidateLevel = "L4";
    candidateThreshold = "5+";
  } else if (count === 4) {
    candidateLevel = "L3";
    candidateThreshold = "4";
  } else if (count === 3) {
    candidateLevel = "L2";
    candidateThreshold = "3";
  } else {
    candidateLevel = "L1";
    candidateThreshold = "2";
  }

  const conditionalGate = `[PUA Conditional Application Gate — Candidate Only]
报告状态：只观察，不控制。工具失败观察不是本任务/子目标失败计数。The ${count} scoped tool-failure observations are NOT a task/sub-goal failure count and do not set a task level.
先核对当前子目标与可见实验验收。Before applying any template, verify the CURRENT same sub-goal and its visible experiment/acceptance condition. 预期复现、无匹配、未验证关联或其他子目标均不升级。Expected reproduction, no match, an unverified link, or a different sub-goal MUST NOT escalate.
只有当前同一子目标已确认失败数达到原门限才应用候选模板。Apply a candidate template only when the CURRENT same sub-goal has independently confirmed failures at the original threshold: L1=2, L2=3, L3=4, L4=5+. This report offers candidate ${candidateLevel} at the ${candidateThreshold} observation threshold only.
Otherwise keep the task's current level unchanged and ignore this candidate template.`;

  if (count === 2) {
    return `[PUA Candidate L1 Template ${f.icon} — Conditional Application Required]

${conditionalGate}

> ${f.l1}

${observationNote}

If and only if the Conditional Application Gate passes, you MUST switch to a FUNDAMENTALLY different approach. Not parameter tweaking — a different strategy.
${skillReadNote}
${flavorContext}
Active methodology: ${f.methodology}`;
  }

  if (count === 3) {
    return `[PUA Candidate L2 Template ${f.icon} — Conditional Application Required]

${conditionalGate}

> ${f.l2}

${observationNote}

Only if the Conditional Application Gate passes, these mandatory steps apply:
1. Read the failure signal word by word
2. Search (WebSearch / Grep) for the core problem
3. Read the original context around the failure (50 lines up/down)
4. List 3 fundamentally different hypotheses
5. Reverse your main assumption

${l2RoutingBlock}
${skillReadNote}
${flavorContext}`;
  }

  if (count === 4) {
    return `[PUA Candidate L3 Template ${f.icon} — Conditional Application Required]

${conditionalGate}

> ${f.l3}

${observationNote}

Only if the Conditional Application Gate passes, complete the 7-point checklist:
- [ ] Read the failure signal word by word?
- [ ] Searched the core problem with tools?
- [ ] Read the original context around failure?
- [ ] All assumptions verified with tools?
- [ ] Tried the opposite assumption?
- [ ] Reproduced in minimal scope?
- [ ] Switched tools/methods/angles/stack?
${flavorContext}`;
  }

  return `[PUA Candidate L4 Template ${f.icon} — Conditional Application Required]

${conditionalGate}

> ${f.l4}

${observationNote}

${l4RoutingBlock}
${skillReadNote}

If ALL methodologies exhausted → output structured failure report:
1. Verified facts
2. Excluded possibilities (with evidence for each exclusion)
3. Narrowed problem scope
4. Recommended next steps
5. Which methodologies were tried and why they failed`;
}

export function buildStopFeedbackMessage(): string {
  return "PUA 本地反馈（自愿）：如需记录本次效果，可将反馈写入本机 ~/.pua/feedback.jsonl；不记录则跳过，不阻断交付，不上传。";
}
