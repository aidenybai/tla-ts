import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { readMarshaled } from "../../src/prover/tlapm/ocaml-marshal";
import { FIXTURES } from "./check-harness";
import { runTlapmIn } from "./cli-harness";

const copies: string[] = [];

afterAll(() => {
  for (const copy of copies) rmSync(copy, { recursive: true, force: true });
});

const copyFixtures = (directory: string) => {
  const copy = mkdtempSync(join(tmpdir(), "tla-ts-tlapm-"));
  copies.push(copy);
  cpSync(join(FIXTURES, directory), copy, { recursive: true });
  return copy;
};

const runTlapm = (directory: string, args: string[]) => runTlapmIn(copyFixtures(directory), args);

describe("tlapm -N prints obligations as tlapm does", () => {
  const readExpected = (name: string) => readFileSync(join(FIXTURES, "obligations", name), "utf8");

  it("prints each obligation with its text", () => {
    const result = runTlapm("obligations", [
      "-N",
      "--toolbox",
      "0",
      "0",
      "--printallobs",
      "Proofs.tla",
    ]);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe(readExpected("Proofs.toolbox"));
  });

  it("numbers omitted proofs but doesn't print them", () => {
    const result = runTlapm("obligations", ["-N", "--toolbox", "0", "0", "Omit.tla"]);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe(readExpected("Omit.toolbox"));
  });

  it("generates only the proofs within the lines", () => {
    const result = runTlapm("obligations", ["-N", "--toolbox", "6", "7", "Omit.tla"]);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe(readExpected("Omit-6-7.toolbox"));
  });

  it("warns when a module's name differs from its file's", () => {
    const result = runTlapm("obligations", [
      "-N",
      "--toolbox",
      "0",
      "0",
      "--printallobs",
      "Renamed.tla",
    ]);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe(readExpected("Renamed.toolbox"));
  });

  it("reports the warnings tlapm reports", () => {
    const result = runTlapm("obligations", [
      "-N",
      "--toolbox",
      "0",
      "0",
      "--printallobs",
      "Warnings.tla",
    ]);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe(readExpected("Warnings.toolbox"));
  });

  it("reports incomplete proofs under --strict", () => {
    const result = runTlapm("obligations", ["-N", "--strict", "Incomplete.tla"]);
    expect(result.status).toBe(11);
    expect(result.stderr).toBe(readExpected("Incomplete.strict"));
  });

  it("reports a target without obligations under --strict", () => {
    const result = runTlapm("obligations", ["-N", "--strict", "--line", "2", "Proofs.tla"]);
    expect(result.status).toBe(12);
    expect(result.stderr).toBe(readExpected("Proofs-2.strict"));
  });

  it("prints the notes tlapm prints outside toolbox mode", () => {
    const result = runTlapm("obligations", ["-N", "Notes.tla"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(readExpected("Notes.stdout"));
    expect(result.stderr).toBe(readExpected("Notes.stderr"));
  });

  it("prints tlapm's header in toolbox mode", () => {
    const result = runTlapm("obligations", ["-N", "--line", "3", "Omit.tla"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(
      /^\n\\\* TLAPM version b91fb6c\n\\\* launched at \d{4}-\d\d-\d\d \d\d:\d\d:\d\d with command line:\n\\\* tla tlapm -N --line 3 Omit\.tla\n\n$/,
    );
  });

  it("prints nothing outside toolbox mode", () => {
    const result = runTlapm("obligations", ["-N", "Proofs.tla"]);
    expect(result.status).toBe(0);
    expect(result.stdout + result.stderr).toBe("");
  });

  it("summarizes the missing and omitted proofs of each theorem", () => {
    const result = runTlapm("obligations", ["--summary", "Incomplete.tla"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(readExpected("Incomplete.summary"));
    expect(result.stderr).toBe("");
  });

  it.each([
    "Declaration",
    "Hide",
    "Label",
    "NotFound",
    "Recursive",
    "Tab",
    "Unexpected",
    "UnknownModule",
  ])("prints the error tlapm prints for %s", (name) => {
    const result = runTlapm("obligation-errors", ["-N", `${name}.tla`]);
    expect(result.status).toBe(3);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe(
      readFileSync(join(FIXTURES, "obligation-errors", `${name}.stderr`), "utf8"),
    );
  });

  it.each<[string, string, string[]]>([
    ["current directory", ".", ["-I", "sub"]],
    ["current directory alone", ".", []],
    ["only include", "inc", ["-I", "inc"]],
    ["first include", "inc", ["-I", "inc", "-I", "sub"]],
  ])("uses the definition from the %s before the input directory", (_place, selected, args) => {
    const directory = copyFixtures("obligations");
    mkdirSync(join(directory, "sub"));
    mkdirSync(join(directory, "inc"));
    writeFileSync(
      join(directory, "sub/Test.tla"),
      "---- MODULE Test ----\nEXTENDS Dep\nTHEOREM Flag BY DEF Flag\n====\n",
    );
    writeFileSync(join(directory, "sub/Dep.tla"), "---- MODULE Dep ----\nFlag == TRUE\n====\n");
    writeFileSync(
      join(directory, selected, "Dep.tla"),
      "---- MODULE Dep ----\nFlag == FALSE\n====\n",
    );
    const result = runTlapmIn(directory, [
      "-N",
      "--toolbox",
      "0",
      "0",
      "--printallobs",
      ...args,
      "sub/Test.tla",
    ]);
    expect(result.status).toBe(0);
    expect(result.stderr).toContain("@!!obl:ASSUME Flag == FALSE\nPROVE  Flag\n");
  });

  it("reports a parse error in the last argument before looking up a missing earlier file", () => {
    const directory = copyFixtures("obligations");
    const file = join(directory, "Bad.tla");
    writeFileSync(file, "---- MODULE Bad ----\nX == [r EXCEPT ! = TRUE]\n====\n");
    const result = runTlapmIn(directory, ["-N", "Missing", file]);
    expect(result.status).toBe(3);
    expect(result.stderr).toContain(`File "${file}", line 2, character 5\nUnexpected operator =`);
  });

  it("reads both inputs when two directories contain the same module", () => {
    const directory = copyFixtures("obligations");
    mkdirSync(join(directory, "sub"));
    writeFileSync(
      join(directory, "sub/Main.tla"),
      "---- MODULE Main ----\nTHEOREM Unbound OBVIOUS\n====\n",
    );
    writeFileSync(
      join(directory, "Main.tla"),
      "---- MODULE Main ----\nTHEOREM TRUE OBVIOUS\n====\n",
    );
    for (const inputs of [
      ["./sub/Main", "Main"],
      ["Main", "./sub/Main"],
    ]) {
      const result = runTlapmIn(directory, ["-N", ...inputs]);
      expect(result.status).toBe(3);
      expect(result.stderr).toContain(
        'File "./sub/Main.tla", line 2, characters 9-15:\nError: Operator "Unbound" not found',
      );
    }
  });

  it("searches -I for an implicit input and reports a missing explicit path", () => {
    const directory = copyFixtures("obligations");
    mkdirSync(join(directory, "inc"));
    writeFileSync(
      join(directory, "inc/Test.tla"),
      "---- MODULE Test ----\nTHEOREM TRUE OBVIOUS\n====\n",
    );
    const args = ["-N", "--toolbox", "0", "0", "-I", "inc"];
    expect(runTlapmIn(directory, [...args, "Test"]).status).toBe(0);
    const missing = runTlapmIn(directory, [...args, "./Test"]);
    expect(missing.status).toBe(3);
    expect(missing.stderr).toContain(
      '@!!type:warning\n@!!msg:File "<unknown>"\n\nFile ./Test not found\n',
    );
  });

  it("names a module it cannot find", () => {
    const result = runTlapm("obligations", ["-N", "Missing.tla"]);
    expect(result.status).toBe(3);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe(
      'File "<unknown>":\nError: File "Missing.tla" not found\n tlapm ending abnormally with Failure("Module.Parser.parse_file")\n\n',
    );
  });
});

const readRecording = (name: string) => readFileSync(join(FIXTURES, "tlapm-cli", name), "utf8");

describe("tlapm proves with tla-ts's provers and prints what tlapm prints", () => {
  const stripTimeUsed = (output: string) =>
    output.replaceAll(/time-used: [\d.]+ \(\d+%\)/g, "time-used: <time>");

  it("reports that every obligation is proved", () => {
    const result = runTlapm("obligations", ["Proofs.tla"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(readRecording("Proofs.stdout"));
    expect(result.stderr).toBe(readRecording("Proofs.stderr"));
  });

  it("prints the obligations it couldn't prove and ends abnormally", () => {
    const result = runTlapm("tlapm-cli", ["Failures.tla"]);
    expect(result.status).toBe(3);
    expect(result.stdout).toBe(readRecording("Failures.stdout"));
    expect(result.stderr).toBe(readRecording("Failures.stderr"));
  });

  it("exits with --strict's status for a failed obligation", () => {
    const result = runTlapm("tlapm-cli", ["--strict", "Failures.tla"]);
    expect(result.status).toBe(10);
    expect(result.stderr).toBe(readRecording("Failures.strict"));
  });

  it("prints each prover's result in toolbox mode", () => {
    const result = runTlapm("tlapm-cli", ["--threads", "1", "--toolbox", "0", "0", "Failures.tla"]);
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(
      /^\n\\\* TLAPM version b91fb6c\n\\\* launched at [\d-]+ [\d:]+ with command line:\n\\\* tla tlapm --threads 1 --toolbox 0 0 Failures\.tla\n\n(Zenon error: exhausted search space without finding a proof\n){2}\(\* created new "\.tlacache\/Failures\.tlaps\/Failures\.thy" \*\)\n\(\* fingerprints written in "\.tlacache\/Failures\.tlaps\/fingerprints" \*\)\n$/,
    );
    expect(stripTimeUsed(result.stderr)).toBe(stripTimeUsed(readRecording("Failures.toolbox")));
  });

  it("prints a failure it reuses for an obligation with the same fingerprint", () => {
    const result = runTlapm("tlapm-cli", ["--threads", "1", "--toolbox", "0", "0", "Twice.tla"]);
    expect(result.status).toBe(0);
    expect(stripTimeUsed(result.stderr)).toBe(stripTimeUsed(readRecording("Twice.toolbox")));
  });

  it("rejects the tlapm options it doesn't support", () => {
    const result = runTlapm("obligations", ["-C", "Proofs.tla"]);
    expect(result.status).toBe(1);
    expect(result.stderr).toBe("Error: tla tlapm does not support the tlapm option -C.\n");
  });

  it("proves a string with an escape again after 0.0.37 saved a wrong result", () => {
    const directory = copyFixtures("tlapm-cli");
    mkdirSync(join(directory, ".tlacache/Escapes.tlaps"), { recursive: true });
    cpSync(
      join(directory, "Escapes.fingerprints"),
      join(directory, ".tlacache/Escapes.tlaps/fingerprints"),
    );
    const result = runTlapmIn(directory, ["Escapes.tla"]);
    expect(result.stderr).toContain('File "./Escapes.tla", line 4, characters');
    expect(result.stderr).not.toContain('File "./Escapes.tla", line 6, characters');
    expect(result.stderr).toContain("[ERROR]: 1/2 obligations failed.");
  });

  it("reports a --debug without its flags", () => {
    const result = runTlapm("obligations", ["Proofs.tla", "--debug"]);
    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(
      /^tla tlapm: option '--debug' needs an argument\.\nUsage: tla tlapm <options> FILE \.\.\.\n/,
    );
  });

  it.each(["constructor", "toString", "__proto__"])(
    "reports the unknown prover %s of a pragma",
    (prover) => {
      const directory = mkdtempSync(join(tmpdir(), "tla-ts-tlapm-"));
      copies.push(directory);
      writeFileSync(
        join(directory, "Pragma.tla"),
        `---- MODULE Pragma ----\nEXTENDS Naturals, TLAPS\nMine == TRUE (*{ by (prover:"${prover}") }*)\nTHEOREM \\A x \\in Nat : x + 0 = x\n  BY Mine\n====\n`,
      );
      const result = runTlapmIn(directory, ["--threads", "1", "--toolbox", "0", "0", "Pragma.tla"]);
      expect(result.stderr).toContain(
        `@!!type:warning\n@!!msg:File "./Pragma.tla", line 3, characters 22-27 :\nUnknown prover: ${prover}\n@!!END\n`,
      );
      expect(result.stderr).toContain("@!!prover:fail\n@!!meth:time-limit: inf\n");
    },
  );

  it.each(["constructor", "toString", "__proto__"])("reports the unknown --method %s", (method) => {
    const result = runTlapm("obligations", ["--method", method, "Proofs.tla"]);
    expect(result.stderr).toContain(`--method: unknown method "${method}".\n`);
  });
});

describe("tlapm proves every file that it is given", () => {
  const CONTRACT = `import { TLA } from "tla";
export const add = (left: number, right: number): number => left + right;
TLA.contract(add, ({ args, exit }) => exit.ok && exit.value === RESULT);
`;
  const RIGHT = CONTRACT.replace("RESULT", "args[0] + args[1]");
  const WRONG = CONTRACT.replace("exit.value === RESULT", "!exit.ok");
  const getModule = (path: string, body: string) =>
    `---- MODULE ${basename(path, ".tla")} ----\n${body}\n====\n`;

  const createFiles = (files: Readonly<Record<string, string>>) => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-tlapm-"));
    copies.push(directory);
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(join(directory, dirname(path)), { recursive: true });
      writeFileSync(join(directory, path), path.endsWith(".tla") ? getModule(path, text) : text);
    }
    return directory;
  };

  it.each([
    [
      "two modules with the same name",
      { "a/Same.tla": "THEOREM TRUE OBVIOUS", "b/Same.tla": "THEOREM FALSE OBVIOUS" },
    ],
    ["two programs with the same name", { "a/index.ts": RIGHT, "b/index.ts": WRONG }],
    ["two programs that differ in their extension", { "a/add.ts": RIGHT, "a/add.tsx": WRONG }],
    [
      "two programs whose names give the same module",
      { "a/add-all.ts": RIGHT, "a/add_all.ts": WRONG },
    ],
    [
      "two programs that differ in the case of their names",
      { "a/Add.ts": RIGHT, "b/add.ts": WRONG },
    ],
  ])("fails for %s in either order where one is wrong", (_title, files) => {
    const directory = createFiles(files);
    const paths = Object.keys(files);
    for (const inputs of [paths, paths.toReversed()]) {
      const result = runTlapmIn(directory, inputs);
      expect(result.stderr).toContain("[ERROR]: 1/1 obligation failed.");
      expect(result.stdout).toContain(`(* proving "${inputs[0]}" *)`);
      expect(result.status).toBe(3);
    }
  });

  it.each([
    [
      "an input with the name of the import",
      {
        "a/Foo.tla": "P == FALSE",
        "a/Main.tla": "EXTENDS Foo\nTHEOREM P BY DEF P",
        "b/Foo.tla": "P == TRUE",
      },
      ["a/Main.tla", "b/Foo.tla"],
    ],
    [
      "a module beside another input",
      {
        "a/Bar.tla": "P == TRUE",
        "a/Plain.tla": "THEOREM TRUE OBVIOUS",
        "b/Bar.tla": "P == FALSE",
        "b/Main.tla": "EXTENDS Bar\nTHEOREM P BY DEF P",
      },
      ["a/Plain.tla", "b/Main.tla"],
    ],
  ])("doesn't replace an import by %s", (_title, files, inputs) => {
    const result = runTlapmIn(createFiles(files), inputs);
    expect(result.stderr).toContain("[ERROR]: 1/1 obligation failed.");
    expect(result.status).toBe(3);
  });

  it("proves two links to one module that import different modules", () => {
    for (const inputs of [
      ["a/Main.tla", "b/Main.tla"],
      ["b/Main.tla", "a/Main.tla"],
    ]) {
      const directory = createFiles({
        "shared/Main.tla": "EXTENDS Foo\nTHEOREM P BY DEF P",
        "a/Foo.tla": "P == TRUE",
        "b/Foo.tla": "P == FALSE",
      });
      for (const input of inputs) {
        symlinkSync(join(directory, "shared/Main.tla"), join(directory, input));
      }
      const result = runTlapmIn(directory, inputs);
      expect(result.stderr).toContain("[ERROR]: 1/1 obligation failed.");
      expect(result.status).toBe(3);
    }
  });

  it("finds an import beside another input where no name repeats", () => {
    const directory = createFiles({
      "a/Main.tla": "EXTENDS Foo\nTHEOREM P BY DEF P",
      "b/Foo.tla": "P == TRUE",
    });
    expect(runTlapmIn(directory, ["a/Main.tla", "b/Foo.tla"]).status).toBe(0);
  });

  it("names the files that it proves and keeps their results apart", () => {
    const directory = createFiles({ "a/index.ts": RIGHT, "b/index.ts": RIGHT });
    for (const _run of ["proves", "reuses"]) {
      const result = runTlapmIn(directory, ["a/index.ts", "b/index.ts"]);
      expect(result.stderr.match(/File "[^"]*"|\[INFO\].*/g)).toEqual([
        'File "a/index.tla"',
        "[INFO]: All 1 obligation proved.",
        'File "b/index.tla"',
        "[INFO]: All 1 obligation proved.",
      ]);
      expect(result.stdout.match(/^(?:assumed: .*|\(\* "[^"]*" \*\))$/gmu)).toEqual([
        '(* "a/index.ts" *)',
        "assumed: addContract: every number is an integer",
        '(* "b/index.ts" *)',
        "assumed: addContract: every number is an integer",
      ]);
      expect(result.status).toBe(0);
    }
    expect(readdirSync(join(directory, ".tlacache"))).toEqual([
      "a%2Findex.ts.tlaps",
      "b%2Findex.ts.tlaps",
    ]);
  });

  it("archives the files of each module with its own results", () => {
    const files = {
      "a/Foo.tla": "P == TRUE",
      "a/Main.tla": "EXTENDS Foo\nTHEOREM P BY DEF P",
      "b/Foo.tla": "P == 1 = 1",
      "b/Main.tla": "EXTENDS Foo\nTHEOREM P /\\ P BY DEF P",
    };
    const directory = createFiles(files);
    expect(runTlapmIn(directory, ["a/Main.tla", "b/Main.tla"]).status).toBe(0);
    for (const folder of ["a", "b"]) {
      const history = join(directory, `.tlacache/${folder}%2FMain.tla.tlaps/fingerprints.history`);
      const [saved] = readdirSync(history);
      for (const name of ["Foo.tla", "Main.tla"]) {
        expect(readFileSync(join(history, saved, name), "utf8")).toBe(
          readFileSync(join(directory, folder, name), "utf8"),
        );
      }
    }
  });

  it("prints what it assumes for the other files when it can't translate one", () => {
    const directory = createFiles({
      "Refused.ts": CONTRACT.replace("left + right", "new WebSocket(left)"),
      "Right.ts": RIGHT,
    });
    const result = runTlapmIn(directory, ["Refused.ts", "Right.ts"]);
    expect(result.stdout).toContain("assumed: addContract: every number is an integer");
    expect(result.stderr).toContain("TlaTypeScriptError");
    expect(result.status).toBe(255);
  });

  it("proves a file once that it is given three times", () => {
    const directory = createFiles({ "a/index.ts": RIGHT });
    const result = runTlapmIn(directory, [
      "a/index.ts",
      "./a/index.ts",
      join(directory, "a/index.ts"),
    ]);
    expect(result.stderr.match(/\[INFO\].*/g)).toEqual(["[INFO]: All 1 obligation proved."]);
    expect(result.status).toBe(0);
  });
});

describe("tlapm shares its cache with tlapm", () => {
  const TLAPM = process.env.TLAPM;

  const copyWithCache = () => {
    const directory = copyFixtures("tlapm-cli");
    mkdirSync(join(directory, ".tlacache/Failures.tlaps"), { recursive: true });
    cpSync(
      join(directory, "Failures.fingerprints"),
      join(directory, ".tlacache/Failures.tlaps/fingerprints"),
    );
    return directory;
  };

  const readFingerprints = (path: string) => {
    const bytes = readFileSync(path);
    const table = readMarshaled(bytes, readMarshaled(bytes, 0).next).value;
    return JSON.stringify(table, (_key, value) =>
      /^(9ed0376|Zenon version \[268\]|Isabelle2025|tla-ts .*)$/.test(value) ||
      (value?.fields?.length === 6 && value.fields.every(Number.isInteger))
        ? "<stored>"
        : value,
    );
  };

  it("archives the input and import used for the proof when their directory differs from the working directory", () => {
    const directory = copyFixtures("tlapm-cli");
    mkdirSync(join(directory, "sub"));
    const input = "---- MODULE Test ----\nEXTENDS Dep\nTHEOREM Flag BY DEF Flag\n====\n";
    const dependency = "---- MODULE Dep ----\nFlag == TRUE\n====\n";
    writeFileSync(join(directory, "sub/Test.tla"), input);
    writeFileSync(join(directory, "sub/Dep.tla"), dependency);
    writeFileSync(
      join(directory, "Test.tla"),
      "---- MODULE Test ----\nTHEOREM FALSE OBVIOUS\n====\n",
    );
    const result = runTlapmIn(directory, [
      "--threads",
      "1",
      "--nofp",
      "--method",
      "zenon",
      "sub/Test",
    ]);
    expect(result.status).toBe(0);
    const history = join(directory, ".tlacache/Test.tlaps/fingerprints.history");
    const snapshot = join(history, readdirSync(history)[0]);
    expect(readFileSync(join(snapshot, "Test.tla"), "utf8")).toBe(input);
    expect(readFileSync(join(snapshot, "Dep.tla"), "utf8")).toBe(dependency);
  });

  it("writes the theory and the fingerprints tlapm writes", () => {
    const directory = copyFixtures("tlapm-cli");
    runTlapmIn(directory, ["Failures.tla"]);
    expect(readFileSync(join(directory, ".tlacache/Failures.tlaps/Failures.thy"), "utf8")).toBe(
      readRecording("Failures.thy"),
    );
    expect(readFingerprints(join(directory, ".tlacache/Failures.tlaps/fingerprints"))).toBe(
      readFingerprints(join(directory, "Failures.fingerprints")),
    );
  });

  it("rejects old results that erased a pragma from the claim, assumptions, set or tuple", () => {
    const directory = copyFixtures("tlapm-cli");
    const cache = join(directory, ".tlacache/Test.tlaps");
    mkdirSync(cache, { recursive: true });
    cpSync(join(directory, "Pragmas.fingerprints"), join(cache, "fingerprints"));
    writeFileSync(
      join(directory, "Test.tla"),
      '---- MODULE Test ----\nM == TRUE (*{ by (prover:"zenon") }*)\nTHEOREM FALSE BY M\nTHEOREM TRUE \\in {} OBVIOUS\nTHEOREM <<TRUE>> = <<>> OBVIOUS\nTHEOREM M OBVIOUS\n====\n',
    );
    const args = ["--threads", "1", "--toolbox", "0", "0", "--method", "zenon", "Test.tla"];
    const result = runTlapmIn(directory, args);
    expect(result.stderr.match(/^@!!status:(?:proved|failed|trivial)$/gm)).toEqual([
      "@!!status:failed",
      "@!!status:trivial",
      "@!!status:failed",
      "@!!status:failed",
      "@!!status:proved",
    ]);
    expect(result.stderr).not.toContain("@!!already:true\n");
    const repeated = runTlapmIn(directory, args);
    expect(repeated.stderr.match(/^@!!already:true$/gm)).toHaveLength(5);
  });

  it("reuses what tlapm concluded", () => {
    const result = runTlapmIn(copyWithCache(), [
      "--threads",
      "1",
      "--toolbox",
      "0",
      "0",
      "Failures.tla",
    ]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(
      '(* loading fingerprints in ".tlacache/Failures.tlaps/fingerprints" *)\n',
    );
    expect(result.stderr).toBe(readRecording("Failures.reused"));
  });

  it.each(["--nofp", "--cleanfp"])("proves again under %s", (option) => {
    const result = runTlapmIn(copyWithCache(), [option, "Failures.tla"]);
    expect(result.status).toBe(3);
    expect(result.stdout).toBe(readRecording(`Failures.${option.slice(2)}`));
    expect(result.stderr).toBe(readRecording("Failures.stderr"));
  });

  it.runIf(TLAPM !== undefined)("writes fingerprints tlapm reuses", () => {
    const directory = copyFixtures("tlapm-cli");
    runTlapmIn(directory, ["Failures.tla"]);
    const result = spawnSync(
      TLAPM ?? "tlapm",
      ["--threads", "1", "--toolbox", "0", "0", "Failures.tla"],
      { cwd: directory, encoding: "utf8" },
    );
    expect(result.stderr).toBe(readRecording("Failures.reused"));
  });
});
