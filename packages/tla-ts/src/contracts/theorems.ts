import type ts from "@typescript/typescript6";
import { simple } from "../typescript/proof-values";
import type { Lowering } from "./lower";
import type { Claim } from "./execute";
import type { ContractModule } from "./program";
import {
  type Action,
  assumeBounds,
  getInitText,
  joinTerms,
  quantifyBounds,
  readTemporal,
  type Section,
  type Specification,
} from "./specification";

const getStepName = (action: Action) =>
  action.bounds.length === 0 ? action.call : `${action.contract.formula.name}Step`;

export const getStepNames = (specification: Specification) =>
  new Map(specification.actions.map((action) => [action.contract, getStepName(action)] as const));

const createPrelude = (
  contractModule: ContractModule,
  lowering: Lowering,
  specification: Specification,
) => {
  const variables = contractModule.variables.map((variable) => variable.name);
  const steps = specification.actions.filter((action) => action.contract.subject.isWriting);
  const fairNames = contractModule.fairness.map(
    (fairness) =>
      `${fairness.operator}_vars(${getPresentStep(specification, fairness.contract.formula.name)})`,
  );
  const sections = [
    "EXTENDS Integers, Sequences, FiniteSets, TLAPS",
    ...(variables.length === 0
      ? []
      : [`VARIABLES ${variables.join(", ")}\n\nvars == <<${variables.join(", ")}>>`]),
    specification.definitions,
    ...contractModule.fairness.flatMap((fairness) => {
      const action = specification.actions.find((found) => found.contract === fairness.contract);
      return action === undefined || action.bounds.length === 0
        ? []
        : [`${getStepName(action)} ==\n  ${quantifyBounds(action.bounds, action.call)}`];
    }),
    ...(variables.length === 0
      ? []
      : [
          `SpecInit ==${getInitText(contractModule, lowering)}`,
          `Next ==${
            steps.length === 0
              ? "\n  UNCHANGED vars"
              : joinTerms("/\\", [
                  "TypeOK'",
                  joinTerms(
                    "\\/",
                    steps.map((action) => quantifyBounds(action.bounds, action.call)),
                  ),
                ])
          }`,
          `Spec ==${joinTerms("/\\", ["SpecInit", "[][Next]_vars", ...fairNames])}`,
          `Inv ==${joinTerms("/\\", ["TypeOK", ...contractModule.invariants.map((invariant) => invariant.name)])}`,
        ]),
  ];
  return { text: sections.filter((section) => section !== "").join("\n\n"), steps };
};

const getPresentStep = (specification: Specification, name: string) =>
  specification.actions
    .filter((action) => action.contract.formula.name === name)
    .map(getStepName)
    .join("");

const getDefinitionNames = (contractModule: ContractModule, specification: Specification) => [
  ...specification.names,
  ...contractModule.fairness.flatMap((fairness) =>
    specification.actions
      .filter((action) => action.contract === fairness.contract && action.bounds.length > 0)
      .map(getStepName),
  ),
  ...(contractModule.variables.length === 0 ? [] : ["vars", "SpecInit", "Inv"]),
];

const proveInvariance = (
  contractModule: ContractModule,
  steps: readonly Action[],
  definitionNames: readonly string[],
): Section[] => {
  const definitions = `DEF ${definitionNames.join(", ")}`;
  const invariants = contractModule.invariants;
  const specFile = contractModule.specFile;
  const proveInvariants = (
    level: number,
    facts: readonly string[],
    prime: string,
    message: string,
    node: ts.Node,
  ): Section[] => {
    const indent = " ".repeat(level * 2 - 2);
    return [
      ...invariants.map((invariant, index): Section => ({
        text: `${indent}<${level}>${index + 1}. ${invariant.name}${prime}\n${indent}  BY ${["SMT", ...facts].join(", ")} ${definitions}`,
        claim: {
          owner: invariant.name,
          message: `${message} ${invariant.name} false`,
          node,
          assumptions: [],
          goal: simple(invariant.name),
        },
      })),
      {
        text: `${indent}<${level}>. QED BY ${[...facts, ...invariants.map((_invariant, index) => `<${level}>${index + 1}`)].join(", ")} DEF Inv, SpecInit`,
      },
    ];
  };
  return [
    {
      text: "THEOREM Invariance == Spec => []Inv\n<1>1. SpecInit => Inv\n  <2> SUFFICES ASSUME SpecInit PROVE Inv OBVIOUS",
    },
    ...proveInvariants(
      2,
      [],
      "",
      `${contractModule.init?.name} can start with`,
      contractModule.init?.node ?? specFile,
    ),
    {
      text: "<1>2. Inv /\\ [Next]_vars => Inv'\n  <2> SUFFICES ASSUME Inv, [Next]_vars PROVE Inv' OBVIOUS",
    },
    ...steps.flatMap((action, index): Section[] => [
      {
        text: `  <2>${index + 1}. ASSUME ${["TypeOK'", ...assumeBounds(action.bounds), action.call].join(", ")} PROVE Inv'`,
      },
      ...proveInvariants(
        3,
        [`<2>${index + 1}`],
        "'",
        `${action.contract.formula.name} can make`,
        action.contract.formula.node,
      ),
    ]),
    {
      text: [
        `  <2>${steps.length + 1}. CASE UNCHANGED vars\n    BY SMT, <2>${steps.length + 1} ${definitions}`,
        `  <2>. QED BY ${[...steps, undefined].map((_action, index) => `<2>${index + 1}`).join(", ")} DEF Next`,
        "<1>. QED BY <1>1, <1>2, PTL DEF Spec",
      ].join("\n"),
    },
  ];
};

export const proveSafety = (
  name: string,
  contractModule: ContractModule,
  lowering: Lowering,
  specification: Specification,
  claims: readonly Claim[],
): Section[] => {
  const prelude = createPrelude(contractModule, lowering, specification);
  const definitionNames = getDefinitionNames(contractModule, specification);
  const hasState = contractModule.variables.length > 0;
  return [
    { text: `---- MODULE ${name} ----\n${prelude.text}` },
    ...claims.map((claim): Section => ({
      text: [
        `THEOREM ${claim.assumptions.length === 0 ? "" : `ASSUME ${claim.assumptions.join(",\n               ")}\n        PROVE  `}${claim.goal.text}`,
        claim.isEnabledness
          ? `  BY SMT, ExpandENABLED DEF ${definitionNames.join(", ")}`
          : hasState
            ? `  BY SMT DEF ${["TypeOK", ...contractModule.invariants.map((invariant) => invariant.name)].join(", ")}`
            : "  BY SMT",
      ].join("\n"),
      claim,
    })),
    ...(hasState ? proveInvariance(contractModule, prelude.steps, definitionNames) : []),
    { text: "====" },
  ];
};

interface Lemma {
  name: string;
  theorem: string;
  cause: string;
}

export const proveLiveness = (
  name: string,
  contractModule: ContractModule,
  lowering: Lowering,
  specification: Specification,
  index: number,
  proved: ReadonlySet<string>,
): Section[][] => {
  const prelude = createPrelude(contractModule, lowering, specification);
  const definitions = `DEF ${[...getDefinitionNames(contractModule, specification), "Next"].join(", ")}`;
  const formula = contractModule.liveness[index];
  const temporal = readTemporal(contractModule, lowering, formula);
  const lemmas = contractModule.liveness.slice(0, index).flatMap((earlier): Lemma[] => {
    const read = readTemporal(contractModule, lowering, earlier);
    return read.kind === "leadsTo" && proved.has(earlier.name)
      ? [
          {
            name: earlier.name,
            theorem: `THEOREM ${earlier.name} == Spec => ((${read.terms[0]}) ~> (${read.terms[1]}))\n  PROOF OMITTED`,
            cause: read.terms[0],
          },
        ]
      : [];
  });
  const claim: Claim = {
    owner: formula.name,
    message: `${formula.name} doesn't follow from the fair actions and the properties before it`,
    node: formula.node,
    assumptions: [],
    goal: simple(formula.name),
  };
  const wrap = (theorem: string, proof: readonly string[]): Section[] => [
    {
      text: [
        `---- MODULE ${name} ----\n${prelude.text}`,
        "THEOREM Invariance == Spec => []Inv\n  PROOF OMITTED",
        ...lemmas.map((lemma) => lemma.theorem),
      ].join("\n\n"),
    },
    { text: [`THEOREM ${formula.name} == Spec => ${theorem}`, ...proof].join("\n"), claim },
    { text: "====" },
  ];
  const facts = ["Invariance", ...lemmas.map((lemma) => lemma.name)].join(", ");
  const [first, second] = temporal.terms;
  if (temporal.kind === "always") {
    return [
      wrap(`[](${first})`, [
        `<1>1. Inv => (${first})\n  BY SMT ${definitions}`,
        "<1>. QED BY <1>1, Invariance, PTL",
      ]),
    ];
  }
  if (temporal.kind === "eventually") {
    return [
      wrap(`<>(${first})`, [
        `<1>1. SpecInit => ${[...lemmas.map((lemma) => `(${lemma.cause})`), `(${first})`].join(" \\/ ")}\n  BY SMT ${definitions}`,
        `<1>. QED BY <1>1, ${facts}, PTL DEF Spec`,
      ]),
    ];
  }
  const theorem = `((${first}) ~> (${second}))`;
  const isLeading = lemmas.length > 0;
  return [
    ...contractModule.fairness.map((fairness) => {
      const step = getPresentStep(specification, fairness.contract.formula.name);
      return wrap(theorem, [
        `<1>1. Inv /\\ (${first}) /\\ [Next]_vars => (${first})' \\/ (${second})'\n  BY SMT ${definitions}`,
        `<1>2. Inv /\\ (${first}) /\\ <<${step}>>_vars => (${second})'\n  BY SMT ${definitions}`,
        `<1>3. Inv /\\ (${first}) => ENABLED <<${step}>>_vars\n  BY SMT, ExpandENABLED ${definitions}`,
        "<1>. QED BY <1>1, <1>2, <1>3, Invariance, PTL DEF Spec",
      ]);
    }),
    ...(isLeading
      ? [
          wrap(theorem, [
            `<1>1. Inv /\\ (${first}) => ${[...lemmas.map((lemma) => `(${lemma.cause})`), `(${second})`].join(" \\/ ")}\n  BY SMT ${definitions}`,
            `<1>. QED BY <1>1, ${facts}, PTL DEF Spec`,
          ]),
        ]
      : []),
  ];
};
