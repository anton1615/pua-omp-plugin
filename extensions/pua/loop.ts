import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { homeDir } from "./config.ts";

export type SessionStopEvent = {
  type?: string;
  messages?: unknown[];
  turn_id?: string | number;
  last_assistant_message?: unknown;
  session_id?: string;
  session_file?: string;
  stop_hook_active?: boolean;
  signal?: AbortSignal;
};

export type LoopStopContext = {
  cwd?: string;
  ui?: { notify?: (message: string, type?: string) => void };
};

type LoopResult = { decision: "block"; reason: string } | undefined;

const STALE_SECONDS = 1800;
const VERIFY_TIMEOUT_MS = 120_000;

function utcTimestamp(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

function cwdHash(cwd: string): string {
  return createHash("md5").update(cwd).digest("hex").slice(0, 8);
}

function ensureParent(file: string): void {
  try {
    mkdirSync(dirname(file), { recursive: true });
  } catch {
    // best effort, matching upstream `2>/dev/null || true`
  }
}

function appendLog(file: string, record: Record<string, unknown>): void {
  try {
    ensureParent(file);
    appendFileSync(file, JSON.stringify(record) + "\n", "utf8");
  } catch {
    // best effort
  }
}

function legacyHistory(cwd: string): string {
  return join(cwd, ".claude", "pua-loop-history.jsonl");
}

function notify(ctx: LoopStopContext, message: string, type = "info"): void {
  try {
    ctx.ui?.notify?.(message, type);
  } catch {
    // never let UI failures break the loop
  }
}

type FrontmatterLine = { start: number; end: number; lines: string[] };

/**
 * Mirrors upstream `sed -n '/^---$/,/^---$/{ /^---$/d; p; }'`: every line after
 * the first `---` line up to the next `---` line, excluding the delimiters.
 */
function frontmatterBlock(allLines: string[]): FrontmatterLine | null {
  const first = allLines.indexOf("---");
  if (first === -1) return null;
  const rest = allLines.slice(first + 1);
  const closeOffset = rest.indexOf("---");
  if (closeOffset === -1) return null;
  return {
    start: first + 1,
    end: first + 1 + closeOffset,
    lines: rest.slice(0, closeOffset),
  };
}

function parseFields(content: string): Map<string, string> {
  const fields = new Map<string, string>();
  const block = frontmatterBlock(content.split("\n"));
  if (!block) return fields;
  for (const line of block.lines) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    if (!key || fields.has(key)) continue;
    fields.set(key, line.slice(idx + 1).replace(/^ +/, ""));
  }
  return fields;
}

function unquote(value: string): string {
  return value.replace(/^"(.*)"$/, "$1");
}

function fieldValue(fields: Map<string, string>, key: string, quoted = false): string {
  const raw = fields.get(key) ?? "";
  return quoted ? unquote(raw) : raw;
}

function normalizeContent(content: string): string {
  return content.replace(/\r/g, "");
}

function updateFrontmatterField(content: string, key: string, value: string): string {
  const lines = content.split("\n");
  const block = frontmatterBlock(lines);
  if (!block) return content;
  const prefix = `${key}:`;
  let replaced = false;
  for (let i = block.start; i < block.end; i++) {
    if (lines[i].startsWith(prefix)) {
      lines[i] = `${key}: ${value}`;
      replaced = true;
      break;
    }
  }
  if (!replaced) {
    lines.splice(block.end, 0, `${key}: ${value}`);
  }
  return lines.join("\n");
}

function updateFrontmatterFields(content: string, updates: Array<[string, string]>): string {
  let next = content;
  for (const [key, value] of updates) next = updateFrontmatterField(next, key, value);
  return next;
}

/** Mirrors `awk '/^---$/{i++; next} i>=2'`, minus trailing newlines from `$(...)`. */
function extractPromptBody(content: string): string {
  const lines = content.split("\n");
  const body: string[] = [];
  let markers = 0;
  for (const line of lines) {
    if (line === "---") {
      markers += 1;
      continue;
    }
    if (markers >= 2) body.push(line);
  }
  return body.join("\n").replace(/\n+$/, "");
}

function textFromContent(content: unknown): string | undefined {
  if (typeof content === "string") return content || undefined;
  if (!Array.isArray(content)) return undefined;
  for (let i = content.length - 1; i >= 0; i--) {
    const block = content[i];
    if (!block || typeof block !== "object") continue;
    const record = block as Record<string, unknown>;
    if (record.type === "text" && typeof record.text === "string" && record.text.length > 0) {
      return record.text;
    }
  }
  return undefined;
}

function textFromMessage(message: unknown): string | undefined {
  if (!message || typeof message !== "object") return undefined;
  const record = message as Record<string, unknown>;
  if ("content" in record) return textFromContent(record.content);
  return undefined;
}

function isAssistantMessage(message: unknown): boolean {
  if (!message || typeof message !== "object") return false;
  const record = message as Record<string, unknown>;
  if (record.role === "assistant") return true;
  const inner = record.message;
  if (inner && typeof inner === "object") return (inner as Record<string, unknown>).role === "assistant";
  return false;
}

function extractLastAssistantText(event: SessionStopEvent): string {
  const last = event.last_assistant_message;
  if (typeof last === "string") return last;
  if (last !== undefined) {
    const text = textFromMessage(last);
    if (text !== undefined) return text;
  }
  if (Array.isArray(event.messages)) {
    for (let i = event.messages.length - 1; i >= 0; i--) {
      const message = event.messages[i];
      if (!isAssistantMessage(message)) continue;
      const text = textFromMessage(message);
      if (text !== undefined) return text;
    }
  }
  return "";
}

function tailLines(text: string, n: number): string {
  const trimmed = text.replace(/\r?\n+$/, "");
  if (!trimmed) return "";
  return trimmed.split("\n").slice(-n).join("\n");
}

function sanitizeQuotes(text: string): string {
  return text.replaceAll('"', "'");
}

function resolveStateFile(cwd: string): string | undefined {
  const puaDir = join(homeDir(), ".claude", "pua");
  const absState = join(puaDir, `loop-${cwdHash(cwd)}.md`);
  const legacyAbs = join(puaDir, "loop-active.md");
  const legacyRel = join(cwd, ".claude", "pua-loop.local.md");

  if (existsSync(absState)) return absState;
  if (existsSync(legacyAbs)) {
    const fields = parseFields(normalizeContent(readFileSync(legacyAbs, "utf8")));
    const legacyCwd = unquote(fields.get("started_cwd") ?? "");
    if (legacyCwd === cwd || legacyCwd === "") return legacyAbs;
    if (existsSync(legacyRel)) return legacyRel;
    return undefined;
  }
  if (existsSync(legacyRel)) return legacyRel;
  return undefined;
}

function runVerifyCommand(command: string, cwd: string): { exit: number; output: string } {
  const result = spawnSync("bash", ["-c", command], {
    cwd,
    encoding: "utf8",
    timeout: VERIFY_TIMEOUT_MS,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  if (typeof result.status === "number") return { exit: result.status, output };
  const errorCode = (result.error as NodeJS.ErrnoException | undefined)?.code;
  if (errorCode === "ETIMEDOUT") return { exit: 124, output };
  return { exit: result.signal ? 124 : 1, output };
}

function pressureMessage(nextIteration: number): string {
  if (nextIteration <= 3) return `▎ 第 ${nextIteration} 轮迭代，稳步推进。`;
  if (nextIteration <= 7) return `▎ 第 ${nextIteration} 轮了还没搞定？换方案，别原地打转。`;
  if (nextIteration <= 15) {
    return `▎ 第 ${nextIteration} 轮。底层逻辑到底是什么？先 git log 看自己做了什么，读 .claude/pua-loop-history.jsonl 了解迭代历史。`;
  }
  if (nextIteration <= 30) {
    return `▎ 第 ${nextIteration} 轮。3.25 的边缘了。穷尽了吗？git diff 确认没在重复。`;
  }
  if (nextIteration <= 50) {
    return `▎ 第 ${nextIteration} 轮。停下来重新审视：问题的根因到底是什么？用完全不同的思路。`;
  }
  if (nextIteration <= 100) {
    return `▎ 第 ${nextIteration} 轮。马拉松模式。退回去从需求本身重新质疑（The Algorithm: question the requirement）。`;
  }
  return `▎ 第 ${nextIteration} 轮。超长迭代。如果任务真的无法在 loop 内完成，用 <loop-abort> 诚实报告。`;
}

function stallMessage(rejections: number): string {
  if (rejections >= 5) {
    return ` | ⚠️ Oracle 已连续拒绝 ${rejections} 次。你在解决错误的问题。读 history.jsonl，用完全不同的方案。`;
  }
  if (rejections >= 3) {
    return ` | ⚠️ Oracle 连续拒绝 ${rejections} 次。REASSESS：读验证输出，列 3 个不同假设。`;
  }
  if (rejections >= 1) {
    return ` | 上次 promise 被 Oracle 拒绝（共 ${rejections} 次）。修复验证问题后再声称完成。`;
  }
  return "";
}

export function handleLoopStop(event: SessionStopEvent, ctx: LoopStopContext = {}): LoopResult {
  const cwd = ctx.cwd || process.cwd();

  // Gate 0 — defensive subagent isolation
  if (event.type === "SubagentStop" || (event as Record<string, unknown>).parent_session_id) {
    return undefined;
  }

  const stateFile = resolveStateFile(cwd);
  if (!stateFile) return undefined;

  const puaDir = join(homeDir(), ".claude", "pua");
  const historyFile = legacyHistory(cwd);
  const puaHistoryFile = join(puaDir, "loop-history.jsonl");

  // Stale lock detection (>30min idle => orphan)
  let mtimeMs = 0;
  try {
    mtimeMs = statSync(stateFile).mtimeMs;
  } catch {
    mtimeMs = 0;
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const ageSec = nowSec - Math.floor(mtimeMs / 1000);
  if (ageSec > STALE_SECONDS) {
    notify(ctx, "🧹 PUA Loop: state file stale (>30min idle), reaping orphan", "warning");
    const record = {
      status: "orphan_reaped",
      state_file: stateFile,
      age_sec: ageSec,
      timestamp: utcTimestamp(),
    };
    const line = JSON.stringify(record) + "\n";
    try {
      ensureParent(puaHistoryFile);
      appendFileSync(puaHistoryFile, line, "utf8");
    } catch {
      appendLog(historyFile, record);
    }
    rmSync(stateFile, { force: true });
    return undefined;
  }

  // Normalize CRLF and persist (upstream rewrites the file on every run)
  let content = normalizeContent(readFileSync(stateFile, "utf8"));
  try {
    writeFileSync(stateFile, content, "utf8");
  } catch {
    // continue with in-memory content
  }

  const fields = parseFields(content);
  const loopActive = fieldValue(fields, "active");
  const iterationRaw = fieldValue(fields, "iteration");
  const maxIterationsRaw = fieldValue(fields, "max_iterations");
  const completionPromise = fieldValue(fields, "completion_promise", true);
  const verifyCommand = fieldValue(fields, "verify_command", true);
  let promiseRejectionsRaw = fieldValue(fields, "promise_rejections");
  if (!/^[0-9]+$/.test(promiseRejectionsRaw)) promiseRejectionsRaw = "0";
  let promiseRejections = Number(promiseRejectionsRaw);

  if (loopActive === "false") return undefined;

  // Session isolation
  let stateSession = fieldValue(fields, "session_id");
  const hookSession = typeof event.session_id === "string" ? event.session_id : "";
  if (stateSession === "" && hookSession !== "") {
    content = updateFrontmatterField(content, "session_id", hookSession);
    writeFileSync(stateFile, content, "utf8");
    stateSession = hookSession;
  }
  if (stateSession !== "" && hookSession !== "" && stateSession !== hookSession) return undefined;

  // Validate iteration / max_iterations
  if (!/^[0-9]+$/.test(iterationRaw)) {
    notify(ctx, `⚠️  PUA Loop: State file corrupted (iteration: '${iterationRaw}')`, "warning");
    rmSync(stateFile, { force: true });
    return undefined;
  }
  if (!/^[0-9]+$/.test(maxIterationsRaw)) {
    notify(ctx, `⚠️  PUA Loop: State file corrupted (max_iterations: '${maxIterationsRaw}')`, "warning");
    rmSync(stateFile, { force: true });
    return undefined;
  }
  const iteration = Number(iterationRaw);
  const maxIterations = Number(maxIterationsRaw);

  // Check max iterations
  if (maxIterations > 0 && iteration >= maxIterations) {
    notify(ctx, `🛑 PUA Loop: Max iterations (${maxIterations}) reached.`);
    appendLog(historyFile, { iteration, status: "max_reached", timestamp: utcTimestamp() });
    rmSync(stateFile, { force: true });
    return undefined;
  }

  const lastOutput = extractLastAssistantText(event);

  // ─── Signal detection (priority: abort > pause > promise) ───

  const abortMatch = /<loop-abort>([\s\S]*?)<\/loop-abort>/.exec(lastOutput);
  const abortText = abortMatch ? abortMatch[1].trim() : "";
  if (abortText !== "") {
    notify(ctx, `🛑 PUA Loop: <loop-abort> received. Reason: ${abortText}`);
    const reason = sanitizeQuotes(abortText.split("\n")[0] ?? "");
    appendLog(historyFile, { iteration, status: "abort", reason, timestamp: utcTimestamp() });
    rmSync(stateFile, { force: true });
    return undefined;
  }

  const pauseMatch = /<loop-pause>([\s\S]*?)<\/loop-pause>/.exec(lastOutput);
  const pauseText = pauseMatch ? pauseMatch[1].trim() : "";
  if (pauseText !== "") {
    content = updateFrontmatterFields(content, [
      ["active", "false"],
      ["session_id", ""],
    ]);
    writeFileSync(stateFile, content, "utf8");
    notify(ctx, `⏸️  PUA Loop paused (iteration ${iteration})\n   Needs: ${pauseText}`);
    const reason = sanitizeQuotes(pauseText.split("\n")[0] ?? "");
    appendLog(historyFile, { iteration, status: "pause", reason, timestamp: utcTimestamp() });
    return undefined;
  }

  // ─── Promise detection + Oracle Gate ───

  if (completionPromise !== "" && completionPromise !== "null") {
    const promiseMatch = /<promise>([\s\S]*?)<\/promise>/.exec(lastOutput);
    const promiseText = promiseMatch
      ? promiseMatch[1].trim().replace(/\s+/g, " ")
      : "";

    if (promiseText !== "" && promiseText === completionPromise) {
      if (verifyCommand !== "" && verifyCommand !== "null") {
        const { exit, output } = runVerifyCommand(verifyCommand, cwd);
        if (exit !== 0) {
          promiseRejections += 1;
          const verifyTail = sanitizeQuotes(
            tailLines(output, 5).replace(/\n/g, " ").slice(0, 200),
          );
          appendLog(historyFile, {
            iteration,
            status: "promise_rejected",
            verify_exit: exit,
            rejections: promiseRejections,
            verify_tail: verifyTail,
            timestamp: utcTimestamp(),
          });

          const nextIteration = iteration + 1;
          content = updateFrontmatterFields(content, [
            ["iteration", String(nextIteration)],
            ["promise_rejections", String(promiseRejections)],
          ]);
          writeFileSync(stateFile, content, "utf8");

          const promptText = extractPromptBody(content);
          if (promptText === "") {
            notify(ctx, "⚠️  PUA Loop: State file corrupted", "warning");
            rmSync(stateFile, { force: true });
            return undefined;
          }

          const verifyDisplay = tailLines(output, 10);
          let rejectionMsg =
            `🚫 PROMISE 被 Oracle 拒绝！verify_command 退出码 ${exit}（连续第 ${promiseRejections} 次拒绝）`;
          if (promiseRejections >= 5) {
            rejectionMsg += ` | ⚠️ 已连续 ${promiseRejections} 次虚假 promise！你在解决错误的问题。退回到需求本身重新理解。读 .claude/pua-loop-history.jsonl 了解失败模式。`;
          } else if (promiseRejections >= 3) {
            rejectionMsg += ` | ⚠️ 连续 ${promiseRejections} 次验证失败。REASSESS：重读验证输出、搜索相关源码、列 3 个不同假设再行动。不要再用同样的方法。`;
          }
          const systemMsg = `${rejectionMsg} | 验证输出(tail): ${verifyDisplay}`;
          return { decision: "block", reason: `${systemMsg}\n\n${promptText}` };
        }
        notify(ctx, "✅ PUA Loop: <promise> verified by Oracle (exit 0)");
      } else {
        notify(ctx, "✅ PUA Loop: <promise> accepted (no Oracle configured)");
      }

      appendLog(historyFile, {
        iteration,
        status: "complete",
        promise_rejections: promiseRejections,
        timestamp: utcTimestamp(),
      });
      rmSync(stateFile, { force: true });
      return undefined;
    }
  }

  // ─── Not complete — continue loop ───

  const nextIteration = iteration + 1;
  appendLog(historyFile, { iteration, status: "continue", timestamp: utcTimestamp() });

  let promptText = extractPromptBody(content);
  if (promptText === "") {
    notify(ctx, "⚠️  PUA Loop: State file corrupted (no prompt)", "warning");
    rmSync(stateFile, { force: true });
    return undefined;
  }

  content = updateFrontmatterField(content, "iteration", String(nextIteration));
  writeFileSync(stateFile, content, "utf8");

  const signalHint = "终止用 <loop-abort>原因</loop-abort>，需人工介入用 <loop-pause>需要什么</loop-pause>";
  const pressure = pressureMessage(nextIteration);
  const stall = stallMessage(promiseRejections);

  let systemMsg: string;
  if (completionPromise !== "" && completionPromise !== "null") {
    systemMsg = `${pressure}${stall} | 完成后输出 <promise>${completionPromise}</promise> (ONLY when TRUE) | ${signalHint}`;
  } else {
    systemMsg = `${pressure}${stall} | ${signalHint}`;
  }

  return { decision: "block", reason: `${systemMsg}\n\n${promptText}` };
}
