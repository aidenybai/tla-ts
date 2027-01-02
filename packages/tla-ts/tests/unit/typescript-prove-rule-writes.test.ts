import { describe, expect, it } from "vite-plus/test";
import { getProgramProof } from "../../src/typescript/program-proof";

const prove = (source: string) => getProgramProof({ source, fileName: "program.ts" });

const PROGRAM = `import { TLA } from "tla";
let count = 1;
const held = { count: 1 };
const set = (value: number) => { count = value; };
export const raise = () => { set(5); };
`;

describe("a proof of a rule that assigns the state", () => {
  it.each([
    ["an invariant", `${PROGRAM}TLA.invariant(() => { count = 2; return count < 3; });`, "count"],
    [
      "an invariant that has a name",
      `${PROGRAM}const isSmall = () => (count = 2) < 3;
TLA.invariant(isSmall);`,
      "count",
    ],
    [
      "an invariant through another name",
      `${PROGRAM}TLA.invariant(() => { const own = held; own.count = 2; return held.count < 3; });`,
      "own.count",
    ],
    ["a law", `${PROGRAM}TLA.forall((step: 0 | 1) => { count = 2; return step < 2; });`, "count"],
    [
      "a contract",
      `import { TLA } from "tla";
export class Counter {
  total = 0;
  add(count: number) { this.total = count; }
}
TLA.contract(Counter.prototype.add, ({ this: counter, exit }) => {
  counter.total = 7;
  return exit.ok && counter.total === 7;
});`,
      "counter.total",
    ],
  ])("is refused in %s", async (_title, source, target) => {
    await expect(prove(source)).rejects.toThrow(
      `A rule may only read the state, and this one changes ${target}: write === to compare, or call a function that makes the change`,
    );
  });

  it("may change the values that it makes", async () => {
    const proof = await prove(`${PROGRAM}TLA.invariant(() => {
  const copy = { count: 1 };
  copy.count = 0;
  return copy.count < held.count;
});`);
    expect(proof.source).toContain("THEOREM");
    expect(proof.assumptions?.join("\n")).not.toContain("hides no violation");
  });

  it("names what an invariant changes through a call", async () => {
    const proof = await prove(`${PROGRAM}TLA.invariant(() => { set(2); return count < 3; });`);
    expect(proof.assumptions).toContain(
      "invariantAt6: the change that its code makes to count hides no violation",
    );
  });
});
