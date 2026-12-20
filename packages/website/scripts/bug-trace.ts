import { TlaConfigError } from "../../tla-ts/src/errors";
import type { TraceStep } from "../src/lib/search";

export const getBugTrace = (slug: string, log: string): TraceStep[] => {
  const [header, ...states] = log.split("\n\n");
  if (!/^Error: Invariant \w+ is violated\.$/.test(header) || states.length < 2)
    throw new TlaConfigError(`${slug} needs an invariant violation and its trace`);
  return states.map((state, index) => {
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
};
