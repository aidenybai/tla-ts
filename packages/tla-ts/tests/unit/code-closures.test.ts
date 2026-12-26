import { describe, expect, it } from "vite-plus/test";
import { createClosures, createRunClosure } from "../../src/code-closures";
import { getReturn } from "../../src/generated-code";
import { UnsupportedRule } from "../../src/rule-syntax";
import { createRecord, isEqualLikeTlc } from "../../src/values";

const PARAMETERS = "H, X, startup, R";

const createInputs = () => {
  const seen: unknown[] = [];
  const record = createRecord([
    ["depth", 7],
    ["kind", "open"],
  ]);
  const add = {
    evaluate: (values: number[], context: unknown) => {
      seen.push(context);
      return values[0] + values[1];
    },
    evaluateBinary: isEqualLikeTlc,
  };
  const helpers = {
    condition: (value: unknown, label: unknown) => {
      if (typeof value !== "boolean") throw new Error(`condition ${String(label)}`);
      return value;
    },
    junct: (value: unknown, label: unknown, index: number) => {
      if (typeof value !== "boolean") throw new Error(`junct ${String(label)} ${index}`);
      return value;
    },
    lazy: (evaluate: () => unknown) => evaluate,
    note: (...values: unknown[]) => {
      seen.push(values);
      return values.length;
    },
  };
  const slot = {
    base: 10,
    call(first: number, second = 0) {
      return this.base + first + second;
    },
  };
  const slots: number[] = [];
  if (typeof record === "object" && record.kind === "Function") slots[record.shape] = 0;
  return {
    seen,
    inputs: [
      helpers,
      [add, record, slots, () => "selected", slot, "open", "label", [5, 6, 7]],
      [undefined, 4],
      { context: "context" },
    ],
  };
};

const run = (create: InstanceType<FunctionConstructor>, args: unknown[]) => {
  const created = createInputs();
  const seen = created.seen;
  try {
    const result = create(...created.inputs);
    return { result: typeof result === "function" ? result(...args) : result, seen };
  } catch (error) {
    return { error: error instanceof Error ? error.message : error, seen };
  }
};

const FIELD = (value: string) =>
  `(l1 = ${value}, l1.shape > 0 && (l2 = X[2][l1.shape]) >= 0 ? l1.range[l2] : X[3](l1))`;

const CASES: [name: string, source: string, ...args: unknown[]][] = [
  [
    "a loop that restarts",
    "return function F(n0, n1) { for (;;) { const n2 = n0; const n3 = n1; if (H.condition(n2 === 0, X[6])) { return n3; } else { { const n4 = n2 - 1; const n5 = n3 + n2; n0 = n4; n1 = n5; continue; } } } };",
    5,
    0,
  ],
  [
    "a copy whose source changes afterwards",
    "return function F(n0) { const n1 = n0; n0 = n0 + 1; return H.note(n1, n0); };",
    5,
  ],
  [
    "a copy that changes after its source is read",
    "return function F(n0) { let n1 = n0; n1 = n1 + 1; return H.note(n1, n0); };",
    5,
  ],
  [
    "a copy that a function captures",
    "return function F(n0) { for (;;) { const n1 = n0; const n2 = (n3) => { return n1 + n3; }; return n2(n0); } };",
    5,
  ],
  [
    "a loop that only returns, around a returned result",
    "return function F(n0) { for (;;) { const n1 = n0; if (n1 === 5) { { const n2 = n1 + 1; return n2; } } else { return n1; } } };",
    5,
  ],
  [
    "a loop that breaks before its return",
    "return function F(n0) { for (;;) { if (n0 === 5) { break; } return 1; } return 2; };",
    5,
  ],
  [
    "a field of a record",
    `return function F(n0) { let l1, l2; return ${FIELD("n0")}; };`,
    createInputs().inputs[1],
  ],
  ["a field that a record lacks", `return function F() { let l1, l2; return ${FIELD("X[7]")}; };`],
  [
    "a field compared with a string",
    `return function F() { let l1, l2; return H.condition(X[0].evaluateBinary(${FIELD("X[1]")}, X[5]), X[6]) ? "yes" : "no"; };`,
  ],
  [
    "a condition that isn't a boolean",
    "return function F(n0) { return H.condition(n0, X[6]) ? 1 : 2; };",
    3,
  ],
  [
    "junctions",
    "return function F(n0) { return H.condition((H.junct(n0 > 1, X[6], 0) && H.junct(n0, X[6], 1)), X[6]) ? 1 : 2; };",
    3,
  ],
  [
    "an operator of several values",
    "return function F(n0) { return X[0].evaluate([n0, 2], R.context); };",
    3,
  ],
  [
    "a method that reads this",
    "return function F(n0) { return [X[4].call(n0), X[4].call(n0, 5)]; };",
    3,
  ],
  [
    "each turn's own captured variable",
    'return function F() { const n1 = []; for (let n2 = 0, n3 = 3; n2 < n3; n2++) { const n4 = X[7][n2]; let l5; l5 = n4 + 1; n1["push"]; H.note(() => n4, l5); } return n1; };',
  ],
  [
    "a captured variable that changes",
    "return function F(n0) { let l1; const n2 = H.lazy(() => l1); l1 = n0; const n3 = n2(); l1 = 9; return [n3, n2()]; };",
    3,
  ],
  [
    "a captured parameter that changes",
    "return function F(n0) { const n1 = () => n0; n0 = n0 + 1; return n1(); };",
    3,
  ],
  [
    "functions in functions",
    "return function F(n0) { return ((n1) => ((n2) => n0 + n1 + n2)(3))(2); };",
    1,
  ],
  [
    "an early return from a loop",
    "return function F(n0) { return (() => { for (let n1 = 0; n1 < 3; n1++) { if (X[7][n1] === n0) return n1; else if (n1 === 1) break; } return -1; })(); };",
    6,
  ],
  [
    "a break",
    "return function F(n0) { return (() => { for (let n1 = 0; n1 < 3; n1++) { if (X[7][n1] === n0) return n1; else if (n1 === 1) break; } return -1; })(); };",
    7,
  ],
  [
    "a value computed once",
    "return function F() { let primed; return [(primed ??= H.note(1)), (primed ??= H.note(2))]; };",
  ],
  [
    "missing values",
    "return function F(n0) { return [startup[0] ?? 1, startup[1] ?? 1, n0?.[0]]; };",
  ],
  [
    "types and strings",
    'return function F(n0) { return [typeof n0, typeof n0 === "string" && !(n0 === "a\\"b"), "\\u0041;{}"]; };',
    "text",
  ],
  [
    "functions with names",
    "function helper0(n0, n1) { return n0 + helper1(n1); } function helper1(n0) { return n0 + 1; } return (n0) => helper0(n0, 2);",
    3,
  ],
  ["an object", 'return function F(n0) { return { kind: "Operator", arity: n0 }; };', 2],
  [
    "a map of an array",
    "return function F(n0) { return X[7].map((n1) => { let l2; l2 = n1 + n0; return l2; }); };",
    1,
  ],
  [
    "a stored result",
    "return function F(n0) { { const result = H.note(n0); return result; } };",
    4,
  ],
  ["many arguments", "return function F(n0) { return H.note(n0, 1, 2, 3, 4, 5, 6); };", 0],
];

describe("createClosures", () => {
  it.each(CASES)("runs %s as JavaScript does", (_name, body, ...args) => {
    const source = `"use strict";\n${body}`;
    const expected = run(new Function(...PARAMETERS.split(", "), source), args);
    const actual = run(createClosures({ parameters: PARAMETERS, source }), args);
    const call = (value: unknown): unknown =>
      typeof value === "function" ? value() : Array.isArray(value) ? value.map(call) : value;
    expect(call(actual.seen)).toEqual(call(expected.seen));
    expect(actual.result).toEqual(expected.result);
    expect(actual.error).toEqual(expected.error);
  });

  it.each([
    ["JavaScript", (source: string) => new Function("R", source)],
    ["closures", (source: string) => createClosures({ parameters: "R", source })],
  ])("overflows the stack in strict %s for an endless recursion", (_name, compile) => {
    const body = getReturn("self(self, count + 1)");
    const endless = compile(`"use strict";\nreturn (self, count) => ${body};`)([]);
    expect(() => endless(endless, 0)).toThrow(RangeError);
  });

  it("refuses a loop variable that a function captures", () => {
    const source = "for (let n0 = 0; n0 < 2; n0++) { H.note(() => n0); }";
    expect(() => createClosures({ parameters: PARAMETERS, source })).toThrow(UnsupportedRule);
  });
});

class Completion {
  readonly type: string;
  readonly value: unknown;

  constructor(type: string, value: unknown) {
    this.type = type;
    this.value = value;
  }
}

const HELPERS = {
  A: Symbol("abrupt"),
  Completion,
  double: (value: number) => value * 2,
  update: (value: number, change: (old: number) => number) => change(value),
};

const FRAGMENT_CASES: [name: string, parameters: string, source: string, ...args: unknown[]][] = [
  ["a local variable", "H,R,l0,l1", '"use strict";var l2,l3;l2=H.double(l1);return (l3=l2,l3)', 4],
  ["an early return", "H,R,l0,l1", "var l2;if((l2=l1)===H.A)return H.A;return R[0]", 1],
  ["a construction", "H,R,l0,l1", 'return new H.Completion("normal",H.double(l1))', 3],
  ["null", "H,R,l0,l1", "return l1===null", null],
  [
    "a function that writes a variable around it",
    "H,R,l0,l1",
    "var l2;function f0() { let record = l1; record = H.update(record, (old) => { l2 = old; return H.double(l2); }); return record; }return [f0(), l2]",
    5,
  ],
  ["a call of another fragment", "H,R,l0,l1", "return R[1].run(H,R[1].refs,l0,l1)", 6],
  ["a loop with a limit", "H,R,l0,l1,lB", "for(;;){l1=H.double(l1);if(--lB===0)return l1;}", 1, 5],
];

describe("createRunClosure", () => {
  it.each(FRAGMENT_CASES)("runs %s as JavaScript does", (_name, parameters, source, ...args) => {
    const other = {
      refs: ["other"],
      run: (_helpers: unknown, refs: unknown[], _state: unknown, value: unknown) => [refs, value],
    };
    const references = [7, other];
    const expected = new Function(parameters, source)(HELPERS, references, "state", ...args);
    const actual = createRunClosure({ parameters, source }, HELPERS)(
      HELPERS,
      references,
      "state",
      ...args,
    );
    expect(actual).toEqual(expected);
  });
});
