import { describe, expect, it } from "vite-plus/test";
import { getProgramProof } from "../../src/typescript/program-proof";

const prove = (source: string) => getProgramProof({ source, fileName: "program.ts" });

const SIZE = `import { TLA } from "tla";
export function size(this: { size: number } | undefined) { return this === undefined ? 1 : 2; }
`;

const TOOL = `import { TLA } from "tla";
export class Tool {
  size = 1;
  read(this: Tool | undefined) { return this === undefined ? 2 : 1; }
}
`;

const BOX = `import { TLA } from "tla";
export function read(this: { size: number }) { return this.size; }
`;

const PICK = `import { TLA } from "tla";
export function pick(this: Date, step: 0 | 1) { return step; }
`;

const SIZED_PICK = PICK.replace("Date", "{ size: number }");

const isSettled = (name: string) =>
  new RegExp(`^${name} holds at the end of each of its \\d+ paths`);

describe("a proof of a function that declares this", () => {
  it.each([
    [
      "a function that compares it",
      `${SIZE}TLA.contract(size, ({ exit }) => exit.ok && exit.value > 0);`,
      "sizeContract",
    ],
    [
      "a method that takes less than its class",
      `${TOOL}TLA.contract(Tool.prototype.read, ({ exit }) => exit.ok && exit.value > 0);`,
      "Tool_readContract",
    ],
    [
      "a function that reads a field of it",
      `${BOX}TLA.contract(read, ({ exit }) => exit.ok && typeof exit.value === "number");`,
      "readContract",
    ],
    [
      "a contract that reads it",
      `${BOX}TLA.contract(read, ({ this: box, exit }) => exit.ok && exit.value === box.size);`,
      "readContract",
    ],
    [
      "a function that never reads it",
      `${PICK}TLA.contract(pick, ({ args, exit }) => exit.ok && exit.value === args[0]);`,
      "pickContract",
    ],
  ])("settles a true contract of %s", async (_title, source, name) => {
    const proof = await prove(source);
    expect(proof.checks).toEqual([expect.stringMatching(isSettled(name))]);
    expect(proof.assumptions?.join("\n")).not.toContain("a call passes only the this");
  });

  it.each([
    ["a function", `${SIZE}TLA.contract(size, ({ exit }) => exit.value === 1);`],
    ["a method", `${TOOL}TLA.contract(Tool.prototype.read, ({ exit }) => exit.value === 1);`],
    ["a function that throws without it", `${BOX}TLA.contract(read, ({ exit }) => !exit.ok);`],
    [
      "a contract that says it is absent",
      `${SIZED_PICK}TLA.contract(pick, ({ this: self }) => self === undefined);`,
    ],
    [
      "a contract that reads it from its whole context",
      `${SIZED_PICK}TLA.contract(pick, (context) => context.this === undefined);`,
    ],
    [
      "a contract that names it in quotes",
      `${SIZED_PICK}TLA.contract(pick, ({ "this": self }) => self === undefined);`,
    ],
    [
      "a contract that gathers it with the rest",
      `${SIZED_PICK}TLA.contract(pick, ({ args, ...rest }) => args.length > 1 || rest["this"] === undefined);`,
    ],
    [
      "a default that reads it",
      `import { TLA } from "tla";
export function size(this: { size: number } | undefined, step = this === undefined ? 1 : 2) { return step; }
TLA.contract(size, ({ args, exit }) => args[0] !== undefined || exit.value === 1);`,
    ],
  ])("leaves a false contract of %s to the prover, which can't show it", async (...args) => {
    expect((await prove(args[1])).checks).toEqual([]);
  });

  it("lets an action change the state for every this", async () => {
    const proof = await prove(`import { TLA } from "tla";
let count = 0;
export function put(this: { size: number } | undefined) { count = this === undefined ? 0 : 1; }
TLA.invariant(() => count < 1);`);
    expect(proof.source).toContain("count' = IF self_is_undefined THEN 0 ELSE 1");
  });

  it("lets a method change the state for every this", async () => {
    const proof = await prove(`import { TLA } from "tla";
let count = 0;
export class Tool { put(this: { size: number } | undefined) { count = this === undefined ? 1 : 0; } }
export function next(step: 0 | 1) { return step + 1; }
TLA.contract(next, ({ args, exit }) => exit.ok && exit.value === args[0] + 1);
TLA.invariant(() => count < 1);`);
    expect(proof.source).toContain("count' = IF self_is_undefined THEN 1 ELSE 0");
  });

  it("leaves a false loop invariant on this to the prover, which can't show it", async () => {
    const proof = await prove(`import { TLA } from "tla";
export function run(this: { size: number } | undefined) {
  let isAbsent = true;
  for (let step = 0; step < 2; step++) isAbsent = this === undefined;
  return isAbsent;
}
TLA.loopInvariant(run, ({ locals }) => locals.isAbsent);`);
    expect(proof.checks).toEqual([]);
  });

  it.each([
    [
      "a contract",
      `import { TLA } from "tla";
export function read(this: Map<string, number> | undefined) { return this === undefined || this.size >= 0; }
TLA.contract(read, ({ exit }) => exit.ok && exit.value);`,
      "readContract",
    ],
    [
      "an action",
      `let count = 0;
export function read(this: Map<string, number> | undefined) { count = this === undefined ? 1 : 0; }
export const isSmall = (): boolean => count < 2;`,
      "read",
    ],
    [
      "a method",
      `import { TLA } from "tla";
let count = 0;
export class Tool { put(this: Map<string, number> | Tool) { count = this instanceof Map ? 0 : 1; } }
export const next = (step: 0 | 1) => step + 1;
TLA.contract(next, ({ args, exit }) => exit.ok && exit.value === args[0] + 1);
TLA.invariant(() => count < 2);`,
      "Tool_put",
    ],
  ])("says that it leaves out a this of a built-in type in %s", async (...args) => {
    const proof = await prove(args[1]);
    expect(proof.assumptions).toContainEqual(
      expect.stringMatching(
        new RegExp(
          `^${args[2]}: a call passes only the this that tla passes, though its type is .*Map<string, number>`,
        ),
      ),
    );
  });
});
