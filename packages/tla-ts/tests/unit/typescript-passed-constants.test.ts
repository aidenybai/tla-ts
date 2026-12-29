import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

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

const prove = (body: string) => {
  programCount += 1;
  const name = `program-${programCount}`;
  writeFileSync(
    join(folder, `${name}.ts`),
    `import { TLA } from "tla";\ninterface Key { id: number }\n${body}\n`,
  );
  return new Promise<{ status: string | number | null | undefined; output: string }>((resolve) => {
    const child = execFile(
      process.execPath,
      [DIST_CLI, "tlapm", "--stretch", "0.1", "--cache-dir", join(folder, name), `${name}.ts`],
      { cwd: folder },
      (_error, stdout, stderr) => resolve({ status: child.exitCode, output: `${stdout}${stderr}` }),
    );
  });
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
    ["a right claim", NONE, IS_ZERO_OR_ID],
    ["a false claim", NONE, IS_ID],
    ["a right claim on a frozen constant", FROZEN, IS_ZERO_OR_ID],
    ["a false claim on a frozen constant", FROZEN, IS_ID],
  ])("refuses %s when a caller can pass the constant", async (_title, constant, claim) => {
    const result = await prove(`${constant}\n${GET_NONE}\n${RUN}\n${claim}`);
    expect(result.output).toContain("a comparison by identity");
    expect(result.output).not.toContain("Object.freeze");
    expect(result.status).toBe(255);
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
    "refuses a false claim when a caller gets the frozen constant from %s",
    async (_title, constant) => {
      const result = await prove(`${constant}\n${RUN}\n${IS_ID}`);
      expect(result.status).toBe(255);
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
  ])("refuses a false claim on a frozen constant that %s compares", async (_title, test) => {
    const result = await prove(
      `${FROZEN}\n${GET_NONE}\nexport const run = (key: Key) => (${test} ? 0 : key.id);\n${IS_ID}`,
    );
    expect(result.status).toBe(255);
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

  it("refuses a false law that compares a frozen constant itself", async () => {
    const result = await prove(
      `${FROZEN}\n${GET_NONE}\nexport const isNever = TLA.forall((key: Key) => key !== NONE);`,
    );
    expect(result.status).toBe(255);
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
  ])("refuses a false claim on a frozen constant that %s", async (_title, claim, run) => {
    const result = await prove(`${FROZEN}\n${GET_NONE}\n${run}\n${claim}`);
    expect(result.output).toContain("a constant that a caller can get and pass back");
    expect(result.status).toBe(255);
  });

  it("proves that an argument of another kind isn't a frozen constant", async () => {
    const result = await prove(`interface Other { kind: "other" }
const MARK: { kind: "mark" } = Object.freeze({ kind: "mark" });
export const getMark = () => MARK;
export const run = (key: Other) => ((key as unknown) === MARK ? 0 : 1);
TLA.contract(run, ({ exit }) => exit.ok && exit.value === 1);`);
    expect(result.status).toBe(0);
  });
});
