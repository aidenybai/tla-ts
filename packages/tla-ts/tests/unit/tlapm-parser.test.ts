import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { parseOcamlFloat } from "../../src/prover/prep/methods";
import { runTlapmIn } from "./cli-harness";

const directories: string[] = [];

afterAll(() => {
  for (const directory of directories) rmSync(directory, { recursive: true, force: true });
});

const writeModule = (name: string, source: string) => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-tlapm-parser-"));
  directories.push(directory);
  writeFileSync(join(directory, `${name}.tla`), source);
  return directory;
};

const PRINT_OBLIGATIONS = ["-N", "--toolbox", "0", "0", "--printallobs"];
const PROVE = ["--toolbox", "0", "0", "--threads", "1"];

const getResultLines = (stderr: string) =>
  stderr
    .replace(/; time-used: .*/g, "")
    .split("\n")
    .filter((line) =>
      /^(@!!(status|prover|meth|already):|PROVE|Invalid|\[(INFO|ERROR)\])/.test(line),
    );

const getMethodModule = (name: string, pragma: string) => `---- MODULE ${name} ----
EXTENDS Naturals, TLAPS
M == TRUE (*{ by (${pragma}) }*)
THEOREM \\A x \\in Nat : x + 0 = x
  BY M
====
`;

describe("tlapm prints unexpected string tokens", () => {
  it.each(["====", "\\400"])("quotes %j with its original spelling", (literal) => {
    const directory = writeModule(
      "Test",
      `---- MODULE Test ----\nVARIABLE x\n"${literal}"\n====\n`,
    );
    const result = runTlapmIn(directory, ["-N", "Test.tla"]);
    expect(result.status).toBe(3);
    expect(result.stderr).toContain(
      `File "./Test.tla", line 2, character 11\nUnexpected "${literal}"\n`,
    );
  });
});

describe("tlapm reads an \\in in a set enumeration before other operators", () => {
  it.each([
    [String.raw`{x \in S /\ T}`, String.raw`{x \in S /\ T}`],
    [String.raw`{x \in S => T, x \in S \/ T}`, String.raw`{x \in S => T, x \in S \/ T}`],
    [String.raw`{x \in (S /\ T)}`, String.raw`{x \in (S /\ T)}`],
    [String.raw`{y \in S /\ T : y = x}`, String.raw`{y \in S /\ T : y = x}`],
  ])("prints %s as %s", (set, printed) => {
    const directory = writeModule(
      "Test",
      `---- MODULE Test ----\nCONSTANTS x, S, T\nTHEOREM ${set} = S OBVIOUS\n====\n`,
    );
    const result = runTlapmIn(directory, [...PRINT_OBLIGATIONS, "Test.tla"]);
    expect(result.stderr).toContain(`PROVE  ${printed} = S\n`);
  });

  it("rejects {x \\in S = T}, whose operators conflict", () => {
    const directory = writeModule(
      "Test",
      "---- MODULE Test ----\nCONSTANTS x, S, T\nTHEOREM {x \\in S = T} = S OBVIOUS\n====\n",
    );
    const result = runTlapmIn(directory, ["-N", "Test.tla"]);
    expect(result.status).toBe(3);
    expect(result.stderr).toContain(
      'File "./Test.tla", line 3, character 9\nambiguous expression: operators \\in and = have conflicting precedence; use parentheses\n',
    );
  });
});

describe("tlapm reads a proof up to the next declaration", () => {
  it.each([
    [
      "    \tOBVIOUS\n<1> QED BY <1>1",
      'File "./Test.tla", line 4, character 5\nUnexpected TAB character. TLAPS does not handle TAB characters in source files.\n',
    ],
    ["VARIABLE x\t", ""],
  ])("reports the tab only if the proof reaches it in %j", (suffix, warning) => {
    const directory = writeModule(
      "Test",
      `---- MODULE Test ----\nTHEOREM TRUE\n<1>1. TRUE\n${suffix}\n====\n`,
    );
    const result = runTlapmIn(directory, ["-N", "Test.tla"]);
    expect(result.status).toBe(3);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe(
      `${warning}File "./Test.tla", line 3, character 11:\nError: Unexpected end of (sub)proof at level 1 before QED step\n\n tlapm ending abnormally with Failure("Proof.Parser")\n\n`,
    );
  });
});

describe("tlapm checks bracketed expressions", () => {
  it.each([
    ["a |-> 1, DOMAIN |-> 2", "Unexpected ["],
    ["a |-> 1, b |->", "required expressions(s) missing before ']'"],
    ["a : {1}, b :", "Unexpected ["],
    ["r EXCEPT !._ = 1", "Unexpected _"],
  ])("reports the failing token in [%s]", (body, diagnostic) => {
    const directory = writeModule(
      "Test",
      `---- MODULE Test ----\nTHEOREM [${body}] = {} OBVIOUS\n====\n`,
    );
    const result = runTlapmIn(directory, ["-N", "Test.tla"]);
    expect(result.status).toBe(3);
    expect(result.stderr).toContain(`File "./Test.tla", line 2, character 8\n${diagnostic}\n`);
  });
});

describe("tlapm reaches a tab while looking ahead", () => {
  it("stops at a reserved name before a later tab", () => {
    const directory = writeModule("Test", "---- MODULE Test ----\nVARIABLE x TRUE\tx\n====\n");
    const result = runTlapmIn(directory, ["-N", "Test.tla"]);
    expect(result.status).toBe(3);
    expect(result.stderr).toContain(
      'File "./Test.tla", line 2, character 11\nUnexpected keyword TRUE\n',
    );
    expect(result.stderr).not.toContain("Unexpected TAB");
  });

  it.each([
    ["A == [\t1", 7],
    ["A == [a,\t1", 9],
  ])("reports the tab before restoring the bracket in %j", (body, column) => {
    const directory = writeModule("Test", `---- MODULE Test ----\n${body}\n====\n`);
    const result = runTlapmIn(directory, ["-N", "Test.tla"]);
    expect(result.status).toBe(3);
    expect(result.stderr).toContain(
      `File "./Test.tla", line 2, character ${column}\nUnexpected TAB character. TLAPS does not handle TAB characters in source files.\nFile "./Test.tla", line 2, character 5\nrequired expressions(s) missing before '['\n`,
    );
  });
});

describe("tlapm proof reuse", () => {
  it("reuses an ENABLED proof across independent assignments and rejects conflicting values", () => {
    const directory = writeModule(
      "Test",
      `---- MODULE Test ----
EXTENDS Naturals, TLAPS
VARIABLES x, y, z
A == x' = 1 /\\ y' = 1
B == z' = 1
C == x' = 1 /\\ x' = 2
THEOREM ENABLED A BY ExpandENABLED, AutoUSE, Zenon
THEOREM ENABLED B BY ExpandENABLED, AutoUSE, Zenon
THEOREM ENABLED C BY ExpandENABLED, AutoUSE, Zenon
====
`,
    );
    const result = runTlapmIn(directory, [...PROVE, "--method", "zenon", "Test.tla"]);
    const lines = getResultLines(result.stderr);
    expect(lines.filter((line) => line === "@!!already:true")).toHaveLength(1);
    expect(lines.filter((line) => line === "@!!status:proved")).toHaveLength(2);
    expect(result.stderr).toContain("@!!status:failed\n@!!prover:zenon\n");
    expect(result.stderr).toContain("PROVE  ENABLED C");
  });

  it("shares expansion proofs for opaque state predicates at the same level", () => {
    const source =
      "---- MODULE Test ----\nEXTENDS TLAPS\nVARIABLE x\nA == x = 1\nTHEOREM ENABLED A => A BY ExpandENABLED, Zenon\n====\n";
    const directory = writeModule("Test", source);
    const args = [...PROVE, "Test.tla"];
    expect(runTlapmIn(directory, args).stderr).toContain("@!!status:proved\n");
    writeFileSync(join(directory, "Test.tla"), source.replace("x = 1", "x = 2"));
    const reused = runTlapmIn(directory, args);
    expect(reused.stderr).toContain("@!!status:proved\n@!!prover:zenon\n");
    expect(reused.stderr).toContain("@!!already:true\n");
  });

  it.each([
    ["A == x = 1", "A == x' = 1", "ENABLED A => A BY ExpandENABLED, Zenon"],
    [
      "H == x' = x\nA == H",
      "H == x' = x /\\ x' /= x\nA == H",
      "ENABLED A BY ExpandENABLED, AutoUSE, Zenon",
    ],
    ["A == x = 1", "A == x' /= 1", "ENABLED (A <=> (x' = 1)) BY ExpandENABLED, SMT"],
  ])("rechecks %s changed to %s for %s", (before, after, theorem) => {
    const source = `---- MODULE Test ----\nEXTENDS Naturals, TLAPS\nVARIABLE x\n${before}\nTHEOREM ${theorem}\n====\n`;
    const directory = writeModule("Test", source);
    const args = [...PROVE, "Test.tla"];
    expect(runTlapmIn(directory, args).stderr).toContain("@!!status:proved\n");
    writeFileSync(join(directory, "Test.tla"), source.replace(before, after));
    const result = runTlapmIn(directory, args);
    expect(result.stderr).toContain("@!!status:failed\n");
    expect(result.stderr).not.toContain("@!!status:proved\n");
  });

  it("does not reuse an automatic expansion after removing AutoUSE", () => {
    const source =
      "---- MODULE Test ----\nEXTENDS TLAPS\nVARIABLE x\nA == x' = x\nTHEOREM ENABLED A BY ExpandENABLED, AutoUSE, Zenon\n====\n";
    const directory = writeModule("Test", source);
    const args = [...PROVE, "Test.tla"];
    expect(runTlapmIn(directory, args).stderr).toContain("@!!status:proved\n");
    writeFileSync(join(directory, "Test.tla"), source.replace("AutoUSE", "Zenon"));
    expect(runTlapmIn(directory, args).stderr).toContain(
      "@!!status:failed\n@!!prover:expandenabled\n",
    );
  });

  it("checks the arguments of a pragma even after proving another application", () => {
    const directory = writeModule(
      "Test",
      '---- MODULE Test ----\nP(x) == TRUE (*{ by (prover:"zenon") }*)\nTHEOREM P(1) OBVIOUS\nTHEOREM P(P(TRUE, FALSE)) OBVIOUS\n====\n',
    );
    const result = runTlapmIn(directory, [...PROVE, "--method", "zenon", "Test.tla"]);
    expect(result.status).toBe(3);
    expect(result.stderr).toContain("Arity mismatch");
  });

  it("rechecks the claim when a cited prover directive stops assuming FALSE", () => {
    const source =
      '---- MODULE Test ----\nM == FALSE (*{ by (prover:"zenon") }*)\nTHEOREM FALSE BY M\n====\n';
    const directory = writeModule("Test", source);
    const args = [...PROVE, "Test.tla"];
    const first = runTlapmIn(directory, args);
    expect(first.stderr).toContain("@!!status:proved\n@!!prover:zenon\n");
    writeFileSync(join(directory, "Test.tla"), source.replace("M == FALSE", "M == TRUE"));
    const second = runTlapmIn(directory, args);
    expect(second.stderr).toContain("@!!status:failed\n@!!prover:zenon\n");
    expect(second.stderr).toContain("@!!status:trivial\n");
    expect(second.stderr).not.toContain("@!!already:true\n");
  });

  it("rechecks a theorem when it uses a different LET definition", () => {
    const directory = writeModule(
      "Test",
      "---- MODULE Test ----\nTHEOREM LET A == TRUE B == FALSE IN A OBVIOUS\n====\n",
    );
    const args = [...PROVE, "--method", "zenon", "Test.tla"];
    const first = runTlapmIn(directory, args);
    expect(first.stderr).toContain("@!!status:proved\n");
    writeFileSync(
      join(directory, "Test.tla"),
      "---- MODULE Test ----\nTHEOREM LET A == TRUE B == FALSE IN B OBVIOUS\n====\n",
    );
    const second = runTlapmIn(directory, args);
    expect(second.stderr).toContain("@!!status:failed\n");
    expect(second.stderr).toContain("@!!already:false\n");
  });
});

describe("tlapm resolves imported modules", () => {
  it.each([
    ["I!C[0] = FALSE", "failed"],
    ["I!C[0] = TRUE", "proved"],
  ])("keeps the original function binding when proving %s", (claim, status) => {
    const directory = writeModule(
      "Test",
      `---- MODULE Test ----\nTHEOREM LET I == INSTANCE Inner IN ${claim} OBVIOUS\n====\n`,
    );
    writeFileSync(
      join(directory, "Inner.tla"),
      "---- MODULE Inner ----\nA == TRUE\nB == FALSE\nC[x \\in {0}] == A\n====\n",
    );
    const result = runTlapmIn(directory, [...PROVE, "--method", "zenon", "Test.tla"]);
    expect(result.status).toBe(0);
    expect(result.stderr).toContain(`@!!status:${status}\n@!!prover:zenon\n`);
  });

  it("reports a missing module after a long inline conjunction", () => {
    const directory = writeModule(
      "Wide10000",
      `---- MODULE Wide10000 ----
Value == ${"TRUE /\\ ".repeat(10_000)}(LET D == INSTANCE Missing IN TRUE)
THEOREM TRUE OBVIOUS
====
`,
    );
    const result = runTlapmIn(directory, ["-N", "Wide10000.tla"]);
    expect(result.status).toBe(3);
    expect(result.stderr).toContain(
      'File "./Wide10000.tla", line 2, characters 80017-80035:\nError: Unknown module "Missing"\n',
    );
  });

  it.each([
    ["x", "59-77"],
    ["<<x,y>>", "65-83"],
  ])("reports an instance in the bound of %s before the set element", (name, columns) => {
    const directory = writeModule(
      "Test",
      `---- MODULE Test ----
f == {(LET I == INSTANCE Missing IN TRUE) : ${name} \\in {(LET I == INSTANCE Missing IN TRUE)}}
THEOREM TRUE OBVIOUS
====
`,
    );
    const result = runTlapmIn(directory, ["-N", "Test.tla"]);
    expect(result.status).toBe(3);
    expect(result.stderr).toContain(
      `File "./Test.tla", line 2, characters ${columns}:\nError: Unknown module "Missing"\n`,
    );
  });

  it("resolves a HIDE expression after loading the module's dependencies", () => {
    const directory = writeModule(
      "Test",
      "---- MODULE Test ----\nHIDE (LET I == INSTANCE Missing IN TRUE)\nTHEOREM TRUE OBVIOUS\n====\n",
    );
    const result = runTlapmIn(directory, [...PRINT_OBLIGATIONS, "Test.tla"]);
    expect(result.status).toBe(3);
    expect(result.stderr).toContain(
      '@!!msg:File "./Test.tla", line 2, characters 13-31 :\nModule "Missing" unknown\n',
    );
  });

  it("finds an earlier request in a later module's submodules", () => {
    const directory = writeModule(
      "Test",
      "---- MODULE Test ----\nEXTENDS Alpha, Beta\nTHEOREM TRUE OBVIOUS\n====\n",
    );
    writeFileSync(
      join(directory, "Alpha.tla"),
      "---- MODULE Alpha ----\nI == INSTANCE Child\n====\n",
    );
    writeFileSync(
      join(directory, "Beta.tla"),
      "---- MODULE Beta ----\n---- MODULE Child ----\nV == TRUE\n====\n====\n",
    );
    const result = runTlapmIn(directory, [...PRINT_OBLIGATIONS, "Test.tla"]);
    expect(result.status).toBe(0);
    expect(result.stderr).toContain("@!!obl:TRUE\n");
  });

  it("reports each missing module once at its first request in load order", () => {
    const directory = writeModule(
      "Test",
      "---- MODULE Test ----\nEXTENDS Bravo, Alpha\nTHEOREM TRUE OBVIOUS\n====\n",
    );
    writeFileSync(join(directory, "Bravo.tla"), "---- MODULE Bravo ----\nEXTENDS Missing\n====\n");
    writeFileSync(
      join(directory, "Alpha.tla"),
      "---- MODULE Alpha ----\nEXTENDS Other, Missing\n====\n",
    );
    const result = runTlapmIn(directory, ["-N", "Test.tla"]);
    expect(result.status).toBe(3);
    expect(result.stderr).toBe(
      'File "./Alpha.tla", line 2, characters 16-22:\nError: Unknown module "Missing"\n' +
        'File "./Alpha.tla", line 2, characters 9-13:\nError: Unknown module "Other"\n' +
        ' tlapm ending abnormally with Failure("Module.Parser.load_module")\n\n',
    );
  });
});

describe("tlapm parses prover directives in the surrounding grammar", () => {
  it.each([
    ['THEOREM TRUE (*{ by (prover:"zenon") }*) OBVIOUS', 20, "Unexpected ("],
    ['THEOREM TRUE OBVIOUS (*{ by (prover:"zenon") }*)', 28, "Unexpected ("],
    ["X == TRUE (*{ by (zenon) }*)\nTHEOREM TRUE BY X", 10, "Unexpected )"],
    ["THEOREM FALSE (*{ unknown }*)", 26, "Unexpected }*)"],
    ["(*{ _ }*) CONSTANT X", 10, "Unexpected keyword CONSTANT"],
    ["THEOREM FALSE PROOF", 20, "Unexpected ===="],
    ["THEOREM FALSE (*{", 15, "Unterminated pragma"],
    [
      'X[a \\in {0}] == TRUE (*{ by (prover:"zenon") }*)\nTHEOREM TRUE OBVIOUS',
      22,
      "A prover pragma requires an operator definition",
    ],
  ])("rejects %j at the directive or offending token", (body, column, message) => {
    const directory = writeModule("Test", `---- MODULE Test ----\n${body}\n====\n`);
    const result = runTlapmIn(directory, ["-N", "Test.tla"]);
    expect(result.status).toBe(3);
    expect(result.stderr).toContain(`File "./Test.tla", line 2, character ${column}\n${message}\n`);
  });

  it.each(["a\\q", "x}*)y"])("keeps %j inside a quoted prover name", (name) => {
    const directory = writeModule(
      "Test",
      `---- MODULE Test ----
X == TRUE (*{ by (prover:"${name}") }*)
THEOREM TRUE BY X
====
`,
    );
    const result = runTlapmIn(directory, [...PRINT_OBLIGATIONS, "Test.tla"]);
    expect(result.status).toBe(0);
    expect(result.stderr).toContain("@!!obl:ASSUME X \nPROVE  TRUE\n");
  });

  it("keeps an explicit suppression across a comment", () => {
    const directory = writeModule(
      "Test",
      "---- MODULE Test ----\nTHEOREM FALSE PROOF (*{ _ }*) (* harmless *) BY TRUE\n====\n",
    );
    const result = runTlapmIn(directory, [...PRINT_OBLIGATIONS, "Test.tla"]);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe("@!!BEGIN\n@!!type:obligationsnumber\n@!!count:0\n@!!END\n\n");
  });

  it.each([
    ["AXIOM M == TRUE = (TRUE) (* ordinary *) (*{ by (zenon) }*)", 10],
    ['M == TRUE (* note *) (*{ by (prover:"zenon"; timeout: \\h2) }*)', 2],
    ['M == TRUE (*{ by (* note *) (prover:"zenon") }*)', 10],
  ])("uses the prover and budget from %s", (definition, seconds) => {
    const directory = writeModule(
      "Test",
      `---- MODULE Test ----\n${definition}\nTHEOREM TRUE BY M\n====\n`,
    );
    const result = runTlapmIn(directory, [...PROVE, "--method", "fail", "Test.tla"]);
    expect(result.status).toBe(0);
    expect(getResultLines(result.stderr)).toEqual([
      "@!!status:to be proved",
      "@!!status:to be proved",
      "@!!status:proved",
      "@!!prover:zenon",
      `@!!meth:time-limit: ${seconds}`,
      "@!!already:false",
      "@!!status:trivial",
      "@!!prover:tlapm",
      "@!!already:false",
      "[INFO]: All 2 obligations proved.",
    ]);
  });

  it("uses the outer Zenon method and includes its fallback in the OBVIOUS span", () => {
    const directory = writeModule(
      "Test",
      "---- MODULE Test ----\nTHEOREM TRUE OBVIOUS (* does nothing *) (*{ by (zenon 1.5 (fail)) }*)\n====\n",
    );
    const result = runTlapmIn(directory, [...PROVE, "--method", "fail", "Test.tla"]);
    expect(result.status).toBe(0);
    expect(result.stderr).toContain(
      "@!!loc:2:14:2:70\n@!!status:proved\n@!!prover:zenon\n@!!meth:time-limit: 1.5;",
    );
  });
});

it("cannot prove a selected theorem using the second fact of a HIDE", () => {
  const directory = writeModule(
    "Test",
    `---- MODULE Test ----
A == TRUE
B == FALSE
USE A, B
HIDE A, B
THEOREM B OBVIOUS
====
`,
  );
  const result = runTlapmIn(directory, [
    "--method",
    "zenon",
    "--threads",
    "1",
    "--toolbox",
    "6",
    "7",
    "Test.tla",
  ]);
  expect(result.status).toBe(0);
  expect(getResultLines(result.stderr)).toEqual([
    "@!!status:to be proved",
    "@!!status:failed",
    "@!!prover:zenon",
    "@!!meth:time-limit: 10",
    "@!!already:false",
    "[ERROR]: Could not prove or check:",
    "[ERROR]: 1/1 obligation failed.",
  ]);
});

describe("tlapm reads subexpression selectors", () => {
  it("reports a quoted colon after a selector bang", () => {
    const directory = writeModule(
      "Test",
      '---- MODULE Test ----\nF == TRUE\nTHEOREM F!":" OBVIOUS\n====\n',
    );
    const result = runTlapmIn(directory, ["-N", "Test.tla"]);
    expect(result.status).toBe(3);
    expect(result.stderr).toContain('File "./Test.tla", line 3, character 8\nUnexpected ":"\n');
  });
});

describe("tlapm checks which operators can be declared in prefix position", () => {
  it.each(["+", "^+", "\\leq", "\\land"])("rejects CONSTANT %s _", (operator) => {
    const directory = writeModule(
      "Test",
      `---- MODULE Test ----\nCONSTANT ${operator} _\nTHEOREM TRUE OBVIOUS\n====\n`,
    );
    const result = runTlapmIn(directory, ["-N", "Test.tla"]);
    expect(result.status).toBe(3);
    expect(result.stderr).toContain(
      `File "./Test.tla", line 2, character 9\nUnexpected operator ${operator}\n`,
    );
  });

  it.each(["-", "\\X", "\\times"])("accepts the prefix definition %s x == x", (operator) => {
    const directory = writeModule(
      "Test",
      `---- MODULE Test ----\n${operator} x == x\nTHEOREM TRUE OBVIOUS\n====\n`,
    );
    const result = runTlapmIn(directory, ["-N", "Test.tla"]);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");
  });
});

describe("tlapm reads optional operator parameters and arguments", () => {
  it.each([
    ["F(a: b) == TRUE\nTHEOREM TRUE OBVIOUS", "2, character 2\nUnexpected ("],
    ["F == TRUE\nTHEOREM F(a: b) OBVIOUS", "3, character 10\nUnexpected ("],
    ["F == TRUE\nTHEOREM F(a,) OBVIOUS", "3, character 10\nUnexpected ("],
    ["F == TRUE\nTHEOREM F(_) OBVIOUS", "3, character 8\nUnexpected _"],
    [
      "THEOREM TRUE\n<1>1. DEFINE F(a: b) == TRUE\n<1> QED OBVIOUS",
      "3, character 6\nrequired expressions(s) missing before 'keyword DEFINE'",
    ],
  ])("reports the failure after trying %j", (body, diagnostic) => {
    const directory = writeModule("Test", `---- MODULE Test ----\n${body}\n====\n`);
    const result = runTlapmIn(directory, ["-N", "Test.tla"]);
    expect(result.status).toBe(3);
    expect(result.stderr).toContain(`File "./Test.tla", line ${diagnostic}\n`);
  });
});

describe("tlapm reads a postfix operator applied as a nonfix one", () => {
  it.each([
    ["^+({0})", "9-14"],
    ["^+({0} \\X ({1}))", "9-22"],
    ["({0})[1]^+", "10-18"],
    ["({0}).k^+", "10-17"],
    ["<<TRUE,FALSE>> ^+", "21-25"],
  ])("reports the operator and operand span in %s", (expression, columns) => {
    const directory = writeModule(
      "Test",
      `---- MODULE Test ----\nTHEOREM ${expression} OBVIOUS\n====\n`,
    );
    const result = runTlapmIn(directory, ["-N", "Test.tla"]);
    expect(result.status).toBe(3);
    expect(result.stderr).toContain(
      `File "./Test.tla", line 2, characters ${columns}:\nError: Operator "^+" not found\n`,
    );
  });

  it("applies ', ^+, ^* and ^# to the argument in parentheses", () => {
    const directory = writeModule(
      "Nonfix",
      `---- MODULE Nonfix ----
EXTENDS Naturals
VARIABLE x
a ^+ == a
a ^* == a
a ^# == a
A == ^+(x)
B == x + '(x)
C == '(x + 1)' + ^+(x)[2] + ^#(^*(x))
D == ENABLED '(x)
E == /\\ '(x)
     /\\ ^+ (x)^+
THEOREM A /\\ B /\\ C /\\ D /\\ E BY DEF A, B, C, D, E
====
`,
    );
    const result = runTlapmIn(directory, [...PRINT_OBLIGATIONS, "Nonfix.tla"]);
    expect(result.stderr).toBe(`@!!BEGIN
@!!type:obligation
@!!id:1
@!!loc:13:31:13:33
@!!status:to be proved
@!!obl:ASSUME NEW VARIABLE x,
       A == x^+,
       B == x + x',
       C == (x + 1)'' + (x^+)[2] + x^*^#,
       D == ENABLED (x'),
       E == /\\ x'
            /\\ x^+^+
PROVE  A /\\ B /\\ C /\\ D /\\ E

@!!END

@!!BEGIN
@!!type:obligationsnumber
@!!count:1
@!!END

`);
    expect(result.status).toBe(0);
  });

  it("ends the expression before a postfix operator whose argument follows an operand", () => {
    const directory = writeModule(
      "Juxtaposed",
      `---- MODULE Juxtaposed ----
VARIABLE x
A == x '(x)
====
`,
    );
    const result = runTlapmIn(directory, [...PRINT_OBLIGATIONS, "Juxtaposed.tla"]);
    expect(result.stderr).toBe(`File "./Juxtaposed.tla", line 3, character 7
Unexpected operator '
@!!BEGIN
@!!type:warning
@!!msg:File "./Juxtaposed.tla", line 3, character 7
Unexpected operator '

@!!END

File "<unknown>":
Error: Could not parse "./Juxtaposed.tla" successfully.
 tlapm ending abnormally with Failure("Module.Parser.parse_file")

@!!BEGIN
@!!type:warning
@!!msg:File "./Juxtaposed.tla", line 3, character 7

Unexpected operator '



@!!END

`);
    expect(result.status).toBe(3);
  });
});

describe("tlapm reads a float as OCaml's float_of_string does", () => {
  it("accepts the forms tlapm accepts", () => {
    expect(
      ["1_0", " 5", "2.", ".5e1", "+3", "0x10", "0X.8", "-0x1.8p1", "0x1p 1", "1_", "INF"].map(
        parseOcamlFloat,
      ),
    ).toEqual([10, 5, 2, 5, 3, 16, 0.5, -3, 2, 1, Infinity]);
    expect(parseOcamlFloat("nan(a-b)")).toBeNaN();
  });

  it("rejects the forms tlapm rejects", () => {
    expect(
      [
        "",
        "_",
        "5 ",
        "0b11",
        "0o17",
        "1e",
        ".",
        "0x",
        "0x.p1",
        "0x1p",
        "0x1p+ 1",
        "infinit",
      ].filter((text) => parseOcamlFloat(text) !== undefined),
    ).toEqual([]);
  });

  it("rejects an empty --stretch and one Arg.Float rejects", () => {
    const directory = writeModule("Empty", "---- MODULE Empty ----\n====\n");
    for (const stretch of ["", "0b11"]) {
      const result = runTlapmIn(directory, ["--stretch", stretch, "-N", "Empty.tla"]);
      expect(result.stderr).toMatch(
        new RegExp(
          `^tla tlapm: wrong argument '${stretch}'; option '--stretch' expects a float\\.\nUsage: `,
        ),
      );
      expect(result.status).toBe(2);
    }
  });

  it("accepts a --stretch with underscores", () => {
    const directory = writeModule("Empty", "---- MODULE Empty ----\n====\n");
    expect(runTlapmIn(directory, ["--stretch", "1_0", "-N", "Empty.tla"]).status).toBe(0);
  });
});

describe("tlapm computes a method from a pragma", () => {
  it("uses successive arguments for @ and the last setting for each option", () => {
    const directory = writeModule(
      "Test",
      '---- MODULE Test ----\nF(p,t) == TRUE (*{ by (prover:"fail";prover:@;timeout:@) }*)\nTHEOREM TRUE BY F("zenon", 1)\n====\n',
    );
    const result = runTlapmIn(directory, [...PROVE, "--method", "fail", "Test.tla"]);
    expect(result.status).toBe(0);
    const lines = getResultLines(result.stderr);
    expect(lines).toContain("@!!prover:zenon");
    expect(lines).toContain("@!!meth:time-limit: 1");
  });

  it("gives Cooper's method no time limit, whatever timeout the pragma sets", () => {
    const directory = writeModule(
      "Cooper",
      getMethodModule("Cooper", 'prover:"cooper"; timeout:5'),
    );
    expect(getResultLines(runTlapmIn(directory, [...PROVE, "Cooper.tla"]).stderr)).toEqual([
      "@!!status:to be proved",
      "@!!status:to be proved",
      "@!!status:failed",
      "@!!prover:cooper",
      "@!!meth:time-limit: inf",
      "@!!already:false",
      "@!!status:trivial",
      "@!!prover:tlapm",
      "@!!already:false",
      "[ERROR]: Could not prove or check:",
      "[ERROR]: 1/2 obligations failed.",
    ]);
  });

  const getOldMethodLines = (name: string) => {
    const directory = writeModule(
      "Old",
      `---- MODULE Old ----\nEXTENDS Naturals\nTHEOREM \\A x \\in Nat : x + 0 = x\n  OBVIOUS (*{ by (${name}) }*)\n====\n`,
    );
    return getResultLines(runTlapmIn(directory, [...PROVE, "Old.tla"]).stderr);
  };

  // Deviation from tlapm: it runs these with CVC4, which cvc5 replaced.
  it.each(["cvc3", "cvc33"])("reads the old-style method %s as cvc5 with its 5 s limit", (name) => {
    expect(getOldMethodLines(name)).toEqual([
      "@!!status:to be proved",
      "@!!status:proved",
      "@!!prover:cvc5",
      "@!!meth:time-limit: 5",
      "@!!already:false",
      "[INFO]: All 1 obligation proved.",
    ]);
  });

  it("reads the old-style method yices3 as tlapm's yices with its 5 s limit", () => {
    expect(getOldMethodLines("yices3")).toEqual([
      "@!!status:to be proved",
      "@!!status:failed",
      "@!!prover:yices",
      "@!!meth:time-limit: 5",
      "@!!already:false",
      "[ERROR]: Could not prove or check:",
      "[ERROR]: 1/1 obligation failed.",
    ]);
  });

  it("reads underscores in an rlimit budget", () => {
    const directory = writeModule(
      "Budget",
      getMethodModule("Budget", 'prover:"smt"; timeout:"r1_0"'),
    );
    expect(getResultLines(runTlapmIn(directory, [...PROVE, "Budget.tla"]).stderr)).toEqual([
      "@!!status:to be proved",
      "@!!status:to be proved",
      "@!!status:proved",
      "@!!prover:smt",
      "@!!meth:time-limit: inf",
      "@!!already:false",
      "@!!status:trivial",
      "@!!prover:tlapm",
      "@!!already:false",
      "[INFO]: All 2 obligations proved.",
    ]);
  });

  it("rejects a binary rlimit budget", () => {
    const directory = writeModule(
      "BinaryBudget",
      getMethodModule("BinaryBudget", 'prover:"smt"; timeout:"r0b11"'),
    );
    expect(getResultLines(runTlapmIn(directory, [...PROVE, "BinaryBudget.tla"]).stderr)).toEqual([
      "@!!status:to be proved",
      "@!!status:to be proved",
      'Invalid SMT budget "r0b11": expected a number of seconds (wall-clock timeout), or a deterministic Z3 rlimit budget of the form "rN" (e.g. "r5").',
      "@!!status:trivial",
      "@!!prover:tlapm",
      "@!!already:false",
      "@!!status:failed",
      "@!!prover:fail",
      "@!!meth:time-limit: inf",
      "@!!already:false",
      "PROVE  \\A x \\in Nat : x + 0 = x",
      "[ERROR]: Could not prove or check:",
      "[ERROR]: 1/2 obligations failed.",
    ]);
  });
});

describe("tlapm ships an obligation whose frontend fails", () => {
  it("reports the method arity before computing assumption levels", () => {
    const directory = writeModule(
      "Test",
      "---- MODULE Test ----\nVARIABLE x\nM == TRUE (*{ by (prover:\"enabledaxioms\") }*)\nTHEOREM ASSUME (x' = 1) <=> FALSE PROVE (ENABLED (x' = 1)) <=> (ENABLED FALSE) BY M(1)\n====\n",
    );
    const result = runTlapmIn(directory, [...PROVE, "--method", "zenon", "Test.tla"]);
    expect(result.status).toBe(3);
    expect(result.stderr).toContain("Too many arguments\n@!!END");
  });

  it.each([
    ['M == TRUE (*{ by (prover:"enabledaxioms") }*)', "BY M"],
    ["M(t,p) == TRUE (*{ by (timeout:@; prover:@) }*)", 'BY M(1,"enabledaxioms")'],
    ['M == TRUE (*{ by (prover:"zenon") by (prover:"enabledaxioms") }*)', "BY M"],
    [
      '---- MODULE Inner ----\nM == TRUE (*{ by (prover:"enabledaxioms") }*)\n====\nI == INSTANCE Inner',
      "BY I!M",
    ],
    ["", "OBVIOUS (*{ by (enabledaxioms) }*)"],
  ])("checks the level of assumptions with %s and %s", (definition, proof) => {
    const directory = writeModule(
      "Test",
      `---- MODULE Test ----\nVARIABLE x\n${definition}\nTHEOREM ASSUME (x' = 1) <=> FALSE PROVE (ENABLED (x' = 1)) <=> (ENABLED FALSE) ${proof}\n====\n`,
    );
    const result = runTlapmIn(directory, [...PROVE, "--method", "zenon", "Test.tla"]);
    expect(result.stderr).toContain("@!!status:failed\n@!!prover:enabledaxioms\n");
    expect(result.stderr).toContain("@!!reason:ENABLEDaxioms depends on assumptions of level > 1");
  });

  it.each([
    ["an anonymous assertion", "<1> (x' = 1) <=> FALSE OBVIOUS", "ENABLEDaxioms"],
    [
      "a nested SUFFICES",
      "<1>1. (x' = 1) <=> FALSE\n<2> SUFFICES TRUE OBVIOUS\n<2> QED OBVIOUS",
      "<1>1, ENABLEDaxioms",
    ],
  ])("tracks an action assumption through %s after HIDE", (_name, assertion, methods) => {
    const directory = writeModule(
      "Test",
      `---- MODULE Test ----\nEXTENDS TLAPS\nVARIABLE x\nTHEOREM ASSUME (x' = 1) <=> FALSE PROVE (ENABLED (x' = 1)) <=> (ENABLED FALSE)\n${assertion}\n<1> HIDE (x' = 1) <=> FALSE\n<1> QED BY ${methods}\n====\n`,
    );
    const result = runTlapmIn(directory, [...PROVE, "--method", "zenon", "Test.tla"]);
    expect(result.stderr).toContain("@!!reason:ENABLEDaxioms depends on assumptions of level > 1");
  });

  it.each([
    [
      "a defined assumption",
      "P == (x' = 1) <=> FALSE\nTHEOREM ASSUME P PROVE (ENABLED (x' = 1)) <=> (ENABLED FALSE) BY ENABLEDaxioms DEF P",
    ],
    [
      "a cited assumption",
      "ASSUME P == (x' = 1) <=> FALSE\nTHEOREM (ENABLED (x' = 1)) <=> (ENABLED FALSE) BY ONLY P, ENABLEDaxioms",
    ],
    [
      "a pragma",
      "P == (x' = 1) <=> FALSE (*{ by (prover:\"enabledaxioms\") }*)\nTHEOREM ASSUME P PROVE (ENABLED (x' = 1)) <=> (ENABLED FALSE) OBVIOUS",
    ],
    [
      "a USE step",
      "THEOREM ASSUME (x' = 1) <=> FALSE PROVE (ENABLED (x' = 1)) <=> (ENABLED FALSE)\n<1> USE ENABLEDaxioms\n<1> USE (ENABLED (x' = 1)) <=> (ENABLED FALSE)\n<1> HIDE ENABLEDaxioms\n<1> QED OBVIOUS",
    ],
    [
      "a module USE",
      "ASSUME P == (x' = 1) <=> FALSE\nUSE P\nUSE ENABLEDaxioms\nUSE (ENABLED (x' = 1)) <=> (ENABLED FALSE)\nHIDE ENABLEDaxioms\nTHEOREM (ENABLED (x' = 1)) <=> (ENABLED FALSE) OBVIOUS",
    ],
  ])("checks an action premise in %s before applying ENABLEDaxioms", (_name, proof) => {
    const directory = writeModule(
      "Test",
      `---- MODULE Test ----\nEXTENDS TLAPS\nVARIABLE x\n${proof}\n====\n`,
    );
    const result = runTlapmIn(directory, [...PROVE, "--method", "zenon", "Test.tla"]);
    expect(result.stderr).toContain("@!!reason:ENABLEDaxioms depends on assumptions of level > 1");
  });

  it("respects a hidden module premise before applying ENABLEDaxioms", () => {
    const directory = writeModule(
      "Test",
      "---- MODULE Test ----\nEXTENDS TLAPS\nVARIABLE x\nASSUME P == x' = x'\nUSE P\nHIDE P\nTHEOREM ASSUME (x = 1) <=> FALSE PROVE (ENABLED (x = 1)) <=> (ENABLED FALSE) BY ENABLEDaxioms\n====\n",
    );
    const result = runTlapmIn(directory, [...PROVE, "--method", "zenon", "Test.tla"]);
    expect(result.stderr).toContain("[INFO]: All 3 obligations proved.");
  });

  it("keeps a parameter under ENABLED at state level for ENABLEDaxioms", () => {
    const directory = writeModule(
      "Test",
      "---- MODULE Test ----\nEXTENDS TLAPS\nVARIABLE x\nE(a) == ENABLED a\nTHEOREM ASSUME E(x' = 1), (x = 1) <=> FALSE PROVE (ENABLED (x = 1)) <=> (ENABLED FALSE) BY ENABLEDaxioms\n====\n",
    );
    const result = runTlapmIn(directory, [...PROVE, "--method", "zenon", "Test.tla"]);
    expect(result.stderr).toContain("[INFO]: All 2 obligations proved.");
  });

  it("allows a state-level assumption with a parameterized ENABLEDaxioms", () => {
    const directory = writeModule(
      "Test",
      '---- MODULE Test ----\nVARIABLE x\nM(p) == TRUE (*{ by (prover:@) }*)\nTHEOREM ASSUME (x = 1) <=> FALSE PROVE (ENABLED (x = 1)) <=> (ENABLED FALSE) BY M("enabledaxioms")\n====\n',
    );
    const result = runTlapmIn(directory, [...PROVE, "--method", "zenon", "Test.tla"]);
    expect(result.stderr).toContain("[INFO]: All 2 obligations proved.");
  });

  it("still answers each method from the fingerprints file", () => {
    const source = `---- MODULE Stored ----
EXTENDS Naturals, TLAPS
VARIABLE x
A == x = 1
THEOREM ENABLED A => 1 + 1 = 2
  BY ExpandENABLED, Zenon, SMT
====
`;
    const directory = writeModule("Stored", source);
    runTlapmIn(directory, [...PROVE, "Stored.tla"]);
    writeFileSync(join(directory, "Stored.tla"), source.replace("A == x = 1", "A == x' = 1"));
    const result = runTlapmIn(directory, [...PROVE, "Stored.tla"]);
    expect(getResultLines(result.stderr)).toEqual([
      "@!!status:to be proved",
      "@!!status:to be proved",
      "@!!status:to be proved",
      "@!!status:to be proved",
      "@!!status:failed",
      "@!!prover:expandenabled",
      "@!!meth:time-limit: inf",
      "@!!already:false",
      "PROVE  ENABLED A => 1 + 1 = 2",
      "@!!status:failed",
      "@!!prover:zenon",
      "@!!meth:time-limit: 10",
      "@!!already:true",
      "PROVE  FALSE",
      "@!!status:proved",
      "@!!prover:smt",
      "@!!meth:time-limit: 5",
      "@!!already:true",
      "@!!status:trivial",
      "@!!prover:tlapm",
      "@!!already:false",
      "@!!status:trivial",
      "@!!prover:tlapm",
      "@!!already:false",
      "@!!status:trivial",
      "@!!prover:tlapm",
      "@!!already:false",
      "[INFO]: All 4 obligations proved.",
    ]);
    expect(result.status).toBe(0);
  });

  it("writes the unflattened obligation to the theory under --noflatten", () => {
    const directory = writeModule(
      "Unflattened",
      `---- MODULE Unflattened ----
EXTENDS TLAPS
THEOREM ASSUME NEW P, NEW Q, NEW R, (P /\\ Q) /\\ R PROVE (R /\\ Q) /\\ P
  BY Zenon
====
`,
    );
    runTlapmIn(directory, [...PROVE, "--noflatten", "Unflattened.tla"]);
    expect(
      readFileSync(join(directory, ".tlacache/Unflattened.tlaps/Unflattened.thy"), "utf8")
        .split("\n")
        .filter((line) => /^(fixes|assumes|shows) /.test(line)),
    ).toEqual([
      "fixes a_CONSTANTunde_Punde_a",
      "fixes a_CONSTANTunde_Qunde_a",
      "fixes a_CONSTANTunde_Runde_a",
      'assumes v\'7: "(((((a_CONSTANTunde_Punde_a) \\<and> (a_CONSTANTunde_Qunde_a))) \\<and> (a_CONSTANTunde_Runde_a)))"',
      'assumes v\'8: "(TRUE)"',
      'shows "(((((a_CONSTANTunde_Runde_a) \\<and> (a_CONSTANTunde_Qunde_a))) \\<and> (a_CONSTANTunde_Punde_a)))"(is "PROP ?ob\'1")',
    ]);
  });
});
