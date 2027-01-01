import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { compileTypeScriptFile } from "../../src/cli/typescript";
import type { CheckOptions } from "../../src/check";
import { check } from "../../src/parallel";
import { applyFunction } from "../../src/values";
import { copyFixtures, runCli, runNode } from "./typescript-cli-harness";

const UNREAD = "tla-ts can't read the message that Node writes for an error it throws";
const UNPRINTED = "tla-ts can't print what Node prints for this uncaught exception";

const checkFile = async (
  source: string,
  file = "assert.ts",
  options: { isLowerable?: boolean } = {},
) => {
  const path = join(copyFixtures("passing"), file);
  writeFileSync(path, source);
  const prints: string[] = [];
  const result = await check({
    ...(await compileTypeScriptFile(path, { isLowerable: options.isLowerable !== false })),
    onPrint: (text) => prints.push(text),
  });
  return { path, prints, result };
};

const checkWithCli = (source: string, args: string[] = []) => {
  const directory = copyFixtures("passing");
  writeFileSync(join(directory, "assert.ts"), source);
  return runCli(directory, [...args, "assert.ts"]);
};

const LOG = `import assert, { AssertionError, strict } from "node:assert";
import strictOnly from "node:assert/strict";
const log: string[] = [];
const run = (call: () => unknown, isRead = true) => {
  try {
    call();
    log.push("passes");
  } catch (error) {
    const thrown = Object(error);
    log.push([thrown.name, thrown.code, thrown.operator, thrown.generatedMessage, String(thrown.actual), String(thrown.expected), thrown.diff, thrown instanceof AssertionError, ...(isRead ? [thrown.message, String(thrown), JSON.stringify(thrown), Object.keys(thrown).join()] : [])].join(" "));
  }
};
`;

const expectAsNode = async (calls: readonly string[], least = calls.length) => {
  const source = `${LOG}${calls.join("\n")}\nthrow new Error("BEGIN " + encodeURIComponent(log.join("\\n")) + " END");\n`;
  const checked = await checkFile(source, "log.mts");
  const getLog = (text = "") =>
    decodeURIComponent(/BEGIN (\S*) END/.exec(text)?.[1] ?? "").split("\n");
  const node = runNode(join(checked.path, ".."), "log.mts");
  const expected = getLog(node.stderr);
  expect(expected.length).toBeGreaterThanOrEqual(least);
  expect(getLog(checked.result.failure?.message)).toEqual(expected);
};

describe("node:assert, run from Node's own source", () => {
  it("gives a message of the caller, and formats its arguments, as Node does", async () => {
    await expectAsNode([
      'run(() => assert(0, "zero"));',
      'run(() => assert.ok(null, "first\\nsecond"));',
      'run(() => assert.ok(0, "at %s of %d", "item", 5));',
      "run(() => assert.equal(1, 2, (actual, expected) => `${actual} for ${expected}`));",
      'run(() => assert.equal(1, "1", "loose"));',
      'run(() => strict.notEqual(1, 1, "strict"));',
      'run(() => strictOnly(undefined, "only"));',
      "run(() => assert.fail());",
      'run(() => assert.fail("boom"));',
      'run(() => assert.fail(new TypeError("mine")));',
      'run(() => assert(false, new RangeError("range")));',
      'run(() => { throw new AssertionError({ message: "made", actual: 1, expected: 2, operator: "is" }); });',
    ]);
  });

  it("throws the error that the caller gives as the message", async () => {
    await expectAsNode([
      'const own = new TypeError("own"); const isOwn = (call: () => unknown) => { try { call(); } catch (error) { log.push(String(error === own) + Object(error).message); } }; isOwn(() => { throw own; });',
      "isOwn(() => assert(false, own));",
      "isOwn(() => assert.ok(0, own));",
      "isOwn(() => assert.equal(1, 2, own));",
      "isOwn(() => assert.strictEqual(1, 2, own));",
      "isOwn(() => assert.notStrictEqual(1, 1, own));",
      "isOwn(() => assert.fail(own));",
      'isOwn(() => assert.match("a", /b/, own));',
      "isOwn(() => assert.throws(() => {}, own));",
    ]);
  });

  it("gives the fields of an error whose message Node writes", async () => {
    await expectAsNode([
      "run(() => assert(0), false);",
      "run(() => assert.equal(1, 2), false);",
      "run(() => assert.equal(NaN, NaN), false);",
      "run(() => assert.strictEqual(0, -0), false);",
      "run(() => assert.notStrictEqual(1, 1), false);",
      'run(() => strictOnly.equal(1, "1"), false);',
      'run(() => assert.match("abc", /x/), false);',
      'run(() => assert.doesNotMatch("abc", /b/), false);',
      'run(() => assert.ifError(new Error("held")), false);',
      "run(() => assert.ifError(null), false);",
    ]);
  });

  it("runs the program's own code as often as Node does while it writes a message", async () => {
    await expectAsNode(
      [
        'let reads = "";',
        'const count = (call: () => unknown) => { reads = ""; try { call(); } catch (error) { log.push(reads + Object(error).code); } };',
        `const make = {
        own: () => ({ get held() { reads += "a"; return 1; } }),
        hidden: () => Object.defineProperty({}, "held", { get() { reads += "x"; return 1; } }),
        deep: () => ({ list: [new Map([["key", new Set([{ get held() { reads += "d"; return 1; } }])]])] }),
        tag: () => new (class { get [Symbol.toStringTag]() { reads += "t"; return "T"; } })(),
        inherited: () => new (class { get size() { reads += "s"; return 1; } })(),
        link: () => new (class { get href() { reads += "h"; return undefined; } })(),
        maker: () => ({ constructor: class { static [Symbol.hasInstance]() { reads += "i"; return false; } } }),
        checker: () => new (class Checker { static [Symbol.hasInstance]() { reads += "j"; return false; } })(),
        title: () => ({ constructor: class { static get name() { reads += "n"; return "N"; } } }),
        proxy: () => new Proxy({ held: 1 }, { get(target, key) { reads += "g"; return Reflect.get(target, key); }, ownKeys(target) { reads += "k"; return Reflect.ownKeys(target); } }),
        under: () => Object.create(new Proxy({}, { get(target, key) { reads += "u"; return Reflect.get(target, key); } })),
        custom: () => ({ [Symbol.for("nodejs.util.inspect.custom")]() { reads += "c"; return "C"; } }),
      };`,
        ...[
          "own",
          "hidden",
          "deep",
          "tag",
          "inherited",
          "link",
          "maker",
          "checker",
          "title",
          "proxy",
          "under",
        ].map((kind) => `count(() => assert.strictEqual(make.${kind}(), make.${kind}()));`),
        "count(() => assert.strictEqual(make.custom(), 1));",
        "count(() => assert.ifError(make.custom()));",
        'count(() => assert.strictEqual(make.own(), 1, "mine"));',
        'count(() => assert.equal(make.own(), 1, "mine"));',
        "count(() => { const held = make.own(); assert.notStrictEqual(held, held); });",
      ],
      16,
    );
  });

  it("inspects nothing by itself, so it reaches errors that util.inspect stops at", async () => {
    await expectAsNode(
      [
        "class Failure extends Error { name = 'Failure'; }",
        "run(() => assert.strictEqual(new Failure('a'), new TypeError('a', { cause: { b: 1 } })), false);",
        "run(() => assert.equal(1, { error: new RangeError('a'), list: [1] }), false);",
        "run(() => assert.equal(1, { [Symbol.for('nodejs.util.inspect.custom')]: () => 'C', view: new DataView(new ArrayBuffer(2)) }), false);",
        "run(() => assert.equal(1, new Float32Array(2)), false);",
        "run(() => assert.equal(1, new DataView(new ArrayBuffer(2))), false);",
        "run(() => assert.equal(1, /a/g), false);",
        "run(() => assert.equal(1, new URL('http://a/b')), false);",
      ],
      5,
    );
  });

  it("checks what a call throws, and what a promise rejects with, as Node does", async () => {
    await expectAsNode([
      "run(() => assert.throws(() => { throw new TypeError('bad'); }, TypeError));",
      "run(() => assert.throws(() => { throw new TypeError('bad'); }, /bad/));",
      "run(() => assert.throws(() => { throw new TypeError('bad'); }, RangeError));",
      "run(() => assert.throws(() => { throw new TypeError('bad'); }, (error: unknown) => error instanceof TypeError));",
      'run(() => assert.throws(() => {}, TypeError, "none thrown"));',
      "run(() => assert.throws(() => {}), false);",
      "run(() => assert.doesNotThrow(() => {}));",
      "const waitFor = async (promise: Promise<unknown>) => { try { await promise; log.push('resolves'); } catch (error) { run(() => { throw error; }); } };",
      "await waitFor(assert.rejects(async () => { throw new Error('late'); }, /late/));",
      'await waitFor(assert.rejects(async () => {}, "none rejected"));',
      "await waitFor(assert.doesNotReject(async () => {}));",
    ]);
  });

  it("heads an error's stack as Node does", async () => {
    await expectAsNode([
      "const readStack = (call: () => unknown) => { try { call(); } catch (error) { log.push(...Object(error).stack.split('\\n').slice(0, 2).map((line: string) => line.replace(/file:.*\\//, ''))); } };",
      'readStack(() => assert(false, "own text"));',
      'readStack(() => assert.equal(1, 2, "own equal"));',
      "readStack(() => assert.fail(new TypeError('mine')));",
    ]);
  });
});

describe("an assertion error whose message Node writes", () => {
  const getSource = (read: string) => `import assert from "node:assert";
let error: any;
try {
  assert.strictEqual(1, 2);
} catch (thrown) {
  error = thrown;
}
${read}
`;

  it.each([
    "error.message;",
    "error.stack;",
    "String(error);",
    "error.toString();",
    "`${error}`;",
    "JSON.stringify(error);",
    "({ ...error });",
    "Object.entries(error);",
    'Object.getOwnPropertyDescriptor(error, "message");',
    '"message" in Object.assign({}, error);',
    "error.message === error.message;",
    'error.message = "own"; error.message;',
    "delete error.message; error.message;",
    '"message" in error;',
    "throw error;",
  ])("stops by name at %s", async (read) => {
    expect((await checkFile(getSource(read))).result.failure?.message).toContain(UNREAD);
  });

  it("stops where equal adds the difference to the caller's message", async () => {
    const source = getSource("error.message;").replace("1, 2", '1, 2, "own"');
    expect((await checkFile(source)).result.failure?.message).toContain(UNREAD);
  });

  it("stops where Node prints it as another error's cause", async () => {
    const source = getSource('throw new Error("outer", { cause: error });');
    expect((await checkFile(source)).result.failure?.message).toContain(UNPRINTED);
  });

  it("gives its other fields", async () => {
    const read =
      'if (error.actual !== 1 || error.expected !== 2 || error.operator !== "strictEqual" || error.code !== "ERR_ASSERTION" || !error.generatedMessage) throw new Error("field");';
    expect((await checkFile(getSource(read))).result.status).toBe("success");
    const wrong = await checkFile(getSource(read.replace("!== 2", "!== 3")));
    expect(wrong.result.failure?.message).toContain("Error: field");
  });
});

it("prints where Node throws an uncaught assertion again", async () => {
  const checked = await checkFile(
    'import assert from "node:assert";\nassert(false, "own");\n',
    "own.mts",
  );
  const node = runNode(join(checked.path, ".."), "own.mts").stderr;
  const head = node.slice(0, node.indexOf("\n    at "));
  expect(head).toContain("AssertionError [ERR_ASSERTION]: own");
  expect(checked.result.failure?.message).toContain(JSON.stringify(head).slice(1, -1));
});

describe("the parts of node:assert that a check learns", () => {
  const CORE = `import assert, { AssertionError } from "node:assert";
let count = 0;
export const add = () => {
  assert(count < 3);
  assert.ok(count >= 0, "own");
  assert.equal(count, count);
  assert.notEqual(count, 3);
  assert.strictEqual(count, count);
  assert.notStrictEqual(count, 3);
  assert.ifError(null);
  count = (count + 1) % 3;
};
export const refuse = () => {
  assert(count === 0);
  assert.fail("refused");
};
export const isAssertion = () => {
  try {
    refuse();
  } catch (error) {
    return error instanceof AssertionError;
  }
  return false;
};
export const isBounded = () => count < 3;
`;
  const checkLearned = async (source: string) => {
    const path = join(copyFixtures("passing"), "assert.ts");
    writeFileSync(path, source);
    const goals: unknown[] = [];
    const recordGoals = (learnKeys: CheckOptions["learnKeys"]): CheckOptions["learnKeys"] =>
      learnKeys &&
      (async (keys) => {
        goals.push(...keys.map((key) => key && applyFunction(key, "goal")));
        const learned = await learnKeys(keys);
        return { ...learned, learnKeys: recordGoals(learned.learnKeys) };
      });
    const compiled = await compileTypeScriptFile(path);
    const result = await check({
      ...compiled,
      learnKeys: recordGoals(compiled.learnKeys),
      onPrint: () => {},
    });
    return { goals, result };
  };

  it("are the core where it calls only that", async () => {
    const checked = await checkLearned(CORE);
    expect(checked.result).toMatchObject({ status: "success", distinctStates: 3 });
    expect(checked.goals).toEqual(["assert"]);
    const wrong = await checkLearned(CORE.replace("() => count < 3", "() => count < 2"));
    expect(wrong.result.status).toBe("invariant-violation");
  });

  it.each([
    ["throws", "assert.throws(refuse, AssertionError);"],
    ["match", "assert.match(String(count), /^[012]$/);"],
    [
      "the check of an argument",
      'try { Reflect.apply(assert.equal, null, [1]); } catch (error) { if (Object(error).code !== "ERR_MISSING_ARGS") throw error; }',
    ],
  ])("grow by the rest at %s, once a call has used the core", async (_name, call) => {
    const source = `${CORE}export const check = () => {
  if (count === 2) {
    ${call}
  }
};
`;
    const checked = await checkLearned(source);
    expect(checked.result).toMatchObject({ status: "success", distinctStates: 3 });
    expect(checked.goals).toEqual(["assert", "assertErrors"]);
  });

  it("are the whole at once where throws is the first call", async () => {
    const checked = await checkLearned(`import assert from "node:assert";
let count = 0;
export const add = () => {
  assert.throws(() => { throw new TypeError("bad"); }, TypeError);
  count = (count + 1) % 3;
};
export const isBounded = () => count < 3;
`);
    expect(checked.result).toMatchObject({ status: "success", distinctStates: 3 });
    expect(checked.goals).toEqual(["assertErrors"]);
  });

  it("grow by the rest at rejects, after a wait", async () => {
    const checked = await checkLearned(`${CORE}let isDone = false;
export const wait = async () => {
  if (count !== 2 || isDone) return;
  await assert.rejects(async () => refuse(), AssertionError);
  isDone = true;
};
export const isNeverDone = () => !isDone;
`);
    expect(checked.result.status).toBe("invariant-violation");
    expect(checked.goals).toEqual(["assert", "assertErrors"]);
  });
});

describe("a queue that asserts its bound", () => {
  const QUEUE = `import assert, { AssertionError } from "node:assert";
let items: readonly number[] = [];
let refused = 0;
const push = (item: number) => {
  assert(items.length < 2, "the queue is full");
  items = [...items, item];
};
export const add = (item: 1 | 2) => {
  try {
    push(item);
  } catch (error) {
    assert.ok(error instanceof AssertionError);
    assert.strictEqual(error.message, "the queue is full");
    refused = (refused + 1) % 2;
  }
};
export const take = () => {
  if (items.length === 0) return;
  assert.notStrictEqual(items[0], undefined);
  items = items.slice(1);
};
export const isBounded = () => items.length <= 2;
export const isRefusedOrNot = () => {
  assert.throws(() => assert.equal(items.length, 5), AssertionError);
  return refused < 2;
};
`;
  const WRONG = QUEUE.replace("items.length < 2", "items.length < 3");

  // The states and steps that calling add and take from each state gives in Node 26.15.1.
  it("reaches Node's states", async () => {
    expect((await checkFile(QUEUE)).result).toMatchObject({
      status: "success",
      distinctStates: 14,
      generatedStates: 41,
    });
  });

  it("violates its bound where it asserts another", async () => {
    expect((await checkFile(WRONG)).result).toMatchObject({
      status: "invariant-violation",
      distinctStates: 8,
    });
  });

  it.each([
    ["-strictThrows"],
    ["-shared"],
    ["-dfid", "6"],
    ["-simulate", "num=20", "-depth", "12"],
  ])("gives both verdicts with %s", (...args) => {
    expect(checkWithCli(QUEUE, args).status).toBe(0);
    expect(checkWithCli(WRONG, args).stdout).toContain("Invariant isBounded is violated");
  });
});

describe("an assertion around a compression, whose own search is nested", () => {
  const COMPRESSED = `import assert from "node:assert";
import { gunzipSync, gzipSync } from "node:zlib";
let text = "";
export const add = (part: "a" | "b") => {
  text = text.length > 1 ? "" : text + part;
  assert.strictEqual(gunzipSync(gzipSync(text)).toString(), text);
};
export const isShort = () => text.length < 3;
`;

  it("reaches every state", async () => {
    expect((await checkFile(COMPRESSED, "assert.ts", { isLowerable: false })).result).toMatchObject(
      {
        status: "success",
        distinctStates: 7,
      },
    );
  });

  it("violates a wrong bound", async () => {
    const wrong = COMPRESSED.replace("< 3", "< 2");
    expect((await checkFile(wrong, "assert.ts", { isLowerable: false })).result.status).toBe(
      "invariant-violation",
    );
  });
});

describe("a failed assertion", () => {
  const CLAMP = `import assert from "node:assert";
export const clamp = (value: 0 | 5, low: 1 | 2, high: 1 | 3) => {
  assert(low <= high);
  return Math.min(high, Math.max(low, value));
};
`;
  const LAW = `import assert from "node:assert";
import { TLA } from "tla";
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
export const law = TLA.forall((low: 1 | 2, high: 1 | 3) => {
  assert(clamp(0, low, high) >= low);
  return true;
});
`;
  const TEXT = "AssertionError, with the message that Node writes";

  it("in checked code is noted, or fails the check with -strictThrows", () => {
    const noted = checkWithCli(CLAMP);
    expect(noted.stdout).toContain(`"clamp throws (not a violation): ${TEXT}"`);
    expect(noted.status).toBe(0);
    const failed = checkWithCli(CLAMP, ["-strictThrows"]);
    expect(failed.stdout).toContain(`"clamp throws: ${TEXT}"`);
    expect(failed.status).toBe(10);
  });

  it("in a law fails the check, as another error that the law throws does", () => {
    const failed = checkWithCli(LAW);
    expect(failed.stdout).toContain(TEXT);
    expect(failed.status).toBe(75);
    const thrown = LAW.replace(/assert\((.*)\);/, 'if (!($1)) throw new Error("low");');
    expect(checkWithCli(thrown).status).toBe(75);
    expect(checkWithCli(LAW.replace(">= low", "<= high")).status).toBe(0);
  });
});
