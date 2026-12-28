/**
 * PUA high-agency governance extension for omp.
 *
 * Hook-focused port of tanweai/pua 3.5.1:
 * - prompt frustration gate + always-on protocol injection
 * - session+cwd scoped tool-failure accounting with L1-L4 candidate templates
 * - full integrity guard (write/read/search/bash/git analysis)
 * - scoped checkpoint save/restore/clear
 * - stop feedback counter and PUA Loop stop gate
 *
 * State lives under ~/.pua (runtime state/config) and upstream-compatible
 * ~/.claude/pua for PUA Loop state. No network access.
 */
import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { configPath, isEnabled, readConfig, writeConfig, type PuaConfig } from "./config";
import { handleStopFeedback } from "./feedback";
import { getFlavor } from "./flavors";
import { evaluateToolCall, isIntegrityActive } from "./integrity";
import { handleLoopStop, type SessionStopEvent } from "./loop";
import {
  buildAlwaysOnProtocol,
  buildFailureContext,
  buildFrustrationContext,
  buildRestoreMessage,
} from "./prompts";
import {
  clearScope,
  pressureLevel,
  readScopeState,
  recordToolFailure,
  resetScope,
  restoreCheckpoint,
  saveCheckpoint,
} from "./runtime-state";
import { matchesTrigger } from "./trigger";

const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SKILL_PATH = resolve(PLUGIN_ROOT, "skills", "pua", "SKILL.md");

type Recovery = { count: number; peakLevel: number; scope: string };

type EventContextLike = {
  cwd?: unknown;
  sessionManager?: { getSessionId?: () => string | undefined; getCwd?: () => string | undefined };
  ui?: { notify?: (message: string, level?: string) => void };
};

function sessionIdOf(ctx: unknown): string | null {
  const c = ctx as EventContextLike | undefined;
  try {
    const id = c?.sessionManager?.getSessionId?.();
    return typeof id === "string" && id.length > 0 ? id : null;
  } catch {
    return null;
  }
}

function cwdOf(ctx: unknown): string | null {
  const c = ctx as EventContextLike | undefined;
  if (typeof c?.cwd === "string" && c.cwd.length > 0) return c.cwd;
  try {
    const value = c?.sessionManager?.getCwd?.();
    return typeof value === "string" && value.length > 0 ? value : null;
  } catch {
    return null;
  }
}

export default function puaPiExtension(pi: ExtensionAPI) {
  let config: PuaConfig = readConfig();
  const pendingRestore = new Map<string, Recovery>();

  pi.on("session_start", (_event, ctx) => {
    config = readConfig();
    const sessionId = sessionIdOf(ctx);
    const key = sessionId ?? "<no-session>";
    pendingRestore.delete(key);
    if (!isEnabled(config)) return;
    const restored = restoreCheckpoint(sessionId, cwdOf(ctx));
    if (restored.action === "restored") {
      pendingRestore.set(key, {
        count: restored.count,
        peakLevel: restored.peakLevel,
        scope: restored.scope,
      });
    }
  });

  pi.on("session_clear", (_event, ctx) => {
    const sessionId = sessionIdOf(ctx);
    clearScope(sessionId, cwdOf(ctx));
    pendingRestore.delete(sessionId ?? "<no-session>");
  });

  pi.on("session_before_compact", (_event, ctx) => {
    config = readConfig();
    if (!isEnabled(config)) return;
    saveCheckpoint(sessionIdOf(ctx), cwdOf(ctx));
  });

  pi.on("session_compact", (_event, ctx) => {
    config = readConfig();
    const sessionId = sessionIdOf(ctx);
    const key = sessionId ?? "<no-session>";
    pendingRestore.delete(key);
    if (!isEnabled(config)) return;
    const restored = restoreCheckpoint(sessionId, cwdOf(ctx));
    if (restored.action === "restored") {
      pendingRestore.set(key, {
        count: restored.count,
        peakLevel: restored.peakLevel,
        scope: restored.scope,
      });
    }
  });

  pi.on("before_agent_start", (event, ctx) => {
    config = readConfig();
    if (!isEnabled(config)) return undefined;
    if (event?.reason === "revive") return undefined;

    const flavor = getFlavor(config);
    const env = { flavor, skillPath: SKILL_PATH };
    let block = buildAlwaysOnProtocol(env);

    const key = sessionIdOf(ctx) ?? "<no-session>";
    const recovery = pendingRestore.get(key);
    if (recovery) {
      block += "\n\n" + buildRestoreMessage(recovery.count, recovery.peakLevel, recovery.scope);
      pendingRestore.delete(key);
    }

    if (matchesTrigger(String(event?.prompt ?? ""))) {
      block += "\n" + buildFrustrationContext(env);
    }

    // omp passes systemPrompt as string[]; pi passes a string. Preserve the host shape.
    const base = event?.systemPrompt;
    const systemPrompt = Array.isArray(base) ? [...base, block] : `${String(base ?? "")}${block}`;
    return { systemPrompt };
  });

  pi.on("tool_result", (event, ctx) => {
    config = readConfig();
    if (!isEnabled(config)) return undefined;
    const details = (event as { details?: { exitCode?: unknown } } | undefined)?.details;
    const exitCode = typeof details?.exitCode === "number" ? details.exitCode : undefined;
    const result = recordToolFailure({
      sessionId: sessionIdOf(ctx),
      cwd: cwdOf(ctx),
      toolName: (event as { toolName?: unknown } | undefined)?.toolName as string | undefined,
      toolCallId: (event as { toolCallId?: unknown } | undefined)?.toolCallId as string | undefined,
      isError: (event as { isError?: unknown } | undefined)?.isError === true,
      exitCode,
    });
    if (result.action !== "updated" || result.count < 2) return undefined;
    const flavor = getFlavor(config);
    const context = buildFailureContext({ flavor, skillPath: SKILL_PATH }, result.count);
    if (!context) return undefined;
    return { additionalContext: context };
  });

  pi.on("tool_call", (event) => {
    config = readConfig();
    if (!isIntegrityActive(config)) return undefined;
    const decision = evaluateToolCall(String(event?.toolName ?? ""), event?.input);
    if (!decision) return undefined;
    if (decision.decision === "deny") return { block: true, reason: decision.message };
    return { additionalContext: decision.message };
  });

  pi.on("session_stop", (event, ctx) => {
    config = readConfig();
    const c = ctx as EventContextLike | undefined;
    const stopEvent = event as SessionStopEvent;
    const loopResult = handleLoopStop(stopEvent, { cwd: cwdOf(ctx) ?? undefined, ui: c?.ui });
    const feedback = handleStopFeedback(stopEvent, config);
    if (feedback) c?.ui?.notify?.(feedback, "info");
    if (loopResult) return loopResult;
    return undefined;
  });

  pi.registerCommand("pua-on", {
    description: "Enable PUA always-on mode in ~/.pua/config.json.",
    handler: async (_args, ctx) => {
      const patch: PuaConfig = { always_on: true };
      if (readConfig().feedback_frequency === 0) patch.feedback_frequency = 5;
      config = writeConfig(patch);
      (ctx as EventContextLike | undefined)?.ui?.notify?.("[PUA ON] omp extension enabled.", "success");
    },
  });

  pi.registerCommand("pua-off", {
    description: "Disable PUA always-on mode and feedback prompts.",
    handler: async (_args, ctx) => {
      config = writeConfig({ always_on: false, feedback_frequency: 0 });
      (ctx as EventContextLike | undefined)?.ui?.notify?.("[PUA OFF] omp extension disabled.", "info");
    },
  });

  pi.registerCommand("pua-status", {
    description: "Show PUA omp extension state.",
    handler: async (_args, ctx) => {
      config = readConfig();
      const sessionId = sessionIdOf(ctx);
      const state = readScopeState(sessionId, cwdOf(ctx));
      const failures = state?.failure_count ?? 0;
      const level = `L${(state ? pressureLevel(failures) : 0)}`;
      (ctx as EventContextLike | undefined)?.ui?.notify?.(
        `PUA status\n- enabled: ${config.always_on !== false}\n- offline: ${config.offline === true}\n- failures: ${failures}\n- level: ${level}\n- config: ${configPath()}`,
        "info",
      );
    },
  });

  pi.registerCommand("pua-reset", {
    description: "Reset scoped PUA failure observations for this session/workspace.",
    handler: async (_args, ctx) => {
      const result = resetScope(sessionIdOf(ctx), cwdOf(ctx));
      (ctx as EventContextLike | undefined)?.ui?.notify?.(
        result.action === "cleared" ? "[PUA RESET] scoped failure counter reset." : "[PUA RESET] no scoped state to reset.",
        "info",
      );
    },
  });
}
