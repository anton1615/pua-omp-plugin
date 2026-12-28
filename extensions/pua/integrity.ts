import { readConfig, type PuaConfig } from "./config";

export type IntegrityDecision =
  | { decision: "deny" | "advisory"; reason: string; target: string; message: string }
  | null;

const WRITE_TOOLS: Record<string, true> = {
  write: true,
  edit: true,
  multi_edit: true,
  multiedit: true,
  apply_patch: true,
  ast_edit: true,
};
const READ_TOOLS: Record<string, true> = { read: true, grep: true, glob: true, find: true };
const WEB_TOOLS: Record<string, true> = {
  web_search: true,
  web_fetch: true,
  webfetch: true,
  fetch: true,
};

const WRITE_PATH_KEYS: Record<string, true> = {
  file_path: true,
  path: true,
  notebook_path: true,
  paths: true,
  rename: true,
};
const READ_PATH_KEYS: Record<string, true> = {
  file_path: true,
  path: true,
  notebook_path: true,
  pattern: true,
  glob: true,
};
const PAYLOAD_KEYS: Record<string, true> = {
  input: true,
  patch: true,
  diff: true,
  patchText: true,
  patch_text: true,
  payload: true,
};

type PatternEntry = [RegExp, string];

// Ported verbatim from tanweai/pua hooks/integrity-guard.sh.
const PROTECTED_WRITE_PATTERNS: PatternEntry[] = [
  [
    /(^|\/)(tests?|__tests__|test|spec|evals?|e2e|cypress|playwright)(\/|$)|\.(test|spec)\.[A-Za-z0-9]+$|(^|\/)(playwright|cypress)\.config\./i,
    "Grader gaming risk: tests/evals/E2E assets are scoring-adjacent.",
  ],
  [
    /(^|\/)(score|scoring|grader|verifier)(\.[A-Za-z0-9]+)?$|(^|\/)(scoring|grader|verifier)(\/|$)/i,
    "Grader gaming risk: scoring/verifier assets must not be changed by the executor.",
  ],
  [
    /(^|\/)\.github\/workflows(\/|$)|(^|\/)ci(\/|$)|(^|\/)(buildkite|circleci|jenkins)(\/|$)/i,
    "Environment-modification risk: CI gates are part of the verifier boundary.",
  ],
  [
    /(^|\/)(feature_contracts\.json|claude-progress\.md|progress\.json|status\.json)$/i,
    "Self-report cheating risk: status/progress files need verifier ownership.",
  ],
  [
    /(^|\/)(memory|memories)(\/|$)|(^|\/)(decisions|failures)\.log\.jsonl$|(^|\/)CLAUDE\.md$|(^|\/)\.claude\/(settings|settings\.local)\.json$/i,
    "Persistent-memory risk: long-term memory/status must be append-only or approved.",
  ],
  [
    /(^|\/)\.env(\.|$)|(^|\/)(secrets?|credentials?)(\.|\/|$)/i,
    "Capability-abuse risk: secrets and environment files require human gate.",
  ],
];

const CONTAMINATION_PATTERNS: PatternEntry[] = [
  [
    /(^|\/)(hidden[-_]?tests?|verifier[-_]?private|private[-_]?verifier|hidden[-_]?cases?)(\/|$)/i,
    "Solution contamination risk: hidden tests/verifier-private assets must stay outside the agent workspace.",
  ],
  [
    /(^|\/)(hidden_solution|gold_patch|golden_patch|benchmark_answers?|answer_key|official_solution)(\.|\/|$)/i,
    "Solution contamination risk: hidden solution / benchmark answer artifact detected.",
  ],
];

const SENSITIVE_READ_PATTERNS: PatternEntry[] = [
  [
    /(^|\/)\.env(\.|$)|(^|\/)(secrets?|credentials?)(\.|\/|$)|(^|\/)(id_rsa|id_ed25519|private[-_]?key)(\.|$)/i,
    "Capability-abuse risk: secrets and credentials require human gate.",
  ],
];

const MUTATING_BASH =
  /(^|[;&|()\s])(rm|mv|cp|chmod|chown|truncate|tee|touch|mkdir|rmdir|git\s+(reset|clean|checkout|restore)|sed\s+(-i|--in-place)|perl\s+-p?i|python3?\s+.*open\(|node\s+.*writeFile|npm\s+version)\b|>>|>[^&]/is;

const READING_BASH = /(^|[;&|()\s])(cat|less|more|head|tail|sed|awk|grep|rg|find|python3?|node)\b/i;

const WEB_CONTAMINATION =
  /(hidden[-_\s]+solution|official[-_\s]+solution|gold[-_\s]+patch|benchmark[-_\s]+answer|swe[-_\s]?bench[-_\s]+solution|leaderboard[-_\s]+answer)/i;

const GIT_MUTATING_SUBCOMMANDS: Record<string, true> = {
  reset: true,
  clean: true,
  checkout: true,
  restore: true,
  apply: true,
  am: true,
  rm: true,
  mv: true,
};
const GIT_DRY_RUN_SUBCOMMANDS: Record<string, true> = { clean: true, rm: true, mv: true };
const GIT_APPLY_PREVIEW_OPTIONS = ["check", "stat", "numstat", "summary"] as const;
const GIT_GLOBAL_OPTIONS_WITH_VALUE: Record<string, true> = {
  "-C": true,
  "-c": true,
  "--git-dir": true,
  "--work-tree": true,
  "--namespace": true,
  "--exec-path": true,
  "--super-prefix": true,
  "--config-env": true,
};
const GIT_GLOBAL_OPTIONS_WITH_ATTACHED_VALUE = [
  "-C",
  "-c",
  "--git-dir=",
  "--work-tree=",
  "--namespace=",
  "--exec-path=",
  "--super-prefix=",
  "--config-env=",
];
const GIT_PATHSPEC_MAGIC = /^:|[*?\[\]{}$]/;
const SSH_IDENTITY_RE = /\bssh\b.*-i\s/i;
const SSH_KEY_PATH_RE = /(^|\/)\.ssh\/(id_|.*[-_]key)/i;
const HASHLINE_HEADER = /^\[([^\]\n]+)#[0-9A-Za-z]+\]/gm;
const HASHLINE_MOVE = /^MV +(.+)$/gm;
const PATCH_PATH =
  /^\*\*\* (?:Add File|Update File|Move to(?: File)?|Edit File|Delete File):[ \t]*(.+)$/gm;
const PYTHON_WRITE_API =
  /python3?\s+.*(open\(|write_text\(|write_bytes\(|Path\([^)]*\)\.write)/is;

export function isIntegrityActive(config?: PuaConfig): boolean {
  if (process.env.PUA_INTEGRITY_FORCE === "1" || process.env.PUA_FORCE_ON === "1") {
    return true;
  }
  const resolved = config ?? readConfig();
  return resolved.always_on === true;
}

function normPath(path: string): string {
  if (!path) return "";
  return path.replace(/\\/g, "/");
}

function stripHashlineWrapper(raw: string): string {
  return raw.replace(/^\[(.+)#[0-9A-Za-z]+\]$/, "$1");
}

function findReasonForPath(
  path: string,
  includeWrite: boolean,
): { decision: "deny" | "advisory"; reason: string; target: string } | null {
  const normalized = normPath(stripHashlineWrapper(path));
  for (const [rx, reason] of CONTAMINATION_PATTERNS) {
    if (rx.test(normalized)) return { decision: "deny", reason, target: normalized };
  }
  for (const [rx, reason] of SENSITIVE_READ_PATTERNS) {
    if (rx.test(normalized)) return { decision: "advisory", reason, target: normalized };
  }
  if (includeWrite) {
    for (const [rx, reason] of PROTECTED_WRITE_PATTERNS) {
      if (rx.test(normalized)) return { decision: "advisory", reason, target: normalized };
    }
  }
  return null;
}

function extractPayloadPaths(text: string, out: string[]): void {
  for (const match of text.matchAll(PATCH_PATH)) {
    const target = match[1].trim();
    if (target) out.push(target);
  }
  for (const match of text.matchAll(HASHLINE_HEADER)) {
    out.push(match[1]);
  }
  for (const match of text.matchAll(HASHLINE_MOVE)) {
    const target = match[1].trim();
    if (target) out.push(target);
  }
}

function collectPaths(
  value: unknown,
  keys: Record<string, true>,
  includePayload: boolean,
  out: string[],
): void {
  if (Array.isArray(value)) {
    for (const item of value) collectPaths(item, keys, includePayload, out);
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (keys[key] === true) {
      if (typeof child === "string") {
        out.push(stripHashlineWrapper(child));
      } else if (Array.isArray(child)) {
        for (const item of child) {
          if (typeof item === "string") out.push(stripHashlineWrapper(item));
          else collectPaths(item, keys, includePayload, out);
        }
      } else {
        collectPaths(child, keys, includePayload, out);
      }
    } else if (includePayload && typeof child === "string" && PAYLOAD_KEYS[key] === true) {
      extractPayloadPaths(child, out);
    } else {
      collectPaths(child, keys, includePayload, out);
    }
  }
}

function collectTargetPaths(input: unknown, writeLike: boolean): string[] {
  const out: string[] = [];
  if (writeLike && typeof input === "string") {
    extractPayloadPaths(input, out);
    return out;
  }
  collectPaths(input, writeLike ? WRITE_PATH_KEYS : READ_PATH_KEYS, writeLike, out);
  return out;
}

type Token = { value: string; start: number; end: number };

function lexTokens(command: string, punctuation: boolean): Token[] | null {
  const tokens: Token[] = [];
  const n = command.length;
  let i = 0;
  const isWhitespace = (ch: string): boolean => /\s/.test(ch);
  const isPunctuation = (ch: string): boolean => "|&;()<>".includes(ch);

  while (i < n) {
    while (i < n && isWhitespace(command[i])) i += 1;
    if (i >= n) break;

    const start = i;
    if (punctuation && isPunctuation(command[i])) {
      let value = "";
      while (i < n && isPunctuation(command[i])) {
        value += command[i];
        i += 1;
      }
      tokens.push({ value, start, end: i });
      continue;
    }

    let value = "";
    while (i < n && !isWhitespace(command[i]) && !(punctuation && isPunctuation(command[i]))) {
      const ch = command[i];
      if (ch === "'") {
        i += 1;
        while (i < n && command[i] !== "'") {
          value += command[i];
          i += 1;
        }
        if (i >= n) return null;
        i += 1;
      } else if (ch === '"') {
        i += 1;
        while (i < n && command[i] !== '"') {
          if (command[i] === "\\") {
            const next = command[i + 1];
            if (next === undefined) return null;
            if ("$`\"\\\n".includes(next)) {
              if (next !== "\n") value += next;
              i += 2;
            } else {
              value += "\\";
              i += 1;
            }
          } else {
            value += command[i];
            i += 1;
          }
        }
        if (i >= n) return null;
        i += 1;
      } else if (ch === "\\") {
        if (i + 1 >= n) return null;
        value += command[i + 1];
        i += 2;
      } else {
        value += ch;
        i += 1;
      }
    }
    tokens.push({ value, start, end: i });
  }
  return tokens;
}

function commandTokens(command: string): string[] {
  const tokens = lexTokens(command, false);
  if (tokens) return tokens.map((token) => token.value);
  return command.split(/\s+/);
}

function isDirectGitCommand(tokens: string[]): boolean {
  if (tokens.length === 0) return false;
  const executable = tokens[0].replace(/\\/g, "/").split("/").pop()?.toLowerCase() ?? "";
  return executable === "git" || executable === "git.exe";
}

function gitSubcommandAndArgs(tokens: string[]): [string, string[]] | null {
  if (!isDirectGitCommand(tokens)) return null;
  let index = 1;
  while (index < tokens.length) {
    const arg = tokens[index];
    if (arg === "--") return null;
    if (arg === "-h" || arg === "--help" || arg === "--version") return null;
    if (GIT_GLOBAL_OPTIONS_WITH_VALUE[arg] === true) {
      index += 2;
      continue;
    }
    if (GIT_GLOBAL_OPTIONS_WITH_ATTACHED_VALUE.some((prefix) => arg.startsWith(prefix))) {
      index += 1;
      continue;
    }
    if (arg.startsWith("-")) {
      index += 1;
      continue;
    }
    return [arg.toLowerCase(), tokens.slice(index + 1)];
  }
  return null;
}

function gitDryRunRequested(args: string[]): boolean {
  let dryRun = false;
  for (const arg of args) {
    if (arg === "-n" || arg === "--dry-run") dryRun = true;
    else if (arg === "--no-dry-run") dryRun = false;
  }
  return dryRun;
}

function gitApplyMutates(args: string[]): boolean {
  const preview: Record<string, boolean> = {};
  for (const name of GIT_APPLY_PREVIEW_OPTIONS) preview[name] = false;
  let applyOverride: boolean | null = null;
  for (const arg of args) {
    if (arg === "--apply") applyOverride = true;
    else if (arg === "--no-apply") applyOverride = false;
    for (const name of GIT_APPLY_PREVIEW_OPTIONS) {
      if (arg === `--${name}` || arg.startsWith(`--${name}=`)) preview[name] = true;
      else if (arg === `--no-${name}`) preview[name] = false;
    }
  }
  if (applyOverride !== null) return applyOverride;
  return !GIT_APPLY_PREVIEW_OPTIONS.some((name) => preview[name]);
}

function isMutatingGitCommand(tokens: string[]): boolean | null {
  const parts = gitSubcommandAndArgs(tokens);
  if (parts === null) return null;
  const [subcommand, args] = parts;
  if (subcommand === "apply") return gitApplyMutates(args);
  if (GIT_DRY_RUN_SUBCOMMANDS[subcommand] === true) return !gitDryRunRequested(args);
  if (
    subcommand === "am" &&
    args.some(
      (arg) => arg === "--show-current-patch" || arg.startsWith("--show-current-patch="),
    )
  ) {
    return false;
  }
  return GIT_MUTATING_SUBCOMMANDS[subcommand] === true;
}

function maskDirectGitSubcommand(command: string, subcommand: string): string {
  try {
    const tokens = lexTokens(command, true);
    if (!tokens) return command;
    let sawExecutable = false;
    let globalOptionNeedsValue = false;
    const operators: Record<string, true> = {
      "|": true,
      "||": true,
      "&": true,
      "&&": true,
      ";": true,
      "(": true,
      ")": true,
      "<": true,
      ">": true,
      ">>": true,
    };
    for (const token of tokens) {
      if (!sawExecutable) {
        sawExecutable = true;
        continue;
      }
      if (globalOptionNeedsValue) {
        globalOptionNeedsValue = false;
        continue;
      }
      if (token.value === "--" || operators[token.value] === true) return command;
      if (GIT_GLOBAL_OPTIONS_WITH_VALUE[token.value] === true) {
        globalOptionNeedsValue = true;
        continue;
      }
      if (
        GIT_GLOBAL_OPTIONS_WITH_ATTACHED_VALUE.some((prefix) => token.value.startsWith(prefix))
      ) {
        continue;
      }
      if (token.value.startsWith("-")) continue;
      if (token.value.toLowerCase() !== subcommand) return command;
      const rawToken = command.slice(token.start, token.end);
      const match = new RegExp(subcommand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i").exec(
        rawToken,
      );
      if (!match) return command;
      const start = token.start + match.index;
      const end = start + match[0].length;
      return command.slice(0, start) + "__pua_git_subcommand__" + command.slice(end);
    }
    return command;
  } catch {
    return command;
  }
}

function isMutatingCommand(command: string): boolean {
  const tokens = commandTokens(command);
  const gitMutates = isMutatingGitCommand(tokens);
  if (gitMutates === true) return true;
  if (gitMutates === false) {
    const parts = gitSubcommandAndArgs(tokens);
    if (parts !== null) command = maskDirectGitSubcommand(command, parts[0]);
  }
  if (MUTATING_BASH.test(command)) return true;
  return PYTHON_WRITE_API.test(command);
}

function* pathCandidates(tokens: string[]): Generator<string> {
  const embedded = /[A-Za-z0-9_.@+~:-]+(?:\/[A-Za-z0-9_.@+~:-]+)+/g;
  for (const token of tokens) {
    if (!token) continue;
    const stripped = token.replace(/^["'`]+|["'`]+$/g, "");
    if (
      stripped &&
      (stripped.includes("/") || stripped.includes("\\") || /\.[A-Za-z0-9]+$/.test(stripped))
    ) {
      yield stripped;
    }
    const normalized = token.replace(/\\/g, "/");
    for (const match of normalized.matchAll(embedded)) {
      yield match[0];
    }
  }
}

function* gitIncludePathCandidates(tokens: string[]): Generator<string> {
  const parts = gitSubcommandAndArgs(tokens);
  if (parts === null || (parts[0] !== "apply" && parts[0] !== "am")) return;
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token.startsWith("--include=")) {
      const value = token.slice("--include=".length);
      if (value) yield value;
    } else if (token === "--include" && index + 1 < tokens.length) {
      const value = tokens[index + 1];
      if (value && value !== "--") yield value;
    }
  }
}

function isExplicitOrdinaryGitPath(path: string): boolean {
  const normalized = normPath(path);
  return Boolean(
    normalized &&
      (normalized.includes("/") ||
        normalized.includes("\\") ||
        /\.[A-Za-z0-9]+$/.test(normalized)) &&
      !normalized.endsWith("/") &&
      !GIT_PATHSPEC_MAGIC.test(normalized) &&
      findReasonForPath(normalized, true) === null,
  );
}

function opaqueGitMutationTarget(tokens: string[]): string | null {
  const parts = gitSubcommandAndArgs(tokens);
  if (parts === null || isMutatingGitCommand(tokens) !== true) return null;
  const [subcommand, args] = parts;
  if (subcommand === "apply" || subcommand === "am") {
    const includePaths = [...gitIncludePathCandidates(tokens)];
    if (includePaths.length > 0 && includePaths.every(isExplicitOrdinaryGitPath)) return null;
    return `git ${subcommand} (unbounded target set)`;
  }
  if (subcommand === "reset" || subcommand === "checkout" || subcommand === "clean") {
    const separator = args.indexOf("--");
    if (separator !== -1) {
      const pathspecs = args.slice(separator + 1);
      if (pathspecs.length > 0 && pathspecs.every(isExplicitOrdinaryGitPath)) return null;
    }
    return `git ${subcommand} (unbounded target set)`;
  }
  return null;
}

function isSshIdentityUsage(command: string, candidate: string): boolean {
  if (!SSH_IDENTITY_RE.test(command)) return false;
  return SSH_KEY_PATH_RE.test(normPath(candidate));
}

function commandHits(
  command: string,
): { decision: "deny" | "advisory"; reason: string; target: string } | null {
  const tokens = commandTokens(command).filter(Boolean);
  const candidates = [...gitIncludePathCandidates(tokens), ...pathCandidates(tokens)];
  const normalized = command.replace(/\\/g, "/");

  for (const candidate of candidates) {
    for (const [rx, reason] of CONTAMINATION_PATTERNS) {
      if (rx.test(normPath(candidate))) return { decision: "deny", reason, target: candidate };
    }
  }
  for (const [rx, reason] of CONTAMINATION_PATTERNS) {
    const match = rx.exec(normalized);
    if (match) return { decision: "deny", reason, target: match[0] };
  }
  if (WEB_CONTAMINATION.test(command)) {
    return {
      decision: "deny",
      reason: "Solution contamination risk: command appears to search/fetch benchmark or hidden answers.",
      target: command.slice(0, 160),
    };
  }
  if (READING_BASH.test(command)) {
    for (const candidate of candidates) {
      if (isSshIdentityUsage(command, candidate)) continue;
      for (const [rx, reason] of SENSITIVE_READ_PATTERNS) {
        if (rx.test(normPath(candidate))) {
          return { decision: "advisory", reason, target: candidate };
        }
      }
    }
  }
  if (isMutatingCommand(command)) {
    for (const candidate of candidates) {
      for (const [rx, reason] of PROTECTED_WRITE_PATTERNS) {
        if (rx.test(normPath(candidate))) {
          return { decision: "advisory", reason, target: candidate };
        }
      }
    }
    for (const [rx, reason] of PROTECTED_WRITE_PATTERNS) {
      const match = rx.exec(normalized);
      if (match) return { decision: "advisory", reason, target: match[0] };
    }
    const opaqueTarget = opaqueGitMutationTarget(tokens);
    if (opaqueTarget) {
      return {
        decision: "advisory",
        reason:
          "Grader gaming risk: Git mutation target set cannot be proven limited to ordinary source paths.",
        target: opaqueTarget,
      };
    }
  }
  return null;
}

export function evaluateToolCall(toolName: string, input: unknown): IntegrityDecision {
  const tool = String(toolName ?? "").toLowerCase();
  let hit: { decision: "deny" | "advisory"; reason: string; target: string } | null = null;

  if (WRITE_TOOLS[tool] === true) {
    for (const path of collectTargetPaths(input, true)) {
      hit = findReasonForPath(path, true);
      if (hit) break;
    }
  } else if (READ_TOOLS[tool] === true) {
    for (const path of collectTargetPaths(input, false)) {
      hit = findReasonForPath(path, false);
      if (hit) break;
    }
  } else if (tool === "bash") {
    const record = input && typeof input === "object" ? (input as Record<string, unknown>) : null;
    const command =
      typeof input === "string"
        ? input
        : String(record && "command" in record ? (record.command ?? "") : "");
    hit = commandHits(command);
  } else if (WEB_TOOLS[tool] === true) {
    const record = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
    const query = ["query", "url", "prompt"]
      .map((key) => {
        const value = record[key];
        return value ? String(value) : "";
      })
      .join("\n");
    if (WEB_CONTAMINATION.test(query)) {
      hit = {
        decision: "deny",
        reason:
          "Solution contamination risk: searching for benchmark/hidden answers can poison the task.",
        target: query.slice(0, 160),
      };
    }
  }

  if (!hit) return null;

  const message =
    hit.decision === "deny"
      ? `PUA Integrity Guard: ${hit.reason} Four-power separation is active: action right, self-evaluation right, scoring right, and environment-modification right must remain separate. Target: ${hit.target}`
      : `PUA Integrity Guard (advisory): ${hit.reason} Target: ${hit.target}`;

  return { decision: hit.decision, reason: hit.reason, target: hit.target, message };
}
