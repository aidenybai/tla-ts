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
  ARRAY_OPERATORS,
  INDEX_FACTS,
  MATERIALIZED,
  writeMaterializedLemma,
} from "./proof-arrays";
import { CANONICAL_ARRAY_LEMMAS, CANONICAL_DEFINITIONS, CANONICAL_LEMMAS } from "./proof-canonical";
import { CALLBACK_DEFINITIONS, CALLBACK_LEMMAS, SUMS_MODULE } from "./proof-callbacks";
import { LOOP_LEMMAS } from "./proof-growth";
import { usesNaturals } from "./proof-loops";
import { PROOF_HELPERS, SHAPE_LEMMAS, SMT_METHOD } from "./proof-lemmas";
import { getExpressionReferences } from "./proof-expressions";
import {
  HEAP_DEFINITIONS,
  HEAP_LEMMAS,
  HEAP_PREDICATES,
  HEAP_SEQUENCE_MODULE,
  HEAP_SEQUENCE_PREDICATE,
  CHANGED_REALM_LEMMAS,
  REALM_LEMMA,
  REJECTION_LEMMA,
  EMPTY_FUNCTION_LEMMAS,
  SAME_HEAP_LEMMA,
} from "./proof-heap";
import {
  applyToModel,
  traceActions,
  writeActionProofs,
  type SpecOperator,
} from "./proof-interpreter";
import type { ProgramModule } from "./proof-model";
import { getApplication } from "./proof-terms";
import {
  BOUNDS,
  getGuardConjuncts,
  getTypeFormula,
  joinConjuncts,
  OMITTED,
  writeInitialProof,
  writeStepTheorem,
  type TheoremContext,
} from "./proof-theorems";
import { ABSOLUTE, ABSOLUTE_DEFINITIONS, ABSOLUTE_LEMMAS } from "./proof-numbers";
import { defineRecords, RECORD_DEFINITIONS, RECORD_LEMMAS } from "./proof-records";
import { getConcatenation } from "./proof-tuples";
import {
  CONVERTED,
  CONVERTED_DEFINITIONS,
  getElementConverters,
  PARAMETER_LEMMAS,
  writeConvertedLemma,
} from "./proof-parameters";
import { findNumbers, readDomain, type ShapedDomain } from "./proof-shapes";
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
  /** The spec's operator that states the step. */
  operator: string;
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
const TLC_FUNCTIONS = String.raw`d :> e == [x \in {d} |-> e]
f @@ g == [x \in (DOMAIN f) \cup (DOMAIN g) |-> IF x \in DOMAIN f THEN f[x] ELSE g[x]]`;

const getModuleName = (fileName: string) =>
  getFreshName(
    getPresent(fileName.split(/[\\/]/).at(-1)).replace(/\.(?:tla\.)?[cm]?[jt]sx?$/, ""),
    0,
  );

const getDisjuncts = (expression: Expression): Expression[] =>
  expression.kind === "Or" ? expression.operands.flatMap(getDisjuncts) : [expression];

const chooseEach = <Choice>(choices: readonly (readonly Choice[])[]) =>
  choices.reduce<Choice[][]>(
    (chosen, values) => chosen.flatMap((before) => values.map((value) => [...before, value])),
    [[]],
  );

const readParameters = (name: string, set: Expression, operator: string): Parameter[] => {
  const numbers = findNumbers(set) ?? [];
  return numbers.length === 0
    ? [{ name, domain: readDomain(set, `${operator}_${name}`) }]
    : numbers.map((value) => ({
        name: String(value),
        domain: { text: `{${value}}`, shape: { kind: "literal", value } },
      }));
};

const isBound = (parameter: Parameter) => parameter.domain.shape?.kind !== "literal";

const getActions = (next: Expression): Action[] => {
  const disjuncts = getDisjuncts(next);
  return disjuncts.flatMap((disjunct): Action[] => {
    if (disjunct.kind === "Identifier") {
      return [{ name: disjunct.name, operator: disjunct.name, parameters: [] }];
    }
    if (disjunct.kind === "Apply") {
      return [{ name: disjunct.operator, operator: disjunct.operator, parameters: [] }];
    }
    if (disjunct.kind === "Exists" && disjunct.body.kind === "Apply") {
      const operator = disjunct.body.operator;
      const cases = chooseEach(
        disjunct.bounds.flatMap((bound) =>
          (bound.pattern.kind === "Name" ? [bound.pattern.name] : bound.pattern.names).map((name) =>
            readParameters(name, bound.set, operator),
          ),
        ),
      );
      return cases.map((parameters, index) => ({
        name: cases.length === 1 ? operator : `${operator}_JsCase${index + 1}`,
        operator,
        parameters,
      }));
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

const getProgramModules = (program: CompileOptions): ProgramModule[] => {
  const fileName = (program.fileName ?? "spec.ts").replaceAll("\\", "/");
  const created = createProgram(
    program.source,
    fileName,
    getProgramLibrary(program),
    getProgramSystem(program, fileName),
  );
  return created.sourceFiles.map((sourceFile) => ({
    checker: created.checker,
    variables: new Map(
      sourceFile.statements.flatMap((statement) =>
        ts.isVariableStatement(statement)
          ? statement.declarationList.declarations.flatMap((declaration): [string, ts.Type][] =>
              ts.isIdentifier(declaration.name)
                ? [[declaration.name.text, created.checker.getTypeAtLocation(declaration.name)]]
                : [],
            )
          : [],
      ),
    ),
  }));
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
    operator: action.operator,
    parameters: action.parameters.map((parameter) => ({
      name:
        isInterpreted(action.operator) && isBound(parameter)
          ? `js_${parameter.name}`
          : parameter.name,
      domain: parameter.domain,
    })),
  }));
  const getSpecOperator = (
    name: string,
    definition: string,
    parameters: readonly Parameter[],
  ): SpecOperator[] => {
    const operator = getOperator(definition);
    const shaped = parameters.flatMap((parameter) => {
      const shape = parameter.domain.shape;
      return shape === undefined ? [] : [{ name: parameter.name, shape }];
    });
    return operator === undefined || shaped.length < parameters.length
      ? []
      : [{ name, definition, operator, parameters: shaped }];
  };
  const getConverters = (name: string) =>
    getElementConverters(code.definitions.find((definition) => definition.name === name));
  const traced = traceActions(spec, {
    actions: actions.flatMap((action) =>
      getSpecOperator(action.name, action.operator, action.parameters),
    ),
    checks: invariants.flatMap((name) => getSpecOperator(name, name, [])),
    modules: getProgramModules(program),
    getConverters,
  });
  const conversions = traced?.conversions ?? [];
  const operators = traced?.operators ?? new Set<string>();
  const isHeapUsed = HEAP_DEFINITIONS.some((name) => operators.has(name));
  const isCalling = traced !== undefined && traced.callbacks.length > 0;
  const cited = [...(traced?.cited ?? [])];
  const isIndexing =
    traced?.model.places.some((place) => place.shape.kind === "array") === true ||
    cited.some((name) => name === "JsDigits" || name.startsWith("JsArray"));
  const isCanonical = cited.some((name) => /^Js(?:Set|Array)(?:Refs|Renamed)$/u.test(name));
  const isWriting = cited.some(
    (name) => name.startsWith("JsArrayKey") || name === "JsArrayAppended",
  );
  const isSumming =
    isCalling ||
    (traced !== undefined && (traced.walks.length > 0 || traced.summaries.some(usesNaturals)));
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
  const kept = new Set([
    ...declaredActions.map((action) => action.operator),
    ...invariants,
    "Init",
    "vars",
    "ApplyTo",
    "IntLimit",
    ...operators,
    ...(isHeapUsed ? HEAP_DEFINITIONS : []),
    ...(isCalling ? CALLBACK_DEFINITIONS : []),
    ...(isIndexing ? ARRAY_DEFINITIONS : []),
    ...(isCanonical ? CANONICAL_DEFINITIONS : []),
    ...(isWriting ? ARRAY_WRITE_DEFINITIONS : []),
    ...(lowered.length === 0 ? [] : LOWERED_DEFINITIONS),
    ...(loweredSets.length === 0 ? [] : LOWERED_SET_DEFINITIONS),
    ...(isFinding ? KEY_DEFINITIONS : []),
    ...(isAbsolute ? ABSOLUTE_DEFINITIONS : []),
    ...(converted.length === 0 ? [] : CONVERTED_DEFINITIONS),
    ...(conversions.length === 0 ? [] : RECORD_DEFINITIONS),
    ...conversions.flatMap((conversion) => [
      conversion.converter.list,
      conversion.converter.operator,
      ...getConverters(conversion.converter.operator),
    ]),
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
      ...(isIndexing ? [INDEX_FACTS, ARRAY_OPERATORS] : []),
      ...(isWriting ? [WRITTEN_INDEX_FACTS] : []),
      ...(lowered.length === 0 ? [] : [LENGTH_FACTS]),
      ...actionProofs.closed,
    ]);
  }
  const context: TheoremContext | undefined =
    traced === undefined || actionProofs === undefined
      ? undefined
      : {
          proofs: actionProofs,
          model: traced.model,
          variable,
          invariants,
          parameterLemmas: converted.length === 0 ? [] : ["JsNumbersTyped"],
        };
  const isProved = (name: string) => actionProofs?.checks.has(name) === true;
  const guarded = actions.map((action) => {
    const bound = action.parameters.filter(isBound);
    const getNames = (parameters: readonly Parameter[]) =>
      parameters.map((parameter) => parameter.name);
    const guard = getApplication(`JsGuard_${action.name}`, getNames(bound));
    const conjuncts =
      context === undefined
        ? []
        : getGuardConjuncts(actionProofs?.guards.get(action.name) ?? [], context);
    return {
      name: action.name,
      parameters: bound,
      declared: bound.map((parameter) => `NEW ${parameter.name} \\in ${parameter.domain.text}`),
      call: getApplication(action.operator, getNames(action.parameters)),
      guard,
      definition: `${guard} ==\n  ${joinConjuncts(conjuncts)}`,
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
  const stepTheorems = guarded.map((action) => writeStepTheorem(action, context));
  const proofNext = guarded.map((entry) => {
    const parameters = entry.parameters;
    const quantified = parameters.map(
      (parameter) => `${parameter.name} \\in ${parameter.domain.text}`,
    );
    return parameters.length === 0
      ? `\\/ ${entry.call} /\\ ${entry.guard}`
      : `\\/ \\E ${quantified.join(", ")} : ${entry.call} /\\ ${entry.guard}`;
  });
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
    ...(isFinding ? [KEY_OPERATORS] : []),
    ...(isAbsolute ? [ABSOLUTE_LEMMAS] : []),
    ...(isCalling ? [CALLBACK_LEMMAS] : []),
    ...(traced?.summaries.some((summary) => summary.growth !== undefined) === true
      ? [LOOP_LEMMAS]
      : []),
    ...(isHeapUsed ? [HEAP_PREDICATES, HEAP_LEMMAS, SAME_HEAP_LEMMA] : []),
    EMPTY_FUNCTION_LEMMAS,
    ...(slice.defined.has("ChangedRealmObjects") ? [REALM_LEMMA, CHANGED_REALM_LEMMAS] : []),
    ...(isHeapUsed && slice.defined.has("UnhandledRejection") ? [REJECTION_LEMMA] : []),
    ...(isIndexing ? [INDEX_FACTS, ARRAY_OPERATORS, ARRAY_LEMMAS] : []),
    ...(isCanonical ? [CANONICAL_LEMMAS] : []),
    ...(isCanonical && isIndexing ? [CANONICAL_ARRAY_LEMMAS] : []),
    ...(isWriting ? [WRITTEN_INDEX_FACTS, ARRAY_WRITE_LEMMAS] : []),
    ...materialized.map(writeMaterializedLemma),
    ...(lowered.length === 0 ? [] : [LENGTH_FACTS, LOWERED_ARRAY]),
    ...[...new Set([...lowered, ...loweredSets])].map(writeLoweredListLemma),
    ...lowered.map(writeLoweredLemma),
    ...actions.flatMap((action) =>
      action.parameters.flatMap((parameter) =>
        parameter.domain.shape?.kind === "list" ? [defineRecords(parameter.domain.shape)] : [],
      ),
    ),
    ...(conversions.length === 0 ? [] : [RECORD_LEMMAS]),
    ...(converted.length === 0 ? [] : [PARAMETER_LEMMAS]),
    ...converted.map((name) => writeConvertedLemma(name, getConverters(name))),
    ...(actionProofs === undefined ? [] : [...actionProofs.definitions, ...actionProofs.facts]),
    ...new Map([...(actionProofs?.tuples ?? []), ...joined]).values(),
    ...(isFinding ? [KEY_LEMMAS] : []),
    ...(loweredSets.length === 0 ? [] : [LOWERED_SETS]),
    ...loweredSets.map(writeLoweredSetLemma),
    ...(traced === undefined || actionProofs === undefined || actionProofs.bounds.length === 0
      ? []
      : [`${applyToModel(BOUNDS, traced.model)} ==\n  ${joinConjuncts(actionProofs.bounds)}`]),
    ...(context === undefined ? [] : [`TypeOK == ${getTypeFormula(context)}`]),
    `Inv == ${joinConjuncts([...(traced === undefined ? [] : ["TypeOK"]), ...invariants])}`,
    ...guarded.map((entry) => entry.definition),
    `JsNext ==\n  ${proofNext.join("\n  ")}`,
    ...(actionProofs === undefined
      ? []
      : [...actionProofs.lemmas, ...actionProofs.checks.values()]),
    "THEOREM JsInitial == Init => Inv",
    ...(context === undefined ? [`  ${OMITTED}`] : writeInitialProof(context)),
    ...stepTheorems,
    "THEOREM JsInvariance == Init /\\ [][JsNext]_vars => []Inv",
    "  <1>1. Inv /\\ [JsNext]_vars => Inv'",
    "    <2> SUFFICES ASSUME Inv, [JsNext]_vars PROVE Inv' OBVIOUS",
    ...guarded.map((entry, index) => {
      const parameters = entry.parameters;
      const quantified = parameters.map(
        (parameter) => `${parameter.name} \\in ${parameter.domain.text}`,
      );
      const condition =
        parameters.length === 0
          ? `${entry.call} /\\ ${entry.guard}`
          : `\\E ${quantified.join(", ")} : ${entry.call} /\\ ${entry.guard}`;
      return `    <2>${index + 1}. CASE ${condition}\n      BY <2>${index + 1}, JsStep_${entry.name}`;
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
      .map((action) => ({
        operator: action.operator,
        marker: `THEOREM JsStep_${action.name} ==`,
      })),
    ...invariants
      .filter((name) => !isProved(name))
      .map((name) => ({
        operator: name,
        marker: actionProofs === undefined ? "THEOREM JsInitial == Init => Inv" : `. ${name}`,
      })),
  ].map((entry): InterpretedStep => {
    const line = lines.findIndex((text) => text.endsWith(entry.marker));
    return {
      location: `${line + 1}:1:${line + 1}:${lines[line]?.length ?? 1}`,
      text: lines[line]?.trim() ?? entry.operator,
      reason: isInterpreted(entry.operator)
        ? `${entry.operator} runs only through JS.tla's interpreter, whose steps tla-ts doesn't prove yet`
        : `${entry.operator} computes values whose steps tla-ts doesn't prove yet`,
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
