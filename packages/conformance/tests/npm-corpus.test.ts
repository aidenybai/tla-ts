import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { TlaConfigError } from "../../tla-ts/src/errors";
import { fileSystem } from "../../tla-ts/src/file-system";
import {
  checkNpmFile,
  fetchNpmRepository,
  getNpmCoverageNotes,
  getNpmFiles,
  getNpmRepositories,
  type NpmRepository,
} from "../scripts/npm-corpus";

describe("npm corpus manifest", () => {
  const directory = fileSystem.mkdtempSync(join(tmpdir(), "tla-ts-npm-manifest-"));
  afterAll(() => fileSystem.rmSync(directory, { recursive: true, force: true }));

  it("includes all 100 selected packages at pinned revisions", () => {
    const repositories = getNpmRepositories();
    const packages = repositories.flatMap((repository) => repository.packages);
    expect(packages).toHaveLength(100);
    expect(new Set(packages).size).toBe(100);
    expect(packages).toContain("lru-cache");
    expect(packages).toContain("immer");
    expect(packages).toContain("@reduxjs/toolkit");
    expect(repositories.every((repository) => /^[a-f0-9]{40}$/.test(repository.commit))).toBe(true);
  });

  it("checks shared monorepos once and retains each selected package", () => {
    expect(getNpmRepositories("flat-cache")).toEqual(getNpmRepositories("file-entry-cache"));
    expect(getNpmRepositories("flat-cache")[0].packages).toEqual([
      "flat-cache",
      "file-entry-cache",
    ]);
    expect(getNpmRepositories("http-proxy-agent")).toEqual(getNpmRepositories("https-proxy-agent"));
  });

  it("rejects an unknown package instead of running an empty suite", () => {
    expect(() => getNpmRepositories("not-in-the-corpus")).toThrow(TlaConfigError);
  });

  it("rejects duplicate packages", () => {
    const entry = {
      name: "immer",
      repository: "https://github.com/immerjs/immer.git",
      commit: "b80ac34777bbab332d0aa3ded8dc81dc246c1eb9",
    };
    const manifest = join(directory, "duplicates.json");
    fileSystem.writeFileSync(manifest, JSON.stringify([entry, entry]));
    expect(() => getNpmRepositories(undefined, manifest)).toThrow("Duplicate npm package: immer");
  });

  it.each(
    [
      [],
      [{ name: "immer", repository: "https://github.com/immerjs/immer.git", commit: "main" }],
      [
        {
          name: "../escape",
          repository: "https://github.com/immerjs/immer.git",
          commit: "0".repeat(40),
        },
      ],
      [{ name: "immer", repository: "https://github.com/../escape.git", commit: "0".repeat(40) }],
    ].map((entries) => ({ entries })),
  )("rejects invalid manifest entries %j", (fixture) => {
    const manifest = join(directory, "invalid.json");
    fileSystem.writeFileSync(manifest, JSON.stringify(fixture.entries));
    expect(() => getNpmRepositories(undefined, manifest)).toThrow(TlaConfigError);
  });
});

describe("npm repository files", () => {
  const root = fileSystem.mkdtempSync(join(tmpdir(), "tla-ts-npm-corpus-"));
  afterAll(() => fileSystem.rmSync(root, { recursive: true, force: true }));
  const source = join(root, "source");
  fileSystem.mkdirSync(source);
  execFileSync("git", ["init", "--quiet", source]);
  const files = [
    "src/index.ts",
    "test/index.test.js",
    "examples/component.tsx",
    "scripts/build.cjs",
    "fixture/module.mts",
    "fixture/module.cts",
    "fixture/module.mjs",
    "fixture/component.jsx",
    "fixture/a file.js",
    "index.d.ts",
    "index.d.mts",
    "index.d.cts",
    "package.json",
  ];
  for (const file of files) {
    fileSystem.mkdirSync(dirname(join(source, file)), { recursive: true });
    fileSystem.writeFileSync(join(source, file), file === "package.json" ? "{}" : "");
  }
  execFileSync("git", ["add", "."], { cwd: source });
  execFileSync(
    "git",
    [
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "commit",
      "--quiet",
      "-m",
      "test",
    ],
    { cwd: source },
  );
  const commit = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: source,
    encoding: "utf8",
  }).trim();
  const repository: NpmRepository = {
    packages: ["fixture"],
    repository: source,
    commit,
    directory: join(root, "checkout"),
  };

  it("fetches the pinned tree with tests, examples, scripts and every supported extension", async () => {
    await fetchNpmRepository(repository);
    fileSystem.writeFileSync(join(repository.directory, "untracked.js"), "");
    expect(await getNpmFiles(repository)).toEqual([
      "examples/component.tsx",
      "fixture/a file.js",
      "fixture/component.jsx",
      "fixture/module.cts",
      "fixture/module.mjs",
      "fixture/module.mts",
      "index.d.cts",
      "index.d.mts",
      "index.d.ts",
      "scripts/build.cjs",
      "src/index.ts",
      "test/index.test.js",
    ]);
    await fetchNpmRepository(repository);
    expect(await getNpmFiles(repository)).toHaveLength(12);
  });

  it.each(["index.d.ts", "index.d.mts", "index.d.cts"])(
    "accounts for %s without claiming its declarations conform",
    async (file) => {
      expect(await checkNpmFile(source, file)).toEqual({
        file,
        kind: "incomplete",
        exit: null,
        signal: null,
        stdout: "",
        stderr: "",
        note: "The npm corpus does not verify TypeScript declaration contracts.",
      });
    },
  );

  it("rejects a checkout at a different revision", async () => {
    await expect(
      getNpmFiles({ ...repository, directory: source, commit: "0".repeat(40) }),
    ).rejects.toThrow(TlaConfigError);
  });

  it("rejects changes to the pinned source", async () => {
    const changed = { ...repository, directory: join(root, "changed") };
    await fetchNpmRepository(changed);
    fileSystem.writeFileSync(
      join(changed.directory, "src/index.ts"),
      "export const getValue = () => 1;",
    );
    await expect(getNpmFiles(changed)).rejects.toThrow();
  });

  it("rejects missing checkouts", async () => {
    await expect(getNpmFiles({ ...repository, directory: join(root, "missing") })).rejects.toThrow(
      TlaConfigError,
    );
  });
});

describe("npm sampled domains", () => {
  const root = fileSystem.mkdtempSync(join(tmpdir(), "tla-ts-npm-sampled-"));
  afterAll(() => fileSystem.rmSync(root, { recursive: true, force: true }));

  it.each([
    ["number.mts", "number", "value"],
    ["tuple.mts", "[number, boolean]", "value[0]"],
    ["record.mts", "{ amount: number }", "value.amount"],
  ])("keeps a successful sample check incomplete for %s", async (file, type, expression) => {
    fileSystem.writeFileSync(
      join(root, file),
      `export const check = (value: ${type}) => {
  if (${expression} === 5) throw new Error("outside the sample");
  return 1;
};`,
    );
    const result = await checkNpmFile(root, file);
    expect(result.exit).toBe(0);
    expect(result.kind).toBe("incomplete");
    expect(result.note).toContain("tla-ts samples the domain of parameter value");
  });

  it("keeps a finite literal domain eligible for a pass", async () => {
    const file = "literals.mts";
    fileSystem.writeFileSync(join(root, file), "export const check = (value: 1 | 2) => value;");
    const result = await checkNpmFile(root, file);
    expect(result.exit).toBe(0);
    expect(result.kind).toBe("pass");
  });

  it.each([
    {
      file: "callback.mts",
      source: "export const check = (callback: (value: boolean) => boolean) => callback(false);",
      call: 'check(() => { throw new Error("outside the sample"); });',
      note: "tla-ts samples the domain of parameter callback",
    },
    {
      file: "constructed.mts",
      source: `export interface Valve { open: boolean; read(): boolean }
export const make = (open: boolean): Valve => ({ open, read: () => open });
export const check = (valve: Valve) => {
  if (valve.read() !== valve.open) throw new Error("outside the sample");
  return valve.open;
};`,
      call: "check({ open: false, read: () => true });",
      note: "tla-ts samples the domain of parameter valve",
    },
  ])("reports representative values with finite types in $file", async (fixture) => {
    fileSystem.writeFileSync(join(root, fixture.file), fixture.source);
    const native = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        `import { check } from "./${fixture.file}"; ${fixture.call}`,
      ],
      { cwd: root, encoding: "utf8" },
    );
    expect(native.status).toBe(1);
    expect(native.stderr).toContain("Error: outside the sample");
    const result = await checkNpmFile(root, fixture.file);
    expect(result.exit).toBe(0);
    expect(result.kind).toBe("incomplete");
    expect(result.note).toContain(fixture.note);
  });

  it("preserves a failure found within a sampled domain", async () => {
    const file = "failure.mts";
    fileSystem.writeFileSync(
      join(root, file),
      `export const check = (value: number) => {
  if (value === 0) throw new Error("inside the sample");
  return 1;
};`,
    );
    const result = await checkNpmFile(root, file);
    expect(result.exit).not.toBe(0);
    expect(result.kind).toBe("failure");
    expect(result.stdout).toContain("inside the sample");
  });

  it("reports sampling and the unverified browser harness for a WPT file", async () => {
    const file = "test/web-platform-tests/wpt/sample.mts";
    fileSystem.mkdirSync(dirname(join(root, file)), { recursive: true });
    fileSystem.writeFileSync(join(root, file), "export const check = (value: number) => value;");
    const result = await checkNpmFile(root, file);
    expect(result.exit).toBe(0);
    expect(result.kind).toBe("incomplete");
    expect(result.note).toContain("tla-ts samples the domain of parameter value");
    expect(result.note).toContain(
      "Standalone Node model result: pass. WPT browser harness and environment remain unverified.",
    );
  });

  it("keeps every sampled domain alongside the unchecked-export diagnostic", async () => {
    const file = "partially-checked.mts";
    fileSystem.writeFileSync(
      join(root, file),
      `export const measure = (count: number, key: string) => count + key.length;
export const skip = (value: symbol) => value;`,
    );
    const result = await checkNpmFile(root, file);
    expect(result.exit).toBe(0);
    expect(result.kind).toBe("incomplete");
    expect(result.note).toContain("tla-ts checks 1 of the 2 functions");
    expect(result.note).toContain("tla-ts samples the domain of parameter count");
    expect(result.note).toContain("tla-ts samples the domain of parameter key");
  });
});

describe("npm TypeScript syntax", () => {
  const root = fileSystem.mkdtempSync(join(tmpdir(), "tla-ts-npm-syntax-"));
  afterAll(() => fileSystem.rmSync(root, { recursive: true, force: true }));

  it.each([
    ["enum.ts", "enum State { Ready }", 1],
    ["enum.mts", "enum State { Ready }", 255],
    ["import-equals.ts", 'import fs = require("node:fs");', 255],
  ])("reports %s as unsupported by the strip-only checker", async (file, source, exit) => {
    fileSystem.writeFileSync(join(root, file), source);
    const result = await checkNpmFile(root, file);
    expect(result.kind).toBe("unsupported");
    expect(result.exit).toBe(exit);
    expect(result.note).toContain("not supported in strip-only mode");
  });

  it("preserves an uncaught program error with a strip-only message", async () => {
    const file = "throw.ts";
    fileSystem.writeFileSync(
      join(root, file),
      'throw new SyntaxError("TypeScript enum is not supported in strip-only mode");\n',
    );
    const result = await checkNpmFile(root, file);
    expect(result.kind).toBe("failure");
    expect(result.exit).toBe(1);
  });
});

describe("npm pinned coverage notes", () => {
  const root = fileSystem.mkdtempSync(join(tmpdir(), "tla-ts-npm-coverage-"));
  afterAll(() => fileSystem.rmSync(root, { recursive: true, force: true }));

  it("keeps an initialization-only success incomplete for the pinned file", async () => {
    const repository = getNpmRepositories("fast-deep-equal")[0];
    const getNotes = getNpmCoverageNotes();
    const file = "spec/tests.js";
    const note = getNotes(repository).get(file);
    expect(note?.kind).toBe("incomplete");
    expect(getNotes({ ...repository, commit: "0".repeat(40) }).has(file)).toBe(false);
    expect(getNotes({ ...repository, packages: ["another-package"] }).has(file)).toBe(false);
    fileSystem.mkdirSync(join(root, "spec"));
    fileSystem.writeFileSync(join(root, file), "module.exports = [1, 2, 3];\n");
    const result = await checkNpmFile(root, file, note);
    expect(result.kind).toBe("incomplete");
    expect(result.exit).toBe(0);
    expect(result.note).toContain("Standalone Node model result: pass.");
    expect(result.source).toBe(note?.source);
    fileSystem.writeFileSync(join(root, file), 'throw new Error("broken fixtures");\n');
    const failure = await checkNpmFile(root, file, note);
    expect(failure.kind).toBe("failure");
    expect(failure.stderr).toContain("Error: broken fixtures");
  });

  it("records a documented intractable file without running the checker", async () => {
    const repository = getNpmRepositories("minimatch")[0];
    const file = "benchmark/files.js";
    const note = getNpmCoverageNotes()(repository).get(file);
    const result = await checkNpmFile(join(root, "absent-directory"), file, note);
    expect(result).toEqual({
      file,
      kind: "intractable",
      exit: null,
      signal: null,
      stdout: "",
      stderr: "",
      note: note?.note,
      source: note?.source,
    });
  });
});

describe("npm WPT browser coverage", () => {
  const root = fileSystem.mkdtempSync(join(tmpdir(), "tla-ts-npm-wpt-"));
  afterAll(() => fileSystem.rmSync(root, { recursive: true, force: true }));

  it.each([
    { name: "empty", source: "" },
    { name: "passing", source: 'if (1 + 1 !== 2) throw new Error("arithmetic");\n' },
  ])("does not claim browser conformance for an $name standalone WPT script", async (fixture) => {
    const file = `test/web-platform-tests/wpt/${fixture.name}.js`;
    fileSystem.mkdirSync(dirname(join(root, file)), { recursive: true });
    fileSystem.writeFileSync(join(root, file), fixture.source);
    const result = await checkNpmFile(root, file);
    expect(result.kind).toBe("incomplete");
    expect(result.exit).toBe(0);
    expect(result.signal).toBeNull();
    expect(result.stdout).toContain("No error has been found.");
    expect(result.stderr).toBe("");
    expect(result.note).toBe(
      "Standalone Node model result: pass. WPT browser harness and environment remain unverified.",
    );
  });

  it("preserves a WPT script's failing Node result and diagnostic", async () => {
    const file = "test/web-platform-tests/wpt/throwing.js";
    fileSystem.mkdirSync(dirname(join(root, file)), { recursive: true });
    fileSystem.writeFileSync(join(root, file), 'throw new Error("WPT fixture failure");\n');
    const result = await checkNpmFile(root, file);
    expect(result.kind).toBe("failure");
    expect(result.exit).toBe(1);
    expect(result.signal).toBeNull();
    expect(result.stderr).toContain("Error: WPT fixture failure");
    expect(result.note).toContain("Error: WPT fixture failure");
    expect(result.note).toContain(
      "Standalone Node model result: failure. WPT browser harness and environment remain unverified.",
    );
  });

  it("retains unsupported browser APIs as unsupported", async () => {
    const file = "test/web-platform-tests/wpt/browser.js";
    fileSystem.mkdirSync(dirname(join(root, file)), { recursive: true });
    fileSystem.writeFileSync(join(root, file), "document.createElement('div');\n");
    const result = await checkNpmFile(root, file);
    expect(result.kind).toBe("unsupported");
    expect(result.exit).not.toBe(0);
    expect(result.note).toContain("tla-ts can't");
    expect(result.note).toContain(
      "Standalone Node model result: unsupported. WPT browser harness and environment remain unverified.",
    );
  });

  it("retains declaration preflight coverage within WPT", async () => {
    const result = await checkNpmFile(root, "test/web-platform-tests/wpt/types.d.ts");
    expect(result.kind).toBe("incomplete");
    expect(result.exit).toBeNull();
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe("");
    expect(result.note).toBe(
      "The npm corpus does not verify TypeScript declaration contracts. WPT browser harness and environment remain unverified.",
    );
  });

  it.each(["standalone.js", "test/web-platform-tests/wpt-other/standalone.js"])(
    "keeps a standalone pass outside WPT at %s",
    async (file) => {
      fileSystem.mkdirSync(dirname(join(root, file)), { recursive: true });
      fileSystem.writeFileSync(join(root, file), "");
      const result = await checkNpmFile(root, file);
      expect(result.kind).toBe("pass");
      expect(result.exit).toBe(0);
      expect(result.note).toBeUndefined();
    },
  );
});

describe("npm repository submodules", () => {
  const root = fileSystem.mkdtempSync(join(tmpdir(), "tla-ts-npm-submodules-"));
  afterAll(() => fileSystem.rmSync(root, { recursive: true, force: true }));
  const sources = [join(root, "leaf"), join(root, "nested"), join(root, "source")];
  for (let index = 0; index < sources.length; index++) {
    const directory = sources[index];
    execFileSync("git", ["init", "--quiet", directory]);
    fileSystem.writeFileSync(join(directory, "index.ts"), "export const getValue = () => 1;");
    execFileSync("git", ["add", "index.ts"], { cwd: directory });
    if (index > 0)
      execFileSync(
        "git",
        [
          "-c",
          "protocol.file.allow=always",
          "submodule",
          "add",
          "--quiet",
          sources[index - 1],
          "test fixtures",
        ],
        { cwd: directory },
      );
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.com",
        "commit",
        "--quiet",
        "-m",
        "test",
      ],
      { cwd: directory },
    );
  }
  const source = sources[2];
  const commit = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: source,
    encoding: "utf8",
  }).trim();
  const createCheckout = (name: string) => {
    const directory = join(root, name);
    execFileSync("git", [
      "-c",
      "protocol.file.allow=always",
      "clone",
      "--quiet",
      "--recurse-submodules",
      source,
      directory,
    ]);
    return { packages: ["fixture"], repository: source, commit, directory };
  };

  it("includes tracked files in nested submodules", async () => {
    expect(await getNpmFiles(createCheckout("complete"))).toEqual([
      "index.ts",
      "test fixtures/index.ts",
      "test fixtures/test fixtures/index.ts",
    ]);
  });

  it("rejects an uninitialized nested submodule", async () => {
    const repository = createCheckout("missing");
    execFileSync("git", ["submodule", "deinit", "--quiet", "test fixtures"], {
      cwd: join(repository.directory, "test fixtures"),
    });
    await expect(getNpmFiles(repository)).rejects.toThrow(TlaConfigError);
  });

  it("initializes submodules even when the root already has the pinned revision", async () => {
    const repository = createCheckout("initialize");
    execFileSync("git", ["submodule", "deinit", "--quiet", "test fixtures"], {
      cwd: repository.directory,
    });
    await fetchNpmRepository(repository);
    expect(await getNpmFiles(repository)).toHaveLength(3);
  });

  it("rejects changes inside a nested submodule", async () => {
    const repository = createCheckout("modified");
    execFileSync("git", ["config", "submodule.test fixtures.ignore", "all"], {
      cwd: repository.directory,
    });
    fileSystem.writeFileSync(
      join(repository.directory, "test fixtures/test fixtures/index.ts"),
      "export const getValue = () => 2;",
    );
    await expect(getNpmFiles(repository)).rejects.toThrow();
  });

  it("rejects a submodule at the wrong revision", async () => {
    const repository = createCheckout("wrong-revision");
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.com",
        "commit",
        "--allow-empty",
        "--quiet",
        "-m",
        "different revision",
      ],
      { cwd: join(repository.directory, "test fixtures") },
    );
    await expect(getNpmFiles(repository)).rejects.toThrow(TlaConfigError);
  });
});
