import ts from "@typescript/typescript6";
import type { Expression } from "../../ast";
import { getJsTlaRuntime, type CompiledSource, type CompileOptions } from "../../compile";
import { TlaTypeScriptError } from "../../errors";
import { getPresent } from "../../get-present";
import { parse } from "../../parser";
import { getFreshName } from "../names";
import { createProgram, getProgramLibrary } from "../program";
import { getProgramSystem } from "../system";
import {
  ARRAY_WRITE_DEFINITIONS,
  ARRAY_WRITE_LEMMAS,
  LENGTH_FACTS,
  LOWERED,
  LOWERED_ARRAY,
  LOWERED_DEFINITIONS,
  WRITTEN_INDEX_FACTS,
  writeLoweredLemma,
  writeLoweredListLemma,
} from "./proof-array-writes";
import {
  ARRAY_DEFINITIONS,
  ARRAY_LEMMAS,
  INDEX_FACTS,
  MATERIALIZED,
  writeMaterializedLemma,
} from "./proof-arrays";
import {
  CALLBACK_DEFINITIONS,
  CALLBACK_LEMMAS,
  getCallbackCites,
  SUMS_MODULE,
} from "./proof-callbacks";
import { writeHeldStep } from "./proof-held";
import { ELEMENT_LEMMAS, PROOF_HELPERS, SHAPE_LEMMAS, SMT_METHOD } from "./proof-lemmas";
import { getExpressionReferences } from "./proof-expressions";
import {
  HEAP_DEFINITIONS,
  HEAP_LEMMAS,
  HEAP_PREDICATES,
  HEAP_SEQUENCE_MODULE,
  HEAP_SEQUENCE_PREDICATE,
  REALM_LEMMA,
  EMPTY_FUNCTION_LEMMAS,
  SAME_HEAP_LEMMA,
} from "./proof-heap";
import {
  CHECKED,
  FAMILY,
  FAMILY_VARIABLE,
  getCheckName,
  getHoldsName,
  INITIAL_FAMILY,
  INITIAL_VALUES,
  joinConditions,
  joinDisjuncts,
  traceActions,
  writeActionProofs,
  type SpecOperator,
  type Successor,
} from "./proof-interpreter";
import { getFamilyInteger } from "./proof-family";
import { getIntervalTerm } from "./proof-symbols";
import {
  ABSOLUTE,
  ABSOLUTE_DEFINITIONS,
  ABSOLUTE_LEMMAS,
  getNumberDefinitions,
  getNumberLemmas,
} from "./proof-numbers";
import { getConcatenation } from "./proof-tuples";
import {
  CONVERTED,
  CONVERTED_DEFINITIONS,
  getElementConverters,
  PARAMETER_LEMMAS,
  writeConvertedLemma,
} from "./proof-parameters";
import { isRunning } from "./proof-places";
import {
  getShape,
  getShapeFormula,
  readDomain,
  type Shape,
  type ShapedDomain,
} from "./proof-shapes";
import {
  KEY_DEFINITIONS,
  KEY_LEMMAS,
  KEY_OPERATORS,
  LOWERED_SET,
  LOWERED_SET_DEFINITIONS,
  LOWERED_SETS,
  writeLoweredSetLemma,
} from "./proof-sets";
import { getSlice, printExpression, type SliceModule } from "./proof-slice";

export interface InterpretedStep {
  /** The step's place in the proof module, as line:column:line:column. */
  location: string;
  text: string;
  reason: string;
}

export interface SpecProof {
  name: string;
  source: string;
  modules: ReadonlyMap<string, string>;
  /** The steps whose proofs the module omits because tla-ts can't trace them yet. */
  interpreted: InterpretedStep[];
}

interface Parameter {
  name: string;
  domain: ShapedDomain;
}

interface Action {
  name: string;
  parameters: Parameter[];
}

const SLICED_MODULES = [
  "ESBigNat",
  "ESNumber",
  "ESRuntime",
  "ESCanonical",
  "ESNative",
  "ProgramCode",
];
const SPEC_OPERATOR = /^(?:Native)?(?:Step|Check)\d+$/;
const OMITTED = "PROOF OMITTED";
const VALUE_DEFINITIONS = [
  "IsJsInt",
  "JsInt",
  "IsJsBool",
  "IsJsArray",
  "IsJsSet",
  "JsIntRange",
  "IntLimit",
];
const TLC_FUNCTIONS = String.raw`d :> e == [x \in {d} |-> e]
f @@ g == [x \in (DOMAIN f) \cup (DOMAIN g) |-> IF x \in DOMAIN f THEN f[x] ELSE g[x]]`;

const getModuleName = (fileName: string) =>
  getFreshName(
    getPresent(fileName.split(/[\\/]/).at(-1)).replace(/\.(?:tla\.)?[cm]?[jt]sx?$/, ""),
    0,
  );

const getDisjuncts = (expression: Expression): Expression[] =>
  expression.kind === "Or" ? expression.operands.flatMap(getDisjuncts) : [expression];

const getActions = (next: Expression): Action[] => {
  const disjuncts = getDisjuncts(next);
  return disjuncts.map((disjunct) => {
    if (disjunct.kind === "Identifier") return { name: disjunct.name, parameters: [] };
    if (disjunct.kind === "Apply") return { name: disjunct.operator, parameters: [] };
    if (disjunct.kind === "Exists" && disjunct.body.kind === "Apply") {
      return {
        name: disjunct.body.operator,
        parameters: disjunct.bounds.flatMap((bound) =>
          (bound.pattern.kind === "Name" ? [bound.pattern.name] : bound.pattern.names).map(
            (name) => ({ name, domain: readDomain(bound.set) }),
          ),
        ),
      };
    }
    throw new TlaTypeScriptError(
      `tla-ts can't prove a step of the form ${printExpression(disjunct)}`,
    );
  });
};

const getConfigNames = (config: string, keyword: RegExp) =>
  [...config.matchAll(keyword)].flatMap((match) => match[1].trim().split(/\s+/));

const getReplacedConstants = (config: string) =>
  new Map(
    [...config.matchAll(/^CONSTANTS?\s+(\w+)\s*<-\s*(\w+)\s*$/gm)].map((match) => [
      match[1],
      match[2],
    ]),
  );

const getModelValues = (config: string) =>
  new Set(
    [...config.matchAll(/^CONSTANTS?\s+(.+)$/gm)].flatMap((match) =>
      [...match[1].matchAll(/(\w+)\s*=\s*(\w+)/g)].flatMap((pair) =>
        pair[1] === pair[2] ? [pair[1]] : [],
      ),
    ),
  );

const getBindingShapes = (program: CompileOptions) => {
  const fileName = (program.fileName ?? "spec.ts").replaceAll("\\", "/");
  const created = createProgram(
    program.source,
    fileName,
    getProgramLibrary(program),
    getProgramSystem(program, fileName),
  );
  return new Map(
    created.sourceFile.statements.flatMap((statement) =>
      ts.isVariableStatement(statement)
        ? statement.declarationList.declarations.flatMap((declaration): [string, Shape][] => {
            if (!ts.isIdentifier(declaration.name)) return [];
            const shape = getShape(
              created.checker.getTypeAtLocation(declaration.name),
              created.checker,
            );
            return shape === undefined ? [] : [[declaration.name.text, shape]];
          })
        : [],
    ),
  );
};

const checkFacts = async (spec: CompiledSource, lines: readonly string[]) => {
  const { check } = await import("../../parallel");
  const extendees = /^EXTENDS (.*)$/mu.exec(spec.source)?.[1];
  const text = `---- MODULE JsProof ----\nEXTENDS ${extendees}\n${lines.join("\n")}\nJsProofHalt == FALSE /\\ UNCHANGED vars\n====\n`;
  const result = await check({
    source: spec.source.replace(/^EXTENDS .*$/mu, (line) => `${line}, JsProof`),
    config: [
      "INIT Init",
      "NEXT JsProofHalt",
      "CHECK_DEADLOCK FALSE",
      ...spec.config.split("\n").filter((line) => /^CONSTANTS?\b/.test(line)),
    ].join("\n"),
    loadModule: (name) => (name === "JsProof" ? text : spec.loadModule?.(name)),
    preparedModules: spec.preparedModules,
    workers: 1,
    onPrint: () => {},
  });
  if (result.status === "success") return;
  const line = /^line (\d+)/u.exec(result.violation?.name ?? "")?.[1];
  throw new TlaTypeScriptError(
    `tla-ts wrote a fact about the spec that check() doesn't find true: ${line === undefined ? result.failure?.message : text.split("\n")[Number(line) - 1]}`,
  );
};

const getStarts = (successor: Successor, cited: string) => {
  const steps: { statement: string; reason: string }[] = [];
  for (const literal of successor.literals) {
    const first = steps.length + 1;
    for (const [index, element] of literal.elements.entries()) {
      const [before, after] = [index, index + 1].map(
        (count) => `<<${literal.elements.slice(0, count).join(", ")}>>`,
      );
      const members = Array.from({ length: index }, (_value, step) => `<3>${first + 3 * step}`);
      steps.push(
        {
          statement: `${element} \\in ${literal.set}`,
          reason: `BY SMT, <1>0, ${cited}, ${[...ELEMENT_LEMMAS, ...getNumberLemmas(element)].join(", ")} DEF JsIntRange, IntLimit`,
        },
        {
          statement: `${before} \\in Seq(${literal.set})`,
          reason: `BY ${["SMT", ...members].join(", ")}`,
        },
        {
          statement: `${after} = ${before} \\o <<${element}>>`,
          reason: `BY SMT, ${getConcatenation(index, 1).name}`,
        },
      );
    }
  }
  return steps;
};

const joinConjuncts = (conjuncts: readonly string[]) =>
  conjuncts.length === 0
    ? "TRUE"
    : conjuncts.map((conjunct) => `(${conjunct})`).join("\n     /\\ ");

/** Writes a TLAPS proof that a compiled spec's invariants hold, over the definitions that compile() gave TLC. */
export const getSpecProof = async (
  spec: CompiledSource,
  program: CompileOptions,
): Promise<SpecProof> => {
  const runtime = await getJsTlaRuntime();
  const proofModule = getModuleName(program.fileName ?? "spec.ts");
  const definitionsModule = `${proofModule}_definitions`;
  const prepared = new Map(spec.preparedModules.map((module) => [module.name, module.text ?? ""]));
  prepared.set("ESRuntime", runtime.getView([...runtime.names], []).text);
  const modules: SliceModule[] = SLICED_MODULES.flatMap((name) => {
    const text = prepared.get(name);
    return text === undefined ? [] : [{ name, text }];
  });
  const code = parse(prepared.get("ProgramCode") ?? "", "tlc");
  const variable = code.variables[0]?.name;
  const next = code.definitions.find((definition) => definition.name === "Next");
  if (variable === undefined || next?.kind !== "Operator") {
    throw new TlaTypeScriptError(
      "tla-ts can't prove a compiled spec without a state and a next step",
    );
  }
  const declaredActions = getActions(next.body);
  const invariants = getConfigNames(spec.config, /^INVARIANTS?\s+(.+)$/gm);
  const getOperator = (name: string) => {
    const definition = code.definitions.find((inner) => inner.name === name);
    if (definition?.kind !== "Operator")
      throw new TlaTypeScriptError(`tla-ts can't find ${name} in the compiled spec`);
    return [...getExpressionReferences(definition.body)].find((reference) =>
      SPEC_OPERATOR.test(reference),
    );
  };
  const isInterpreted = (name: string) => getOperator(name)?.startsWith("Native") !== true;
  const actions = declaredActions.map((action) => ({
    name: action.name,
    parameters: action.parameters.map((parameter) => ({
      name: isInterpreted(action.name) ? `js_${parameter.name}` : parameter.name,
      domain: parameter.domain,
    })),
  }));
  const getSpecOperator = (name: string, parameters: readonly Parameter[]): SpecOperator[] => {
    const operator = getOperator(name);
    const shaped = parameters.flatMap((parameter) => {
      const shape = parameter.domain.shape;
      return shape === undefined ? [] : [{ name: parameter.name, shape }];
    });
    return operator === undefined || shaped.length < parameters.length
      ? []
      : [{ name, operator, parameters: shaped }];
  };
  const shapes = getBindingShapes(program);
  const traced = traceActions(spec, {
    actions: actions.flatMap((action) => getSpecOperator(action.name, action.parameters)),
    checks: invariants.flatMap((name) => getSpecOperator(name, [])),
    variable,
    shapes,
  });
  const operators = traced?.operators ?? new Set<string>();
  const isHeapUsed = HEAP_DEFINITIONS.some((name) => operators.has(name));
  const isCalling = traced !== undefined && traced.callbacks.length > 0;
  const cited = [...(traced?.cited ?? [])];
  const isIndexing = cited.some((name) => name === "JsDigits" || name.startsWith("JsArray"));
  const isWriting = cited.some(
    (name) => name.startsWith("JsArrayKey") || name === "JsArrayAppended",
  );
  const isSumming =
    isCalling ||
    (traced !== undefined &&
      (traced.walks.length > 0 || traced.summaries.some((summary) => isRunning(summary.places))));
  const materialized = cited.flatMap((name) =>
    name.startsWith(MATERIALIZED) ? [name.slice(MATERIALIZED.length)] : [],
  );
  const lowered = cited.flatMap((name) =>
    name.startsWith(LOWERED) ? [name.slice(LOWERED.length)] : [],
  );
  const loweredSets = cited.flatMap((name) =>
    name.startsWith(LOWERED_SET) ? [name.slice(LOWERED_SET.length)] : [],
  );
  const isFinding = cited.some((name) => name === "JsKeyHeld" || name === "JsKeyFree");
  const isAbsolute = cited.includes(ABSOLUTE);
  const converted = cited.flatMap((name) =>
    name.startsWith(CONVERTED) ? [name.slice(CONVERTED.length)] : [],
  );
  const getConverters = (name: string) =>
    getElementConverters(code.definitions.find((definition) => definition.name === name));
  const kept = new Set([
    ...declaredActions.map((action) => action.name),
    ...invariants,
    "Init",
    "vars",
    "ApplyTo",
    "IntLimit",
    ...operators,
    ...(isHeapUsed ? HEAP_DEFINITIONS : []),
    ...(isCalling ? CALLBACK_DEFINITIONS : []),
    ...(isIndexing ? ARRAY_DEFINITIONS : []),
    ...(isWriting ? ARRAY_WRITE_DEFINITIONS : []),
    ...(lowered.length === 0 ? [] : LOWERED_DEFINITIONS),
    ...(loweredSets.length === 0 ? [] : LOWERED_SET_DEFINITIONS),
    ...(isFinding ? KEY_DEFINITIONS : []),
    ...(isAbsolute ? ABSOLUTE_DEFINITIONS : []),
    ...(converted.length === 0 ? [] : CONVERTED_DEFINITIONS),
    ...converted.flatMap((name) => [name, ...getConverters(name)]),
  ]);
  const slice = getSlice(modules, {
    roots: [...kept, "ModelBase"],
    // tlapm's Functions module defines Range too, and a cut Range would be a second constant.
    isCut: (name) => !kept.has(name) && name !== "Range",
    replaced: getReplacedConstants(spec.config),
  });
  const actionProofs =
    traced === undefined
      ? undefined
      : writeActionProofs(traced, slice, getModelValues(spec.config), variable);
  if (actionProofs !== undefined) {
    await checkFacts(spec, [
      ...(isHeapUsed ? [HEAP_SEQUENCE_PREDICATE, HEAP_PREDICATES] : []),
      ...(isIndexing ? [INDEX_FACTS] : []),
      ...(isWriting ? [WRITTEN_INDEX_FACTS] : []),
      ...(lowered.length === 0 ? [] : [LENGTH_FACTS]),
      ...actionProofs.closed,
    ]);
  }
  const family = traced?.family;
  const familyRange = family === undefined ? "" : getIntervalTerm(family.range);
  const isField = family === undefined && traced !== undefined;
  const fields = isField ? traced.fields : [];
  const proved = invariants.filter((name) => actionProofs?.checks.has(name) === true);
  const getRange = (first: number, count: number) =>
    Array.from({ length: count }, (_value, index) => `<1>${first + index}`);
  const typedParts = [
    `${CHECKED} = [${fields.map((field) => `${field.name} |-> ${CHECKED}.${field.name}`).join(", ")}]`,
    ...fields.map((field) => getShapeFormula(field.shape, `${CHECKED}.${field.name}`)),
  ];
  const getTracedGuard = (name: string) => {
    const conjuncts = actionProofs?.guards.get(name) ?? [];
    if (family === undefined) {
      return actionProofs === undefined || actionProofs.bounds.length === 0
        ? conjuncts
        : [...conjuncts, `JsBounds(${variable}')`];
    }
    return conjuncts.length === 0
      ? []
      : [
          `\\A ${FAMILY_VARIABLE} \\in ${familyRange} : ${variable} = ${FAMILY}(${FAMILY_VARIABLE}) => (${conjuncts.map((conjunct) => `(${conjunct})`).join(" /\\ ")})`,
        ];
  };
  const getFamilySteps = (
    first: number,
    prime: string,
    given: readonly string[],
    defs: readonly string[],
    broken: ReadonlySet<string> | undefined,
  ) => [
    `  <1>${first}. TypeOK${prime}`,
    `    BY SMT, ${given.join(", ")} DEF ${["TypeOK", ...defs].join(", ")}`,
    ...invariants.flatMap((name, index) => [
      `  <1>${first + 1 + index}. ${name}${prime}`,
      proved.includes(name)
        ? `    BY SMT, ${[
            ...given,
            ...(broken === undefined || broken.has(name) ? [] : [`<1>${first}`]),
            getCheckName(name),
          ].join(", ")} DEF ${[name, "TypeOK", "ApplyTo", ...defs].join(", ")}`
        : `    ${OMITTED}`,
    ]),
    `  <1>${first + 1 + invariants.length}. QED BY ${getRange(first, invariants.length + 1).join(", ")} DEF Inv`,
  ];
  const firstHeld = invariants.length + 5;
  const getHoldsCites = (name: string) =>
    getCallbackCites(actionProofs?.checks.get(name)?.split("\nLEMMA ")[0] ?? "");
  const getFieldSteps = (
    first: number,
    prime: string,
    successors: readonly Successor[],
    reached: number,
    facts: readonly string[],
    guard: readonly string[],
  ) => {
    const state = `${variable}${prime}`;
    const isBounded = actionProofs !== undefined && actionProofs.bounds.length > 0;
    const hasArrays = fields.some(
      (field) => field.shape.kind === "array" || field.shape.kind === "set",
    );
    const bounded = isBounded && guard.length === 0 ? successors : [];
    const holdCites = invariants.map(getHoldsCites);
    const boundCites = getCallbackCites(actionProofs?.bounds.join(" ") ?? "");
    const cases = [
      ...successors.flatMap((_successor, index) => [`<2>${2 * index + 1}`, `<2>${2 * index + 2}`]),
      ...bounded.map((_successor, index) => `<2>${2 * successors.length + index + 1}`),
    ];
    return [
      `  <1>${first}. TypeOK${prime}`,
      ...successors.flatMap((successor, index) => [
        `    <2>${2 * index + 1}. ${successor.condition} => ${joinConditions(successor.facts)}`,
        `      BY ${["SMT", "<1>0", ...(hasArrays ? ELEMENT_LEMMAS : []), ...getNumberLemmas(successor.state)].join(", ")} DEF JsIntRange, IntLimit`,
        `    <2>${2 * index + 2}. ${joinConditions(successor.facts)} => JsTyped(${successor.state})`,
        "      BY Zenon, JsIsInt, JsIsBool, JsIsArray, JsIsSet DEF JsTyped",
      ]),
      ...bounded.flatMap((successor, index) => [
        `    <2>${2 * successors.length + index + 1}. ${successor.condition} => JsBounds(${successor.state})`,
        `      BY ${["SMT", "<1>0", ...boundCites.lemmas].join(", ")} DEF ${["JsBounds", ...boundCites.definitions, "JsIntRange", "IntLimit", ...getNumberDefinitions(successor.state)].join(", ")}`,
      ]),
      `    <2> QED BY SMT, ${[`<1>${reached}`, ...facts, ...cases].join(", ")} DEF ${["TypeOK", ...guard].join(", ")}`,
      ...invariants.flatMap((name, index) => [
        `  <1>${first + 1 + index}. ${name}${prime}`,
        ...(proved.includes(name)
          ? [
              `    <2>1. ${name}${prime} <=> ${getHoldsName(name)}(${state})`,
              `      BY Zenon, <1>${first}, ${getCheckName(name)} DEF TypeOK, ${name}`,
              ...successors.flatMap((successor, position) => {
                const definitions = [
                  "JsIntRange",
                  "IntLimit",
                  ...getNumberDefinitions(successor.state),
                ].join(", ");
                const label = `<2>${position + 2}`;
                const starts =
                  holdCites[index].lemmas.length === 0 ? [] : getStarts(successor, label);
                const cites = [
                  "<2>1",
                  label,
                  ...facts,
                  ...holdCites[index].lemmas,
                  ...starts.map((_start, step) => `<3>${step + 1}`),
                ];
                const reason = `BY SMT, ${cites.join(", ")} DEF ${[...proved.map(getHoldsName), ...holdCites[index].definitions, definitions].join(", ")}`;
                return [
                  `    ${label}. CASE ${successor.condition} /\\ ${state} = ${successor.state}`,
                  ...(starts.length === 0
                    ? [`      ${reason}`]
                    : [
                        ...starts.flatMap((start, step) => [
                          `      <3>${step + 1}. ${start.statement}`,
                          `        ${start.reason}`,
                        ]),
                        `      <3> QED ${reason}`,
                      ]),
                ];
              }),
              `    <2> QED BY ${[`<1>${reached}`, ...successors.map((_successor, position) => `<2>${position + 2}`)].join(", ")}`,
            ]
          : [`    ${OMITTED}`]),
      ]),
      `  <1>${first + 1 + invariants.length}. QED BY ${getRange(first, invariants.length + 1).join(", ")} DEF Inv`,
    ];
  };
  const guarded = actions.map((action) => {
    const parameters = action.parameters.map((parameter) => parameter.name);
    const call = parameters.length === 0 ? action.name : `${action.name}(${parameters.join(", ")})`;
    const guard = `JsGuard_${call}`;
    return {
      action,
      call,
      guard,
      definition: `${guard} ==\n  ${joinConjuncts(getTracedGuard(action.name))}`,
    };
  });
  const definitions = [
    `---- MODULE ${definitionsModule} ----`,
    "EXTENDS Integers, Sequences, FiniteSets",
    "CONSTANTS Assert(_, _), ToString(_)",
    TLC_FUNCTIONS,
    ...(slice.constants.length === 0 ? [] : [`CONSTANTS ${slice.constants.join(", ")}`]),
    ...(slice.variables.length === 0 ? [] : [`VARIABLES ${slice.variables.join(", ")}`]),
    ...(slice.cut.length === 0
      ? []
      : [
          `CONSTANTS ${slice.cut
            .map((param) =>
              param.arity === 0
                ? param.name
                : `${param.name}(${Array.from({ length: param.arity }, () => "_").join(", ")})`,
            )
            .join(", ")}`,
        ]),
    ...slice.units,
    "====",
    "",
  ].join("\n");
  const stepTheorems = guarded.map((entry) => {
    const name = entry.action.name;
    const declared = entry.action.parameters.map(
      (parameter) => `NEW ${parameter.name} \\in ${parameter.domain.text}`,
    );
    const head = [
      `THEOREM JsStep_${name} ==`,
      `  ASSUME ${[...declared, "Inv", entry.call, entry.guard].join(", ")}`,
      "  PROVE Inv'",
    ];
    const proof = actionProofs?.proofs.get(name);
    if (actionProofs === undefined || proof === undefined) {
      return [...head, `  ${OMITTED}`].join("\n");
    }
    const successors = actionProofs.successors.get(name) ?? [];
    const steps = [
      `  <1>1. ${joinDisjuncts(successors.map((successor) => `${successor.condition} /\\ ${variable}' = ${successor.state}`))}`,
      ...proof.map((line) => `    ${line}`),
    ];
    if (family !== undefined) {
      return [
        ...head,
        `  <1>0. PICK ${FAMILY_VARIABLE} \\in ${familyRange} : ${variable} = ${FAMILY}(${FAMILY_VARIABLE})`,
        "    BY DEF Inv, TypeOK",
        ...steps,
        ...getFamilySteps(
          2,
          "'",
          ["<1>0", "<1>1"],
          [`JsGuard_${name}`, "JsIntRange", "IntLimit"],
          actionProofs.broken.get(name),
        ),
      ].join("\n");
    }
    const facts = [`${variable} = ${actionProofs.model}`, ...actionProofs.modelFacts];
    const formulas = proved.map((inner) => ({
      operator: getHoldsName(inner),
      ...getHoldsCites(inner),
    }));
    const held = successors.flatMap((successor, index) => {
      const loop = actionProofs.loops.find((other) => successor.state.includes(other.counter));
      if (loop === undefined || formulas.length === 0) return [];
      const label = `<1>${firstHeld + 2 * index}`;
      const reached = `<1>${firstHeld + 2 * index + 1}`;
      return [
        {
          label: reached,
          lines: [
            ...writeHeldStep(loop, label, successor.state, formulas),
            `  ${reached}. ${successor.condition} => ${formulas.map((formula) => `${formula.operator}(${successor.state})`).join(" /\\ ")}`,
            `    BY SMT, <1>0, ${label} DEF JsIntRange, IntLimit`,
          ],
        },
      ];
    });
    return [
      ...head,
      `  <1>0. ${joinConjuncts([...facts, ...(actionProofs.ranges.get(name) ?? [])])}`,
      `    <2>1. ${joinConjuncts(facts)}`,
      "      BY JsParts DEF Inv, TypeOK",
      `    <2> QED BY <2>1${converted.length === 0 ? "" : ", JsNumbersTyped"} DEF JsIntRange, IntLimit`,
      ...steps,
      `  <1>2. ${joinConjuncts(proved.map((inner) => `${getHoldsName(inner)}(${variable})`))}`,
      ...proved.flatMap((inner, index) => [
        `    <2>${index + 1}. ${getHoldsName(inner)}(${variable})`,
        `      BY Zenon, ${getCheckName(inner)} DEF Inv, TypeOK, ${inner}`,
      ]),
      `    <2> QED ${proved.length === 0 ? "OBVIOUS" : `BY ${[...proved.keys()].map((index) => `<2>${index + 1}`).join(", ")}`}`,
      ...held.flatMap((step) => step.lines),
      ...getFieldSteps(
        3,
        "'",
        successors,
        1,
        ["<1>0", "<1>2", ...held.map((step) => step.label)],
        [`JsGuard_${name}`],
      ),
    ].join("\n");
  });
  const proofNext = guarded.map((entry) => {
    const parameters = entry.action.parameters;
    const quantified = parameters.map(
      (parameter) => `${parameter.name} \\in ${parameter.domain.text}`,
    );
    return parameters.length === 0
      ? `\\/ ${entry.call} /\\ ${entry.guard}`
      : `\\/ \\E ${quantified.join(", ")} : ${entry.call} /\\ ${entry.guard}`;
  });
  const typeFormula =
    family === undefined
      ? joinConjuncts([
          `JsTyped(${variable})`,
          ...(actionProofs?.bounds.length === 0 ? [] : [`JsBounds(${variable})`]),
        ])
      : `\\E ${FAMILY_VARIABLE} \\in ${familyRange} : ${variable} = ${FAMILY}(${FAMILY_VARIABLE})`;
  const getInitialProof = () => {
    if (actionProofs === undefined) return [`  ${OMITTED}`];
    const start = "  <1> SUFFICES ASSUME Init PROVE Inv OBVIOUS";
    return family === undefined
      ? [
          start,
          `  <1>0. ${joinDisjuncts(actionProofs.initial.map((initial) => `${variable} = ${initial.state}`))}`,
          `    BY ${INITIAL_VALUES} DEF Init`,
          ...getFieldSteps(1, "", actionProofs.initial, 0, [], []),
        ]
      : [
          start,
          `  <1>0. ${variable} = ${FAMILY}(${String(getFamilyInteger(family, family.base))})`,
          `    BY ${INITIAL_FAMILY} DEF Init`,
          ...getFamilySteps(1, "", ["<1>0"], [], undefined),
        ];
  };
  const joined = [
    ...(actionProofs?.initial ?? []),
    ...[...(actionProofs?.successors.values() ?? [])].flat(),
  ].flatMap((successor) =>
    successor.literals.flatMap((literal) =>
      literal.elements.map((_element, index): [string, string] => {
        const lemma = getConcatenation(index, 1);
        return [lemma.name, lemma.proof];
      }),
    ),
  );
  const source = [
    `---- MODULE ${proofModule} ----`,
    `EXTENDS ${definitionsModule}, JsHeapSeq, ${isSumming ? "JsSums, " : ""}FiniteSetTheorems, NaturalsInduction, TLAPS`,
    PROOF_HELPERS,
    SMT_METHOD,
    SHAPE_LEMMAS,
    ...new Map([...(actionProofs?.tuples ?? []), ...joined]).values(),
    ...(isFinding ? [KEY_OPERATORS] : []),
    ...(isAbsolute ? [ABSOLUTE_LEMMAS] : []),
    ...(isCalling ? [CALLBACK_LEMMAS] : []),
    ...(isHeapUsed ? [HEAP_PREDICATES, HEAP_LEMMAS, SAME_HEAP_LEMMA] : []),
    EMPTY_FUNCTION_LEMMAS,
    ...(slice.defined.has("ChangedRealmObjects") ? [REALM_LEMMA] : []),
    ...(isIndexing ? [INDEX_FACTS, ARRAY_LEMMAS] : []),
    ...(isWriting ? [WRITTEN_INDEX_FACTS, ARRAY_WRITE_LEMMAS] : []),
    ...materialized.map(writeMaterializedLemma),
    ...(lowered.length === 0 ? [] : [LENGTH_FACTS, LOWERED_ARRAY]),
    ...[...new Set([...lowered, ...loweredSets])].map(writeLoweredListLemma),
    ...lowered.map(writeLoweredLemma),
    ...(converted.length === 0 ? [] : [PARAMETER_LEMMAS]),
    ...converted.map((name) => writeConvertedLemma(name, getConverters(name))),
    ...(actionProofs === undefined ? [] : [...actionProofs.definitions, ...actionProofs.facts]),
    ...(isFinding ? [KEY_LEMMAS] : []),
    ...(loweredSets.length === 0 ? [] : [LOWERED_SETS]),
    ...loweredSets.map(writeLoweredSetLemma),
    ...(isField
      ? [
          `JsTyped(${CHECKED}) ==\n  ${joinConjuncts(typedParts)}`,
          ...(actionProofs === undefined || actionProofs.bounds.length === 0
            ? []
            : [`JsBounds(${CHECKED}) ==\n  ${joinConjuncts(actionProofs.bounds)}`]),
        ]
      : []),
    ...(traced === undefined ? [] : [`TypeOK == ${typeFormula}`]),
    `Inv == ${joinConjuncts([...(traced === undefined ? [] : ["TypeOK"]), ...invariants])}`,
    ...guarded.map((entry) => entry.definition),
    `JsNext ==\n  ${proofNext.join("\n  ")}`,
    ...(isField && actionProofs !== undefined
      ? [
          `LEMMA JsParts == \\A ${CHECKED} : JsTyped(${CHECKED}) => ${[...actionProofs.checkedFacts].map((fact) => `(${fact})`).join(" /\\ ")}`,
          `  <1> SUFFICES ASSUME NEW ${CHECKED}, JsTyped(${CHECKED}) PROVE ${joinConjuncts(actionProofs.checkedFacts)}`,
          "    OBVIOUS",
          ...actionProofs.checkedFacts.flatMap((fact, index) => [
            `  <1>${index + 1}. ${fact}`,
            `    BY ${index === 0 ? "Zenon" : "SMT"} DEF JsTyped, ${VALUE_DEFINITIONS.join(", ")}`,
          ]),
          `  <1> QED BY ${getRange(1, actionProofs.checkedFacts.length).join(", ")}`,
        ]
      : []),
    ...(actionProofs === undefined
      ? []
      : [...actionProofs.lemmas, ...actionProofs.checks.values()]),
    "THEOREM JsInitial == Init => Inv",
    ...getInitialProof(),
    ...stepTheorems,
    "THEOREM JsInvariance == Init /\\ [][JsNext]_vars => []Inv",
    "  <1>1. Inv /\\ [JsNext]_vars => Inv'",
    "    <2> SUFFICES ASSUME Inv, [JsNext]_vars PROVE Inv' OBVIOUS",
    ...guarded.map((entry, index) => {
      const parameters = entry.action.parameters;
      const quantified = parameters.map(
        (parameter) => `${parameter.name} \\in ${parameter.domain.text}`,
      );
      const condition =
        parameters.length === 0
          ? `${entry.call} /\\ ${entry.guard}`
          : `\\E ${quantified.join(", ")} : ${entry.call} /\\ ${entry.guard}`;
      return `    <2>${index + 1}. CASE ${condition}\n      BY <2>${index + 1}, JsStep_${entry.action.name}`;
    }),
    `    <2>${guarded.length + 1}. CASE UNCHANGED vars\n      BY <2>${guarded.length + 1} DEF ${["vars", "Inv", ...(traced === undefined ? [] : ["TypeOK"]), ...invariants, "ApplyTo"].join(", ")}`,
    `    <2>${guarded.length + 2}. QED BY ${guarded.map((_entry, index) => `<2>${index + 1}`).join(", ")}${guarded.length === 0 ? "" : ", "}<2>${guarded.length + 1} DEF JsNext`,
    "  <1>2. QED BY <1>1, JsInitial, PTL",
    "====",
    "",
  ].join("\n");
  const lines = source.split("\n");
  const interpreted = [
    ...actions
      .filter((action) => actionProofs?.proofs.has(action.name) !== true)
      .map((action) => ({ name: action.name, marker: `THEOREM JsStep_${action.name} ==` })),
    ...invariants
      .filter((name) => !proved.includes(name))
      .map((name) => ({
        name,
        marker: actionProofs === undefined ? "THEOREM JsInitial == Init => Inv" : `. ${name}`,
      })),
  ].map((entry): InterpretedStep => {
    const line = lines.findIndex((text) => text.endsWith(entry.marker));
    return {
      location: `${line + 1}:1:${line + 1}:${lines[line]?.length ?? 1}`,
      text: lines[line]?.trim() ?? entry.name,
      reason: isInterpreted(entry.name)
        ? `${entry.name} runs only through JS.tla's interpreter, whose steps tla-ts doesn't prove yet`
        : `${entry.name} computes values whose steps tla-ts doesn't prove yet`,
    };
  });
  return {
    name: proofModule,
    source,
    modules: new Map([
      [definitionsModule, definitions],
      ["JsHeapSeq", HEAP_SEQUENCE_MODULE],
      ...(isSumming ? [["JsSums", SUMS_MODULE] as const] : []),
    ]),
    interpreted,
  };
};
