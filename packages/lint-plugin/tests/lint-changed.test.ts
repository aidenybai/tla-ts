import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";

const lintChange = (before: string, after: string, changeset?: string) => {
  const fileSystem = process.getBuiltinModule("node:fs");
  const directory = fileSystem.mkdtempSync(join(tmpdir(), "lint-changed-"));
  const runGit = (...args: string[]) => execFileSync("git", args, { cwd: directory });
  try {
    runGit("init", "--quiet");
    runGit("config", "user.name", "Test");
    runGit("config", "user.email", "test@example.org");
    runGit("config", "diff.interHunkContext", "8");
    fileSystem.writeFileSync(join(directory, "package.json"), '{"name":"lint-changed"}');
    const path = join(directory, "example file.ts");
    fileSystem.writeFileSync(path, before);
    runGit("add", ".");
    runGit("commit", "--quiet", "--no-gpg-sign", "-m", "test: add a module");
    runGit("update-ref", "refs/remotes/origin/main", "HEAD");
    fileSystem.writeFileSync(path, after);
    if (changeset !== undefined) {
      fileSystem.mkdirSync(join(directory, "packages/tla-ts"), { recursive: true });
      fileSystem.writeFileSync(join(directory, "packages/tla-ts/package.json"), '{"name":"tla"}');
      fileSystem.mkdirSync(join(directory, ".changeset"));
      fileSystem.writeFileSync(join(directory, ".changeset/fix.md"), changeset);
      runGit("add", ".");
    }
    return spawnSync("bun", [join(import.meta.dirname, "../scripts/lint-changed.ts")], {
      cwd: directory,
      encoding: "utf8",
    });
  } finally {
    fileSystem.rmSync(directory, { recursive: true, force: true });
  }
};

it("reports only added lines when a template looks like a Git file header", () => {
  const result = lintChange(
    'export const header = "";\nconst previous = 1;\n',
    "export const header = `\n++ b/other.ts\n`;\nconst previous = 1;\nconst current = 2;\n",
  );
  expect(result.stdout, result.stderr).toContain("example file.ts:5 eslint(no-unused-vars)");
  expect(result.stdout).not.toContain("example file.ts:4 ");
  expect(result.status).toBe(1);
});

it("doesn't report a line that only moved to another indentation", () => {
  const result = lintChange(
    "const previous = 1;\n",
    "{\n  const previous = 1;\n}\nconst current = 2;\n",
  );
  expect(result.stdout, result.stderr).toContain("example file.ts:4 eslint(no-unused-vars)");
  expect(result.stdout).not.toContain("example file.ts:2 ");
});

it("reports a changeset that names a package outside the workspace", () => {
  const result = lintChange("", "", '---\n"tla": patch\n"tla-ts": patch\n---\n\nFixes: a step.\n');
  expect(result.stdout, result.stderr).toBe(
    ".changeset/fix.md names tla-ts, which isn't a package of this workspace\n",
  );
  expect(result.status).toBe(1);
});

it("accepts a changeset that names a package of the workspace", () => {
  const result = lintChange("", "", '---\n"tla": patch\n---\n\nFixes a step.\n');
  expect(result.stdout, result.stderr).toBe("");
  expect(result.status).toBe(0);
});
