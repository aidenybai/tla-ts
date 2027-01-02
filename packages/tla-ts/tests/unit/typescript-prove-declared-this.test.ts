import { describe, expect, it } from "vite-plus/test";
import { getProgramProof } from "../../src/typescript/program-proof";

const prove = (source: string) => getProgramProof({ source, fileName: "program.ts" });

const STATE = `import { TLA } from "tla";
let isFine = true;
let count = 0;
export const flip = () => { count = 1 - count; };
`;

const READ = `export function read(this: { size: number } | undefined) {
  if (this !== undefined) isFine = false;
}
`;

const SIZE = `import { TLA } from "tla";
export function size(this: { size: number } | undefined) { return this === undefined ? 1 : 2; }
`;

const TOOL = `import { TLA } from "tla";
export class Tool {
  size = 1;
  read(this: Tool | undefined) { return this === undefined ? 2 : 1; }
}
`;

describe("a proof of a program whose function declares this", () => {
  it.each([
    [
      "an exported boolean function",
      `${STATE.replace(/^.*\n/, "")}${READ}export const isAlwaysFine = (): boolean => isFine;`,
      "read",
      "{ size: number; } | undefined",
      "undefined",
    ],
    [
      "an invariant",
      `${STATE}${READ}TLA.invariant(() => isFine);`,
      "read",
      "{ size: number; } | undefined",
      "undefined",
    ],
    [
      "a contract",
      `${SIZE}TLA.contract(size, ({ exit }) => exit.value === 1);`,
      "sizeContract",
      "{ size: number; } | undefined",
      "undefined",
    ],
    [
      "a contract of a method",
      `${TOOL}TLA.contract(Tool.prototype.read, ({ exit }) => exit.value === 1);`,
      "Tool_readContract",
      "Tool | undefined",
      "Tool",
    ],
  ])("stops for %s", async (_title, source, name, declared, passed) => {
    await expect(prove(source)).rejects.toThrow(
      `tla-ts can't prove ${name}, which declares this as ${declared}: the proof calls it only with this as ${passed}`,
    );
  });

  it.each([
    [
      "an action with this: void",
      `${STATE}export function set(this: void, step: 0 | 1) { count = step; }
TLA.invariant(() => count < 2);`,
    ],
    [
      "a contract with this: void | undefined",
      `import { TLA } from "tla";
export function size(this: void | undefined, step: 0 | 1) { return step; }
TLA.contract(size, ({ exit }) => exit.value < 2);`,
    ],
    [
      "a contract of a method with its own class",
      `${TOOL.replace("Tool | undefined", "Tool")}TLA.contract(Tool.prototype.read, ({ exit }) => exit.value === 1);`,
    ],
  ])("still proves %s", async (_title, source) => {
    expect((await prove(source)).source).toContain("THEOREM");
  });
});
