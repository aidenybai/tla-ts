import { describe, expect, it } from "vite-plus/test";
import { check } from "../../src";
import { checkDepthFirst } from "../../src/dfid";
import { simulate } from "../../src/simulate";

interface Model {
  next: string;
  initial?: string;
  definitions?: string;
  properties?: string;
  config?: string;
}

interface SimulationMode {
  isGenerating: boolean;
}

const STEP = "x < 3 /\\ x' = x + 1";
const LEVELS = `PrintT(<<TLCGet("level"), TLCGet("level")'>>)`;

const getModel = (model: Model) => ({
  source: `---- MODULE M ----\nEXTENDS Naturals, Sequences, TLC, TLCExt\nVARIABLE x\nInit == x = 0${model.initial ?? ""}\n${model.definitions ?? ""}\nNext == ${model.next}\nInv == x < 2\n${model.properties ?? ""}\n====`,
  config: `${model.config ?? "INIT Init\nNEXT Next"}\nCHECK_DEADLOCK FALSE`,
});

const printBreadthFirst = async (model: Model, coverage?: number) => {
  const prints: string[] = [];
  const result = await check({
    ...getModel(model),
    coverage,
    onPrint: (text) => prints.push(text),
  });
  return { status: result.status, prints };
};

const printDepthFirst = (model: Model) => {
  const prints: string[] = [];
  const status = checkDepthFirst({
    ...getModel(model),
    maxDepth: 6,
    onPrint: (text) => prints.push(text),
    onOutput: () => {},
  });
  return { status, prints };
};

const printSimulated = (model: Model, mode: SimulationMode) => {
  const prints: string[] = [];
  const status = simulate({
    ...getModel(model),
    seed: 1n,
    traceDepth: 6,
    traceCount: 1n,
    aril: 0n,
    isGenerating: mode.isGenerating,
    scheduler: "random",
    onSimulation: () => {},
    onPrint: (text) => prints.push(text),
  });
  return { status, prints };
};

describe("ENABLED reads a successor as TLC's TLCStateFun, which has no predecessor", () => {
  it.each([undefined, 0])("with coverage %s", async (coverage) => {
    const next = `${STEP} /\\ ENABLED (x' = x + 1 /\\ ${LEVELS})`;
    expect((await printBreadthFirst({ next }, coverage)).prints).toEqual([
      "<<1, 1>>",
      "<<2, 1>>",
      "<<3, 1>>",
    ]);
  });

  it.each([
    {
      name: "breadth-first search",
      getResult: async (model: Model) => {
        const result = await printBreadthFirst(model);
        return { isPassed: result.status === "success", prints: result.prints };
      },
    },
    {
      name: "depth-first search",
      getResult: (model: Model) => {
        const result = printDepthFirst(model);
        return { isPassed: result.status === 0, prints: result.prints };
      },
    },
    {
      name: "-simulate",
      getResult: (model: Model) => {
        const result = printSimulated(model, { isGenerating: false });
        return { isPassed: result.status === 0, prints: result.prints };
      },
    },
    {
      name: "-generate",
      getResult: (model: Model) => {
        const result = printSimulated(model, { isGenerating: true });
        return { isPassed: result.status === 0, prints: result.prints };
      },
    },
  ])("in $name", async (example) => {
    const config = "INIT Init\nNEXT Next\nINVARIANT Inv";
    const getNext = (condition: string) => `${STEP} /\\ ENABLED (x' = x + 1 /\\ ${condition})`;
    const levels = await example.getResult({ next: getNext(LEVELS) });
    expect([...new Set(levels.prints)]).toEqual(["<<1, 1>>", "<<2, 1>>", "<<3, 1>>"]);
    for (const [condition, isPassed] of [
      [`TLCGet("level")' > 1`, true],
      [`TLCGet("level")' = 1 /\\ TLCGet("level") = x + 1`, false],
      ["Len(Trace') > 1", true],
      ["Len(Trace') = 1 /\\ Trace'[1].x = x'", false],
    ] as const) {
      const result = await example.getResult({ next: getNext(condition), config });
      expect([condition, result.isPassed]).toEqual([condition, isPassed]);
    }
  });

  it.each([
    {
      name: "a nested ENABLED",
      next: `${STEP} /\\ ENABLED (x' = x + 1 /\\ ENABLED (x' = x + 2 /\\ ${LEVELS}))`,
    },
    {
      name: "a primed ENABLED inside another",
      next: `${STEP} /\\ ENABLED (x' = x + 1 /\\ (ENABLED (x' = x + 2 /\\ ${LEVELS}))')`,
      prints: ["<<1, 1>>", "<<1, 1>>", "<<1, 1>>"],
    },
    {
      name: "an operator",
      next: `${STEP} /\\ Can`,
      definitions: `Try == x' = x + 1 /\\ ${LEVELS}\nCan == ENABLED Try`,
    },
    {
      name: "a LET",
      next: `${STEP} /\\ ENABLED (LET now == TLCGet("level") then == TLCGet("level")' IN x' = x + 1 /\\ PrintT(<<now, then>>))`,
    },
  ])("in $name", async (example) => {
    expect(
      (await printBreadthFirst({ next: example.next, definitions: example.definitions })).prints,
    ).toEqual(example.prints ?? ["<<1, 1>>", "<<2, 1>>", "<<3, 1>>"]);
  });

  it.each([
    {
      name: "a LET",
      next: `${STEP} /\\ LET now == TLCGet("level") IN ENABLED (x' = x + 1 /\\ PrintT(<<now, TLCGet("level")'>>))`,
    },
    {
      name: "an argument",
      next: `${STEP} /\\ Can(TLCGet("level"))`,
      definitions: `Can(now) == ENABLED (x' = x + 1 /\\ PrintT(<<now, TLCGet("level")'>>))`,
    },
  ])(
    "but keeps the current level for $name bound outside ENABLED and first read in it",
    async (example) => {
      expect(
        (await printBreadthFirst({ next: example.next, definitions: example.definitions })).prints,
      ).toEqual(["<<1, 1>>", "<<2, 1>>", "<<3, 1>>"]);
    },
  );

  it("but keeps level 0 for the current state in the initial predicate, as outside ENABLED", async () => {
    expect(
      (await printBreadthFirst({ next: STEP, initial: ` /\\ ENABLED (x' = x + 1 /\\ ${LEVELS})` }))
        .prints,
    ).toEqual(["<<0, 1>>"]);
  });

  it("in a primed ENABLED of an action property, where the successor is the current state", async () => {
    expect(
      (
        await printBreadthFirst({
          next: STEP,
          properties: `Ask == [][(ENABLED (x' = x + 1 /\\ ${LEVELS}))']_x`,
          config: "INIT Init\nNEXT Next\nPROPERTY Ask",
        })
      ).prints,
    ).toEqual(["<<2, 1>>", "<<3, 1>>", "<<4, 1>>"]);
  });

  it.each(["WF", "SF"])("and so never takes an action as enabled under %s", async (fairness) => {
    const late = `TLCGet("level")' > 1`;
    const long = "Len(Trace') > 1";
    for (const [definitions, action, status] of [
      ["", STEP, "success"],
      ["", `${STEP} /\\ TLCGet("level") > x`, "success"],
      ["", `${STEP} /\\ ${late}`, "liveness-violation"],
      ["", `${STEP} /\\ ${long}`, "liveness-violation"],
      ["", `${STEP} /\\ ~UNCHANGED TLCGet("level")`, "liveness-violation"],
      ["", `${STEP} /\\ TLCGet("level")' = 1`, "success"],
      ["", `${STEP} /\\ Len(Trace') = 1`, "success"],
      [`Late == ${late}\nMove == ${STEP} /\\ Late`, "Move", "liveness-violation"],
      [`Long == ${long}\nMove == ${STEP} /\\ Long`, "Move", "liveness-violation"],
      ['Key == "level"', `${STEP} /\\ TLCGet(Key)' > 1`, "liveness-violation"],
      ["", `LET isLate == ${late} IN ${STEP} /\\ isLate`, "liveness-violation"],
      ["", `LET isLong == ${long} IN ${STEP} /\\ isLong`, "liveness-violation"],
    ]) {
      const result = await printBreadthFirst({
        next: action,
        definitions,
        properties: `Spec == Init /\\ [][Next]_x /\\ ${fairness}_x(Next)\nLive == <>(x = 3)`,
        config: "SPECIFICATION Spec\nPROPERTY Live",
      });
      expect([definitions, action, result.status]).toEqual([definitions, action, status]);
    }
  });
});

it("reads the level of the current state for a primed level in ENABLED with version 1.7.4, as TLC 1.7.4 does", async () => {
  const prints: string[] = [];
  await check({
    ...getModel({ next: `${STEP} /\\ ENABLED (x' = x + 1 /\\ ${LEVELS})` }),
    source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nNext == ${STEP} /\\ ENABLED (x' = x + 1 /\\ ${LEVELS})\n====`,
    version: "1.7.4",
    onPrint: (text) => prints.push(text),
  });
  expect(prints).toEqual(["<<1, 1>>", "<<2, 2>>", "<<3, 3>>"]);
});
