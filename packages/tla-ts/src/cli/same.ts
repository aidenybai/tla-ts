import { resolve } from "node:path";
import { TlaTypeScriptError } from "../errors";
import { EXIT_STATUS } from "../exit-codes";
import {
  compareFunctions,
  type FunctionComparison,
  type FunctionReference,
} from "../typescript/same/compare-functions";
import type { Assumption } from "../typescript/same/machine";
import { SAME_COMMAND } from "./options";

const ASSUMPTIONS: Record<Assumption, string> = {
  dense: "arrays have no holes",
  plain: "no argument has a getter or is a proxy",
  object: "no argument is a function or an array where its type is an object's",
  declared: "each object argument has just the properties of its type, in that order",
  narrow: "each argument has a type that both functions take",
};

const parseReference = (text: string): FunctionReference => {
  const split = text.lastIndexOf(":");
  if (split < 1 || split === text.length - 1) {
    throw new TlaTypeScriptError(`${text} isn't a <file>:<function>`);
  }
  return { path: resolve(text.slice(0, split)), name: text.slice(split + 1), label: text };
};

const formatAssumptions = (assumptions: ReadonlySet<Assumption>) => {
  const listed = Object.entries(ASSUMPTIONS)
    .filter((entry) => [...assumptions].some((relied) => relied === entry[0]))
    .map((entry) => entry[1]);
  const last = listed.pop();
  if (last === undefined) return [];
  return [`  Assumed: ${listed.length === 0 ? last : `${listed.join(", ")}, and ${last}`}.`];
};

const formatComparison = (comparison: FunctionComparison, left: string, right: string) => {
  if (comparison.kind === "same") {
    return [
      `same: ${left} and ${right} do the same for every input`,
      ...formatAssumptions(comparison.assumptions),
    ];
  }
  const replay = comparison.replay;
  const identities = [
    { label: left, call: replay.left },
    { label: right, call: replay.right },
  ].flatMap((side) =>
    side.call.identities === "" ? [] : [`in ${side.label} ${side.call.identities}`],
  );
  return [
    `different: ${left} and ${right} differ for (${comparison.given})`,
    `  ${left} ${replay.left.text}`,
    `  ${right} ${replay.right.text}`,
    ...(replay.left.text === replay.right.text
      ? [`  Same values, but ${identities.join(", and ")}.`]
      : []),
  ];
};

export const runSame = async (args: string[]): Promise<number> => {
  const parsed = SAME_COMMAND.parse(args);
  if (parsed.positionals.length !== 2 || parsed.unknown.length > 0) {
    throw new TlaTypeScriptError(`Usage: ${SAME_COMMAND.usage}`);
  }
  const [first, second] = parsed.positionals.map(parseReference);
  const hasOwnNames = first.name !== second.name;
  const left = hasOwnNames ? { ...first, label: first.name } : first;
  const right = hasOwnNames ? { ...second, label: second.name } : second;
  const comparison = await compareFunctions(left, right);
  console.log(formatComparison(comparison, left.label, right.label).join("\n"));
  return comparison.kind === "same" ? EXIT_STATUS.success : EXIT_STATUS.safetyViolation;
};
