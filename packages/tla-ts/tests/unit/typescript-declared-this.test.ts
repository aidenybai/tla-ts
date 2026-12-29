import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { copyFixtures, runCli, runNode } from "./typescript-cli-harness";

const checkProgram = (source: string) => {
  const directory = copyFixtures("passing");
  writeFileSync(join(directory, "model.ts"), source);
  const result = runCli(directory, ["model.ts"]);
  return { directory, status: result.status, output: result.stdout + result.stderr };
};

describe("a function that declares this", () => {
  it.each([
    [
      "gets its first argument in the second parameter",
      `let isFine = true;
export const isAlwaysFine = (): boolean => isFine;
export function set(this: void, step: 0 | 1) {
  for (const digit of String(step)) if (digit === "1") isFine = false;
}`,
      "isAlwaysFine",
      "set(1)",
    ],
    [
      "gets each rest argument",
      `let total = 0;
export const isSmall = () => total < 2;
export function add(this: void, ...steps: 1[]) {
  for (const step of steps) total = Math.min(total + step, 2);
}`,
      "isSmall",
      "add(1, 1)",
    ],
    [
      "gets the values that its test picks from the state",
      `const names = new Set<string>();
let last = "";
export const isKept = () => last !== "b";
export function add(this: void, name: "a" | "b") { names.add(name); }
export function drop(this: void, name: string) {
  if (!names.has(name)) return;
  names.delete(name);
  last = name;
}`,
      "isKept",
      `add("b"); drop("b")`,
    ],
    [
      "is an invariant when it takes nothing else",
      `let count = 0;
export function isSmall(this: void): boolean { return count < 2; }
export const bump = () => { count = Math.min(count + 1, 2); };`,
      "isSmall",
      "bump(); bump()",
    ],
    [
      "is a static method",
      `let isFine = true;
export const isAlwaysFine = (): boolean => isFine;
export class Lamp {
  static turn(this: typeof Lamp, step: 0 | 1) {
    for (const digit of String(step)) if (digit === "1") isFine = false;
  }
}`,
      "isAlwaysFine",
      "Lamp.turn(1)",
    ],
  ])("%s", (_name, source, invariant, calls) => {
    const result = checkProgram(source);
    writeFileSync(
      join(result.directory, "node.ts"),
      `${source}\n${calls};\nconsole.log(${invariant}());`,
    );
    expect(runNode(result.directory, "node.ts").stdout).toBe("false\n");
    expect(result.output).toContain(`Invariant ${invariant} is violated`);
    expect(result.status).toBe(12);
  });

  it("gets a line when no call passes the value that it accepts", () => {
    const result = checkProgram(`let isFine = true;
let count = 0;
export const flip = () => { count = 1 - count; };
export const isAlwaysFine = (): boolean => isFine;
export function read(this: { size: number } | undefined) {
  if (this !== undefined) isFine = false;
}`);
    expect(result.output).toContain(
      "tla-ts calls read only with this undefined, though it declares this as { size: number; } | undefined",
    );
    expect(result.status).toBe(0);
  });

  it("isn't called without the value that it needs", () => {
    const result = checkProgram(`let count = 0;
export const flip = () => { count = 1 - count; };
export function add(this: { size: number }) { count = this.size; }`);
    expect(result.output).toContain(
      "tla-ts calls no add: it declares this as { size: number; }, and tla-ts passes no this",
    );
    expect(result.output).toContain("2 distinct states found");
    expect(result.status).toBe(0);
  });

  it("writes the state that a call passes it", () => {
    const result = checkProgram(`const held = { value: 0 };
function write(this: void, target: { value: number }) { target.value = 1; }
export const change = (): boolean => { write(held); return true; };`);
    expect(result.output).toContain(
      "tla-ts can't tell whether change is an action or an invariant",
    );
    expect(result.status).toBe(255);
  });

  it("gets no line about a this that is only undefined", () => {
    const result = checkProgram(`let count = 0;
export function set(this: void, step: 0 | 1) { count = step; }
export function clear(this: undefined) { count = 0; }
export const isKnown = () => count < 2;`);
    expect(result.output).not.toContain("this");
    expect(result.output).toContain("2 distinct states found");
    expect(result.status).toBe(0);
  });
});
