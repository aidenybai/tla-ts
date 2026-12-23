import { TlaInvariantError } from "../../errors";
import { getPresent } from "../../get-present";
import { runSmtlibScript } from "../../prover/smt/solver/smtlib-script";
import {
  evaluateTerms,
  formatScript,
  getName,
  getSubterms,
  hasCostlyTerms,
  type Assignment,
  type Constant,
  type Term,
} from "./terms";

export type Answer =
  | { kind: "impossible" }
  | { kind: "possible"; assignment: Assignment }
  | { kind: "unknown" };

export type Solve = (claims: readonly Term[]) => Answer;

export const DEFAULT_WORK_LIMIT = 20_000_000;

const readFloat = (text: string) => {
  if (text.includes("NaN")) return NaN;
  if (text.includes("+oo")) return Infinity;
  if (text.includes("-oo")) return -Infinity;
  if (text.includes("+zero")) return 0;
  if (text.includes("-zero")) return -0;
  const bits = [...text.matchAll(/#([bx])([0-9a-f]+)/g)]
    .map((found) =>
      found[1] === "b"
        ? found[2]
        : [...found[2]]
            .map((digit) => Number.parseInt(digit, 16).toString(2).padStart(4, "0"))
            .join(""),
    )
    .join("");
  if (bits.length !== 64) throw new TlaInvariantError(`The solver's number ${text} has no 64 bits`);
  const view = new DataView(new ArrayBuffer(8));
  view.setBigUint64(0, BigInt(`0b${bits}`));
  return view.getFloat64(0);
};

const readConstant = (term: Term, text: string): Constant =>
  term.sort === "Bool"
    ? text === "true"
    : term.sort === "Num"
      ? readFloat(text)
      : text
          .slice(1, -1)
          .replaceAll('""', '"')
          .replaceAll(/\\u\{([0-9a-f]+)\}/g, (_match, digits: string) =>
            String.fromCharCode(Number.parseInt(digits, 16)),
          );

const runQuery = (
  claims: readonly Term[],
  terms: readonly Term[],
  limit: number,
  isExact: boolean,
): { answer: Answer; work: number } => {
  const symbols = terms.filter((term) => term.kind === "symbol");
  const printed: string[] = [];
  const script = [
    "(set-option :encoding bmp)",
    `(set-option :rlimit ${limit})`,
    formatScript(terms, isExact),
    ...claims.map((claim) => `(assert ${getName(claim)})`),
    "(check-sat)",
    "(get-info :rlimit)",
    ...symbols.map((symbol) => `(get-value (${getName(symbol)}))`),
  ].join("\n");
  runSmtlibScript(script, { timeLimitMs: Infinity }, (line) => printed.push(line));
  const status = printed[0];
  if (status !== "unsat" && status !== "sat") return { answer: { kind: "unknown" }, work: limit };
  const work = Number(getPresent(/^\(:rlimit (\d+)\)$/.exec(printed[1]))[1]);
  if (status === "unsat") return { answer: { kind: "impossible" }, work };
  const values = printed.slice(2).join("\n").split(/^\(\(/m).slice(1);
  const assignment = new Map(
    symbols.map((symbol, index) => {
      const text = getPresent(values[index])
        .trimEnd()
        .slice(getName(symbol).length + 1, -2);
      return [symbol, readConstant(symbol, text)];
    }),
  );
  return { answer: { kind: "possible", assignment }, work };
};

export const createSolver = (workLimit: number): Solve => {
  let workLeft = workLimit;
  const run = (claims: readonly Term[], terms: readonly Term[], isExact: boolean): Answer => {
    if (workLeft <= 0) return { kind: "unknown" };
    const result = runQuery(claims, terms, workLeft, isExact);
    workLeft -= result.work;
    return result.answer;
  };
  return (claims) => {
    const terms = getSubterms(claims);
    if (hasCostlyTerms(terms)) {
      const answer = run(claims, terms, false);
      if (answer.kind === "impossible") return answer;
      if (answer.kind === "possible") {
        const values = evaluateTerms(terms, answer.assignment);
        if (claims.every((claim) => values.get(claim) === true)) return answer;
      }
    }
    return run(claims, terms, true);
  };
};
