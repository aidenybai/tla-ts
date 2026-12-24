import { describe, expect, it } from "vite-plus/test";
import { compile } from "../../src";
import {
  applySymbolic,
  createInteger,
  createSymbols,
  getSymbolic,
} from "../../src/typescript/spec/proof-symbols";
import {
  createTracer,
  evaluateCall,
  tracePaths,
  type Tracer,
} from "../../src/typescript/spec/proof-trace";
import {
  applyFunction,
  createRecord,
  createTuple,
  getFunctionDomain,
  type Value,
} from "../../src/values";

const FILL = `let count = 0;
export const fill = () => {
  while (count < 10) count += 1;
};
export const isBounded = () => count <= 10;
`;

const getModel = (tracer: Tracer) => {
  const integer = createInteger(tracer.symbols, "c");
  const value = createRecord([
    ["k", "int"],
    ["neg", applySymbolic(tracer.symbols, "<", [integer, 0]) ?? false],
    ["i", integer],
    ["m", createTuple([])],
    ["e", 0],
  ]);
  return createRecord([
    [
      "count",
      createRecord([
        ["type", "number"],
        ["value", value],
      ]),
    ],
  ]);
};

const getCountText = (tracer: Tracer, result: Value) =>
  getFunctionDomain(result).map((model) => {
    const count = applyFunction(applyFunction(applyFunction(model, "count"), "value"), "i");
    const symbolic = getSymbolic(tracer.symbols, count);
    return symbolic?.kind === "Integer" ? symbolic.text : String(count);
  });

describe("proof traces of compiled specs", () => {
  it("traces each path of a while loop through the evaluator that check uses", async () => {
    const tracer = createTracer(await compile({ source: FILL, fileName: "fill.ts" }));
    const paths = tracePaths(
      tracer,
      "Step1",
      () => evaluateCall(tracer, "Step1", [createTuple([getModel(tracer)])]),
      new Map([["c", { low: 0, high: 9 }]]),
      20,
    );
    expect(paths.flatMap((path) => getCountText(tracer, path.result)).toSorted()).toEqual(
      Array.from({ length: 10 }, (_value, index) => `c + ${index + 1}`).toSorted(),
    );
    expect(paths.map((path) => path.decisions.at(-1)?.value)).toContain(false);
  });

  it("finds no successor where the loop's condition fails at once", async () => {
    const tracer = createTracer(await compile({ source: FILL, fileName: "fill.ts" }));
    const paths = tracePaths(
      tracer,
      "Step1",
      () => evaluateCall(tracer, "Step1", [createTuple([getModel(tracer)])]),
      new Map([["c", { low: 10, high: 1000 }]]),
      20,
    );
    expect(paths.map((path) => getCountText(tracer, path.result))).toEqual([[]]);
    expect(paths[0].calls.map((call) => call.operator)).toEqual(["Step1"]);
  });

  it("keeps a negated integer and the text of a symbol as terms", () => {
    const symbols = createSymbols();
    const count = createInteger(symbols, "c", 1);
    const negated = applySymbolic(symbols, "-.", [count]) ?? false;
    expect(getSymbolic(symbols, negated)).toMatchObject({ kind: "Integer", text: "-1 - c" });
    const list = createTuple([count]);
    const text = applySymbolic(symbols, "ToString", [list]) ?? false;
    expect(getSymbolic(symbols, text)).toEqual({ kind: "Text", value: list });
    expect(applySymbolic(symbols, "ToString", [createTuple([1])])).toBeUndefined();
  });
});
