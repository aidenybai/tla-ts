import ts from "@typescript/typescript6";
import type { Expression, OperatorDefinition } from "../../ast";
import { getJsTlaRuntime, type CompiledSource, type CompileOptions } from "../../compile";
import { TlaTypeScriptError } from "../../errors";
import { getPresent } from "../../get-present";
import { parse } from "../../parser";
import type { StateGraph } from "../../state-graph";
import { formatValue } from "../../values";
import { isTypeReference } from "../context";
import { getFreshName } from "../names";
import { createProgram, getProgramLibrary } from "../program";
import { getProgramSystem } from "../system";
import { HELPER_USES, PROOF_HELPERS, SMT_METHOD, VALUE_LEMMAS } from "./proof-lemmas";
import { getExpressionReferences, mapExpression, substituteIdentifiers } from "./proof-expressions";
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
  FAMILY,
  FAMILY_VARIABLE,
  getCheckName,
  getIntervalTerm,
  INITIAL_FAMILY,
  traceActions,
  writeActionProofs,
} from "./proof-interpreter";
import { getFamilyInteger } from "./proof-family";
import { getSlice, printExpression, type Slice, type SliceModule } from "./proof-slice";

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
  /** The steps whose proofs the module omits because they run only through JS.tla's interpreter. */
  interpreted: InterpretedStep[];
}

interface Parameter {
  name: string;
  domain: string;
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
const INTERPRETED = /^(Step|Check)\d+$/;
const SPECIALIZED = /^(NativeStep|NativeCheck)\d+$/;
const OMITTED = "PROOF OMITTED";
const STEP_DEFINITIONS = [
  "IsJsInt",
  "IsJsIntArray",
  "JsIntRange",
  "IntLimit",
  "JsBools",
  "Bool",
  "True",
  "False",
  "Undefined",
  "LBail",
];
const INITIAL_DEFINITIONS = ["JsInt", "True", "False"];
const TLC_FUNCTIONS = String.raw`d :> e == [x \in {d} |-> e]
f @@ g == [x \in (DOMAIN f) \cup (DOMAIN g) |-> IF x \in DOMAIN f THEN f[x] ELSE g[x]]`;

const LOCATION = { line: 0, column: 0 };

const getModuleName = (fileName: string) =>
  getFreshName(
    getPresent(fileName.split(/[\\/]/).at(-1)).replace(/\.(?:tla\.)?[cm]?[jt]sx?$/, ""),
    0,
  );

const getIdentifier = (name: string): Expression => ({
  kind: "Identifier",
  name,
  location: LOCATION,
});

const getDomain = (set: Expression): string => {
  if (set.kind === "Apply" && set.operator === "..") return "JsIntRange";
  if (
    set.kind === "Apply" &&
    set.operator === "UNION" &&
    set.args[0]?.kind === "SetMap" &&
    set.args[0].expression.kind === "FunctionSet"
  ) {
    return `Seq(${getDomain(set.args[0].expression.range)})`;
  }
  return printExpression(set);
};

const getDisjuncts = (expression: Expression): Expression[] =>
  expression.kind === "Or" ? expression.operands.flatMap(getDisjuncts) : [expression];

const getInterpretedParameter = (parameter: Parameter) => ({
  ...parameter,
  name: `js_${parameter.name}`,
});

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
            (name) => ({ name, domain: getDomain(bound.set) }),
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

const JS_INT_SORTED = String.raw`LEMMA JsIntSorted == \A i : JsInt(i) = [type |-> "number", value |-> [e |-> 0, i |-> i, k |-> "int", m |-> <<>>, neg |-> i < 0]]
  BY SMT DEF JsInt`;

const getModelValues = (config: string) =>
  new Set(
    [...config.matchAll(/^CONSTANTS?\s+(.+)$/gm)].flatMap((match) =>
      [...match[1].matchAll(/(\w+)\s*=\s*(\w+)/g)].flatMap((pair) =>
        pair[1] === pair[2] ? [pair[1]] : [],
      ),
    ),
  );

const ARITHMETIC = new Set(["+", "-", "*"]);

interface Instance {
  call: Expression;
  body: Expression;
}

interface Walk {
  /** The program definitions that the code reaches, each applied to the arguments it reaches them with. */
  instances: Map<string, Instance>;
  /** The arithmetic on two "int" Numbers that the code may do, whose result the proof assumes stays within IntLimit. */
  guards: Set<string>;
}

const simplifyTuples = (expression: Expression) =>
  mapExpression(expression, (inner) => {
    if (inner.kind !== "FunctionApplication" || inner.function.kind !== "Tuple") return inner;
    const index = inner.args.length === 1 ? getInteger(inner.args[0]) : undefined;
    return index === undefined ? inner : (inner.function.elements[index - 1] ?? inner);
  });

const getOperator = (expression: Expression) =>
  expression.kind === "Identifier"
    ? expression.name
    : expression.kind === "OperatorReference"
      ? expression.operator
      : undefined;

const walkProgram = (root: Expression, slice: Slice, walk: Walk) => {
  const visit = (expression: Expression, substitution: ReadonlyMap<string, Expression>): void => {
    const instantiate = (inner: Expression) =>
      simplifyTuples(substituteIdentifiers(inner, substitution));
    if (expression.kind === "Identifier") {
      const definition = slice.programs.get(expression.name);
      if (
        definition !== undefined &&
        definition.params.length === 0 &&
        !walk.instances.has(expression.name)
      ) {
        walk.instances.set(expression.name, { call: expression, body: definition.body });
        visit(definition.body, new Map());
      }
      return;
    }
    if (expression.kind === "Apply") {
      const applied =
        expression.operator === "ApplyTo" ? getOperator(expression.args[0]) : undefined;
      const operator = applied ?? expression.operator;
      const args = applied === undefined ? expression.args : expression.args.slice(1);
      for (const argument of args) visit(argument, substitution);
      const definition = slice.programs.get(operator);
      if (definition !== undefined && definition.params.every((param) => param.arity === 0)) {
        const actual = args.map(instantiate);
        const call: Expression = {
          kind: "Apply",
          operator,
          args: actual,
          location: expression.location,
        };
        const key = printExpression(call);
        if (walk.instances.has(key)) return;
        const bound = new Map(
          definition.params.map((param, index) => [
            param.name,
            actual[index] ?? getIdentifier(param.name),
          ]),
        );
        walk.instances.set(key, {
          call,
          body: simplifyTuples(substituteIdentifiers(definition.body, bound)),
        });
        visit(definition.body, bound);
        return;
      }
      const kind = args[0];
      if (operator === "LArith" && kind?.kind === "String" && ARITHMETIC.has(kind.value)) {
        const left = printExpression(instantiate(args[1]));
        const right = printExpression(instantiate(args[2]));
        walk.guards.add(
          `(IsJsInt(${left}) /\\ IsJsInt(${right})) => (${left}).value.i ${kind.value} (${right}).value.i \\in JsIntRange`,
        );
      }
      if (operator === "LIncrement" && args[1] !== undefined) {
        const value = printExpression(instantiate(args[0]));
        const step = printExpression(args[1]);
        walk.guards.add(`IsJsInt(${value}) => (${value}).value.i + (${step}) \\in JsIntRange`);
      }
      return;
    }
    switch (expression.kind) {
      case "If":
        visit(expression.condition, substitution);
        visit(expression.consequent, substitution);
        visit(expression.alternative, substitution);
        return;
      case "Case":
        for (const arm of expression.arms) {
          visit(arm.condition, substitution);
          visit(arm.body, substitution);
        }
        if (expression.other !== undefined) visit(expression.other, substitution);
        return;
      case "And":
      case "Or":
        for (const operand of expression.operands) visit(operand, substitution);
        return;
      case "Prime":
        visit(expression.expression, substitution);
        return;
      case "FieldAccess":
        visit(expression.record, substitution);
        return;
      case "FunctionApplication":
        visit(expression.function, substitution);
        for (const argument of expression.args) visit(argument, substitution);
        return;
      case "Tuple":
      case "SetEnumeration":
        for (const element of expression.elements) visit(element, substitution);
        return;
      case "Record":
        for (const field of expression.fields) visit(field.value, substitution);
        return;
      case "Except":
        visit(expression.function, substitution);
        for (const update of expression.updates) visit(update.value, substitution);
        return;
      default:
        return;
    }
  };
  visit(root, new Map());
};

const createWalk = (): Walk => ({ instances: new Map(), guards: new Set() });

const getPrimed = (expression: Expression, variable: string) =>
  mapExpression(expression, (inner) =>
    inner.kind === "Identifier" && inner.name === variable
      ? { kind: "Prime", expression: inner, location: inner.location }
      : inner,
  );

const getConstantName = (name: string) => `JsConst_${name}`;

const getInteger = (expression: Expression | undefined): number | undefined => {
  if (expression?.kind === "Number") return expression.value;
  if (
    expression?.kind === "Apply" &&
    expression.operator === "-." &&
    expression.args[0]?.kind === "Number"
  ) {
    return -expression.args[0].value;
  }
  return undefined;
};

const getIntConstant = (definition: OperatorDefinition) => {
  const body = definition.body;
  if (definition.params.length > 0 || body.kind !== "Apply" || body.operator !== "Num")
    return undefined;
  const record = body.args[0];
  if (record?.kind !== "Record") return undefined;
  const kind = record.fields.find((field) => field.name === "k")?.value;
  if (kind?.kind !== "String" || kind.value !== "int") return undefined;
  return getInteger(record.fields.find((field) => field.name === "i")?.value);
};

const getTypePredicate = (checker: ts.TypeChecker, type: ts.Type, value: string) => {
  if (type.flags & ts.TypeFlags.NumberLike) return `IsJsInt(${value})`;
  if (type.flags & ts.TypeFlags.BooleanLike) return `${value} \\in JsBools`;
  if (checker.isArrayType(type) && isTypeReference(type)) {
    const element = checker.getTypeArguments(type)[0];
    if (element !== undefined && element.flags & ts.TypeFlags.NumberLike)
      return `IsJsIntArray(${value})`;
  }
  return "TRUE";
};

const getBindingTypes = (program: CompileOptions) => {
  const fileName = (program.fileName ?? "spec.ts").replaceAll("\\", "/");
  const created = createProgram(
    program.source,
    fileName,
    getProgramLibrary(program),
    getProgramSystem(program, fileName),
  );
  const types = new Map<string, ts.Type>();
  for (const statement of created.sourceFile.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name)) {
        types.set(declaration.name.text, created.checker.getTypeAtLocation(declaration.name));
      }
    }
  }
  return { checker: created.checker, types };
};

const checkInitialStates = async (
  spec: CompiledSource,
  lines: readonly string[],
  stateGraph?: StateGraph,
) => {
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
    stateGraph,
  });
  return { result, text };
};

const getInitialValues = async (spec: CompiledSource, variable: string) => {
  const values: string[] = [];
  await checkInitialStates(spec, [], {
    addInitialState: (state) => {
      const value = state.getRecord()[variable];
      if (value !== undefined) values.push(formatValue(value));
    },
    addStep: () => {},
  });
  return values;
};

const checkFacts = async (spec: CompiledSource, lines: readonly string[]) => {
  const checked = await checkInitialStates(spec, lines);
  if (checked.result.status === "success") return;
  const line = /^line (\d+)/u.exec(checked.result.violation?.name ?? "")?.[1];
  throw new TlaTypeScriptError(
    `tla-ts wrote a fact about the spec that check() doesn't find true: ${line === undefined ? checked.result.failure?.message : checked.text.split("\n")[Number(line) - 1]}`,
  );
};

const parseValue = (value: string) => {
  const definition = parse(`---- MODULE Value ----\nValue == ${value}\n====\n`, "tlc")
    .definitions[0];
  if (definition?.kind !== "Operator")
    throw new TlaTypeScriptError(`tla-ts can't read the value ${value}`);
  return definition.body;
};

const getField = (expression: Expression, name: string) =>
  expression.kind === "Record"
    ? expression.fields.find((field) => field.name === name)?.value
    : undefined;

const getNormalForm = (expression: Expression) =>
  mapExpression(expression, (inner) => {
    const type = getField(inner, "type");
    const value = getField(inner, "value");
    if (type?.kind !== "String" || value === undefined) return inner;
    if (type.value === "boolean" && value.kind === "Identifier") {
      return {
        kind: "Identifier",
        name: value.name === "TRUE" ? "True" : "False",
        location: inner.location,
      };
    }
    const kind = getField(value, "k");
    const integer = getInteger(getField(value, "i"));
    if (
      type.value !== "number" ||
      kind?.kind !== "String" ||
      kind.value !== "int" ||
      integer === undefined
    ) {
      return inner;
    }
    return {
      kind: "Apply",
      operator: "JsInt",
      args: [{ kind: "Number", value: integer, location: inner.location }],
      location: inner.location,
    };
  });

const joinConjuncts = (conjuncts: readonly string[]) =>
  conjuncts.length === 0 ? "TRUE" : conjuncts.map((conjunct) => `/\\ ${conjunct}`).join("\n     ");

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
  const programNames = new Set(code.definitions.map((definition) => definition.name));
  const sliceRoots = [
    ...declaredActions.map((action) => action.name),
    ...invariants,
    "Init",
    "vars",
    ...HELPER_USES,
    ...VALUE_LEMMAS.flatMap((lemma) => lemma.uses),
  ];
  const isNativeCut = (name: string) => INTERPRETED.test(name) || name === "InitialSet";
  const isLifted = (name: string) => programNames.has(name);
  const replaced = getReplacedConstants(spec.config);
  const nativeSlice = getSlice(modules, {
    roots: sliceRoots,
    isCut: isNativeCut,
    isLifted,
    replaced,
  });
  const getBody = (name: string) => {
    const definition = nativeSlice.programs.get(name);
    if (definition === undefined)
      throw new TlaTypeScriptError(`tla-ts can't find ${name} in the compiled spec`);
    return definition.body;
  };
  const isInterpreted = (name: string) =>
    ![...getExpressionReferences(getBody(name))].some((reference) => SPECIALIZED.test(reference));
  const actions = declaredActions.map((action) =>
    isInterpreted(action.name)
      ? { ...action, parameters: action.parameters.map(getInterpretedParameter) }
      : action,
  );
  const initial = (await getInitialValues(spec, variable)).map(parseValue);
  const initialState = initial[0];
  const fields =
    initialState?.kind === "Record" ? initialState.fields.map((field) => field.name) : undefined;
  const bindings = fields === undefined ? undefined : getBindingTypes(program);
  const getTyping = (state: string) =>
    fields === undefined || bindings === undefined
      ? []
      : [
          `${state} = [${fields.map((field) => `${field} |-> ${state}.${field}`).join(", ")}]`,
          ...fields.map((field) => {
            const type = bindings.types.get(field);
            return type === undefined
              ? "TRUE"
              : getTypePredicate(bindings.checker, type, `${state}.${field}`);
          }),
        ].filter((conjunct) => conjunct !== "TRUE");
  const typing = getTyping(variable);
  const isNumberField = (field: string) => {
    const type = bindings?.types.get(field);
    return (
      bindings !== undefined &&
      type !== undefined &&
      getTypePredicate(bindings.checker, type, field) === `IsJsInt(${field})`
    );
  };
  const getInterpreted = (name: string) => {
    const operator = [...getExpressionReferences(getBody(name))].find((reference) =>
      INTERPRETED.test(reference),
    );
    return operator === undefined ? [] : [{ name, operator, parameters: [] }];
  };
  const interpretedActions = actions.flatMap((action) =>
    isInterpreted(action.name) &&
    action.parameters.every((parameter) => parameter.domain === "JsIntRange")
      ? getInterpreted(action.name).map((interpreted) => ({
          ...interpreted,
          parameters: action.parameters.map((parameter) => parameter.name),
        }))
      : [],
  );
  const isHeap = fields !== undefined && fields.includes("objs") && fields.includes("envs");
  const traced =
    interpretedActions.length === 0 || fields === undefined
      ? undefined
      : isHeap
        ? traceActions(spec, interpretedActions, variable, {
            kind: "heap",
            checks: invariants.filter(isInterpreted).flatMap(getInterpreted),
          })
        : fields.every(isNumberField)
          ? traceActions(spec, interpretedActions, variable, { kind: "fields", fields })
          : undefined;
  const nativeNames = new Set(nativeSlice.definitions.keys());
  const kept = new Set([...(traced?.operators ?? []), ...HEAP_DEFINITIONS]);
  const slice =
    traced === undefined || traced.paths.size === 0
      ? nativeSlice
      : getSlice(modules, {
          roots: [...sliceRoots, ...kept],
          isCut: (name) => !kept.has(name) && (nativeNames.has(name) ? isNativeCut(name) : true),
          isLifted: (name) => isLifted(name) && !kept.has(name),
          replaced,
        });
  const actionProofs =
    traced === undefined || slice === nativeSlice
      ? undefined
      : writeActionProofs(traced, slice, getModelValues(spec.config), variable);
  if (actionProofs !== undefined) {
    await checkFacts(spec, [HEAP_SEQUENCE_PREDICATE, HEAP_PREDICATES, ...actionProofs.closed]);
  }
  const family = actionProofs === undefined ? undefined : traced?.family;
  const familyRange = family === undefined ? "" : getIntervalTerm(family.range);
  const getFamilyClaim = (state: string) =>
    `\\E ${FAMILY_VARIABLE} \\in ${familyRange} : ${state} = ${FAMILY}(${FAMILY_VARIABLE})`;
  const lemmas = VALUE_LEMMAS.filter((lemma) =>
    lemma.uses.every((name) => slice.defined.has(name)),
  );
  const isDefined = (name: string) =>
    slice.defined.has(name) ||
    PROOF_HELPERS.includes(`${name}(`) ||
    PROOF_HELPERS.includes(`${name} ==`);
  const expand = (names: readonly string[]) =>
    [...names, ...STEP_DEFINITIONS.filter(isDefined)].join(", ");
  const constants = new Map(
    [...slice.programs.values()].flatMap((definition) => {
      const value = getIntConstant(definition);
      return value === undefined ? [] : [[definition.name, value] as const];
    }),
  );
  const walkRoots = (roots: readonly Expression[]) => {
    const walk = createWalk();
    for (const root of roots) walkProgram(root, slice, walk);
    return walk;
  };
  const checked = invariants.filter((name) => !isInterpreted(name));
  const getRange = (first: number, count: number) =>
    Array.from({ length: count }, (_value, index) => `<1>${first + index}`);
  const getInstanceName = (instance: Instance) =>
    getOperator(instance.call) ?? (instance.call.kind === "Apply" ? instance.call.operator : "");
  const getFacts = (groups: ReadonlyMap<string, readonly Expression[]>, first = 1) => {
    const numbered = new Map<string, { number: number; instance: Instance }>();
    const cited = new Map<string, string[]>();
    for (const [name, roots] of groups) {
      const walk = walkRoots(roots);
      cited.set(
        name,
        [...walk.instances].map((entry) => {
          const found = numbered.get(entry[0]);
          if (found !== undefined) return `<1>${found.number}`;
          const number = first + numbered.size;
          numbered.set(entry[0], { number, instance: entry[1] });
          return `<1>${number}`;
        }),
      );
    }
    const steps = [...numbered.values()].map(
      (entry) =>
        `  <1>${entry.number}. ${printExpression(entry.instance.call)} = (${printExpression(entry.instance.body)})\n    BY DEF ${getInstanceName(entry.instance)}`,
    );
    const lemmaNames = (name: string) => {
      const walk = walkRoots(groups.get(name) ?? []);
      const used = new Set(
        [...walk.instances.values()].flatMap((instance) => [
          ...getExpressionReferences(instance.body),
        ]),
      );
      return [
        ...lemmas
          .filter((lemma) => lemma.triggers.some((trigger) => trigger === "*" || used.has(trigger)))
          .map((lemma) => lemma.name),
        ...[...walk.instances.values()].flatMap((instance) => {
          const operator = getOperator(instance.call);
          return operator !== undefined && constants.has(operator)
            ? [getConstantName(operator)]
            : [];
        }),
      ];
    };
    return {
      steps,
      next: first + numbered.size,
      getCited: (names: readonly string[]) => [
        ...new Set(names.flatMap((name) => [...(cited.get(name) ?? []), ...lemmaNames(name)])),
      ],
    };
  };
  const getInvariantSteps = (
    facts: ReturnType<typeof getFacts>,
    given: readonly string[],
    typeLemmas: readonly string[],
    action: string | undefined,
    defs: readonly string[],
    prime: string,
  ) => {
    const first = facts.next;
    const actionGroups = action === undefined ? [] : [action];
    const prove = (statement: string, cited: readonly string[], expanded: readonly string[]) =>
      `${statement}\n    BY SMT, ${[...given, ...cited].join(", ")} DEF ${expand(expanded)}`;
    const typed = typing.length === 0 ? [] : [`<1>${first}`];
    const conjuncts = getTyping(`${variable}${prime}`);
    return [
      ...(typing.length === 0
        ? []
        : [
            [
              `  <1>${first}. TypeOK${prime}`,
              ...conjuncts.map((conjunct, index) =>
                prove(
                  `    <2>${index + 1}. ${conjunct}`,
                  [...typeLemmas, "JsIntFacts", ...facts.getCited(actionGroups)],
                  [...defs, "ApplyTo", "TypeOK"],
                ).replace(/\n {4}BY/, "\n      BY"),
              ),
              `    <2>${conjuncts.length + 1}. QED BY ${conjuncts.map((_conjunct, index) => `<2>${index + 1}`).join(", ")} DEF TypeOK`,
            ].join("\n"),
          ]),
      ...invariants.map((name, index) => {
        const statement = `  <1>${first + typed.length + index}. ${name}${prime}`;
        return isInterpreted(name)
          ? `${statement}\n    ${OMITTED}`
          : prove(
              statement,
              [...typed, ...facts.getCited([...actionGroups, name, `${name}'`])],
              [...defs, name, "ApplyTo", "TypeOK"],
            );
      }),
    ];
  };
  const getInvariantGroups = (isPrimed: boolean) =>
    new Map(
      checked.flatMap((name) => [
        [name, [getBody(name)]] as const,
        ...(isPrimed ? [[`${name}'`, [getPrimed(getBody(name), variable)]] as const] : []),
      ]),
    );
  const getTracedGuard = (conjuncts: readonly string[]) =>
    family === undefined || conjuncts.length === 0
      ? conjuncts
      : [
          `\\A ${FAMILY_VARIABLE} \\in ${familyRange} : ${variable} = ${FAMILY}(${FAMILY_VARIABLE}) => (${conjuncts.map((conjunct) => `(${conjunct})`).join(" /\\ ")})`,
        ];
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
      actionProofs?.checks.has(name) === true
        ? `    BY SMT, ${[
            ...given,
            ...(broken === undefined || broken.has(name) ? [] : [`<1>${first}`]),
            getCheckName(name),
          ].join(", ")} DEF ${[name, "TypeOK", "ApplyTo", ...defs].join(", ")}`
        : `    ${OMITTED}`,
    ]),
    `  <1>${first + 1 + invariants.length}. QED BY ${getRange(first, invariants.length + 1).join(", ")} DEF Inv`,
  ];
  const guarded = actions.map((action) => {
    const parameters = action.parameters.map((parameter) => parameter.name);
    const call = parameters.length === 0 ? action.name : `${action.name}(${parameters.join(", ")})`;
    const guard =
      parameters.length === 0
        ? `JsGuard_${action.name}`
        : `JsGuard_${action.name}(${parameters.join(", ")})`;
    return {
      action,
      call,
      guard,
      definition: `${guard} ==\n  ${joinConjuncts([
        ...walkRoots([getBody(action.name)]).guards.values(),
        ...getTracedGuard(actionProofs?.guards.get(action.name) ?? []),
      ])}`,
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
    ...(initial.length === 0 || family !== undefined
      ? []
      : [`ASSUME JsInitialValue == InitialSet = {${initial.map(printExpression).join(", ")}}`]),
    "====",
    "",
  ].join("\n");
  const initialFacts = getFacts(getInvariantGroups(false));
  const initialSteps = getInvariantSteps(initialFacts, ["<1>0"], [], undefined, [], "");
  const stepTheorems = guarded.map((entry) => {
    const parameters = entry.action.parameters;
    const declared = parameters.map(
      (parameter) => `NEW ${parameter.name} \\in ${parameter.domain}`,
    );
    const head = [
      `THEOREM JsStep_${entry.action.name} ==`,
      `  ASSUME ${[...declared, "Inv", entry.call, entry.guard].join(", ")}`,
      "  PROVE Inv'",
    ];
    const guardName = entry.guard.replace(/\(.*$/, "");
    if (isInterpreted(entry.action.name)) {
      const proof = actionProofs?.proofs.get(entry.action.name);
      if (actionProofs === undefined || proof === undefined) {
        return [...head, `  ${OMITTED}`].join("\n");
      }
      if (family !== undefined) {
        return [
          ...head,
          `  <1>0. PICK ${FAMILY_VARIABLE} \\in ${familyRange} : ${variable} = ${FAMILY}(${FAMILY_VARIABLE})`,
          "    BY DEF Inv, TypeOK",
          `  <1>1. ${actionProofs.successors.get(entry.action.name) ?? "FALSE"}`,
          ...proof.map((line) => `    ${line}`),
          ...getFamilySteps(
            2,
            "'",
            ["<1>0", "<1>1"],
            [guardName, "JsIntRange", "IntLimit"],
            actionProofs.broken.get(entry.action.name),
          ),
        ].join("\n");
      }
      const ranges = actionProofs.ranges.get(entry.action.name) ?? [];
      const facts = getFacts(getInvariantGroups(true), 2);
      const steps = getInvariantSteps(
        facts,
        ["<1>1"],
        ["JsIntSorted"],
        undefined,
        ["Inv", guardName],
        "'",
      );
      return [
        ...head,
        `  <1>0. ${joinConjuncts([`${variable} = ${actionProofs.model}`, ...ranges])}`,
        `    <2>1. ${variable} = ${actionProofs.model}`,
        "      BY Zenon DEF Inv, TypeOK, IsJsInt, JsInt",
        `    <2>2. ${joinConjuncts(ranges)}`,
        "      BY SMT DEF Inv, TypeOK, IsJsInt, JsIntRange, IntLimit",
        "    <2> QED BY <2>1, <2>2",
        `  <1>1. ${actionProofs.successors.get(entry.action.name) ?? "FALSE"}`,
        ...proof.map((line) => `    ${line}`),
        ...facts.steps,
        ...steps,
        `  <1>${facts.next + steps.length}. QED BY ${getRange(facts.next, steps.length).join(", ")} DEF Inv`,
      ].join("\n");
    }
    const facts = getFacts(
      new Map([[entry.action.name, [getBody(entry.action.name)]], ...getInvariantGroups(true)]),
    );
    const steps = getInvariantSteps(
      facts,
      [],
      [],
      entry.action.name,
      [entry.action.name, "Inv", guardName],
      "'",
    );
    return [
      ...head,
      ...facts.steps,
      ...steps,
      `  <1>${facts.next + steps.length}. QED BY ${getRange(facts.next, steps.length).join(", ")} DEF Inv`,
    ].join("\n");
  });
  const proofNext = guarded.map((entry) => {
    const parameters = entry.action.parameters;
    const quantified = parameters.map((parameter) => `${parameter.name} \\in ${parameter.domain}`);
    return parameters.length === 0
      ? `\\/ ${entry.call} /\\ ${entry.guard}`
      : `\\/ \\E ${quantified.join(", ")} : ${entry.call} /\\ ${entry.guard}`;
  });
  const source = [
    `---- MODULE ${proofModule} ----`,
    actionProofs === undefined
      ? `EXTENDS ${definitionsModule}, TLAPS`
      : `EXTENDS ${definitionsModule}, JsHeapSeq, FiniteSetTheorems, NaturalsInduction, TLAPS`,
    PROOF_HELPERS,
    ...(actionProofs === undefined
      ? []
      : [
          SMT_METHOD,
          HEAP_PREDICATES,
          HEAP_LEMMAS,
          EMPTY_FUNCTION_LEMMAS,
          SAME_HEAP_LEMMA,
          ...(slice.defined.has("ChangedRealmObjects") ? [REALM_LEMMA] : []),
          JS_INT_SORTED,
          ...actionProofs.definitions,
          ...actionProofs.facts,
        ]),
    `TypeOK == ${family === undefined ? joinConjuncts(typing) : getFamilyClaim(variable)}`,
    `Inv == ${joinConjuncts([...(typing.length === 0 ? [] : ["TypeOK"]), ...invariants])}`,
    ...guarded.map((entry) => entry.definition),
    `JsNext ==\n  ${proofNext.join("\n  ")}`,
    ...lemmas.map((lemma) => lemma.text),
    ...[...constants].map(
      (entry) =>
        `LEMMA ${getConstantName(entry[0])} == ${entry[0]} = JsInt(${entry[1]})\n  BY DEF ${entry[0]}, Num, JsInt`,
    ),
    ...(actionProofs === undefined
      ? []
      : [...actionProofs.lemmas, ...actionProofs.checks.values()]),
    "THEOREM JsInitial == Init => Inv",
    "  <1> SUFFICES ASSUME Init PROVE Inv OBVIOUS",
    ...(family === undefined
      ? [
          `  <1>0. ${variable} \\in {${initial.map((value) => printExpression(getNormalForm(value))).join(", ")}}`,
          `    BY JsInitialValue, Isa DEF Init, ${INITIAL_DEFINITIONS.join(", ")}`,
          ...initialFacts.steps,
          ...initialSteps,
          `  <1>${initialFacts.next + initialSteps.length}. QED BY ${getRange(initialFacts.next, initialSteps.length).join(", ")} DEF Inv`,
        ]
      : [
          `  <1>0. ${variable} = ${FAMILY}(${String(getFamilyInteger(family, family.base))})`,
          `    BY ${INITIAL_FAMILY} DEF Init`,
          ...getFamilySteps(1, "", ["<1>0"], [], undefined),
        ]),
    ...stepTheorems,
    "THEOREM JsInvariance == Init /\\ [][JsNext]_vars => []Inv",
    "  <1>1. Inv /\\ [JsNext]_vars => Inv'",
    "    <2> SUFFICES ASSUME Inv, [JsNext]_vars PROVE Inv' OBVIOUS",
    ...guarded.map((entry, index) => {
      const parameters = entry.action.parameters;
      const quantified = parameters.map(
        (parameter) => `${parameter.name} \\in ${parameter.domain}`,
      );
      const condition =
        parameters.length === 0
          ? `${entry.call} /\\ ${entry.guard}`
          : `\\E ${quantified.join(", ")} : ${entry.call} /\\ ${entry.guard}`;
      return `    <2>${index + 1}. CASE ${condition}\n      BY <2>${index + 1}, JsStep_${entry.action.name}`;
    }),
    `    <2>${guarded.length + 1}. CASE UNCHANGED vars\n      BY <2>${guarded.length + 1} DEF vars, Inv, TypeOK, ${[...invariants, "ApplyTo"].join(", ")}`,
    `    <2>${guarded.length + 2}. QED BY ${guarded.map((_entry, index) => `<2>${index + 1}`).join(", ")}${guarded.length === 0 ? "" : ", "}<2>${guarded.length + 1} DEF JsNext`,
    "  <1>2. QED BY <1>1, JsInitial, PTL",
    "====",
    "",
  ].join("\n");
  const lines = source.split("\n");
  const interpreted = [
    ...actions
      .filter(
        (action) => isInterpreted(action.name) && actionProofs?.proofs.has(action.name) !== true,
      )
      .map((action) => action.name),
    ...invariants.filter((name) => isInterpreted(name) && actionProofs?.checks.has(name) !== true),
  ].map((name): InterpretedStep => {
    const marker = invariants.includes(name) ? `${name}` : `THEOREM JsStep_${name} ==`;
    const line = lines.findIndex((text, index) =>
      invariants.includes(name)
        ? text.trimEnd().endsWith(`. ${marker}`) && lines[index + 1]?.trim() === OMITTED
        : text === marker,
    );
    return {
      location: `${line + 1}:1:${line + 1}:${lines[line]?.length ?? 1}`,
      text: lines[line]?.trim() ?? name,
      reason: `${name} runs only through JS.tla's interpreter, whose steps tla-ts doesn't prove yet`,
    };
  });
  return {
    name: proofModule,
    source,
    modules: new Map([
      [definitionsModule, definitions],
      ...(actionProofs === undefined ? [] : [["JsHeapSeq", HEAP_SEQUENCE_MODULE] as const]),
    ]),
    interpreted,
  };
};
