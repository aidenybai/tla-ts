import { TlaConfigError } from "../../tla-ts/src/errors";
import { getTraceSearch, type TraceStep } from "../src/lib/search";

interface BugReplay {
  tla: string;
  trace: TraceStep[];
}

export const getBugReplay = (slug: string, log: string, proof?: string): BugReplay => {
  const [header, ...states] = log.split("\n\n");
  const invariant = /^Error: Invariant (\w+) is violated\.$/.exec(header)?.[1];
  if (!invariant || states.length < 2)
    throw new TlaConfigError(`${slug} needs an invariant violation and its trace`);
  const trace = states.map((state, index) => {
    const [label, ...lines] = state.split("\n");
    const match = /^State (\d+): <(.+)>$/.exec(label);
    const variables = lines.map((line) => line.replace(/^\/\\ /, ""));
    if (
      !match ||
      Number(match[1]) !== index + 1 ||
      (index === 0) !== (match[2] === "Initial predicate") ||
      variables.length === 0 ||
      variables.some((variable) => !/^\w+ = .+/.test(variable))
    )
      throw new TlaConfigError(`Invalid state ${index + 1} in ${slug}`);
    return { call: index === 0 ? undefined : match[2], variables };
  });
  const path = getTraceSearch(trace, () => undefined).states;
  const names = new Set(path[0].variables.map((variable) => variable.name));
  const assignments = path.map((state, index) => {
    const current = new Set(state.variables.map((variable) => variable.name));
    if (
      current.size !== state.variables.length ||
      current.size !== names.size ||
      !current.isSubsetOf(names)
    )
      throw new TlaConfigError(`State ${index + 1} in ${slug} changed the set of variables`);
    return state.variables.map((variable) => {
      // TLC rejects the numeral 2147483648 before it applies unary minus.
      const value = variable.value === "-2147483648" ? "(-2147483647 - 1)" : variable.value;
      return `${variable.name}${index === 0 ? "" : "'"} = ${value}`;
    });
  });
  if (proof) return { tla: proof, trace };
  const tla = [
    "---- MODULE BugTrace ----",
    "EXTENDS Integers",
    `VARIABLES step, ${[...names].join(", ")}`,
    "",
    `\\* Recorded failure of ${invariant}.`,
    "Init ==",
    "  /\\ step = 1",
    ...assignments[0].map((assignment) => `  /\\ ${assignment}`),
    "",
    "Next ==",
    ...trace
      .slice(1)
      .flatMap((state, index) => [
        `  \\/ /\\ step = ${index + 1}  \\* ${state.call}`,
        `     /\\ step' = ${index + 2}`,
        ...assignments[index + 1].map((assignment) => `     /\\ ${assignment}`),
      ]),
    "",
    `BeforeFailure == step < ${trace.length}`,
    "====",
    "",
    "\\* npx tla -config BugTrace.tla BugTrace.tla",
    "---- CONFIG BugTrace ----",
    "INIT Init",
    "NEXT Next",
    "INVARIANT BeforeFailure",
    "====",
  ].join("\n");
  return { tla, trace };
};
