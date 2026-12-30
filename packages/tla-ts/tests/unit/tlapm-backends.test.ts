import { once } from "node:events";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it, onTestFinished } from "vite-plus/test";
import { DIST_CLI, runTlapmIn } from "./cli-harness";

const DIST_INDEX = join(DIST_CLI, "../index.js");

const writeModule = (theorem: string) => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-tlapm-backends-"));
  onTestFinished(() => rmSync(directory, { recursive: true }));
  writeFileSync(join(directory, "M.tla"), `---- MODULE M ----\nEXTENDS TLAPS\n${theorem}\n====\n`);
  return directory;
};

const getFields = (output: string, name: string) =>
  [...output.matchAll(new RegExp(`^@!!${name}:(.*)$`, "gm"))].map((match) => match[1]);

it("reports a missing prover as tlapm does, and tries it again on the next run", () => {
  const directory = writeModule("THEOREM TRUE BY Zenon");
  const environment = { PATH: directory };
  const args = ["--toolbox", "0", "0", "M.tla"];
  for (const result of [
    runTlapmIn(directory, args, environment),
    runTlapmIn(directory, args, environment),
  ]) {
    expect(getFields(result.stderr, "status")).toEqual([
      "to be proved",
      "to be proved",
      "failed",
      "trivial",
    ]);
    expect(getFields(result.stderr, "prover")).toEqual(["zenon", "tlapm"]);
    expect(getFields(result.stderr, "reason")).toEqual([
      'Executable "zenon" not found in this PATH:',
    ]);
    expect(getFields(result.stderr, "already")).toEqual(["false", "false"]);
    expect(result.stderr).toContain("Zenon is not installed. It comes with TLAPS");
  }
  expect(getFields(runTlapmIn(directory, args).stderr, "status")).toContain("proved");
});

it("lists the installed provers under --config", () => {
  const directory = writeModule("");
  const result = runTlapmIn(directory, ["--config", "--threads", "3"]);
  expect(result.status).toBe(0);
  expect(result.stdout).toMatch(/^-+ tlapm configuration -+\nversion == "\w+"\nmax_threads == 3\n/);
  expect(result.stdout).toMatch(/^Z3 == ".*\/z3"$/m);
  expect(result.stdout).toMatch(/^LS4 == ".*\/ptl_to_trp \| .*\/ls4"$/m);
  expect(runTlapmIn(directory, ["--config"], { PATH: "" }).stdout).toContain(
    "Z3 is not installed. Get it from https://github.com/Z3Prover/z3/releases",
  );
});

it("runs the --solver command on the SMT input", () => {
  const directory = writeModule("THEOREM TRUE BY SMT");
  const result = runTlapmIn(directory, ["--solver", 'cp "$file" input.smt; echo unsat', "M.tla"]);
  expect(result.status).toBe(0);
  expect(readFileSync(join(directory, "input.smt"), "utf8")).toContain("(check-sat)");
});

it("tries a prover that couldn't start again on the next run", () => {
  const directory = writeModule("THEOREM TRUE BY Z3");
  const environment = { PATH: `${directory}:/usr/bin:/bin` };
  const args = ["--toolbox", "0", "0", "M.tla"];
  const solver = join(directory, "z3");
  writeFileSync(solver, "#!/missing/interpreter\n", { mode: 0o755 });
  expect(getFields(runTlapmIn(directory, args, environment).stderr, "status")).toContain("failed");
  writeFileSync(solver, "#!/bin/sh\necho unsat\n");
  expect(getFields(runTlapmIn(directory, args, environment).stderr, "status")).toContain("proved");
});

it.each([
  [["--method", "help"]],
  [["--method", "help", "--method", "bogus"]],
  [["--method", "help", "--method", "zenon", "-N", "M.tla"]],
])("lists the methods --method takes with %j", (args) => {
  const result = runTlapmIn(writeModule(""), args);
  expect(result.status).toBe(0);
  expect(result.stdout).toMatch(/^configured methods:\n\n {2}zenon {3}-- Zenon\n/);
});

it("moves a fingerprint file it can't read out of the way", () => {
  const directory = writeModule("THEOREM TRUE OBVIOUS");
  const path = ".tlacache/M.tlaps/fingerprints";
  runTlapmIn(directory, ["M.tla"]);
  const saved = readFileSync(join(directory, path));
  writeFileSync(join(directory, path), saved.subarray(0, 40));
  const result = runTlapmIn(directory, ["M.tla"]);
  expect(result.status).toBe(0);
  expect(result.stderr).toContain(
    `Cannot load fingerprints file: corrupted fingerprint file, so moved fingerprints file by appending \`.corrupted\` (${path} -> ${path}.corrupted)`,
  );
  expect(readFileSync(join(directory, path))).toHaveLength(saved.length);
});

const runUntilSolving = async (directory: string, args: string[]) => {
  const child = spawn(process.execPath, args, {
    cwd: directory,
    env: { ...process.env, TMPDIR: directory, PATH: `${directory}:/usr/bin:/bin` },
    stdio: "ignore",
  });
  const readPid = () => Number(readFileSync(join(directory, "pid"), "utf8"));
  await expect.poll(readPid, { timeout: 10_000 }).toBeGreaterThan(0);
  return { child, solver: readPid() };
};

const PROVING_SCRIPT = `import { prove } from ${JSON.stringify(pathToFileURL(DIST_INDEX).href)};
await prove({ cache: false, source: "---- MODULE M ----\\nTHEOREM TRUE => FALSE OBVIOUS\\n====", backends: ["z3"] });`;

it.each([
  ["tla tlapm", [DIST_CLI, "tlapm", "--method", "z3", "M.tla"]],
  ["a program that calls prove", ["--input-type=module", "--eval", PROVING_SCRIPT]],
])("stops the running prover and removes its files when %s is interrupted", async (_name, args) => {
  const directory = writeModule("THEOREM TRUE => FALSE OBVIOUS");
  writeFileSync(join(directory, "z3"), `#!/bin/sh\necho $$ > ${directory}/pid\nsleep 60\n`, {
    mode: 0o755,
  });
  const run = await runUntilSolving(directory, args);
  run.child.kill("SIGTERM");
  await once(run.child, "exit");
  expect(run.child.signalCode).toBe("SIGTERM");
  await expect
    .poll(
      () => spawnSync("ps", ["-o", "stat=", "-p", String(run.solver)], { encoding: "utf8" }).stdout,
    )
    .toMatch(/^(Z.*\n)?$/);
  expect(readdirSync(directory).filter((name) => name.startsWith("tla-ts-"))).toEqual([]);
});
