import { describe, expect, it } from "vite-plus/test";
import { check } from "../../src";
import { simulate } from "../../src/simulate";

const getSource = (init: string, invariant = "TRUE") =>
  [
    "---- MODULE Walk ----",
    "EXTENDS Naturals, TLC",
    "VARIABLE x",
    `Init == ${init}`,
    "Step(i) == x' = (x + i) % 3",
    'Next == \\E i \\in (IF PrintT("walk") THEN {1, 2} ELSE {}) : Step(i)',
    `Inv == ${invariant}`,
    "====",
  ].join("\n");

const LOW_MODULE =
  "---- MODULE Low ----\nEXTENDS Naturals\nVARIABLE y\nStart == y = 0\nSmall == y < 9\nAlways == [](y < 9)\n====";

const CONFIG = "INIT Init\nNEXT Next\nINVARIANT Inv";

// TLC prints "walk" once in each of these runs: Tool's constructor splits Next into its actions, and nothing splits it again.
describe("the description of the specification", () => {
  it("is computed once for a simulation", () => {
    const printed: string[] = [];
    simulate({
      source: getSource("x = 0"),
      config: CONFIG,
      seed: 0n,
      traceDepth: 3,
      traceCount: 2n,
      aril: 0n,
      isGenerating: false,
      scheduler: "random",
      onPrint: (text) => printed.push(text),
      onSimulation: () => {},
    });
    expect(printed).toEqual(['"walk"']);
  });

  it("is computed once for a check with coverage", async () => {
    const printed: string[] = [];
    const result = await check({
      source: getSource("x = 0"),
      config: CONFIG,
      coverage: 1,
      onPrint: (text) => printed.push(text),
    });
    expect(result.status).toBe("success");
    expect(printed).toEqual(['"walk"']);
  });

  it("is reused by TLCGet", async () => {
    const printed: string[] = [];
    const result = await check({
      source: getSource("x = 0", 'x = 2 => PrintT(TLCGet("spec").actions # {})'),
      config: CONFIG,
      coverage: 1,
      onPrint: (text) => printed.push(text),
    });
    expect(result.status).toBe("success");
    expect(printed).toEqual(['"walk"', "TRUE"]);
  });

  it("is reused by the replay of a failed initial state", async () => {
    const printed: string[] = [];
    const result = await check({
      source: getSource('x = 1 + "a"'),
      config: CONFIG,
      onPrint: (text) => printed.push(text),
    });
    expect(result.status).toBe("error");
    expect(printed).toEqual(['"walk"']);
    expect(result.failure?.trailingOutput ?? []).toEqual([]);
  });
});

describe("the record of an action keeps the field order of TLC's RecordValue, which ToString shows", () => {
  const getPrinted = async (source: string, config: string, coverage?: number) => {
    const printed: string[] = [];
    await check({ source, config, coverage, onPrint: (text) => printed.push(text) });
    return printed;
  };

  it("puts the name of the unnamed action first, though the spec's variable location sorts before it", async () => {
    expect(
      await getPrinted(
        '---- MODULE B ----\nEXTENDS Naturals, TLC\nVARIABLE location\nInit == location = 0 /\\ PrintT(ToString(TLCGet("action")))\nNext == location < 1 /\\ location\' = location + 1\n====',
        "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      ),
    ).toEqual([
      '"[name |-> \\"UnnamedAction\\", location |-> [beginLine |-> 0, beginColumn |-> 0, endLine |-> 0, endColumn |-> 0, module |-> \\"--TLA+ BUILTINS--\\"]]"',
    ]);
  });

  it("puts the fields of the spec in TLCGetSet's order, with impliedactions last", async () => {
    expect(
      await getPrinted(
        '---- MODULE E ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0 /\\ PrintT(ToString(TLCGet("spec")))\nNext == x < 1 /\\ x\' = x + 1\n====',
        "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      ),
    ).toEqual([
      '"[inits |-> {[name |-> \\"Init\\", location |-> [beginLine |-> 4, beginColumn |-> 9, endLine |-> 4, endColumn |-> 49, module |-> \\"E\\"]]}, actions |-> {[name |-> \\"Next\\", location |-> [beginLine |-> 5, beginColumn |-> 9, endLine |-> 5, endColumn |-> 27, module |-> \\"E\\"]]}, temporals |-> {}, invariants |-> {}, impliedinits |-> {}, impliedtemporals |-> {}, variables |-> {[name |-> \\"x\\", location |-> [beginLine |-> 3, beginColumn |-> 10, endLine |-> 3, endColumn |-> 10, module |-> \\"E\\"]]}, actionconstraints |-> {}, constraints |-> {}, impliedactions |-> {}]"',
    ]);
  });

  it("puts the coverage of a variable after its location", async () => {
    expect(
      await getPrinted(
        '---- MODULE V ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nNext == x < 1 /\\ x\' = x + 1\nPost == PrintT(ToString(TLCGet("spec").variables))\n====',
        "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE\nPOSTCONDITION Post",
        1,
      ),
    ).toEqual([
      '"{[name |-> \\"x\\", location |-> [beginLine |-> 3, beginColumn |-> 10, endLine |-> 3, endColumn |-> 10, module |-> \\"V\\"], coverage |-> [distinct |-> 1]]}"',
    ]);
  });

  it("puts the coverage of an action after its location and its context in the order of its parameters", async () => {
    expect(
      await getPrinted(
        '---- MODULE D ----\nEXTENDS Naturals, TLC\nVARIABLE location\nSteps == {d \\in 1..1 : TRUE}\nInit == location = 0\nMove(r, d) == location < 1 /\\ location\' = location + d\nNext == \\E r \\in {0}, d \\in Steps : Move(r, d)\nPost == PrintT(ToString(TLCGet("spec").actions))\n====',
        "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE\nPOSTCONDITION Post",
        1,
      ),
    ).toEqual([
      '"{[name |-> \\"Move\\", location |-> [beginLine |-> 6, beginColumn |-> 15, endLine |-> 6, endColumn |-> 54, module |-> \\"D\\"], coverage |-> [generated |-> 1, distinct |-> 1], context |-> [r |-> 0, d |-> 1], parameters |-> <<\\"r\\", \\"d\\">>]}"',
    ]);
  });
});

describe("the record of the specification locates and names definitions as TLC's TLCGetSet does", () => {
  it.each<[string, string, string, number | undefined, string]>([
    [
      "the substitute of each definition the configuration replaces, also one that is a constant",
      '---- MODULE R ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInv == x = x\nBound == x < 9\nTrue == 1 < 2\nZero == x = 0\nInit == x = 0\nNext == x < 1 /\\ x\' = x + 1\nPost == PrintT(ToString([field \\in {"inits", "invariants", "constraints", "actionconstraints"} |-> TLCGet("spec")[field]]))\n====',
      "INIT Init\nNEXT Next\nINVARIANT Inv\nCONSTRAINT Bound\nACTION_CONSTRAINT Bound\nPOSTCONDITION Post\nCHECK_DEADLOCK FALSE\nCONSTANTS\nInit <- Zero\nInv <- True\nBound <- True",
      undefined,
      '"[inits |-> {[name |-> \\"Zero\\", location |-> [beginLine |-> 7, beginColumn |-> 9, endLine |-> 7, endColumn |-> 13, module |-> \\"R\\"]]}, invariants |-> {[name |-> \\"True\\", location |-> [beginLine |-> 6, beginColumn |-> 9, endLine |-> 6, endColumn |-> 13, module |-> \\"R\\"]]}, constraints |-> {[name |-> \\"True\\", location |-> [beginLine |-> 6, beginColumn |-> 1, endLine |-> 6, endColumn |-> 13, module |-> \\"R\\"]]}, actionconstraints |-> {[name |-> \\"True\\", location |-> [beginLine |-> 6, beginColumn |-> 1, endLine |-> 6, endColumn |-> 13, module |-> \\"R\\"]]}]"',
    ],
    [
      "a property whose substitute is a constant under the property's own name",
      '---- MODULE P ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInv == x = x\nBound == x < 9\nTrue == 1 < 2\nInit == x = 0\nNext == x < 1 /\\ x\' = x + 1\nPost == PrintT(ToString([field \\in {"impliedinits"} |-> TLCGet("spec")[field]]))\n====',
      "INIT Init\nNEXT Next\nPROPERTY Inv\nPOSTCONDITION Post\nCHECK_DEADLOCK FALSE\nCONSTANT Inv <- True",
      undefined,
      '"[impliedinits |-> {[name |-> \\"Inv\\", location |-> [beginLine |-> 6, beginColumn |-> 9, endLine |-> 6, endColumn |-> 13, module |-> \\"P\\"]]}]"',
    ],
    [
      "a definition an unnamed INSTANCE brings in at the INSTANCE",
      '---- MODULE I ----\nEXTENDS Naturals, TLC\nVARIABLE x\nINSTANCE Low WITH y <- x\nInit == x = 0\nNext == x < 1 /\\ x\' = x + 1\nPost == PrintT(ToString([field \\in {"inits", "invariants", "constraints", "impliedinits"} |-> TLCGet("spec")[field]]))\n====',
      "INIT Start\nNEXT Next\nINVARIANT Small\nCONSTRAINT Small\nPROPERTIES Start Always\nPOSTCONDITION Post\nCHECK_DEADLOCK FALSE",
      undefined,
      '"[inits |-> {[name |-> \\"Start\\", location |-> [beginLine |-> 4, beginColumn |-> 1, endLine |-> 4, endColumn |-> 24, module |-> \\"I\\"]]}, invariants |-> {[name |-> \\"Small\\", location |-> [beginLine |-> 4, beginColumn |-> 1, endLine |-> 4, endColumn |-> 24, module |-> \\"I\\"]], [name |-> \\"Always\\", location |-> [beginLine |-> 4, beginColumn |-> 1, endLine |-> 4, endColumn |-> 24, module |-> \\"I\\"]]}, constraints |-> {[name |-> \\"Small\\", location |-> [beginLine |-> 4, beginColumn |-> 1, endLine |-> 4, endColumn |-> 24, module |-> \\"I\\"]]}, impliedinits |-> {[name |-> \\"Start\\", location |-> [beginLine |-> 4, beginColumn |-> 1, endLine |-> 4, endColumn |-> 24, module |-> \\"I\\"]]}]"',
    ],
    [
      "an initial predicate replaced by a definition of an unnamed INSTANCE at the INSTANCE",
      '---- MODULE J ----\nEXTENDS Naturals, TLC\nVARIABLE x\nINSTANCE Low WITH y <- x\nInit == x = 0\nNext == x < 1 /\\ x\' = x + 1\nPost == PrintT(ToString([field \\in {"inits"} |-> TLCGet("spec")[field]]))\n====',
      "INIT Init\nNEXT Next\nPOSTCONDITION Post\nCHECK_DEADLOCK FALSE\nCONSTANT Init <- Start",
      undefined,
      '"[inits |-> {[name |-> \\"Start\\", location |-> [beginLine |-> 4, beginColumn |-> 1, endLine |-> 4, endColumn |-> 24, module |-> \\"J\\"]]}]"',
    ],
    [
      "a constraint at its body under coverage",
      '---- MODULE C ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInv == x = x\nBound == x < 9\nTrue == 1 < 2\nInit == x = 0\nNext == x < 1 /\\ x\' = x + 1\nPost == PrintT(ToString([field \\in {"constraints"} |-> TLCGet("spec")[field]]))\n====',
      "INIT Init\nNEXT Next\nCONSTRAINT Bound\nPOSTCONDITION Post\nCHECK_DEADLOCK FALSE",
      1,
      '"[constraints |-> {[name |-> \\"Bound\\", location |-> [beginLine |-> 5, beginColumn |-> 10, endLine |-> 5, endColumn |-> 14, module |-> \\"C\\"]]}]"',
    ],
  ])("describes %s", async (_title, source, config, coverage, expected) => {
    const printed: string[] = [];
    const result = await check({
      source,
      config,
      coverage,
      onPrint: (text) => printed.push(text),
      loadModule: (name) => (name === "Low" ? LOW_MODULE : undefined),
    });
    expect([result.status, printed]).toEqual(["success", [expected]]);
  });
});
