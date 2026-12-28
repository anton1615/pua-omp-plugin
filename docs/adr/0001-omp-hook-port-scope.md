# ADR 0001: Full omp hook-focused PUA port

- Status: Accepted
- Date: 2026-12-28

## Context

The omp plugin is an independent derivative of `tanweai/pua` 3.5.1. The original plugin is a Claude Code plugin whose behavior is spread across Bash/Python hooks, markdown commands, skills, agents, and reference docs. omp exposes a different extension event model (`ExtensionAPI`), and cannot execute Claude Code command/prompt files directly.

## Decision

- Port the core hooks onto equivalent omp extension events:
  - `UserPromptSubmit` → `before_agent_start` prompt matching
  - `PostToolUse` / `PostToolUseFailure` (`Bash`) → `tool_result`
  - `PreToolUse` → `tool_call`
  - `PreCompact` → `session_before_compact`
  - `SessionStart` → `session_start`, `session_clear`, `session_compact`, and prompt-time protocol injection
  - `Stop` → `session_stop` (including explicit `{ decision: "block", reason }` for PUA Loop and local feedback)
- Skip upstream slash commands (22 command markdown files) and skip `SubagentStop` teardown because omp has no equivalent subagent-stop event.
- Keep upstream `runtime-state.py` semantics: Bash-only confirmed failure observations, session+cwd scoped hashes, tool-call id deduplication, numeric checkpoints, and scoped `/clear` cleanup.
- Match upstream integrity-guard decisions: deny only contamination/hidden-solution/web-contamination cases; protected writes, sensitive reads, and shell/git mutations are advisory.
- Port skills, references, flavor data, and adapted agent definitions; adapt paths/tool names where omp differs, without rewriting the upstream content's Simplified Chinese prose.
- Keep PUA Loop state using upstream `~/.claude/pua` paths because `setup-pua-loop.sh` and its monitor/history conventions use them; skip commands and document manual script invocation.
- Traditional Chinese trigger phrases are normalized to the existing Simplified trigger table rather than maintaining a second regex.
- Final deployment is GitHub-following: commit/push to `anton1615/pua-omp-plugin` and run `omp plugin upgrade pua-omp-plugin`; local links are only for temporary testing.

## Consequences

- Hooks with no omp equivalent remain unported and documented as divergences.
- State is no longer a single global `~/.pua/.failure_count`; commands that display/reset state operate on the current scope.
- Full protocol context remains subject to omp `before_agent_start` system-prompt override semantics.
- Upstream automated following is not added; syncing upstream remains a manual porting task.
