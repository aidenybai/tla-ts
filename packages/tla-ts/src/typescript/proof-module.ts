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
  isTyped?: boolean;
}

export interface Action extends Operator {
  text: string;
}

const HELPERS: readonly Definition[] = [
  { name: "Abs", text: "Abs(a) == IF a >= 0 THEN a ELSE -a" },
  { name: "Max", text: "Max(a, b) == IF a >= b THEN a ELSE b" },
  { name: "Min", text: "Min(a, b) == IF a <= b THEN a ELSE b" },
  {
    name: "MaxNumber",
    text: "MaxNumber(a, b) == IF a \\in Int /\\ b \\in Int THEN Max(a, b) ELSE a + b",
  },
  {
    name: "MinNumber",
    text: "MinNumber(a, b) == IF a \\in Int /\\ b \\in Int THEN Min(a, b) ELSE a + b",
  },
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
  "ExampleInt",
  "ExampleNat",
  "ExampleSTRING",
  "ExampleSeq",
  "StringSequences",
  "StringJoins",
  ...HELPERS.map((helper) => helper.name),
]);

/** A formula that is proved on its own: for every value, for every state that has the right types, or for the initial states. */
export interface Theorem extends Action {
  scope: "constant" | "typed" | "initial";
  /** The method that proves it, where that isn't the default. */
  method?: string;
}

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
  theorems?: readonly Theorem[];
  isEachInvariantProved: boolean;
  hasStringSequences?: boolean;
}

const getCalledNames = (text: string): readonly string[] => text.match(/\w+(?=\()/g) ?? [];

const getHelpers = (texts: readonly string[]) => {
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

const formatStringSequences = (texts: readonly string[]) => {
  const literals = new Set(texts.flatMap((text) => text.match(/"(?:[^"\\]|\\.)*"/g) ?? []));
  literals.delete('""');
  return formatList("AXIOM StringSequences", "/\\", [
    '\\A text \\in STRING : Len(text) \\in Nat /\\ (Len(text) = 0 <=> text = "")',
    ...[...literals].map(
      (literal) => `Len(${literal}) = ${literal.replaceAll(/\\./g, "-").length - 2}`,
    ),
  ]);
};

const STRING_JOINS =
  "AXIOM StringJoins == \\A left, right \\in STRING : left \\o right \\in STRING /\\ Len(left \\o right) = Len(left) + Len(right)";

const hasJoin = (texts: readonly string[]) => texts.some((text) => text.includes("\\o"));

const getStringAxioms = (texts: readonly string[], domains: readonly string[]) => [
  formatStringSequences([...texts, ...domains]),
  ...(hasJoin(texts) ? [STRING_JOINS] : []),
];

const getStringFacts = (texts: readonly string[]) => [
  "StringSequences",
  ...(hasJoin(texts) ? ["StringJoins"] : []),
];

const formatBounds = (operator: Operator) =>
  operator.parameters.map((parameter) => `${parameter.name} \\in ${parameter.domain}`).join(", ");

export const formatCall = (operator: Operator) =>
  operator.parameters.length === 0
    ? operator.name
    : `${operator.name}(${operator.parameters.map((parameter) => parameter.name).join(", ")})`;

const formatTheorem = (theorem: Theorem, helpers: readonly string[], facts: readonly string[]) => {
  const claim =
    theorem.parameters.length === 0
      ? formatCall(theorem)
      : `\\A ${formatBounds(theorem)} : ${formatCall(theorem)}`;
  const premise = theorem.scope === "typed" ? "TypeOK" : theorem.scope === "initial" ? "Init" : "";
  const names = [theorem.name, ...(premise === "" ? [] : [premise]), ...helpers];
  const cited = [...(theorem.method === undefined ? [] : [theorem.method]), ...facts];
  return `${theorem.text}\n\nTHEOREM ${premise === "" ? claim : `${premise} => ${theorem.parameters.length === 0 ? claim : `(${claim})`}`}\n  BY ${cited.length === 0 ? "" : `${cited.join(", ")} `}DEF ${names.join(", ")}`;
};

export const formatLawModule = (
  parts: Pick<ModuleParts, "name" | "theorems" | "hasStringSequences">,
) => {
  const theorems = parts.theorems ?? [];
  const helpers = getHelpers(theorems.map((theorem) => theorem.text));
  const helperTexts = helpers.map((helper) => helper.text);
  const texts = [...helperTexts, ...theorems.map((theorem) => theorem.text)];
  const domains = theorems.flatMap((theorem) =>
    theorem.parameters.map((parameter) => parameter.domain),
  );
  const names = helpers.map((helper) => helper.name);
  return `${[
    `---- MODULE ${parts.name} ----\nEXTENDS Integers, Sequences, FiniteSets, TLAPS`,
    ...(parts.hasStringSequences === true ? getStringAxioms(texts, domains) : []),
    ...helperTexts,
    ...theorems.map((theorem) =>
      formatTheorem(
        theorem,
        names,
        parts.hasStringSequences === true ? getStringFacts([...helperTexts, theorem.text]) : [],
      ),
    ),
    "====",
  ].join("\n\n")}\n`;
};

const getExampleDomain = (domain: string) =>
  domain.replace(/"(?:[^"\\]|\\.)*"|\b(?:Int|Nat|STRING|Seq)\b/g, (text) =>
    text.startsWith('"') ? text : `Example${text}`,
  );

/** Writes a module that looks for small values that break a theorem. */
export const formatExampleModule = (theorem: Theorem) => {
  const helpers = getHelpers([theorem.text]).map((helper) => helper.text);
  const picked = theorem.parameters.map(
    (parameter) => `${parameter.name} \\in {RandomElement(${getExampleDomain(parameter.domain)})}`,
  );
  const broken = `~${formatCall(theorem)}`;
  return `${[
    "---- MODULE Example ----\nEXTENDS Integers, Sequences, FiniteSets, TLC",
    "ExampleInt == {-32, -2, -1, 0, 1, 2, 3, 10, 32, 1000}",
    "ExampleNat == {0, 1, 2, 3, 10, 32, 1000}",
    'ExampleSTRING == {"", "a", "b", "ab", "0", "1"}',
    "ExampleSeq(S) == UNION {[1..n -> S] : n \\in 0..2}",
    ...helpers,
    theorem.text,
    picked.length === 0
      ? `ASSUME ${broken}`
      : `ASSUME \\E try \\in 1..2000 : \\E ${picked.join(", ")} : ${broken}`,
    "====",
  ].join("\n\n")}\n`;
};

/** Writes a module whose theorems state that each invariant holds in every state of the program. */
export const formatProofModule = (parts: ModuleParts) => {
  if (parts.variables.length === 0) return formatLawModule(parts);
  const actions = parts.actions;
  const theorems = parts.theorems ?? [];
  const definitions = [
    ...getHelpers(
      [...parts.definitions, ...actions, ...parts.invariantDefinitions, ...theorems]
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
  const sharedTexts = [...definitions, ...parts.invariantDefinitions].map(
    (definition) => definition.text,
  );
  const initTexts = parts.variables.map((variable) => variable.init);
  const moduleTexts = [
    ...sharedTexts,
    ...actions.map((action) => action.text),
    ...theorems.map((theorem) => theorem.text),
    ...initTexts,
  ];
  const getFacts = (texts: readonly string[]) =>
    parts.hasStringSequences === true ? getStringFacts([...sharedTexts, ...texts]) : [];
  const invariantTexts = parts.invariants.map((invariant) =>
    invariant.parameters.length === 0
      ? invariant.name
      : `\\A ${formatBounds(invariant)} : ${formatCall(invariant)}`,
  );
  const goals = ["TypeOK", ...invariantTexts];
  const goalSteps = goals.map((_goal, index) => `<3>${index + 1}`);
  const proveGoals = (step: string, facts: readonly string[], defs: string) =>
    parts.isEachInvariantProved
      ? [
          ...goals.map(
            (goal, index) =>
              `    ${goalSteps[index]}. (${goal})'\n      BY ${[step, ...goalSteps.slice(0, index), ...facts].join(", ")} ${defs}`,
          ),
          `    <3>. QED BY ${goalSteps.join(", ")} DEF Inv`,
        ].join("\n")
      : `    BY ${[step, ...facts].join(", ")} ${defs}`;
  const steps = [
    ...actions.map((action, index) => {
      const assumed =
        action.parameters.length === 0
          ? action.name
          : `NEW ${action.parameters.map((parameter) => `${parameter.name} \\in ${parameter.domain}`).join(", NEW ")}, ${formatCall(action)}`;
      return `  <2>${index + 1}. ASSUME ${assumed} PROVE Inv'\n${proveGoals(`<2>${index + 1}`, getFacts([action.text]), formatDefs("Inv", "TypeOK", action.name, "vars"))}`;
    }),
    `  <2>${actions.length + 1}. CASE UNCHANGED vars\n    BY <2>${actions.length + 1} ${formatDefs("Inv", "TypeOK", "vars")}`,
  ];
  const sections = [
    `---- MODULE ${parts.name} ----\nEXTENDS Integers, Sequences, FiniteSets, TLAPS`,
    ...(parts.hasStringSequences === true
      ? getStringAxioms(
          moduleTexts,
          parts.variables.map((variable) => variable.domain),
        )
      : []),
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
      `<1>1. Init => Inv\n  BY ${`${getFacts(initTexts).join(", ")} ${formatDefs("Init", "Inv", "TypeOK")}`.trimStart()}`,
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
    ...theorems.map((theorem) =>
      formatTheorem(
        theorem,
        definitions.map((definition) => definition.name),
        getFacts([theorem.text]),
      ),
    ),
    "====",
  ];
  return `${sections.join("\n\n")}\n`;
};
