import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";

const DIST = join(import.meta.dirname, "../../dist/index.js");

const tlaTs: typeof import("../../src") = await import(DIST);

const ACCOUNT = `import { TLA } from "tla";
let earned = 0;
let held = 0;
export const earn = (size: number) => {
  if (size <= 0) return;
  earned += size;
  held += size;
};
export const isSmall = TLA.constraint(() => earned < 5);
export const isShortStep = TLA.constraint((before: { earned: number }) => earned - before.earned < 3);
export const isAnyHeld = TLA.view(() => held > 0);
export const isHeldKept = () => held === earned && held >= 0;
`;

const THROUGH_PACKAGES = `import { TLA } from "tla";
const Account = class { earned = 0; held = 0; };
const account = new Account();
export const earn = (size: number) => {
  if (size <= 0) return;
  account.earned += size;
  account.held += size;
};
export const isSmall = TLA.constraint(() => account.earned < 5);
export const view = TLA.view(() => {
  if (account.held > 3) throw new Error("too much to show");
  return { held: account.held };
});
export const isHeldKept = () => account.held === account.earned && account.held >= 0;
`;

const proveUnproved = async (source: string) => {
  const spec = await tlaTs.compile({ source, fileName: "account.ts" });
  const result = await tlaTs.prove({ ...spec, workers: 4, cache: false });
  expect(result.missingProofCount + result.omittedProofCount).toBe(0);
  return result.obligations.filter(
    (obligation) => obligation.status !== "proved" && obligation.status !== "trivial",
  );
};

describe.each([
  ["a translated program", ACCOUNT],
  ["a program that is run on unknown values", THROUGH_PACKAGES],
])("prove takes no tag that limits the search as a goal of %s", (_name, source) => {
  it("proves the invariant past the constraint", async () => {
    expect(await proveUnproved(source)).toEqual([]);
  });

  it("fails an invariant that breaks only past the constraint", async () => {
    const unproved = await proveUnproved(source.replace(/held >= 0/, "held < 9"));
    expect(unproved.map((obligation) => obligation.status)).toEqual(["failed"]);
    expect(unproved[0].text).toMatch(/PROVE {2}(?:isHeldKept|Inv)'/);
  });
});

it("proves an invariant that calls a constraint", async () => {
  const source = ACCOUNT.replace("held >= 0", "(held >= 0 || isSmall())");
  expect(await proveUnproved(source)).toEqual([]);
});
