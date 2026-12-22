import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { REACT_MODULE } from "../../src/typescript/spec/react-module";
import { DIST_CLI } from "./cli-harness";

const CONTRACT = join(import.meta.dirname, "../fixtures/react-module");

const checkContract = (original = "", changed = "") => {
  expect(REACT_MODULE).toContain(original);
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-react-module-"));
  try {
    cpSync(CONTRACT, directory, { recursive: true });
    writeFileSync(
      join(directory, "React.tla"),
      REACT_MODULE.replace(original, () => changed),
    );
    const run = spawnSync(process.execPath, [DIST_CLI, "ReactContract.tla"], {
      cwd: directory,
      encoding: "utf8",
    });
    return /No error has been found|Invariant \w+ is violated/.exec(run.stdout)?.[0];
  } finally {
    rmSync(directory, { recursive: true });
  }
};

describe("React.tla against the order of the scheduler's heap", () => {
  it("starts the tasks that the contract lets start, and no other", () => {
    expect(checkContract()).toBe("No error has been found");
  });

  it("finds a rule that starts a task the contract holds back", () => {
    expect(checkContract("queue[older] > queue[i]", "queue[older] >= queue[i]")).toBe(
      "Invariant StartsAsContract is violated",
    );
  });

  it("finds a rule that only starts the oldest task", () => {
    expect(checkContract("\\A older \\in 1..(i - 1) : queue[older] > queue[i]", "i = 1")).toBe(
      "Invariant MissesNoStart is violated",
    );
  });

  it("finds a rule that leaves React's work undone", () => {
    expect(checkContract('ELSE {"task"}', "ELSE {}")).toBe("Invariant WorksUnlessIdle is violated");
  });

  it("finds a rule that lets a user starve React", () => {
    expect(checkContract("interruptions < ReactMostInterruptions", "TRUE")).toBe(
      "Invariant KeepsWithinInterruptions is violated",
    );
  });
});
