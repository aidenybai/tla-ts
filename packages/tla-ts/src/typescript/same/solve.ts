import { TlaComparisonError, TlaInvariantError, TlaProverError } from "../../errors";
import { getPresent } from "../../get-present";
import { getMissingMessage } from "../../prover/backends";
import { findSolvers } from "../../prover/find-solvers";
import { openWorkspace, runPipeline } from "../../prover/run-process";
import { describeFailure, getCommands } from "../../prover/solve";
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

const IS_NOT_READING_VALUES = false;
const IS_READING_VALUES = true;
const IS_NOT_EXACT = false;
const IS_EXACT = true;

export type Answer =
  | { kind: "impossible" }
  | { kind: "possible"; assignment: Assignment }
  | { kind: "unknown" };

export type Solve = (claims: readonly Term[]) => Promise<Answer>;

export const DEFAULT_WORK_LIMIT = 20_000_000;

const STATUS = /^(sat|unsat|unknown)\r?\n\(:rlimit (\d+)\)\r?\n/;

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

const readAssignment = (output: string, symbols: readonly Term[]) => {
  const values = output.split(/^\(\(/m).slice(1);
  return new Map(
    symbols.map((symbol, index) => {
      const text = getPresent(values[index])
        .trimEnd()
        .slice(getName(symbol).length + 1, -2);
      return [symbol, readConstant(symbol, text)];
    }),
  );
};

export const createSolver = (workLimit: number, subject: string) => {
  let workLeft = workLimit;
  const z3 = findSolvers(process.env).z3;
  if (z3.kind === "missing") {
    throw new TlaComparisonError(`${subject}: ${getMissingMessage("z3")}`);
  }
  const workspace = openWorkspace(undefined);

  const runZ3 = async (script: string, isReadingValues: boolean) => {
    const commands = getCommands(z3, workspace.writeFile("query.smt2", script));
    const result = await runPipeline(commands, { signal: workspace.signal }).catch(
      (error: unknown) => {
        if (!(error instanceof TlaProverError)) throw error;
        throw new TlaComparisonError(`${subject}: it can't run Z3: ${error.message}`);
      },
    );
    const found = STATUS.exec(result.output);
    if (result.ending !== "complete" || result.failure !== undefined || found === null) {
      throw new TlaComparisonError(
        `${subject}: Z3 ${result.failure === undefined ? "stopped before the end of its answer" : describeFailure(result)}`,
      );
    }
    const rest = result.output.slice(found[0].length);
    if (!isReadingValues && rest !== "") {
      throw new TlaComparisonError(`${subject}: Z3 wrote more than its answer`);
    }
    return { status: found[1], work: Number(found[2]), rest };
  };

  const run = async (
    claims: readonly Term[],
    terms: readonly Term[],
    isExact: boolean,
  ): Promise<Answer> => {
    if (workLeft <= 0) return { kind: "unknown" };
    const script = [
      "(set-option :encoding bmp)",
      `(set-option :rlimit ${workLeft})`,
      formatScript(terms, isExact),
      ...claims.map((claim) => `(assert ${getName(claim)})`),
      "(check-sat)",
      "(get-info :rlimit)\n",
    ].join("\n");
    const checked = await runZ3(script, IS_NOT_READING_VALUES);
    workLeft -= checked.work;
    if (checked.status === "unsat") return { kind: "impossible" };
    if (checked.status === "unknown") return { kind: "unknown" };
    const symbols = terms.filter((term) => term.kind === "symbol");
    const reads = symbols.map((symbol) => `(get-value (${getName(symbol)}))\n`);
    const valued = await runZ3(script + reads.join(""), IS_READING_VALUES);
    return valued.status === "sat"
      ? { kind: "possible", assignment: readAssignment(valued.rest, symbols) }
      : { kind: "unknown" };
  };

  const solve: Solve = async (claims) => {
    const terms = getSubterms(claims);
    if (hasCostlyTerms(terms)) {
      const answer = await run(claims, terms, IS_NOT_EXACT);
      if (answer.kind === "impossible") return answer;
      if (answer.kind === "possible") {
        const values = evaluateTerms(terms, answer.assignment);
        if (claims.every((claim) => values.get(claim) === true)) return answer;
      }
    }
    return run(claims, terms, IS_EXACT);
  };

  return { solve, close: workspace.close };
};
