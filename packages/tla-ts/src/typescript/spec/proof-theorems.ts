import { getCallbackCites, getElementDefinitions } from "./proof-callbacks";
import { writeHeldStep, type HeldFormula } from "./proof-held";
import {
  applyToModel,
  FAMILY,
  getCheckName,
  getHoldsName,
  INITIAL_VALUES,
  joinDisjuncts,
  quantifyModel,
  type ActionProofs,
} from "./proof-interpreter";
import { ELEMENT_LEMMAS } from "./proof-lemmas";
import type { Model } from "./proof-model";
import { getNumberDefinitions, getNumberLemmas } from "./proof-numbers";
import { joinPaths, type Successor } from "./proof-successors";
import { getApplication } from "./proof-terms";
import { getConcatenation } from "./proof-tuples";

/** What the theorems about a spec's first states and its steps share. */
export interface TheoremContext {
  proofs: ActionProofs;
  model: Model;
  /** The variable that holds the spec's state. */
  variable: string;
  invariants: readonly string[];
  /** The lemmas of the numbers that a parameter's elements convert to. */
  parameterLemmas: readonly string[];
}

/** An action as the theorem of its step names it. */
export interface GuardedAction {
  name: string;
  call: string;
  guard: string;
  /** What declares the action's parameters. */
  declared: readonly string[];
}

interface Phase {
  prime: string;
  successors: readonly Successor[];
  /** The step that states which states the variable can hold. */
  reached: string;
  /** What each successor's steps take of the state before it. */
  given: readonly string[];
  /** The definition of the guard that gives the invariants' bounds, where one does. */
  guard: string | undefined;
}

export const OMITTED = "PROOF OMITTED";
export const BOUNDS = "JsBounds";
const RANGES = ["JsIntRange", "IntLimit"];

/** The conjunction of conjuncts, one on each line. */
export const joinConjuncts = (conjuncts: readonly string[]) =>
  conjuncts.length === 0
    ? "TRUE"
    : conjuncts.map((conjunct) => `(${conjunct})`).join("\n     /\\ ");

const writeBy = (cited: readonly string[], definitions: readonly string[] = []) =>
  `BY ${[...new Set(cited)].join(", ")}${definitions.length === 0 ? "" : ` DEF ${[...new Set(definitions)].join(", ")}`}`;

const indent = (lines: readonly string[], depth: number) =>
  lines.map((line) => `${" ".repeat(depth)}${line}`);

/** The formula that a state of model satisfies. */
export const getTypeFormula = (context: TheoremContext) =>
  quantifyModel("\\E", context.model, getStateFormula(context));

const getStateFormula = (context: TheoremContext) =>
  [
    ...(context.proofs.bounds.length === 0 ? [] : [applyToModel(BOUNDS, context.model)]),
    `${context.variable} = ${applyToModel(FAMILY, context.model)}`,
  ].join(" /\\ ");

/** The conjuncts of the guard that conjuncts, over the variables of the model, make of the step of an action. */
export const getGuardConjuncts = (conjuncts: readonly string[], context: TheoremContext) => {
  const state = applyToModel(FAMILY, context.model);
  return [
    ...(conjuncts.length === 0
      ? []
      : [
          quantifyModel(
            "\\A",
            context.model,
            `${context.variable} = ${state} => (${conjuncts.map((conjunct) => `(${conjunct})`).join(" /\\ ")})`,
          ),
        ]),
    ...(context.proofs.bounds.length === 0
      ? []
      : [
          quantifyModel(
            "\\A",
            context.model,
            `${context.variable}' = ${state} => ${applyToModel(BOUNDS, context.model)}`,
          ),
        ]),
  ];
};

const getHoldsCites = (name: string, context: TheoremContext) =>
  getCallbackCites(context.proofs.checks.get(name)?.split("\nLEMMA ")[0] ?? "");

const writeElementSteps = (successor: Successor, level: number, cited: readonly string[]) => {
  const lines: string[] = [];
  let count = 0;
  const push = (statement: string, justification: string) => {
    count++;
    lines.push(`<${level}>${count}. ${statement}`, `  ${justification}`);
    return `<${level}>${count}`;
  };
  const labels: string[] = [];
  for (const literal of successor.literals) {
    const members: string[] = [];
    for (const [index, element] of literal.elements.entries()) {
      const [before, after] = [index, index + 1].map(
        (size) => `<<${literal.elements.slice(0, size).join(", ")}>>`,
      );
      const typed = push(`${before} \\in Seq(${literal.set})`, writeBy(["SMT", ...members]));
      const member = push(
        `${element} \\in ${literal.set}`,
        writeBy(["SMT", ...cited, ...ELEMENT_LEMMAS, ...getNumberLemmas(element)], RANGES),
      );
      const joined = push(
        `${after} = ${before} \\o <<${element}>>`,
        writeBy(["SMT", getConcatenation(index, 1).name]),
      );
      members.push(member);
      labels.push(typed, member, joined);
    }
  }
  return { lines, labels };
};

const writeSuccessorStep = (
  label: string,
  successor: Successor,
  phase: Phase,
  context: TheoremContext,
) => {
  const args = successor.args ?? [];
  const state = `${context.variable}${phase.prime}`;
  const isBounded = context.proofs.bounds.length > 0;
  const isNamed = successor.state.startsWith(`${FAMILY}(`);
  const family = isNamed ? successor.state : getApplication(FAMILY, args);
  const hasSequence = context.model.places.some(
    (place) => place.shape.kind === "array" || place.shape.kind === "set",
  );
  const boundCites = getCallbackCites(context.proofs.bounds.join(" "));
  const sets = args.map((argument, index) => `${argument} \\in ${getArgumentSet(context, index)}`);
  return indent(
    [
      `${label}. ASSUME ${joinPaths(successor.conditions)}, ${state} = ${successor.state}`,
      `      PROVE ${[...sets, `${state} = ${family}`, ...(isBounded ? [getApplication(BOUNDS, args)] : [])].join(" /\\ ")}`,
      `  <2>1. ${joinConjuncts(successor.facts)}`,
      `    ${writeBy(["SMT", ...phase.given, label, ...(hasSequence ? ELEMENT_LEMMAS : []), ...(successor.args?.flatMap(getNumberLemmas) ?? [])], RANGES)}`,
      `  <2>2. ${joinConjuncts(sets)}`,
      `    ${writeBy(["Zenon", "<2>1"], ["JsLists"])}`,
      `  <2>3. ${state} = ${family}`,
      `    ${writeBy(["SMT", label, "<2>1"], isNamed ? [] : [FAMILY])}`,
      ...(isBounded
        ? [
            `  <2>4. ${getApplication(BOUNDS, args)}`,
            phase.guard === undefined
              ? `    ${writeBy(["SMT", ...phase.given, label, "<2>1", ...boundCites.lemmas], [BOUNDS, ...boundCites.definitions, ...RANGES, ...args.flatMap(getNumberDefinitions)])}`
              : `    ${writeBy(["<2>2", "<2>3"], [phase.guard])}`,
          ]
        : []),
      `  <2> QED ${writeBy(["<2>2", "<2>3", ...(isBounded ? ["<2>4"] : [])])}`,
    ],
    2,
  );
};

const getArgumentSet = (context: TheoremContext, index: number) => context.proofs.sets[index];

const writeInvariantCase = (
  name: string,
  successor: Successor,
  label: string,
  caseLabel: string,
  phase: Phase,
  context: TheoremContext,
) => {
  const isHeld = context.proofs.checks.has(name);
  if (successor.args === undefined) {
    return isHeld && successor.broken.has(name)
      ? [writeBy(["SMT", ...phase.given, caseLabel], [name, "ApplyTo"])]
      : [OMITTED];
  }
  const cites = getHoldsCites(name, context);
  const starts =
    cites.lemmas.length === 0
      ? { lines: [], labels: [] }
      : writeElementSteps(successor, 4, [...phase.given, caseLabel]);
  const formulas = [...context.proofs.checks.keys()].map(getHoldsName);
  const holds = getApplication(getHoldsName(name), successor.args);
  const reason = writeBy(
    ["SMT", ...phase.given, caseLabel, label, "<3>1", ...cites.lemmas, ...starts.labels],
    [
      ...formulas,
      ...cites.definitions,
      ...(cites.isCounting ? getElementDefinitions(joinPaths(successor.conditions)) : []),
      ...RANGES,
      ...successor.args.flatMap(getNumberDefinitions),
    ],
  );
  return [
    `<3>1. ${name}${phase.prime} <=> ${holds}`,
    `  ${writeBy(["SMT", caseLabel, label, getCheckName(name)], [name])}`,
    ...(starts.lines.length === 0
      ? [`<3> QED ${reason}`]
      : ["<3> QED", ...indent([...starts.lines, `<4> QED ${reason}`], 2)]),
  ];
};

const writeInvariantSteps = (first: number, phase: Phase, context: TheoremContext) => {
  const state = `${context.variable}${phase.prime}`;
  const successors = phase.successors;
  const getLabel = (index: number) => `<1>${first + index}`;
  const typed = first + successors.length;
  const writeGoal = (
    label: string,
    goal: string,
    writeCase: (successor: Successor, index: number, caseLabel: string) => string[],
  ) => [
    `  ${label}. ${goal}`,
    ...successors.flatMap((successor, index) => {
      const caseLabel = `<2>${index + 1}`;
      return [
        `    ${caseLabel}. CASE (${joinPaths(successor.conditions)}) /\\ ${state} = ${successor.state}`,
        ...indent(writeCase(successor, index, caseLabel), 6),
      ];
    }),
    `    <2> QED ${writeBy([phase.reached, ...successors.map((_successor, index) => `<2>${index + 1}`)])}`,
  ];
  const isOmitted = (name: string) =>
    !context.proofs.checks.has(name) ||
    successors.some((successor) => successor.args === undefined && !successor.broken.has(name));
  return [
    ...successors.flatMap((successor, index) =>
      successor.args === undefined
        ? []
        : writeSuccessorStep(getLabel(index), successor, phase, context),
    ),
    ...writeGoal(`<1>${typed}`, `TypeOK${phase.prime}`, (successor, index, caseLabel) => [
      successor.args === undefined
        ? writeBy(["SMT", ...phase.given, caseLabel], ["TypeOK", FAMILY])
        : writeBy([caseLabel, getLabel(index)], ["TypeOK"]),
    ]),
    ...context.invariants.flatMap((name, position) => {
      const label = `<1>${typed + 1 + position}`;
      return isOmitted(name)
        ? [`  ${label}. ${name}${phase.prime}`, `    ${OMITTED}`]
        : writeGoal(label, `${name}${phase.prime}`, (successor, index, caseLabel) =>
            writeInvariantCase(name, successor, getLabel(index), caseLabel, phase, context),
          );
    }),
    `  <1> QED ${writeBy(
      Array.from(
        { length: context.invariants.length + 1 },
        (_value, index) => `<1>${typed + index}`,
      ),
      ["Inv"],
    )}`,
  ];
};

/** The proof that the spec's first states satisfy the invariant. */
export const writeInitialProof = (context: TheoremContext) => {
  const successors = context.proofs.initial;
  return [
    "  <1> SUFFICES ASSUME Init PROVE Inv OBVIOUS",
    `  <1>0. ${joinDisjuncts(successors.map((successor) => `${context.variable} = ${successor.state}`))}`,
    `    BY ${INITIAL_VALUES} DEF Init`,
    ...writeInvariantSteps(
      1,
      { prime: "", successors, reached: "<1>0", given: [], guard: undefined },
      context,
    ),
  ];
};

/** The theorem that a step of action keeps the invariant. */
export const writeStepTheorem = (action: GuardedAction, context: TheoremContext | undefined) => {
  const head = [
    `THEOREM JsStep_${action.name} ==`,
    `  ASSUME ${[...action.declared, "Inv", action.call, action.guard].join(", ")}`,
    "  PROVE Inv'",
  ];
  const proof = context?.proofs.proofs.get(action.name);
  if (context === undefined || proof === undefined) return [...head, `  ${OMITTED}`].join("\n");
  const proofs = context.proofs;
  const model = context.model;
  const guard = `JsGuard_${action.name}`;
  const guards = proofs.guards.get(action.name) ?? [];
  const successors = proofs.successors.get(action.name) ?? [];
  const proved = [...proofs.checks.keys()];
  const literal = proofs.literal === undefined ? [] : [`${context.variable} = ${proofs.literal}`];
  const ranges = proofs.ranges.get(action.name) ?? [];
  const formulas: HeldFormula[] = proved.map((name) => ({
    operator: getHoldsName(name),
    ...getHoldsCites(name, context),
  }));
  const held = successors.flatMap((successor, index) => {
    const args = successor.args;
    const loop =
      args === undefined
        ? undefined
        : proofs.loops.find((other) => args.some((text) => text.includes(other.counter)));
    if (args === undefined || loop === undefined || formulas.length === 0) return [];
    const label = `<1>${5 + 2 * index}`;
    const reached = `<1>${6 + 2 * index}`;
    const text = args.join(", ");
    const apart = successor.conditions.map((path) =>
      path.filter((condition) => !condition.includes(loop.counter)),
    );
    return [
      {
        label: reached,
        lines: [
          ...writeHeldStep(loop, label, text, joinPaths(apart), formulas),
          `  ${reached}. ${joinPaths(successor.conditions)} => ${formulas.map((formula) => `${formula.operator}(${text})`).join(" /\\ ")}`,
          `    BY SMT, <1>0, ${label} DEF JsIntRange, IntLimit`,
        ],
      },
    ];
  });
  return [
    ...head,
    model.places.length === 0
      ? `  <1>1. ${getStateFormula(context)}`
      : `  <1>1. ${quantifyModel("PICK", model, getStateFormula(context))}`,
    "    BY DEF Inv, TypeOK",
    `  <1>0. ${joinConjuncts([...literal, ...proofs.stateFacts, ...ranges])}`,
    ...literal.flatMap((statement) => [`    <2>1. ${statement}`, `      BY <1>1 DEF ${FAMILY}`]),
    `    <2> QED ${writeBy([literal.length === 0 ? "<1>1" : "<2>1", ...context.parameterLemmas], ["JsLists", ...RANGES])}`,
    ...(guards.length === 0
      ? []
      : [`  <1>2. ${joinConjuncts(guards)}`, `    BY <1>1 DEF ${guard}`]),
    ...(proved.length === 0
      ? []
      : [
          `  <1>3. ${joinConjuncts(proved.map((name) => applyToModel(getHoldsName(name), model)))}`,
          ...proved.flatMap((name, index) => [
            `    <2>${index + 1}. ${applyToModel(getHoldsName(name), model)}`,
            `      BY Zenon, <1>1, ${getCheckName(name)} DEF Inv, ${name}`,
          ]),
          `    <2> QED BY ${proved.map((_name, index) => `<2>${index + 1}`).join(", ")}`,
        ]),
    `  <1>4. ${joinDisjuncts(successors.map((successor) => `${joinPaths(successor.conditions)} /\\ ${context.variable}' = ${successor.state}`))}`,
    ...indent(proof, 4),
    ...held.flatMap((step) => step.lines),
    ...writeInvariantSteps(
      5 + 2 * held.length,
      {
        prime: "'",
        successors,
        reached: "<1>4",
        given: [
          "<1>0",
          ...(proved.length === 0 ? [] : ["<1>3"]),
          ...held.map((step) => step.label),
        ],
        guard: proofs.bounds.length === 0 ? undefined : guard,
      },
      context,
    ),
  ].join("\n");
};
