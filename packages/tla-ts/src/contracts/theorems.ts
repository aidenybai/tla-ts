import type ts from "@typescript/typescript6";
import { getPresent } from "../get-present";
import { simple } from "../typescript/proof-values";
import type { Lowering } from "./lower";
import type { Claim } from "./execute";
import type { ContractModule } from "./program";
import {
  type Action,
  assumeBounds,
  joinTerms,
  quantifyBounds,
  readTemporal,
  type Section,
  type Specification,
} from "./specification";

const getStepName = (action: Action) =>
  action.bounds.length === 0 ? action.call : `${action.contract.definition.name}Step`;

export const getStepNames = (specification: Specification) =>
  new Map(specification.actions.map((action) => [action.contract, getStepName(action)] as const));

const createPrelude = (contractModule: ContractModule, specification: Specification) => {
  const generated = contractModule.generated;
  const variables = contractModule.variables.map((variable) => variable.name);
  const steps = specification.actions.filter((action) => action.contract.subject.isWriting);
  const fairNames = contractModule.fairness.map(
    (fairness) =>
      `${fairness.operator}_${generated.vars}(${getPresentStep(specification, fairness.contract.definition.name)})`,
  );
  const sections = [
    "EXTENDS Integers, Sequences, FiniteSets, TLAPS",
    ...(variables.length === 0
      ? []
      : [`VARIABLES ${variables.join(", ")}\n\n${generated.vars} == <<${variables.join(", ")}>>`]),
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
          `${generated.init} ==${joinTerms("/\\", [generated.typeOk, getPresent(contractModule.init).name])}`,
          `${generated.next} ==${
            steps.length === 0
              ? `\n  UNCHANGED ${generated.vars}`
              : joinTerms("/\\", [
                  `${generated.typeOk}'`,
                  joinTerms(
                    "\\/",
                    steps.map((action) => quantifyBounds(action.bounds, action.call)),
                  ),
                ])
          }`,
          `${generated.spec} ==${joinTerms("/\\", [generated.init, `[][${generated.next}]_${generated.vars}`, ...fairNames])}`,
          `${generated.inv} ==${joinTerms("/\\", [generated.typeOk, ...contractModule.invariants.map((invariant) => invariant.name)])}`,
        ]),
  ];
  return { text: sections.filter((section) => section !== "").join("\n\n"), steps };
};

const getPresentStep = (specification: Specification, name: string) =>
  specification.actions
    .filter((action) => action.contract.definition.name === name)
    .map(getStepName)
    .join("");

const getDefinitionNames = (contractModule: ContractModule, specification: Specification) => [
  ...specification.names,
  ...contractModule.fairness.flatMap((fairness) =>
    specification.actions
      .filter((action) => action.contract === fairness.contract && action.bounds.length > 0)
      .map(getStepName),
  ),
  ...(contractModule.variables.length === 0
    ? []
    : [contractModule.generated.vars, contractModule.generated.init, contractModule.generated.inv]),
];

const proveInvariance = (
  contractModule: ContractModule,
  steps: readonly Action[],
  definitionNames: readonly string[],
): Section[] => {
  const definitions = `DEF ${definitionNames.join(", ")}`;
  const invariants = contractModule.invariants;
  const generated = contractModule.generated;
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
        text: `${indent}<${level}>. QED BY ${[...facts, ...invariants.map((_invariant, index) => `<${level}>${index + 1}`)].join(", ")} DEF ${generated.inv}, ${generated.init}`,
      },
    ];
  };
  return [
    {
      text: `THEOREM ${generated.invariance} == ${generated.spec} => []${generated.inv}\n<1>1. ${generated.init} => ${generated.inv}\n  <2> SUFFICES ASSUME ${generated.init} PROVE ${generated.inv} OBVIOUS`,
    },
    ...proveInvariants(
      2,
      [],
      "",
      `${contractModule.init?.name} can start with`,
      contractModule.init?.node ?? contractModule.main.file,
    ),
    {
      text: `<1>2. ${generated.inv} /\\ [${generated.next}]_${generated.vars} => ${generated.inv}'\n  <2> SUFFICES ASSUME ${generated.inv}, [${generated.next}]_${generated.vars} PROVE ${generated.inv}' OBVIOUS`,
    },
    ...steps.flatMap((action, index): Section[] => [
      {
        text: `  <2>${index + 1}. ASSUME ${[`${generated.typeOk}'`, ...assumeBounds(action.bounds), action.call].join(", ")} PROVE ${generated.inv}'`,
      },
      ...proveInvariants(
        3,
        [`<2>${index + 1}`],
        "'",
        `${action.contract.definition.name} can make`,
        action.contract.definition.node,
      ),
    ]),
    {
      text: [
        `  <2>${steps.length + 1}. CASE UNCHANGED ${generated.vars}\n    BY SMT, <2>${steps.length + 1} ${definitions}`,
        `  <2>. QED BY ${[...steps, undefined].map((_action, index) => `<2>${index + 1}`).join(", ")} DEF ${generated.next}`,
        `<1>. QED BY <1>1, <1>2, PTL DEF ${generated.spec}`,
      ].join("\n"),
    },
  ];
};

export const proveSafety = (
  name: string,
  contractModule: ContractModule,
  specification: Specification,
  claims: readonly Claim[],
): Section[] => {
  const prelude = createPrelude(contractModule, specification);
  const definitionNames = getDefinitionNames(contractModule, specification);
  const hasState = contractModule.variables.length > 0;
  const claimDefinitions = [
    ...(hasState
      ? [
          contractModule.generated.typeOk,
          ...contractModule.invariants.map((invariant) => invariant.name),
        ]
      : []),
    ...specification.helpers.map((helper) => helper.name),
  ];
  return [
    { text: `---- MODULE ${name} ----\n${prelude.text}` },
    ...claims.map((claim): Section => ({
      text: [
        `THEOREM ${claim.assumptions.length === 0 ? "" : `ASSUME ${claim.assumptions.join(",\n               ")}\n        PROVE  `}${claim.goal.text}`,
        claim.isEnabledness
          ? `  BY SMT, ExpandENABLED DEF ${definitionNames.join(", ")}`
          : claimDefinitions.length === 0
            ? "  BY SMT"
            : `  BY SMT DEF ${claimDefinitions.join(", ")}`,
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
  const prelude = createPrelude(contractModule, specification);
  const definitions = `DEF ${[...getDefinitionNames(contractModule, specification), contractModule.generated.next].join(", ")}`;
  const generated = contractModule.generated;
  const formula = contractModule.liveness[index];
  const temporal = readTemporal(contractModule, lowering, formula);
  const lemmas = contractModule.liveness.slice(0, index).flatMap((earlier): Lemma[] => {
    const read = readTemporal(contractModule, lowering, earlier);
    return read.kind === "leadsTo" && proved.has(earlier.name)
      ? [
          {
            name: earlier.name,
            theorem: `THEOREM ${earlier.name} == ${generated.spec} => ((${read.terms[0]}) ~> (${read.terms[1]}))\n  PROOF OMITTED`,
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
        `THEOREM ${generated.invariance} == ${generated.spec} => []${generated.inv}\n  PROOF OMITTED`,
        ...lemmas.map((lemma) => lemma.theorem),
      ].join("\n\n"),
    },
    {
      text: [`THEOREM ${formula.name} == ${generated.spec} => ${theorem}`, ...proof].join("\n"),
      claim,
    },
    { text: "====" },
  ];
  const facts = [generated.invariance, ...lemmas.map((lemma) => lemma.name)].join(", ");
  const [first, second] = temporal.terms;
  if (temporal.kind === "always") {
    return [
      wrap(`[](${first})`, [
        `<1>1. ${generated.inv} => (${first})\n  BY SMT ${definitions}`,
        `<1>. QED BY <1>1, ${generated.invariance}, PTL`,
      ]),
    ];
  }
  if (temporal.kind === "eventually") {
    return [
      wrap(`<>(${first})`, [
        `<1>1. ${generated.init} => ${[...lemmas.map((lemma) => `(${lemma.cause})`), `(${first})`].join(" \\/ ")}\n  BY SMT ${definitions}`,
        `<1>. QED BY <1>1, ${facts}, PTL DEF ${generated.spec}`,
      ]),
    ];
  }
  const theorem = `((${first}) ~> (${second}))`;
  const isLeading = lemmas.length > 0;
  return [
    ...contractModule.fairness.map((fairness) => {
      const step = getPresentStep(specification, fairness.contract.definition.name);
      return wrap(theorem, [
        `<1>1. ${generated.inv} /\\ (${first}) /\\ [${generated.next}]_${generated.vars} => (${first})' \\/ (${second})'\n  BY SMT ${definitions}`,
        `<1>2. ${generated.inv} /\\ (${first}) /\\ <<${step}>>_${generated.vars} => (${second})'\n  BY SMT ${definitions}`,
        `<1>3. ${generated.inv} /\\ (${first}) => ENABLED <<${step}>>_${generated.vars}\n  BY SMT, ExpandENABLED ${definitions}`,
        `<1>. QED BY <1>1, <1>2, <1>3, ${generated.invariance}, PTL DEF ${generated.spec}`,
      ]);
    }),
    ...(isLeading
      ? [
          wrap(theorem, [
            `<1>1. ${generated.inv} /\\ (${first}) => ${[...lemmas.map((lemma) => `(${lemma.cause})`), `(${second})`].join(" \\/ ")}\n  BY SMT ${definitions}`,
            `<1>. QED BY <1>1, ${facts}, PTL DEF ${generated.spec}`,
          ]),
        ]
      : []),
  ];
};
