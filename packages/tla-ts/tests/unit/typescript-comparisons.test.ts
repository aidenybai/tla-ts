import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { compileTypeScriptFile } from "../../src/cli/typescript";
import { check } from "../../src/parallel";
import { copyFixtures, runCli, runNode } from "./typescript-cli-harness";

const HEADER = `import assert from "node:assert";
const log: unknown[] = [];
const methods = [assert.deepEqual, assert.deepStrictEqual, assert.partialDeepStrictEqual, assert.notDeepEqual, assert.notDeepStrictEqual];
const compare = (left: unknown, right: unknown) => {
  let text = "";
  for (const method of methods) {
    for (const [first, second] of [[left, right], [right, left]]) {
      try {
        method(first, second);
        text += "+";
      } catch (error) {
        text += Object(error).code === "ERR_ASSERTION" ? "-" : Object(error).name;
      }
    }
  }
  log.push(text);
};
`;

const checkFile = async (source: string, file: string) => {
  const path = join(copyFixtures("passing"), file);
  writeFileSync(path, source);
  const result = await check({ ...(await compileTypeScriptFile(path)), onPrint: () => {} });
  return { path, result };
};

const checkWithCli = (source: string, args: readonly string[] = []) => {
  const directory = copyFixtures("passing");
  writeFileSync(join(directory, "model.ts"), source);
  return runCli(directory, [...args, "model.ts"]);
};

const expectAsNode = async (lines: readonly string[], least = lines.length) => {
  const source = `${HEADER}${lines.join("\n")}\nthrow new Error("BEGIN " + log.join() + " END");\n`;
  const checked = await checkFile(source, "log.mts");
  const getLog = (text = "") => /BEGIN (\S*) END/.exec(text)?.[1].split(",") ?? [];
  const expected = getLog(runNode(join(checked.path, ".."), "log.mts").stderr);
  expect(expected.length).toBeGreaterThanOrEqual(least);
  expect(getLog(checked.result.failure?.message)).toEqual(expected);
};

const comparePairs = (pairs: readonly string[]) =>
  expectAsNode(pairs.map((pair) => `compare(${pair});`));

describe("node:assert's deep comparison, run from Node's own source", () => {
  it("compares numbers, objects and their keys as Node does", async () => {
    await comparePairs([
      '1, "1"',
      "0, -0",
      "NaN, NaN",
      "null, undefined",
      "{ a: 1, b: { c: [1, 2] } }, { b: { c: [1, 2] }, a: 1 }",
      '{ a: 1 }, { a: "1" }',
      "{ a: 1 }, { a: 1, b: undefined }",
      "{ a: undefined }, { b: undefined }",
      "{ [Symbol.iterator]: 1 }, { [Symbol.iterator]: 2 }",
      "Object.defineProperty({}, 'hidden', { value: 1 }), {}",
      "Object.create(null), {}",
      "new (class One { held = 1; })(), new (class Two { held = 1; })()",
      "{ constructor: 1 }, { constructor: 1 }",
      '{ [Symbol.toStringTag]: "T" }, {}',
      "() => 1, () => 1",
    ]);
  });

  it("compares arrays as Node does", async () => {
    await comparePairs([
      "[1, 2, 3], [1, 2, 3]",
      "[1, 2, 3], [3, 2, 1]",
      "[1, 2, 3], [1, 3]",
      "[], {}",
      "[1, , 3], [1, undefined, 3]",
      "[, 1, , 2], [, 1, 3, 2]",
      "Object.assign([1], { x: 1 }), [1]",
      "Object.assign([1], { [Symbol.iterator]: 1 }), [1]",
      "Array.from({ length: 600 }, () => [1]), Array.from({ length: 600 }, () => [1])",
    ]);
  });

  it("compares sets and maps as Node does", async () => {
    await comparePairs([
      'new Set([1, "2"]), new Set(["1", 2])',
      "new Set([null]), new Set([undefined])",
      "new Set([{ a: 1 }, { a: 2 }, { a: 3 }]), new Set([{ a: 3 }, { a: 1 }, { a: 2 }])",
      "new Set([{ a: 1 }, { a: 2 }, { a: 3 }]), new Set([{ a: 3 }, { a: 1 }, { a: 1 }])",
      "new Set([{ a: 1 }, 1, null, [2], { b: 1 }]), new Set([[2], { a: 1 }, 1])",
      'new Map([[1, "2"]]), new Map([["1", 2]])',
      "new Map([[{ a: 1 }, 1], [{ a: 2 }, 2]]), new Map([[{ a: 2 }, 2], [{ a: 1 }, 1]])",
      "new Map([[{ a: 1 }, 1], [{ a: 2 }, 2]]), new Map([[{ a: 2 }, 1], [{ a: 1 }, 2]])",
      "new Map([[null, 1], [undefined, 2]]), new Map([[undefined, 1], [null, 2]])",
      "new Set([1]), new Map([[1, 1]])",
    ]);
  });

  it("compares errors, dates, regular expressions and boxed values as Node does", async () => {
    await comparePairs([
      'new Error("a"), new Error("a")',
      'new Error("a"), new Error("b")',
      'new TypeError("a"), new RangeError("a")',
      'new Error("a", { cause: undefined }), new Error("a")',
      'new Error("a"), { message: "a" }',
      'Object.setPrototypeOf(new Error("a"), null), Object.setPrototypeOf(new Error("a"), null)',
      'Object.setPrototypeOf(new Error("a"), null), Object.setPrototypeOf(new Error("b"), null)',
      "new Date(5), new Date(6)",
      "new Date(NaN), new Date(NaN)",
      "/a/g, /a/i",
      "/a/g, Object.assign(/a/g, { lastIndex: 1 })",
      "Object(0), Object(-0)",
      'Object("1"), Object(1)',
      "Object(1n), Object(1n)",
      "new WeakMap(), new WeakMap()",
      "Promise.resolve(1), Promise.resolve(1)",
    ]);
  });

  it("runs the program's own getters and traps as often as Node does", async () => {
    await expectAsNode(
      [
        "let reads: string[] = [];",
        'const count = (left: unknown, right: unknown) => { reads = []; compare(left, right); log.push(reads.join("") || "none"); };',
        'class Tagged { get [Symbol.toStringTag]() { reads.push("c"); return "Tagged"; } }',
        "class Other {}",
        'const own = () => ({ get [Symbol.toStringTag]() { reads.push("o"); return "Own"; } });',
        'const hidden = () => Object.defineProperty({}, Symbol.toStringTag, { get() { reads.push("h"); return "Hidden"; } });',
        'const maker = () => ({ get constructor() { reads.push("m"); return Other; } });',
        `const spy = (target: object) => new Proxy(target, {
        get: (held, key) => { reads.push("g:" + String(key) + ";"); return Reflect.get(held, key); },
        ownKeys: (held) => { reads.push("k;"); return Reflect.ownKeys(held); },
        getOwnPropertyDescriptor: (held, key) => { reads.push("d:" + String(key) + ";"); return Reflect.getOwnPropertyDescriptor(held, key); },
        getPrototypeOf: (held) => { reads.push("p;"); return Reflect.getPrototypeOf(held); },
      });`,
        "count(new Tagged(), new Tagged());",
        "count(own(), own());",
        "count(hidden(), hidden());",
        "count(maker(), maker());",
        "count(spy({ constructor: Other }), spy({ constructor: Other }));",
        'count(spy({ a: 1, [Symbol.toStringTag]: "T" }), spy({ a: 1, [Symbol.toStringTag]: "T" }));',
      ],
      12,
    );
  });

  it("compares URLs as Node does", async () => {
    await comparePairs([
      'new URL("http://a/x"), new URL("http://a/x")',
      'new URL("http://a/x"), new URL("http://a/y")',
    ]);
  });

  it("compares bytes as Node does", async () => {
    await comparePairs([
      "new Uint8Array([1, 2, 3]), new Uint8Array([1, 3])",
      "new Uint8Array([1]), new Int8Array([1])",
      'Object.defineProperty(new Uint8Array([1]), "byteLength", { value: 2 }), new Uint8Array([1, 2])',
      "new Float32Array([0, 1]), new Float32Array([-0, 1])",
      "new Float64Array([NaN]), new Float64Array([NaN])",
      "new DataView(new Uint8Array([1, 2]).buffer, 1), new DataView(new Uint8Array([2]).buffer)",
      "new Uint8Array([1, 2, 3]).buffer, new Uint8Array([1, 3]).buffer",
      'Buffer.from("ab"), Buffer.from("ab")',
      'Buffer.from("ab"), new Uint8Array([97, 98])',
    ]);
  });

  // Node's comparison changes for the rest of the process once its stack overflows in a cycle.
  it("compares cycles, and what comes after one, as Node does", async () => {
    await expectAsNode(
      [
        "interface Loop { next?: Loop }",
        "const loop: Loop = {};",
        "loop.next = loop;",
        "const other: Loop = {};",
        "other.next = other;",
        "compare(loop, { next: { next: loop } });",
        "compare(loop, other);",
        "compare(loop, { next: { next: loop } });",
        "const list: unknown[] = [];",
        "list.push(list);",
        "compare(list, [[list]]);",
        "const map = new Map<unknown, unknown>();",
        'map.set("a", map).set(map, 1);',
        "compare(map, new Map(map));",
      ],
      5,
    );
  });

  it("checks an error against an object of its fields as Node does", async () => {
    await expectAsNode([
      'const fail = () => { throw Object.assign(new Error("x"), { code: "X", info: { a: [1] } }); };',
      'const run = (call: () => void) => { try { call(); log.push("passes"); } catch (error) { log.push(Object(error).code, Object(error).operator, Object(error).generatedMessage); } };',
      'run(() => assert.throws(fail, { code: "X", message: /x/, info: { a: [1] } }));',
      'run(() => assert.throws(fail, { code: "Y" }));',
      'run(() => assert.throws(fail, new Error("x")));',
      'run(() => assert.deepEqual([1], [2], "mine"));',
    ]);
  });

  const expectStop = (source: string, name: string) =>
    expect(checkWithCli(source).stdout).toContain(
      `tla-ts can't run Node's deep comparison of ${name}`,
    );

  it("stops by name at an object that holds Buffer as its constructor", () =>
    expectStop(
      'import assert from "node:assert";\nassert.deepStrictEqual({ constructor: Buffer }, { constructor: Buffer });\n',
      "an object that holds Buffer as its constructor",
    ));

  it("stops by name at keys", () =>
    expectStop(
      'import { deepStrictEqual } from "node:assert";\nimport { createSecretKey } from "node:crypto";\nconst key = createSecretKey("61", "hex");\ndeepStrictEqual(key, createSecretKey("61", "hex"));\n',
      "keys",
    ));
});

describe("a comparison of a cycle, which changes Node's later answers", () => {
  const LOOPS = `import assert from "node:assert";
import { TLA } from "tla";
interface Loop {
  next?: Loop;
}
const makeLoop = () => {
  const made: Loop = {};
  made.next = made;
  return made;
};
const loop = makeLoop();
const compareLoops = () => assert.deepEqual(loop, makeLoop());
const isStillEqual = () => {
  try {
    assert.deepEqual(loop, { next: { next: loop } });
    return true;
  } catch {
    return false;
  }
};
`;
  const MODEL = `${LOOPS}let answer: "none" | "equal" | "unequal" = "none";
export const compare = () => {
  compareLoops();
};
export const probe = () => {
  answer = isStillEqual() ? "equal" : "unequal";
};
export const isAnswered = () => answer.length < 8;
`;
  const WRONG = MODEL.replace("answer.length < 8", 'answer !== "unequal"');

  it.each([[[]], [["-workers", "2"]]])("is part of a model's state with %j", (args) => {
    const passed = checkWithCli(MODEL, args);
    expect(passed.stdout).toContain("5 distinct states found");
    expect(passed.status).toBe(0);
    expect(checkWithCli(WRONG, args).stdout).toContain("Invariant isAnswered is violated");
  });

  it("stops by name in an invariant, which may not change the state", () => {
    const invariant = `${MODEL}export const isEqual = () => {\n  compareLoops();\n  return true;\n};\n`;
    expect(checkWithCli(invariant).stdout).toContain(
      "tla-ts can't check isEqual as a function that changes nothing: its call changes the program's state",
    );
  });

  it("doesn't reach a law's other cases", () => {
    const getLaw = (last: string) => `${LOOPS}export const law = TLA.forall((isFirst: boolean) => {
  if (isFirst) compareLoops();
  return ${last};
});
`;
    expect(checkWithCli(getLaw("isStillEqual() !== isFirst")).status).toBe(0);
    expect(checkWithCli(getLaw("isStillEqual()")).status).not.toBe(0);
  });
});

it("stops by name at more levels than Node's stack is sure to hold", () => {
  const getSource = (levels: number) =>
    `import assert from "node:assert";\nlet left = {};\nlet right = {};\nfor (let index = 0; index < ${levels}; index++) {\n  left = { next: left };\n  right = { next: right };\n}\nassert.deepEqual(left, right);\n`;
  expect(checkWithCli(getSource(400)).status).toBe(0);
  expect(checkWithCli(getSource(600)).stdout).toContain(
    "tla-ts can't run Node's deep comparison of values with more than 500 levels",
  );
});

describe("a list whose reversal is compared deeply", () => {
  const LIST = `import assert from "node:assert";
let items: readonly { id: number; tags: Set<string> }[] = [];
let failed = 0;
export const add = (id: 1 | 2) => {
  if (items.length > 1) return;
  items = [...items, { id, tags: new Set(["a", String(id)]) }];
};
export const swap = () => {
  const before = items;
  items = items.toReversed();
  try {
    assert.deepStrictEqual(items, before);
  } catch {
    failed = (failed + 1) % 2;
  }
  assert.deepEqual(items.toReversed(), before);
};
export const isShort = () => items.length < 3;
`;
  const WRONG = LIST.replace("length < 3", "length < 2");

  it("reaches Node's states without the heap engine", async () => {
    expect((await checkFile(LIST, "list.ts")).result).toMatchObject({
      status: "success",
      distinctStates: 9,
    });
    expect((await checkFile(WRONG, "list.ts")).result.status).toBe("invariant-violation");
  });

  it.each([
    ["-strictThrows"],
    ["-shared"],
    ["-dfid", "5"],
    ["-simulate", "num=20", "-depth", "10"],
  ])("gives both verdicts with %s", (...args) => {
    expect(checkWithCli(LIST, args).status).toBe(0);
    expect(checkWithCli(WRONG, args).stdout).toContain("Invariant isShort is violated");
  });
});
