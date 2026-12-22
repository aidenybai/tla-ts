import { getGiven, getReachedText, getSafeTerm, isSafe, type LoopSummary } from "./proof-loops";
import { getPlaceFacts, getPlaceSteps, isRunning, type PlaceSteps } from "./proof-places";
import { substituteText } from "./proof-symbols";
import type { Terms } from "./proof-terms";

/** What a proof by induction over a loop's iterations knows of them. */
export interface HeldLoop {
  index: number;
  parameter: string;
  counter: string;
  reached: string;
  /** The operator that states that each iteration's integers are in range, where one asks it. */
  safe: string | undefined;
  /** What the places hold after parameter iterations. */
  placed: string;
  steps: PlaceSteps;
  /** What the lemmas of the places take of the values that the loop reads. */
  given: readonly string[];
}

/** What holds of the model, and what its proof cites and unfolds. */
export interface HeldFormula {
  operator: string;
  lemmas: readonly string[];
  definitions: readonly string[];
}

/** The loop whose iterations change the model that summary's callers end with, where its places run. */
export const getHeldLoop = (summary: LoopSummary, terms: Terms): HeldLoop | undefined =>
  isRunning(summary.places)
    ? {
        index: summary.places.index,
        parameter: summary.parameter,
        counter: summary.counter,
        reached: getReachedText(summary),
        safe: isSafe(summary) ? getSafeTerm(summary) : undefined,
        placed: getPlaceFacts(summary.places, summary.parameter).join(" /\\ "),
        steps: getPlaceSteps(summary.places, summary.iterations, terms),
        given: getGiven(summary),
      }
    : undefined;

const joinHeld = (formulas: readonly HeldFormula[], state: string) =>
  formulas.map((formula) => `${formula.operator}(${state})`).join(" /\\ ");

/** A step that formulas hold of state after each number of iterations of loop, by induction from the model's own. */
export const writeHeldStep = (
  loop: HeldLoop,
  label: string,
  state: string,
  formulas: readonly HeldFormula[],
) => {
  const parameter = loop.parameter;
  const family = state.replaceAll(loop.counter, parameter);
  const substitute = (text: string, argument: string) => substituteText(text, parameter, argument);
  const after = `${parameter} + 1`;
  const range = `\\A ${parameter} \\in Nat`;
  const goal = `${range} : (${loop.reached}) => (${joinHeld(formulas, family)})`;
  const premises = [...loop.given, ...(loop.safe === undefined ? [] : [loop.safe])];
  const given = premises.length === 0 ? "TRUE" : premises.join(" /\\ ");
  const definitions = "JsIntRange, IntLimit";
  const writeFormulas = (level: string, argument: string, cited: readonly string[]) => [
    ...formulas.flatMap((formula, index) => [
      `${level}${index + 2}. ${formula.operator}(${substitute(family, argument)})`,
      `  BY ${["SMT", ...cited, `${level}1`, ...formula.lemmas].join(", ")} DEF ${[...formulas.map((other) => other.operator), ...formula.definitions, definitions].join(", ")}`,
    ]),
    `${level} QED BY ${formulas.map((_formula, index) => `${level}${index + 2}`).join(", ")}`,
  ];
  const indent = (lines: readonly string[], depth: number) =>
    lines.map((line) => `${" ".repeat(depth)}${line}`);
  return [
    `  ${label}. ${given} => ${goal}`,
    `    <2>0. SUFFICES ASSUME ${given} PROVE ${goal}`,
    "      OBVIOUS",
    `    <2> DEFINE Held == {${parameter} \\in Nat : (${loop.reached}) => (${joinHeld(formulas, family)})}`,
    `    <2>1. ${range} : ${loop.placed}`,
    `      BY <2>0, JsAtTyped${loop.index} DEF JsPlaces${loop.index}, JsLists, ${definitions}`,
    `    <2>2. (${substitute(loop.reached, "0")}) => (${joinHeld(formulas, substitute(family, "0"))})`,
    `      <3>1. ${loop.steps.start}`,
    `        BY JsAtStart${loop.index}`,
    ...indent(writeFormulas("<3>", "0", ["<1>0", "<1>2"]), 6),
    `    <2>3. ASSUME NEW ${parameter} \\in Nat, (${loop.reached}) => (${joinHeld(formulas, family)}), ${substitute(loop.reached, after)}`,
    `          PROVE ${joinHeld(formulas, substitute(family, after))}`,
    `      <3>0. (${loop.reached}) /\\ ${loop.placed}`,
    `        BY SMT, <1>0, <2>1, <2>3`,
    ...loop.steps.next.flatMap((step, index) => [
      `      <3>${index + 1}. CASE ${step.condition}`,
      `        <4>1. ${step.statement}`,
      `          BY <2>0, <3>${index + 1}, JsAtNext${loop.index}_${index + 1}`,
      ...(step.read.facts.length === 0
        ? []
        : [
            `        <4>0. ${step.read.facts.join(" /\\ ")}`,
            `          BY ${["SMT", "<2>0", "<3>0", `<3>${index + 1}`, ...step.read.lemmas].join(", ")} DEF ${definitions}`,
          ]),
      ...indent(
        writeFormulas("<4>", after, [
          "<1>0",
          "<2>0",
          "<2>3",
          "<3>0",
          `<3>${index + 1}`,
          ...(step.read.facts.length === 0 ? [] : ["<4>0"]),
        ]),
        8,
      ),
    ]),
    `      <3> QED BY ${["SMT", "<1>0", "<2>0", "<2>3", ...loop.steps.next.map((_step, index) => `<3>${index + 1}`), "<3>0"].join(", ")} DEF ${[...(loop.safe === undefined ? [] : [loop.safe.replace(/\(.*$/, "")]), definitions].join(", ")}`,
    `    <2>4. 0 \\in Held /\\ ${range} : ${parameter} \\in Held => ${after} \\in Held`,
    "      BY <2>2, <2>3",
    `    <2>5. ${range} : ${parameter} \\in Held`,
    "      <3> HIDE DEF Held",
    "      <3> QED BY <2>4, JsNaturals",
    "    <2> QED BY <2>5",
  ];
};
