import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { getVerdict } from "./verdict-harness";

const DIST_CLI = join(import.meta.dirname, "../../dist/cli.js");

const NONE = "const NONE: Key = { id: 1 };";
const FROZEN = "const NONE: Key = Object.freeze({ id: 1 });";
const GET_NONE = "export const getNone = () => NONE;";
const RUN = "export const run = (key: Key) => (key === NONE ? 0 : key.id);";
const IS_ID = "TLA.contract(run, ({ args, exit }) => exit.ok && exit.value === args[0].id);";
const IS_ZERO_OR_ID =
  "TLA.contract(run, ({ args, exit }) => exit.ok && (exit.value === 0 || exit.value === args[0].id));";

let folder = "";
let programCount = 0;

beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), "tla-passed-constants-"));
});

afterAll(() => rmSync(folder, { recursive: true, force: true }));

const getBodyVerdict = (body: string, timeLimitMs?: number) =>
  getVerdict(`import { TLA } from "tla";\ninterface Key { id: number }\n${body}\n`, timeLimitMs);

const prove = (body: string, method = "smt,zenon") => {
  programCount += 1;
  const name = `program-${programCount}`;
  writeFileSync(
    join(folder, `${name}.ts`),
    `import { TLA } from "tla";\ninterface Key { id: number }\n${body}\n`,
  );
  return new Promise<{ status: string | number | null | undefined; output: string }>((resolve) => {
    const child = execFile(
      process.execPath,
      [
        DIST_CLI,
        "tlapm",
        "--method",
        method,
        "--stretch",
        "0.1",
        "--cache-dir",
        join(folder, name),
        `${name}.ts`,
      ],
      { cwd: folder },
      (_error, stdout, stderr) => resolve({ status: child.exitCode, output: `${stdout}${stderr}` }),
    );
  });
};

const expectUnproved = async (body: string) => {
  expect(await getBodyVerdict(body, 400)).toBe("not proved");
  expect((await prove(body, "zenon")).status).toBe(3);
};

describe.concurrent("a constant that a function compares its argument with", () => {
  it.each([
    ["===", RUN],
    ["!==", "export const run = (key: Key) => (key !== NONE ? key.id : 0);"],
    [
      "switch",
      "export const run = (key: Key) => { switch (key) { case NONE: return 0; default: return key.id; } };",
    ],
    [
      "a switch on the constant",
      "export const run = (key: Key) => { switch (NONE) { case key: return 0; default: return key.id; } };",
    ],
  ])("is still private after %s", async (_title, run) => {
    const result = await prove(`${NONE}\n${run}\n${IS_ZERO_OR_ID}`);
    expect(result.output).toContain("All 1 obligation proved.");
    expect(result.status).toBe(0);
  });

  it("is still private after a law compares it", async () => {
    const result = await prove(
      `${NONE}\nexport const isNone = (key: Key) => (key === NONE ? 1 : 0);\nexport const isSafe = TLA.forall((key: Key) => isNone(key) < 2);`,
    );
    expect(result.status).toBe(0);
  });

  it.each([
    [
      "the function writes it",
      `${NONE}\nexport const run = async (key: Key) => { if (key !== NONE) NONE.id = 5; };`,
    ],
    [
      "the function writes an argument that is the constant",
      `${NONE}\n${GET_NONE}\nexport const run = async (key: Key) => { if (key === NONE) key.id = 5; };`,
    ],
    [
      "the comparison gives the constant to a variable",
      `${NONE}\nexport const run = async (key: Key) => { const own = (key === NONE && NONE) || NONE; own.id = 5; };`,
    ],
  ])("isn't private when %s", async (_title, body) => {
    const result = await prove(
      `${body}\nexport const isSmall = TLA.forall((step: 0 | 1) => NONE.id + step < 3);`,
    );
    expect(result.output).toContain("leaves NONE alone");
    expect(result.status).toBe(255);
  });

  it.each([
    ["a constant", NONE],
    ["a frozen constant", FROZEN],
  ])("proves only the right claim when a caller can pass %s", async (_title, constant) => {
    const body = `${constant}\n${GET_NONE}\n${RUN}\n`;
    expect(await getBodyVerdict(body + IS_ZERO_OR_ID)).toBe("proved");
    await expectUnproved(body + IS_ID);
  });

  it.each([
    ["an export", `export ${FROZEN}`],
    ["an export list", `${FROZEN}\nexport { NONE };`],
    ["a default export", `${FROZEN}\nexport default NONE;`],
    ["a field", `${FROZEN}\nexport const box = { none: NONE };`],
    ["an element", `${FROZEN}\nexport const list = [NONE];`],
    ["a callback", `${FROZEN}\nexport const visit = (found: (key: Key) => void) => found(NONE);`],
    ["an error", `${FROZEN}\nexport const raise = () => { throw NONE; };`],
  ])(
    "doesn't prove a false claim when a caller gets the frozen constant from %s",
    async (_title, constant) => {
      await expectUnproved(`${constant}\n${RUN}\n${IS_ID}`);
    },
  );

  it.each([
    ["Object.is", "Object.is(key, NONE)"],
    ["includes", "[NONE].includes(key)"],
    ["indexOf", "[NONE].indexOf(key) >= 0"],
    ["a Map", "new Map([[NONE, 1]]).has(key)"],
    ["a Set", "new Set([NONE]).has(key)"],
    ["a WeakSet", "new WeakSet([NONE]).has(key)"],
    ["==", "key == NONE"],
  ])("doesn't prove a false claim on a frozen constant that %s compares", async (_title, test) => {
    const body = `${FROZEN}\n${GET_NONE}\nexport const run = (key: Key) => (${test} ? 0 : key.id);\n`;
    await expectUnproved(body + IS_ID);
  });

  it("doesn't suggest Object.freeze when only the contract compares the argument", async () => {
    const result = await prove(`${NONE}
${GET_NONE}
let count = 0;
export const wait = async () => { count += 1; };
export const run = (key: Key) => key.id;
TLA.contract(run, ({ args, exit }) => exit.ok && (args[0] === NONE || exit.value === args[0].id));`);
    expect(result.output).not.toContain("Object.freeze");
    expect(result.status).toBe(255);
  });

  it("doesn't prove a false law that compares a frozen constant itself", async () => {
    const law = "export const isNever = TLA.forall((key: Key) => key !== NONE);";
    await expectUnproved(`${FROZEN}\n${GET_NONE}\n${law}`);
  });

  it.each([
    [
      "a callback gives back",
      "TLA.contract(run, ({ args, exit }) => { TLA.assumes(args[0], () => TLA.modifies(() => [])); return !exit.ok || exit.value === 1; });",
      "export const run = (find: () => Key) => (find() === NONE ? 0 : 1);",
    ],
    [
      "an argument holds",
      "TLA.contract(run, ({ exit }) => exit.ok && exit.value === 1);",
      "export const run = (pair: { key: Key }) => (pair.key === NONE ? 0 : 1);",
    ],
    [
      "an argument lists",
      "TLA.contract(run, ({ exit }) => exit.ok && exit.value === 1);",
      "export const run = (keys: Key[]) => (keys.length > 0 && keys[0] === NONE ? 0 : 1);",
    ],
  ])("doesn't prove a false claim on a frozen constant that %s", async (_title, claim, run) => {
    await expectUnproved(`${FROZEN}\n${GET_NONE}\n${run}\n${claim}`);
  });

  it("proves that an argument of another kind isn't a frozen constant", async () => {
    const result = await prove(`interface Other { kind: "other" }
const MARK: { kind: "mark" } = Object.freeze({ kind: "mark" });
export const getMark = () => MARK;
export const run = (key: Other) => ((key as unknown) === MARK ? 0 : 1);
TLA.contract(run, ({ exit }) => exit.ok && exit.value === 1);`);
    expect(result.status).toBe(0);
  });

  it.each([
    [
      "runs on",
      "if (!isAsked) return 1; getNone(); return 2;",
      "args[0] ? 2 : 1",
      "args[0] ? 999 : 1",
    ],
    [
      "compares the result",
      "return isAsked ? (getNone() === NONE ? 1 : 0) : 1;",
      "1",
      "args[0] ? 0 : 1",
    ],
    ["reads the result", "return isAsked ? getNone().id : 1;", "1", "args[0] ? 7 : 1"],
  ])(
    "proves only the right claim about code that %s after a call that returns the constant",
    async (_title, code, right, wrong) => {
      const getBody = (value: string) => `${FROZEN}
export const wait = async () => NONE;
${GET_NONE}
TLA.contract(getNone, ({ exit }) => exit.ok && exit.value === NONE && TLA.modifies(() => []));
export const count = (isAsked: boolean): number => { ${code} };
TLA.contract(count, ({ args, exit }) => exit.ok && exit.value === (${value}) && TLA.modifies(() => []));`;
      expect(await getBodyVerdict(getBody(right))).toBe("proved");
      await expectUnproved(getBody(wrong));
    },
  );

  it.each([
    ["===", "const other = key === NONE ? key : second;"],
    ["!==", "const other = key !== NONE ? second : key;"],
    ["==", "const other = key == NONE ? key : second;"],
    ["switch", "let other = second; switch (key) { case NONE: other = key; }"],
  ])("isn't private when code finds it with %s and writes it", async (_title, find) => {
    const result = await prove(`${NONE}
${GET_NONE}
export const run = (key: Key, second: Key) => { ${find} other.id = 5; };
export const isSmall = TLA.forall((step: 0 | 1) => NONE.id + step < 3);`);
    expect(result.output).toContain("leaves NONE alone");
    expect(result.status).toBe(255);
  });

  it.each(["", "async "])(
    "sees a write through another name of a function (%#)",
    async (prefix) => {
      const result = await prove(
        `function helper() { return 1; }
helper.count = 0;
const alias = helper;
export const change = ${prefix}() => { alias.count = 5; };
export const isZero = TLA.forall((step: 0 | 1) => helper.count + step < 2);`,
        "zenon",
      );
      expect(result.status).toBe(prefix === "" ? 3 : 255);
    },
  );

  it.each([
    [
      "a method returns it",
      `export class Api {
  size = 0;
  getToken(): Token { this.size = 2; return token; }
  ask(isAsked: boolean): number { if (!isAsked) return 1; this.getToken(); return 2; }
}
TLA.contract(Api.prototype.getToken, ({ this: api, exit }) => exit.ok && exit.value === token && TLA.modifies(() => [api.size]));
TLA.contract(Api.prototype.ask, ({ this: api, exit }) => exit.ok && exit.value === 1 && TLA.modifies(() => [api.size]));`,
    ],
    [
      "a variable holds it",
      `let last: Token = token;
export const keep = (): void => { last = token; };
export const count = (isAsked: boolean): number => { if (!isAsked) return 1; keep(); return 2; };
TLA.contract(keep, ({ post, exit }) => exit.ok && post(() => last) === token && TLA.modifies(() => [last]));
TLA.contract(count, ({ exit }) => exit.ok && exit.value === 1 && TLA.modifies(() => [last]));`,
    ],
    ...[
      ["a field of the result holds it", "{ held: Token }", "({ held: token })", "held"],
      ["an array in the result holds it", "{ list: Token[] }", "({ list: [token] })", "list[0]"],
    ].map((row) => [
      row[0],
      `export const wrap = (): ${row[1]} => ${row[2]};
export const count = (isAsked: boolean): number => { if (!isAsked) return 1; wrap(); return 2; };
TLA.contract(wrap, ({ exit }) => exit.ok && exit.value.${row[3]} === token && TLA.modifies(() => []));
TLA.contract(count, ({ exit }) => exit.ok && exit.value === 1 && TLA.modifies(() => []));`,
    ]),
  ])("doesn't skip the path after a call whose contract says that %s", async (_name, body) => {
    await expectUnproved(`interface Token { readonly kind: "token" }
const token: Token = Object.freeze({ kind: "token" });
${body}
export const show = async () => token;`);
  });

  const HIDDEN = "class Box { id = 1; #secret = 2; read() { return this.#secret; } }";
  const BASE = "class Base { id = 1; private secret = 2; read() { return this.secret; } }";
  const LITERAL = "{ id: 1, secret: 2, read: () => 2 }";

  it.each([
    ["an object literal as a class instance", "class Box { id = 1; }", "{ id: 1 }", "Box"],
    ["a class instance as an interface", "class Box { id = 1; }", "new Box()", "Key"],
    [
      "an instance of another class",
      "class Box { id = 1; }\nclass Other { id = 1; }",
      "new Other()",
      "Box",
    ],
    ["an instance with a #field", HIDDEN, "new Box()", "Box"],
    [
      "an instance of a subclass with a #field",
      `${HIDDEN}\nclass Sub extends Box { more = 1; }`,
      "new Sub()",
      "Box",
    ],
    [
      "an instance of a sibling class with the same private field",
      `${BASE}\nclass Box extends Base {}\nclass Sibling extends Base { more = 1; }`,
      "new Sibling()",
      "Box",
    ],
    ["an array as an object with a length", "", "[1]", "{ length: number }"],
  ])("considers that a caller can pass %s", async (_name, setup, value, type) => {
    const getSource = (claim: string) => `${setup}
const NONE = Object.freeze(${value});
export const getNone = () => NONE;
export const run = (key: ${type}) => ((key as unknown) === NONE ? 0 : 1);
TLA.contract(run, ({ exit }) => exit.ok && ${claim});
`;
    expect(await getBodyVerdict(getSource("(exit.value === 0 || exit.value === 1)"))).toBe(
      "proved",
    );
    await expectUnproved(getSource("exit.value === 1"));
  });

  it.each([
    ["a #field", HIDDEN, LITERAL],
    ["a private field", `${BASE}\nclass Box extends Base {}`, LITERAL],
    [
      "a protected field",
      "class Box { id = 1; protected secret = 2; read() { return this.secret; } }",
      LITERAL,
    ],
    [
      "a private constructor parameter",
      "class Box { id = 1; constructor(private secret: number) {} read() { return this.secret; } }\nexport const make = () => new Box(2);",
      LITERAL,
    ],
    [
      "a #field that another class declares too",
      `${HIDDEN}\nclass Other { id = 1; #secret = 2; read() { return this.#secret; } }`,
      "new Other()",
    ],
  ])("proves that a class with %s rules out another object", async (_name, setup, value) => {
    expect(
      await getBodyVerdict(`${setup}
const NONE = Object.freeze(${value});
export const getNone = () => NONE;
export const run = (key: Box) => ((key as unknown) === NONE ? 0 : 1);
TLA.contract(run, ({ exit }) => exit.ok && exit.value === 1);
`),
    ).toBe("proved");
  });
});
