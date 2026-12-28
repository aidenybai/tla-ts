import { describe, expect, it } from "vite-plus/test";
import { createStepEngineHarness, getCounts } from "./step-engine-harness";

const harness = createStepEngineHarness();

const checkBothEngines = async (start: string, body: string) => {
  const source = `let isDone = false;
export const run = ${start} => {
  if (isDone) return;
  isDone = true;
  ${body}
};
`;
  const settings = { config: "CHECK_DEADLOCK FALSE" };
  const native = await harness.checkModel(source, "differential", undefined, undefined, settings);
  const plain = await harness.checkModel(source, "off", undefined, undefined, settings);
  expect(getCounts(native)).toEqual(getCounts(plain));
  return native;
};

const VALUES = [
  "Date.now()",
  "performance.now()",
  "Math.random()",
  "Math.random().toString(36).slice(2)",
];

describe.each(VALUES)("gives %s", (value) => {
  it.each([
    ["an async function returns it", `const got = await read();`],
    ["Promise.resolve takes it", `const got = await Promise.resolve(${value});`],
    [
      "a promise's executor resolves to it",
      `const got = await new Promise((resolve) => resolve(${value}));`,
    ],
    ["Promise.all takes its promise", `const got = (await Promise.all([read(), 1]))[0];`],
    [
      "Promise.race takes its promise",
      `const got = await Promise.race([read(), new Promise(() => {})]);`,
    ],
    [
      "Promise.allSettled takes its promise",
      `const got = ((await Promise.allSettled([read()]))[0] as any).value;`,
    ],
    [
      "Promise.allSettled takes a promise rejected with it",
      `const got = ((await Promise.allSettled([Promise.reject(${value})]))[0] as any).reason;`,
    ],
    [
      "Promise.any takes a promise rejected with it",
      `const got = await Promise.any([Promise.reject(${value})]).catch((error: any) => error.errors[0]);`,
    ],
    ["a finally passes it on", `const got = await read().finally(() => 1);`],
    [
      "a finally passes it on as a reason",
      `const got = await Promise.reject(${value}).finally(() => 1).catch((reason: unknown) => reason);`,
    ],
    ["a then passes it on", `const got = await read().then((inner) => inner);`],
    [
      "a thenable resolves to it",
      `const got = await { then: (resolve: any) => resolve(${value}) };`,
    ],
    [
      "a thenable resolves to one it holds",
      `const got = await { at: ${value}, then(this: any, resolve: any) { resolve(this.at); } };`,
    ],
    [
      "an async generator yields it",
      `const got = (await (async function* () { yield ${value}; })().next()).value;`,
    ],
    [
      "an async generator returns its promise",
      `const got = (await (async function* () {})().return(read())).value;`,
    ],
    [
      "an async generator returns a promise rejected with it",
      `const got = await (async function* () {})().return(Promise.reject(${value})).catch((reason: unknown) => reason);`,
    ],
    [
      "a promise's executor rejects with it",
      `const got = await new Promise((_resolve, reject) => reject(${value})).catch((reason: unknown) => reason);`,
    ],
    [
      "a promise rejects with it",
      `const got = await Promise.reject(${value}).catch((reason: unknown) => reason);`,
    ],
  ])("where %s", async (_name, statement) => {
    const result = await checkBothEngines(
      "async ()",
      `const read = async () => ${value};
  ${statement}
  if (typeof got !== typeof ${value}) throw new Error("wrong");`,
    );
    expect(result.message).toBeUndefined();
    expect(result.distinct).toBe(2);
  });

  it("no equal of another type in a proxy's frozen target", async () => {
    const result = await checkBothEngines(
      "()",
      `const proxy: any = new Proxy(Object.freeze({ at: null }), { get: () => ${value} });
  try {
    proxy.at;
  } catch (error) {
    if (error instanceof TypeError) return;
  }
  throw new Error("wrong");`,
    );
    expect(result.message).toBeUndefined();
    expect(result.distinct).toBe(2);
  });

  it("no equal of another type", async () => {
    const result = await checkBothEngines(
      "()",
      `const got: any = ${value};
  const others: any[] = [null, undefined, true, 1n, Symbol.iterator, {}, typeof got === "string" ? 1 : "1"];
  for (const other of others) {
    if (got === other || other === got || !(got !== other)) throw new Error("wrong");
    switch (got) { case other: throw new Error("wrong"); }
    switch (other) { case got: throw new Error("wrong"); }
  }
  if (got == null || got == undefined || got == Symbol.iterator || Symbol.iterator == got) throw new Error("wrong");`,
    );
    expect(result.message).toBeUndefined();
    expect(result.distinct).toBe(2);
  });
});

const CLOCK_STOP = "can't tell here whether a time the host's clock gives equals another value";
const RANDOM_STOP = "a value made from Math.random";

describe.each([
  ["Date.now()", "5", CLOCK_STOP],
  ["Date.now()", "Date.now()", CLOCK_STOP],
  ["Math.random()", "0.5", RANDOM_STOP],
  ["Math.random()", "Math.random()", RANDOM_STOP],
])("still stops where %s may equal %s", (value, held, message) => {
  it.each([
    [
      "in a frozen object",
      `Object.defineProperty(Object.freeze({ at: ${held} }), "at", { value: ${value} });`,
    ],
    [
      "in a proxy's frozen target",
      `const proxy: any = new Proxy(Object.freeze({ at: ${held} }), { get: () => ${value} });
  proxy.at;`,
    ],
  ])("%s", async (_name, statement) => {
    const result = await checkBothEngines("()", statement);
    expect(result.message).toContain(message);
  });
});

it.each(["0.5", "Math.random()"])("still stops at Math.random() === %s", async (other) => {
  const result = await checkBothEngines(
    "()",
    `if (Math.random() === ${other}) throw new Error("equal");`,
  );
  expect(result.message).toContain(RANDOM_STOP);
});
