import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { createCliHarness, runTlapmIn } from "./cli-harness";

const CLOCK = `import { TLA } from "tla";

interface State {
  hour: number;
}

export const Init = (state: State) => state.hour === 0;
export const Tick = (pre: State, post: State) => post.hour === (pre.hour === 23 ? 0 : pre.hour + 1);
export const vars = (state: State) => state.hour;
export const Spec = (state: State) => Init(state) && TLA.always(Tick, vars);
export const InDay = (state: State) => TLA.isIn(state.hour, TLA.range(0, 23));
`;

const CLOCK_PROOFS = `---- MODULE ClockProofs ----
EXTENDS Clock, TLAPS
THEOREM Spec => []InDay
<1>1. Init => InDay
  BY DEF Init, InDay
<1>2. InDay /\\ [Tick]_vars => InDay'
  BY DEF InDay, Tick, vars
<1> QED
  BY <1>1, <1>2, PTL DEF Spec
====
`;

const harness = createCliHarness();

const run = (directory: string, ...args: string[]) => {
  const result = harness.runCliWith(directory, args);
  return `${result.stdout}${result.stderr}exit ${result.status}`.replaceAll(`${directory}/`, "");
};

describe("tla translate", () => {
  let runCount = 0;

  const createDirectory = (files: Record<string, string>) => {
    runCount += 1;
    const directory = join(harness.fixtures, `translate-${runCount}`);
    mkdirSync(directory);
    for (const [name, text] of Object.entries(files)) writeFileSync(join(directory, name), text);
    return directory;
  };

  it("writes the module that a proof extends", () => {
    const directory = createDirectory({ "Clock.tla.ts": CLOCK, "ClockProofs.tla": CLOCK_PROOFS });
    expect(run(directory, "translate", "Clock.tla.ts")).toBe("Wrote Clock.tla\nexit 0");
    expect(readFileSync(join(directory, "Clock.tla"), "utf8")).toMatchInlineSnapshot(`
      "\\* Written by tla translate
      ---- MODULE Clock ----
      EXTENDS Integers, Sequences, FiniteSets

      VARIABLES hour

      Init ==
        hour = 0

      Tick ==
        hour' = (IF hour = 23 THEN 0 ELSE hour + 1)

      vars ==
        hour

      Spec ==
        Init /\\ [][Tick]_vars

      InDay ==
        hour \\in 0 .. 23

      ====
      "
    `);
    expect(runTlapmIn(directory, ["ClockProofs.tla"]).stderr).toContain(
      "All 6 obligations proved.",
    );
  });

  it("writes the module again after a change", () => {
    const directory = createDirectory({ "Clock.tla.ts": CLOCK });
    run(directory, "translate", "Clock.tla.ts");
    writeFileSync(join(directory, "Clock.tla.ts"), CLOCK.replaceAll("23", "11"));
    expect(run(directory, "translate", "Clock.tla.ts")).toBe("Wrote Clock.tla\nexit 0");
    expect(readFileSync(join(directory, "Clock.tla"), "utf8")).toContain("0 .. 11");
  });

  it("keeps a module that it didn't write", () => {
    const original = "---- MODULE Clock ----\n====\n";
    const directory = createDirectory({ "Clock.tla.ts": CLOCK, "Clock.tla": original });
    expect(run(directory, "translate", "Clock.tla.ts")).toMatchInlineSnapshot(`
      "TlaTypeScriptError: Clock.tla exists and tla translate didn't write it: move it or delete it first
      exit 255"
    `);
    expect(readFileSync(join(directory, "Clock.tla"), "utf8")).toBe(original);
  });

  it("rejects the contracts of a TypeScript module", () => {
    expect(run(join(harness.fixtures, "contracts"), "translate", "counter.tla.ts"))
      .toMatchInlineSnapshot(`
      "TlaTypeScriptError: counter.tla.ts holds contracts of a TypeScript module: tla translate writes specifications
      exit 255"
    `);
  });

  it("rejects a TypeScript program", () => {
    const directory = createDirectory({ "Clock.tla.ts": "export const tick = () => 1;\n" });
    expect(run(directory, "translate", "Clock.tla.ts")).toMatchInlineSnapshot(`
      "TlaTypeScriptError: Clock.tla.ts isn't a .tla.ts file that imports TLA
      exit 255"
    `);
  });
});

describe("a .tla.ts specification", () => {
  const check = (name: string, text: string, config: string | undefined) => {
    writeFileSync(join(harness.fixtures, `${name}.tla.ts`), text);
    if (config !== undefined) writeFileSync(join(harness.fixtures, `${name}.cfg`), config);
    const result = harness.runCliWith(".", [`${name}.tla.ts`]);
    return `${result.stdout}${result.stderr}`.replaceAll(`${harness.fixtures}/`, "");
  };

  it("imports TLA from either name of the package", () => {
    expect(
      check("Named", CLOCK.replace('"tla"', '"tla-ts"'), "SPECIFICATION Spec\nINVARIANT InDay\n"),
    ).toContain("24 distinct states found");
  });

  it("runs a program that imports something else from the package", () => {
    const text = `import { check } from "tla-ts";
export const isFunction = () => typeof check === "function";
`;
    writeFileSync(join(harness.fixtures, "Program.tla.ts"), text);
    expect(run(harness.fixtures, "translate", "Program.tla.ts")).toContain(
      "Program.tla.ts isn't a .tla.ts file that imports TLA",
    );
  });

  it("needs a .cfg file", () => {
    expect(check("Alone", CLOCK, undefined)).toMatchInlineSnapshot(`
      "TlaTypeScriptError: Write Alone.cfg, which says what to check
      "
    `);
  });

  it("appends to an array that a condition picks", () => {
    const text = `import { TLA } from "tla";
export const First = [true, false].map((isLong) => [...(isLong ? [1, 2] : [3]), ...[4]]);
TLA.assume(TLA.eq(First, [[1, 2, 4], [3, 4]]));
`;
    expect(check("Joined", text, "")).toContain("No error has been found");
  });

  it("rejects an imported function that calls itself", () => {
    writeFileSync(
      join(harness.fixtures, "Sums.tla.ts"),
      `import { TLA } from "tla";
export const Sum: TLA.Function<number, number> = TLA.mapsTo(TLA.Nat, (index) => index === 0 ? 0 : TLA.apply(Sum, index - 1) + index);
`,
    );
    const text = `import { Sum } from "./Sums.tla";
import { TLA } from "tla";
TLA.assume(TLA.apply(Sum, 4) === 10);
`;
    expect(check("Total", text, "")).toContain("tla-ts can't expand Sum, which calls itself");
  });

  it("names a field that starts with an underscore", () => {
    const text = `import { TLA } from "tla";
const some = { _tag: "Some", value: 1 };
TLA.assume(some._tag === "Some" && { ...some, _tag: "None" }._tag === "None");
`;
    expect(check("Tagged", text, "")).toContain("No error has been found");
  });

  it.each([
    ["export const Len = 1;", "TLA+ can't define the name Len: rename it"],
    ["export const $next = 1;", "TLA+ can't define the name $next: rename it"],
    ["export interface State { IF: number }", "TLA+ can't define the name IF: rename it"],
    [
      "export interface State { hour: number }\nexport const hour = 1;",
      "hour is both a definition and a field of State: rename one of them",
    ],
    ["export const pair = { IF: 1 };", "TLA+ can't name a field IF: rename it"],
  ])("rejects a name that TLA+ can't hold: %s", (code, message) => {
    expect(
      check("Names", `import { TLA } from "tla";\nTLA.assume(true);\n${code}\n`, ""),
    ).toContain(message);
  });
});
