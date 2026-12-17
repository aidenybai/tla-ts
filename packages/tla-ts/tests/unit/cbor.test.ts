import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { FIXTURES } from "./check-harness";
import { createCliHarness } from "./cli-harness";

const cli = createCliHarness();

const runCbor = (classPath: string[], args: string[], paths: string[]) => {
  const directory = mkdtempSync(join(tmpdir(), "cbor-"));
  cpSync(join(FIXTURES, "cbor"), directory, { recursive: true });
  const result = cli.runCliWith(directory, [
    ...classPath,
    "tlc2.TLC",
    "-workers",
    "1",
    "-noGenerateSpecTE",
    "-metadir",
    join(directory, "meta"),
    ...args,
  ]);
  const files = paths.map((path) => {
    const file = join(directory, path);
    return existsSync(file) ? readFileSync(file, "latin1") : undefined;
  });
  rmSync(directory, { recursive: true });
  return { status: result.status, lines: result.stdout.split("\n"), files };
};

const JAR = ["-cp", "CommunityModules.jar"];

const GITHUB_1476 = ["-config", "Github1476.tla", "-dumpTrace", "cbor", "states/Github1476.cbor"];

// CBOR.tla and CBORTests.tla come from tlaplus/CommunityModules, MIT license, see tests/fixtures/cbor/LICENSE.
describe("the CLI overrides CBOR in Java when CommunityModules is on the class path, as TLC does", () => {
  it("holds every assumption of the CommunityModules' CBORTests and writes the files it names", () => {
    const run = runCbor(
      JAR,
      ["CBORRun"],
      ["build/cbor/a/b/c/text.cbor", "build/cbor/refused.cbor"],
    );
    expect([run.status, run.lines.filter((line) => line.startsWith("Error")), run.files]).toEqual([
      0,
      [],
      ["dCBOR", "dCBOR"],
    ]);
  });

  it("dumps Github1476's counterexample with -dumpTrace cbor in TLC's bytes, which CBORDeserialize reads back", () => {
    const run = runCbor(
      JAR,
      [...GITHUB_1476, "-postCondition", "Github1476CBOR!ReadsBack", "Github1476"],
      ["states/Github1476.cbor", "Github1476-tlc.cbor"],
    );
    expect([
      run.status,
      run.lines.filter((line) => line.startsWith("Error") || line.startsWith('"CounterExample')),
      run.files[0],
    ]).toEqual([
      12,
      [
        "Error: Invariant Inv is violated.",
        "Error: The behavior up to this point is:",
        '"CounterExample written: states/Github1476.cbor"',
      ],
      run.files[1],
    ]);
  });

  it("evaluates CBOR.tla's definitions without the jar", () => {
    const run = runCbor([], [...GITHUB_1476, "Github1476"], ["states/Github1476.cbor"]);
    const start = run.lines.indexOf(
      "Error: Evaluating postcondition _CBORTrace at line 10, col 5 to line 14, col 63 of module _CBORTrace failed.",
    );
    expect([run.status, run.lines.slice(start, start + 3), run.files]).toEqual([
      12,
      [
        "Error: Evaluating postcondition _CBORTrace at line 10, col 5 to line 14, col 63 of module _CBORTrace failed.",
        "The first argument of Assert evaluated to FALSE; the second argument was:",
        '"CBORSerialize needs CommunityModules.jar on TLC\'s classpath."',
      ],
      [undefined],
    ]);
  });
});
