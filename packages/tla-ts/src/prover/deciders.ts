import { SmtParseError, TlaProverError } from "../errors";
import type { Sequent } from "../obligations/expression";
import { decideIsabelle } from "./isabelle/decide";
import { decidePtl } from "./ptl/decide";
import { decideSmt } from "./smt/solver/solver";
import type { Backend, DecideOptions, Decision } from "./verdict";
import { decideZenon, decideZenonSequent } from "./zenon/decide";

const decideZ3 = (text: string, options: DecideOptions) => {
  try {
    const verdict = decideSmt(text, options);
    return { verdict, output: `${verdict}\n` };
  } catch (error) {
    if (error instanceof SmtParseError) throw new TlaProverError(error.message, error);
    throw error;
  }
};

const DECIDERS: Record<
  Backend,
  (text: string, options: DecideOptions) => Omit<Decision, "timeUsedMs">
> = {
  smt: decideZ3,
  z3: decideZ3,
  zenon: decideZenon,
  isabelle: (text, options) => ({ verdict: decideIsabelle(text, options) }),
  ls4: (text, options) => ({ verdict: decidePtl(text, options) }),
};

export const decide = (prover: Backend, text: string, options: DecideOptions): Decision => {
  const start = performance.now();
  return { ...DECIDERS[prover](text, options), timeUsedMs: performance.now() - start };
};

export const decideZenonDirect = (
  sequent: Sequent,
  options: DecideOptions,
): Decision | undefined => {
  const start = performance.now();
  const result = decideZenonSequent(sequent, options);
  return result === undefined ? undefined : { ...result, timeUsedMs: performance.now() - start };
};
