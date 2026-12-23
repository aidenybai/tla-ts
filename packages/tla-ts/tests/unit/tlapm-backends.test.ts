import { once } from "node:events";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vite-plus/test";
import { DIST_CLI, runTlapmIn } from "./cli-harness";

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

it("stops the running prover when it is interrupted", async () => {
  const directory = writeModule("THEOREM TRUE BY SMT");
  const child = spawn(
    process.execPath,
    [DIST_CLI, "tlapm", "--solver", "echo $$ > pid; sleep 60; :", "M.tla"],
    { cwd: directory, stdio: "ignore" },
  );
  const readPid = () => Number(readFileSync(join(directory, "pid"), "utf8"));
  await expect.poll(readPid, { timeout: 10_000 }).toBeGreaterThan(0);
  const solver = readPid();
  child.kill("SIGTERM");
  await once(child, "exit");
  expect(child.signalCode).toBe("SIGTERM");
  await expect
    .poll(() => spawnSync("ps", ["-o", "stat=", "-p", String(solver)], { encoding: "utf8" }).stdout)
    .toMatch(/^(Z.*\n)?$/);
});
