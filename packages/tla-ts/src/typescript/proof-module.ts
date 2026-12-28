export interface Parameter {
  name: string;
  domain: string;
}

export interface Definition {
  name: string;
  text: string;
}

export interface Operator {
  name: string;
  parameters: Parameter[];
}

export interface Action extends Operator {
  text: string;
}

const HELPERS: readonly Definition[] = [
  { name: "Abs", text: "Abs(a) == IF a >= 0 THEN a ELSE -a" },
  { name: "Max", text: "Max(a, b) == IF a >= b THEN a ELSE b" },
  { name: "Min", text: "Min(a, b) == IF a <= b THEN a ELSE b" },
  {
    name: "Remainder",
    text: "Remainder(a, b) == IF a >= 0 THEN a % Abs(b) ELSE -((-a) % Abs(b))",
  },
  { name: "TruncDiv", text: "TruncDiv(a, b) == IF a >= 0 THEN a \\div b ELSE -((-a) \\div b)" },
  { name: "FloorDiv", text: "FloorDiv(a, b) == IF b > 0 THEN a \\div b ELSE (-a) \\div (-b)" },
  { name: "CeilDiv", text: "CeilDiv(a, b) == -((-a) \\div b)" },
];

/** The names the proof module defines beside the program's own. */
export const PROOF_NAMES: ReadonlySet<string> = new Set([
  "TypeOK",
  "Inv",
  "Invariance",
  ...HELPERS.map((helper) => helper.name),
]);

interface ModuleVariable {
  name: string;
  domain: string;
  init: string;
}

export interface ModuleParts {
  name: string;
  variables: readonly ModuleVariable[];
  definitions: readonly Definition[];
  actions: readonly Action[];
  invariantDefinitions: readonly Definition[];
  invariants: readonly Operator[];
  isEachInvariantProved: boolean;
}

const getCalledNames = (text: string): readonly string[] => text.match(/\w+(?=\()/g) ?? [];

export const getHelpers = (texts: readonly string[]) => {
  const called = new Set(texts.flatMap(getCalledNames));
  for (const helper of HELPERS.toReversed()) {
    if (called.has(helper.name)) for (const name of getCalledNames(helper.text)) called.add(name);
  }
  return HELPERS.filter((helper) => called.has(helper.name));
};

const formatList = (name: string, bullet: string, items: readonly string[]) =>
  items.length === 1
    ? `${name} == ${items[0]}`
    : `${name} == ${items.map((item) => `${bullet} ${item}`).join(`\n${" ".repeat(name.length + 4)}`)}`;

const formatBounds = (operator: Operator) =>
  operator.parameters.map((parameter) => `${parameter.name} \\in ${parameter.domain}`).join(", ");

export const formatCall = (operator: Operator) =>
  operator.parameters.length === 0
    ? operator.name
    : `${operator.name}(${operator.parameters.map((parameter) => parameter.name).join(", ")})`;

/** Writes a module whose theorems state that each invariant holds in every state of the program. */
export const formatProofModule = (parts: ModuleParts) => {
  const actions = parts.actions;
  const definitions = [
    ...getHelpers(
      [...parts.definitions, ...actions, ...parts.invariantDefinitions]
        .map((definition) => definition.text)
        .concat(parts.variables.map((variable) => variable.init)),
    ),
    ...parts.definitions,
  ];
  const definitionNames = [...definitions, ...parts.invariantDefinitions].map(
    (definition) => definition.name,
  );
  const variableNames = parts.variables.map((variable) => variable.name);
  const formatDefs = (...names: string[]) => `DEF ${[...names, ...definitionNames].join(", ")}`;
  const invariantTexts = parts.invariants.map((invariant) =>
    invariant.parameters.length === 0
      ? invariant.name
      : `\\A ${formatBounds(invariant)} : ${formatCall(invariant)}`,
  );
  const goals = ["TypeOK", ...invariantTexts];
  const goalSteps = goals.map((_goal, index) => `<3>${index + 1}`);
  const proveGoals = (step: string, facts: string) =>
    parts.isEachInvariantProved
      ? [
          ...goals.map(
            (goal, index) =>
              `    ${goalSteps[index]}. (${goal})'\n      BY ${[step, ...goalSteps.slice(0, index)].join(", ")} ${facts}`,
          ),
          `    <3>. QED BY ${goalSteps.join(", ")} DEF Inv`,
        ].join("\n")
      : `    BY ${step} ${facts}`;
  const steps = [
    ...actions.map((action, index) => {
      const assumed =
        action.parameters.length === 0
          ? action.name
          : `NEW ${action.parameters.map((parameter) => `${parameter.name} \\in ${parameter.domain}`).join(", NEW ")}, ${formatCall(action)}`;
      return `  <2>${index + 1}. ASSUME ${assumed} PROVE Inv'\n${proveGoals(`<2>${index + 1}`, formatDefs("Inv", "TypeOK", action.name, "vars"))}`;
    }),
    `  <2>${actions.length + 1}. CASE UNCHANGED vars\n    BY <2>${actions.length + 1} ${formatDefs("Inv", "TypeOK", "vars")}`,
  ];
  const sections = [
    `---- MODULE ${parts.name} ----\nEXTENDS Integers, Sequences, FiniteSets, TLAPS`,
    `VARIABLE${variableNames.length === 1 ? "" : "S"} ${variableNames.join(", ")}`,
    `vars == <<${variableNames.join(", ")}>>`,
    ...definitions.map((definition) => definition.text),
    formatList(
      "TypeOK",
      "/\\",
      parts.variables.map((variable) => `${variable.name} \\in ${variable.domain}`),
    ),
    formatList(
      "Init",
      "/\\",
      parts.variables.map((variable) => variable.init),
    ),
    ...actions.map((action) => action.text),
    formatList(
      "Next",
      "\\/",
      actions.length === 0
        ? ["UNCHANGED vars"]
        : actions.map((action) =>
            action.parameters.length === 0
              ? action.name
              : `\\E ${formatBounds(action)} : ${formatCall(action)}`,
          ),
    ),
    "Spec == Init /\\ [][Next]_vars",
    ...parts.invariantDefinitions.map((definition) => definition.text),
    formatList("Inv", "/\\", goals),
    [
      "THEOREM Invariance == Spec => []Inv",
      `<1>1. Init => Inv\n  BY ${formatDefs("Init", "Inv", "TypeOK")}`,
      "<1>2. Inv /\\ [Next]_vars => Inv'",
      "  <2> SUFFICES ASSUME Inv, [Next]_vars PROVE Inv' OBVIOUS",
      ...steps,
      `  <2>. QED BY ${steps.map((_step, index) => `<2>${index + 1}`).join(", ")} DEF Next`,
      "<1>. QED BY <1>1, <1>2, PTL DEF Spec",
    ].join("\n"),
    ...invariantTexts.map(
      (invariant) =>
        `THEOREM Spec => []${invariant.startsWith("\\A") ? `(${invariant})` : invariant} BY Invariance, PTL DEF Inv`,
    ),
    "====",
  ];
  return `${sections.join("\n\n")}\n`;
};
