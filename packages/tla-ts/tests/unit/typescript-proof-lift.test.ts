import { describe, expect, it } from "vite-plus/test";
import { parse } from "../../src/parser";
import { getObligations } from "../../src/obligations";
import { proveObligations } from "../../src/prover/prove";
import { TLAPM_LIBRARY } from "../../src/prover/tlapm-library";
import { SMT_METHOD } from "../../src/typescript/spec/proof-lemmas";
import { liftOperator } from "../../src/typescript/spec/proof-lift";

const DEFINITIONS = `Shift(s, n) == [s EXCEPT !.a = [i \\in 1..n |-> @[i] + n]]
Twice(s, n) == [s EXCEPT !.a = [i \\in 1..n |-> i], !.b = @ + n]
Same(n) == n + 1`;

const definitions = new Map(
  parse(`---- MODULE Lifted ----\nEXTENDS Integers\n${DEFINITIONS}\n====\n`, "tlc").definitions.map(
    (definition) => [definition.name, definition],
  ),
);

const liftNamed = (name: string) =>
  liftOperator(definitions.get(name), name, definitions, new Set());

const getStatuses = async (lines: readonly string[]) => {
  const source = [
    "---- MODULE Lifted ----",
    "EXTENDS Integers, TLAPS",
    SMT_METHOD,
    DEFINITIONS,
    ...lines,
    "====",
  ].join("\n");
  const obligations = getObligations([{ file: "Lifted.tla", source }], (name) => {
    const text = TLAPM_LIBRARY.get(name);
    return text === undefined ? undefined : { file: `${name}.tla`, source: text };
  }).flatMap((result) => result.obligations);
  const reports = await proveObligations(obligations, { isProofOmitted: true });
  return reports.map((report) => report.obligation.status);
};

describe("lifted operators of compiled specs", () => {
  it("names what an operator builds as an operator of what it reads", () => {
    const lifted = liftNamed("Twice");
    expect([...(lifted?.parts.keys() ?? [])]).toEqual(["JsPart_Twice_1"]);
    expect(lifted?.definitions[0]).toContain("JsPart_Twice_1(jsPart1) ==");
  });

  it("reads the field that an update replaces from the state instead of from the update", () => {
    const lifted = liftNamed("Twice");
    expect(lifted?.definitions.at(-1)).toContain("s.b + n");
    expect(lifted?.definitions.at(-1)).not.toContain("@");
  });

  it("leaves an operator that builds nothing as it is", () => {
    expect(liftNamed("Same")).toBeUndefined();
  });

  it.each(["Shift", "Twice"])("proves that %s equals its lifted form", async (name) => {
    const lifted = liftNamed(name);
    if (lifted === undefined) throw new Error(`${name} isn't lifted`);
    const statuses = await getStatuses([...lifted.definitions, lifted.proof]);
    expect(statuses.length).toBeGreaterThan(0);
    expect(statuses.filter((status) => status !== "proved" && status !== "trivial")).toEqual([]);
  });
});
