# Glossary

- **Hook parity**: Behavioral compatibility between the omp extension and the upstream Claude Code PUA hooks, adapted to omp's extension event contracts.
- **omp extension**: TypeScript module loaded by omp through `ExtensionAPI`, receiving session/tool/prompt lifecycle events.
- **Scope identity**: SHA-256 fingerprint of the host session id plus canonical workspace path; isolates persisted runtime state per session and workspace.
- **Failure observation**: A confirmed failed `bash` tool call recorded in scoped runtime state. It is not a task-level failure or acceptance conclusion.
- **Pressure level**: Candidate escalation tier L0–L4 derived from the count of scoped failure observations (0–1→L0, 2→L1, 3→L2, 4→L3, 5+→L4).
- **Flavor**: One of 15 persona/methodology profiles from upstream PUA. A configured valid flavor is **locked**; the default Alibaba flavor is unlocked and only a starting point.
- **Integrity guard**: Pre-tool policy over protected assets, secrets, contamination, and shell/git mutations. **Advisory** attaches context; **deny** blocks the tool call.
- **Stop refusal**: `session_stop` return `{ decision: "block", reason }`, which blocks completion without consuming the advisory continuation allowance.
- **Loop state**: Markdown state file managed by PUA Loop containing iteration, promise, verify command, and session binding.
- **Checkpoint**: Numeric-only snapshot saved before compaction inside the scoped runtime state; it restores observations, not task prose.
