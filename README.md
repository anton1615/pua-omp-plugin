# pua-omp-plugin

PUA high-agency governance extension + skill pack, packaged for **omp (Oh My Pi)**.

Derived from [`tanweai/pua`](https://github.com/tanweai/pua) v3.5.1 (MIT): hooks,
flavor data, skills/references, and agent definitions are ported to omp's
extension event model. This is a standalone derivative package, not a GitHub
fork of upstream.

## Hook port

| Upstream hook | omp event | Behavior |
|---|---|---|
| `UserPromptSubmit` (`frustration-trigger.sh`) | `before_agent_start` | Full always-on protocol; Traditional Chinese prompts are normalized to the existing Simplified trigger table, and matching prompts add the upstream `<PUA_SKILL_CONTEXT>` block. |
| `PostToolUse` / `PostToolUseFailure` (`failure-detector.sh`) | `tool_result` | Bash-only confirmed failures, scoped by session id + canonical cwd, deduplicated by `toolCallId`; counts 2/3/4/5+ emit upstream candidate L1–L4 templates with the Conditional Application Gate. |
| `PreToolUse` (`integrity-guard.sh`) | `tool_call` | Ports upstream patterns and shell/git command analysis for write/read/search/bash/web tools. Contamination is denied; protected writes, secret reads, and shell/git mutations are advisory (upstream semantics). |
| `PreCompact` (`checkpoint-save.sh`) | `session_before_compact` | Saves numeric checkpoint in scoped runtime state. |
| `SessionStart` (`session-restore.sh`) | `session_start`, `session_clear`, `session_compact`, `before_agent_start` | Clears exact scope on `/clear`, saves/restores numeric checkpoints, and injects scoped recovery context once after start/compaction. |
| `Stop` (`pua-loop-hook.sh` + `stop-feedback.sh`) | `session_stop` | PUA Loop gate protocol via explicit `{ decision: "block", reason }` refusals; local feedback counter and non-blocking notification. |
| `SubagentStop` (`subagent-teardown.sh`) | — | Skipped: omp has no equivalent subagent-stop event. |

Upstream slash commands (`commands/*.md`, 22 files) are intentionally not ported.
The extension keeps its existing four local commands: `/pua-on`, `/pua-off`,
`/pua-status`, and `/pua-reset`.

## Ported assets

- `extensions/pua/` — config, trigger, 15-flavor table + `language: zh` overrides,
  prompt templates, scoped runtime state, integrity guard, stop feedback, PUA Loop.
- `skills/` — all 12 upstream skills and references, including the full `pua` skill.
- `agents/` — all 7 upstream agent definitions, adapted to omp tool names and
  without Claude-only `model`/`color` fields.
- `scripts/` — upstream `setup-pua-loop.sh` and `sanitize-session.sh`.

## State and safety

- Runtime state/config: `~/.pua/runtime-state/<sha256(session+cwd)>.json`,
  `~/.pua/.stop_counter`, `~/.pua/config.json` (overridable by `PUA_CONFIG` and
  `PUA_STATE_DIR`).
- PUA Loop state keeps upstream paths under `~/.claude/pua/` and
  `./.claude/pua-loop-history.jsonl` so `scripts/setup-pua-loop.sh` remains
  compatible.
- No network access, no telemetry. The extension never writes task prose or
  hidden reasoning; checkpoints store only numeric observations.

## Divergences from Claude Code hooks

- No slash-command port; upstream skills that mention `/pua:*` commands require
  the corresponding action manually. For PUA Loop, run the installed
  `~/.omp/plugins/node_modules/pua-omp-plugin/scripts/setup-pua-loop.sh` (the
  ported `pua-loop` skill resolves the script path the same way).
- `SubagentStop` teardown/team accounting is skipped (no omp equivalent event).
- `session_stop` lacks a separate user-only `systemMessage`; local feedback is
  shown with `ctx.ui.notify` and does not enter model context.
- In omp, `tool_call` advisory `additionalContext` is delivered only when the
  tool call succeeds; deny decisions block with the guard message.
- Traditional Chinese trigger phrases are normalized rather than duplicated in a
  second regex table.

## Install

```bash
omp plugin install github:anton1615/pua-omp-plugin
```

Restart omp / start a new session after install or upgrade. The `pua` skill and
other ported skills/agents are auto-discovered from conventional plugin
directories.

## Governance boundary

Does not replace sandboxing, permissions, or human approval. Action, self-review,
scoring, and environment mutation stay separated so "looks done" never passes as
"verified done".
