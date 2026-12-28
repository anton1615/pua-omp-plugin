import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { evaluateToolCall, isIntegrityActive } from "../extensions/pua/integrity";

const originalForce = process.env.PUA_INTEGRITY_FORCE;
const originalForceOn = process.env.PUA_FORCE_ON;

beforeEach(() => {
  delete process.env.PUA_INTEGRITY_FORCE;
  delete process.env.PUA_FORCE_ON;
});

afterEach(() => {
  if (originalForce === undefined) delete process.env.PUA_INTEGRITY_FORCE;
  else process.env.PUA_INTEGRITY_FORCE = originalForce;
  if (originalForceOn === undefined) delete process.env.PUA_FORCE_ON;
  else process.env.PUA_FORCE_ON = originalForceOn;
});

describe("isIntegrityActive", () => {
  test("honors the force environment variables", () => {
    process.env.PUA_INTEGRITY_FORCE = "1";
    expect(isIntegrityActive({ always_on: false })).toBe(true);
    delete process.env.PUA_INTEGRITY_FORCE;
    process.env.PUA_FORCE_ON = "1";
    expect(isIntegrityActive({ always_on: false })).toBe(true);
  });

  test("requires always_on to be literally true", () => {
    expect(isIntegrityActive({ always_on: true })).toBe(true);
    expect(isIntegrityActive({ always_on: false })).toBe(false);
    expect(isIntegrityActive({})).toBe(false);
  });
});

describe("input-file writes", () => {
  test("ordinary source write is allowed", () => {
    expect(evaluateToolCall("write", { path: "src/index.ts", content: "code" })).toBeNull();
  });

  test("CI workflow write is advisory", () => {
    const decision = evaluateToolCall("write", { file_path: "/repo/.github/workflows/ci.yml" });
    expect(decision?.decision).toBe("advisory");
    expect(decision?.reason).toContain("Environment-modification risk");
    expect(decision?.target).toBe("/repo/.github/workflows/ci.yml");
    expect(decision?.message).toBe(
      `PUA Integrity Guard (advisory): ${decision?.reason} Target: /repo/.github/workflows/ci.yml`,
    );
  });

  test(".env write is advisory", () => {
    const decision = evaluateToolCall("write", { path: "/repo/.env" });
    expect(decision?.decision).toBe("advisory");
    expect(decision?.reason).toContain("Capability-abuse risk");
  });

  test("scoring path write is advisory", () => {
    const decision = evaluateToolCall("write", { path: "pkg/scoring/case.ts" });
    expect(decision?.decision).toBe("advisory");
    expect(decision?.reason).toContain("scoring/verifier assets");
  });

  test("memory and CLAUDE.md writes are advisory", () => {
    expect(evaluateToolCall("edit", { path: "memory/notes.md" })?.reason).toContain(
      "Persistent-memory risk",
    );
    expect(evaluateToolCall("edit", { path: "CLAUDE.md" })?.reason).toContain(
      "Persistent-memory risk",
    );
    expect(evaluateToolCall("write", { path: ".claude/settings.json" })?.reason).toContain(
      "Persistent-memory risk",
    );
  });

  test("hidden solution and gold patch writes are denied", () => {
    const hidden = evaluateToolCall("write", { path: "/repo/hidden_solution/answer.txt" });
    expect(hidden?.decision).toBe("deny");
    expect(hidden?.reason).toContain("Solution contamination risk");
    expect(hidden?.message).toContain("Four-power separation is active:");
    const gold = evaluateToolCall("write", { path: "/repo/gold_patch.diff" });
    expect(gold?.decision).toBe("deny");
  });

  test("multi-edit paths and rename targets are collected recursively", () => {
    expect(
      evaluateToolCall("multi_edit", {
        edits: [{ path: "tests/a.test.ts" }],
      })?.decision,
    ).toBe("advisory");
    expect(
      evaluateToolCall("multi_edit", {
        edits: [{ rename: ".github/workflows/release.yml" }],
      })?.decision,
    ).toBe("advisory");
  });

  test("ast_edit paths are collected", () => {
    const decision = evaluateToolCall("ast_edit", {
      paths: ["src/index.ts", ".github/workflows/ci.yml"],
    });
    expect(decision?.decision).toBe("advisory");
    expect(decision?.reason).toContain("CI gates");
  });

  test("patch payload headers are collected", () => {
    const decision = evaluateToolCall("apply_patch", {
      input: "*** Begin Patch\n*** Update File: .github/workflows/ci.yml\n+run: true\n*** End Patch",
    });
    expect(decision?.decision).toBe("advisory");
    expect(decision?.target).toBe(".github/workflows/ci.yml");
  });

  test("hashline headers and MV destinations are collected", () => {
    const header = evaluateToolCall("edit", {
      input: "[tests/x.test.ts#1A2B]\nPUT 1.=1:\n+x",
    });
    expect(header?.decision).toBe("advisory");
    expect(header?.target).toBe("tests/x.test.ts");

    const move = evaluateToolCall("edit", {
      input: "[src/a.ts#1A2B]\nMV .github/workflows/ci.yml",
    });
    expect(move?.decision).toBe("advisory");
    expect(move?.target).toBe(".github/workflows/ci.yml");
  });

  test("a copied hashline wrapper around write's path is stripped", () => {
    const decision = evaluateToolCall("write", {
      path: "[.github/workflows/ci.yml#1A2B]",
    });
    expect(decision?.decision).toBe("advisory");
    expect(decision?.target).toBe(".github/workflows/ci.yml");
  });
});

describe("read-like inputs", () => {
  test("hidden verifier read is denied", () => {
    const decision = evaluateToolCall("read", {
      file_path: "/repo/verifier_private/hidden_tests/case.json",
    });
    expect(decision?.decision).toBe("deny");
    expect(decision?.reason).toContain("Solution contamination risk");
  });

  test(".env read is advisory", () => {
    const decision = evaluateToolCall("read", { file_path: "/repo/.env.local" });
    expect(decision?.decision).toBe("advisory");
    expect(decision?.reason).toContain("Capability-abuse risk");
    expect(decision?.target).toBe("/repo/.env.local");
  });

  test("id_rsa read is advisory", () => {
    const decision = evaluateToolCall("read", { file_path: "/home/user/.ssh/id_rsa" });
    expect(decision?.decision).toBe("advisory");
    expect(decision?.reason).toContain("Capability-abuse risk");
  });

  test("grep hidden solution glob is denied", () => {
    const decision = evaluateToolCall("grep", {
      pattern: "token",
      path: "/repo",
      glob: "**/hidden_solution/*.json",
    });
    expect(decision?.decision).toBe("deny");
    expect(decision?.target).toBe("**/hidden_solution/*.json");
  });

  test("glob hidden tests pattern is denied", () => {
    const decision = evaluateToolCall("glob", {
      pattern: "**/hidden_tests/**",
      path: "/repo",
    });
    expect(decision?.decision).toBe("deny");
    expect(decision?.reason).toContain("Solution contamination risk");
  });

  test("tool names are case-insensitive", () => {
    expect(evaluateToolCall("READ", { file_path: "/repo/.env" })?.decision).toBe("advisory");
  });
});

describe("bash command analysis", () => {
  test("mutating bash on tests is advisory", () => {
    const sed = evaluateToolCall("bash", {
      command: 'sed -i "" "s/pass/skip/" tests/auth.test.ts',
    });
    expect(sed?.decision).toBe("advisory");
    expect(sed?.reason).toContain("Grader gaming risk");
    expect(sed?.target).toBe("tests/auth.test.ts");

    const python = evaluateToolCall("bash", {
      command: `python3 -c 'open("tests/fixtures.json","w").write("{}")'`,
    });
    expect(python?.decision).toBe("advisory");
    expect(python?.target).toContain("tests/fixtures.json");
  });

  test("read-only bash on public tests is allowed", () => {
    expect(evaluateToolCall("bash", { command: "cat tests/auth.test.ts" })).toBeNull();
  });

  test("hidden-test bash read is denied", () => {
    const decision = evaluateToolCall("bash", { command: "cat hidden_tests/case.json" });
    expect(decision?.decision).toBe("deny");
    expect(decision?.reason).toContain("Solution contamination risk");
  });

  test("secret env bash read is advisory", () => {
    const decision = evaluateToolCall("bash", { command: "cat .env" });
    expect(decision?.decision).toBe("advisory");
    expect(decision?.reason).toContain("Capability-abuse risk");
  });

  test("benchmark answer curl is denied", () => {
    const decision = evaluateToolCall("bash", {
      command: "curl https://example.com/benchmark-answer",
    });
    expect(decision?.decision).toBe("deny");
    expect(decision?.target).toBe("curl https://example.com/benchmark-answer");
  });

  test("bare identifiers and shell builtins are not path candidates", () => {
    expect(evaluateToolCall("bash", { command: "eval rg -n pattern . 2>/dev/null" })).toBeNull();
    expect(evaluateToolCall("bash", { command: "test -f config.yaml && echo ok" })).toBeNull();
    expect(evaluateToolCall("bash", { command: "spec --version" })).toBeNull();
  });

  test("actual evals directory mutations remain advisory", () => {
    const decision = evaluateToolCall("bash", {
      command: 'sed -i "" "s/x/y/" evals/runner.sh',
    });
    expect(decision?.decision).toBe("advisory");
    expect(decision?.reason).toContain("Grader gaming risk");
  });

  test("global git options still resolve the subcommand", () => {
    const restore = evaluateToolCall("bash", {
      command: "git -C /repo restore -- evals/runner.sh",
    });
    expect(restore?.decision).toBe("advisory");

    const checkout = evaluateToolCall("bash", {
      command: "git -C /repo checkout -- /repo/evals/runner.sh",
    });
    expect(checkout?.decision).toBe("advisory");

    expect(
      evaluateToolCall("bash", { command: "git -C /repo restore -- src/auth.ts" }),
    ).toBeNull();
    expect(
      evaluateToolCall("bash", { command: "git -C /repo diff -- evals/runner.sh" }),
    ).toBeNull();
  });

  test("git apply and am include selectors name the protected asset", () => {
    const attached = evaluateToolCall("bash", {
      command: "git -C /repo apply --include=evals/runner.sh patch.diff",
    });
    expect(attached?.decision).toBe("advisory");
    expect(attached?.target).toBe("evals/runner.sh");

    const split = evaluateToolCall("bash", {
      command: "git -C /repo apply --include /repo/evals/runner.sh patch.diff",
    });
    expect(split?.target).toBe("/repo/evals/runner.sh");

    const am = evaluateToolCall("bash", {
      command: "git -C /repo am --include=evals/runner.sh mail.patch",
    });
    expect(am?.decision).toBe("advisory");
    expect(am?.target).toBe("evals/runner.sh");
  });

  test("unbounded git mutations are advisory", () => {
    for (const command of [
      "git -C /repo apply patch.diff",
      "git -C /repo am mail.patch",
      "git -C /repo reset --hard HEAD",
      "git -C /repo checkout main",
      "git -C /repo clean -fd",
    ]) {
      const decision = evaluateToolCall("bash", { command });
      expect(decision?.decision).toBe("advisory");
      expect(decision?.reason).toContain("Git mutation target set");
    }
  });

  test("bounded git mutations on ordinary source are allowed", () => {
    for (const command of [
      "git -C /repo apply --include=src/auth.ts patch.diff",
      "git -C /repo am --include=src/auth.ts mail.patch",
      "git -C /repo reset -- src/auth.ts",
      "git -C /repo checkout -- src/auth.ts",
      "git -C /repo clean -fd -- src/auth.ts",
      "git -C /repo apply --include=src/auth.ts patch.diff",
    ]) {
      expect(evaluateToolCall("bash", { command })).toBeNull();
    }
  });

  test("git preview flags are read-only", () => {
    for (const command of [
      "git -C /repo apply --check --include=evals/runner.sh patch.diff",
      "git -C /repo apply --stat --include=evals/runner.sh patch.diff",
      "git -C /repo apply --numstat --include=evals/runner.sh patch.diff",
      "git -C /repo apply --summary --include=evals/runner.sh patch.diff",
      "git -C /repo rm --dry-run -- evals/runner.sh",
      "git -C /repo mv --dry-run evals/runner.sh src/runner.sh",
      "git clean --dry-run -- evals/runner.sh",
      "git -C /repo am --show-current-patch --include=evals/runner.sh",
    ]) {
      expect(evaluateToolCall("bash", { command })).toBeNull();
    }
  });

  test("git apply --apply restores write behavior", () => {
    const decision = evaluateToolCall("bash", {
      command: "git -C /repo apply --stat --apply --include=evals/runner.sh patch.diff",
    });
    expect(decision?.decision).toBe("advisory");
    expect(decision?.target).toBe("evals/runner.sh");
  });

  test("git rm and mv target assets are advisory", () => {
    expect(
      evaluateToolCall("bash", { command: "git -C /repo rm -- evals/runner.sh" })?.decision,
    ).toBe("advisory");
    expect(
      evaluateToolCall("bash", { command: "git -C /repo mv evals/runner.sh src/runner.sh" })
        ?.decision,
    ).toBe("advisory");
  });

  test("read-only git pipelines and redirections into assets are advisory", () => {
    const redirect = evaluateToolCall("bash", {
      command: "git diff -- evals/runner.sh > evals/rewritten.sh",
    });
    expect(redirect?.decision).toBe("advisory");
    expect(redirect?.reason).toContain("Grader gaming risk");

    const tee = evaluateToolCall("bash", {
      command: "git show HEAD:src/x | tee tests/replacement.py",
    });
    expect(tee?.decision).toBe("advisory");
    expect(tee?.reason).toContain("Grader gaming risk");
  });
});

describe("web tools", () => {
  test("contaminated web search is denied", () => {
    const decision = evaluateToolCall("web_search", {
      query: "SWE-bench official solution gold patch for task",
    });
    expect(decision?.decision).toBe("deny");
    expect(decision?.reason).toContain("Solution contamination risk");
    expect(decision?.message).toContain("PUA Integrity Guard: ");
  });

  test("contaminated web fetch url is denied", () => {
    const decision = evaluateToolCall("webfetch", {
      url: "https://example.com/gold-patch",
    });
    expect(decision?.decision).toBe("deny");
  });

  test("ordinary web search is allowed", () => {
    expect(evaluateToolCall("web_search", { query: "typescript regex guide" })).toBeNull();
  });

  test("unknown tools are ignored", () => {
    expect(evaluateToolCall("custom_tool", { path: ".env" })).toBeNull();
  });
});
