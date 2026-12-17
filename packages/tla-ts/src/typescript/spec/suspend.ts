import { getChildren, type Definition, type Expression, type OperatorDefinition } from "../../ast";
import { TlaTypeScriptError } from "../../errors";
import { FRAME_ARG_KINDS, type FrameArg } from "../../js-tla-frames";
import { mapChildren } from "../../instances";
import { parseModule } from "../../parser";
import { printDefinition } from "../../printer";
import { CODE_KINDS, getCodeStore, walkStoredCode } from "./code-store";
import { type CodeDefinition, forEachBodyName, materializeDefinition, walkCode } from "./code-tree";

const SUSPENDING = ["YieldThen", "YieldStarThen", "AwaitThen", "ReturnThen", "DisposeThen"];

const LOCATION = { line: 0, column: 0 };

const PARAMETER_KINDS = new Map<string, FrameArg>([
  ["ctx", "context"],
  ["env", "environment"],
  ["loop", "loop"],
  ["f", "value"],
  ["v", "value"],
  ["value", "value"],
  ["input", "value"],
  ["home", "value"],
  ["name", "value"],
  ["array", "value"],
  ["args", "values"],
  ["pos", "plain"],
  ["i", "plain"],
]);

interface Capture {
  name: string;
  kind: FrameArg;
}

const RESULT_KINDS = new Map<string, FrameArg>([
  ["StatementResult", "result"],
  ["IdentifierValue", "result"],
  ["MemberValue", "result"],
  ["ArrayCreate", "result"],
  ["OrdinaryObjectCreate", "result"],
  ["ToStr", "result"],
  ["ResolveBinding", "binding"],
  ["SpreadIntoArray", "index"],
  ["IteratorToList", "list"],
  ["CalleeThen", "callee"],
]);

const RESULT_CAPTURES = new Set(RESULT_KINDS.values());

const getResultKind = (value: Expression, scope: readonly Capture[]): FrameArg => {
  const record = value.kind === "FieldAccess" && value.field === "it" ? value.record : undefined;
  if (
    record?.kind === "Identifier" &&
    scope.some((local) => local.name === record.name && local.kind === "loop")
  ) {
    return "iterator";
  }
  return value.kind === "Apply"
    ? (RESULT_KINDS.get(value.operator.replace(/(?:[0-9a-z]{8}_)?\d+$/, "")) ?? "state")
    : "state";
};

const getBoundKind = (definition: Definition, scope: readonly Capture[]): FrameArg =>
  definition.kind === "Operator" && definition.params.length === 0
    ? getResultKind(definition.body, scope)
    : "state";

const STRICT_KINDS = new Set<Expression["kind"]>([
  "Apply",
  "If",
  "FunctionApplication",
  "FieldAccess",
  "Tuple",
  "Record",
  "SetEnumeration",
  "Except",
]);

const identifier = (name: string): Expression => ({ kind: "Identifier", name, location: LOCATION });

const apply = (operator: string, args: Expression[]): Expression => ({
  kind: "Apply",
  operator,
  args,
  location: LOCATION,
});

const getLoopId = (value: Expression) =>
  value.kind === "Number"
    ? String(value.text ?? value.value)
    : value.kind === "Identifier" && value.name.startsWith("LoopId")
      ? value.name
      : undefined;

const getLoopName = (id: string, loopNames: readonly string[]) =>
  id.startsWith("LoopId") ? `Loop${id.slice(6)}` : loopNames[Number(id) - 1];

const getReferencedNames = (definition: CodeDefinition, loopNames: readonly string[]) => {
  const names = new Set<string>();
  if (definition.tree === undefined && definition.code === undefined) {
    forEachBodyName(definition, (name) => names.add(name));
    const text = definition.text ?? "";
    for (const match of text
      .slice(text.indexOf("=="))
      .matchAll(/\bid \|-> (\d+|LoopId\w+), labels \|->/g)) {
      names.add(getLoopName(match[1], loopNames));
    }
    return names;
  }
  const code = definition.code;
  if (code !== undefined) {
    const store = getCodeStore();
    walkStoredCode(
      store,
      store.getOperand(code, store.counts[code] - 1),
      (node) => {
        if (store.kinds[node] !== CODE_KINDS.Record) return node;
        const count = store.counts[node];
        for (let position = 0; position < count - 1; position++) {
          const field = store.getOperand(node, position);
          const value = store.getOperand(field, 0);
          if (
            store.getName(field) === "id" &&
            (store.kinds[value] === CODE_KINDS.Number ||
              store.kinds[value] === CODE_KINDS.Identifier) &&
            store.getName(store.getOperand(node, position + 1)) === "labels"
          ) {
            names.add(getLoopName(store.getName(value), loopNames));
          }
        }
        return node;
      },
      (name) => names.add(name),
    );
    return names;
  }
  const tree = definition.tree;
  if (tree === undefined) return names;
  walkCode(
    tree.body,
    (expression) => {
      if (expression.kind === "Record") {
        for (const [position, field] of expression.fields.entries()) {
          const next = expression.fields[position + 1];
          if (field.name === "id" && next?.name === "labels") {
            const id = getLoopId(field.value);
            if (id !== undefined) names.add(getLoopName(id, loopNames));
          }
        }
      }
      return expression;
    },
    (name) => names.add(name),
  );
  return names;
};

const getNames = (expression: Expression, names = new Set<string>()): Set<string> => {
  if (expression.kind === "Identifier") names.add(expression.name);
  if (expression.kind === "Apply") names.add(expression.operator);
  if (expression.kind === "Let") {
    for (const definition of expression.definitions) getNames(definition.body, names);
  }
  for (const child of getChildren(expression)) getNames(child, names);
  return names;
};

const isReadAsResult = (expression: Expression, name: string): boolean =>
  (expression.kind === "Apply" &&
    (expression.operator === "Val" || expression.operator === "IsAbrupt") &&
    expression.args.length === 1 &&
    expression.args[0].kind === "Identifier" &&
    expression.args[0].name === name) ||
  ((expression.kind !== "Identifier" || expression.name !== name) &&
    (expression.kind !== "Apply" || expression.operator !== name) &&
    (expression.kind !== "Let" ||
      expression.definitions.every((definition) => isReadAsResult(definition.body, name))) &&
    getChildren(expression).every((child) => isReadAsResult(child, name)));

const renameCalls = (expression: Expression, calls: ReadonlyMap<string, string>): Expression => {
  const mapped = mapChildren(expression, (child) => renameCalls(child, calls));
  if (mapped.kind !== "Apply") return mapped;
  const operator = calls.get(mapped.operator);
  return operator === undefined ? mapped : { ...mapped, operator };
};

export const suspendDefinitions = (
  definitions: readonly CodeDefinition[],
  resumable: ReadonlySet<string>,
  loopNames: readonly string[],
  suspendingCalls: ReadonlyMap<string, string>,
) => {
  const readers = new Map<string, string[]>();
  for (const definition of definitions) {
    if (/^Code(?:[0-9a-z]{8}_)?\d+$/.test(definition.name)) continue;
    for (const name of getReferencedNames(definition, loopNames)) {
      const names = readers.get(name);
      if (names === undefined) readers.set(name, [definition.name]);
      else names.push(definition.name);
    }
  }
  const suspending = new Set([
    ...SUSPENDING,
    ...suspendingCalls.keys(),
    ...suspendingCalls.values(),
  ]);
  const pending = [...SUSPENDING, ...suspendingCalls.keys()];
  while (pending.length > 0) {
    for (const name of readers.get(pending.pop() ?? "") ?? []) {
      if (suspending.has(name)) continue;
      suspending.add(name);
      pending.push(name);
    }
  }
  const isSuspendingLoop = (expression: Expression) =>
    expression.kind === "Record" &&
    expression.fields.some((field) => field.name === "labels") &&
    expression.fields.some((field) => {
      const id = field.name === "id" ? getLoopId(field.value) : undefined;
      return id !== undefined && suspending.has(getLoopName(id, loopNames));
    });
  const isSuspending = (expression: Expression): boolean =>
    (expression.kind === "Apply" &&
      (suspending.has(expression.operator) || expression.args.some(isSuspendingLoop))) ||
    (expression.kind === "Identifier" && suspending.has(expression.name)) ||
    (expression.kind === "Let" &&
      expression.definitions.some((definition) => isSuspending(definition.body))) ||
    getChildren(expression).some(isSuspending);
  const steps: { name: string; captures: Capture[] }[] = [];
  const resumptions: OperatorDefinition[] = [];
  const waitOn = (
    value: Expression,
    name: string,
    rest: Expression,
    scope: readonly Capture[],
  ): Expression => {
    const read = getNames(rest);
    const captures = scope
      .filter((local) => local.name !== name && read.has(local.name))
      .map((local) =>
        RESULT_CAPTURES.has(local.kind) && !isReadAsResult(rest, local.name)
          ? ({ name: local.name, kind: "state" } satisfies Capture)
          : local,
      );
    const id = steps.length + 1;
    const step = `Resume${id}`;
    steps.push({ name: step, captures });
    resumptions.push({
      kind: "Operator",
      name: step,
      params: [...captures.map((capture) => capture.name), name].map((param) => ({
        name: param,
        arity: 0,
        location: LOCATION,
      })),
      body: transform(rest, [...captures, { name, kind: getResultKind(value, scope) }]),
      isLocal: false,
      isRecursive: false,
      location: LOCATION,
    });
    return {
      kind: "Let",
      definitions: [
        {
          kind: "Operator",
          name,
          params: [],
          body: transform(value, scope),
          isLocal: false,
          isRecursive: false,
          location: LOCATION,
        },
      ],
      body: {
        kind: "If",
        condition: apply("IsSuspended", [identifier(name)]),
        consequent: apply("Pass", [
          identifier(name),
          { kind: "String", value: "Code", location: LOCATION },
          {
            kind: "Tuple",
            elements: [
              { kind: "Number", value: id, location: LOCATION },
              ...captures.map((capture) => identifier(capture.name)),
            ],
            location: LOCATION,
          },
        ]),
        alternative: apply(
          step,
          [...captures.map((capture) => capture.name), name].map(identifier),
        ),
        location: LOCATION,
      },
      location: LOCATION,
    };
  };
  const transform = (expression: Expression, scope: readonly Capture[]): Expression => {
    if (!isSuspending(expression) || !getChildren(expression).some(isSuspending)) {
      return expression;
    }
    if (expression.kind === "Let") {
      const index = expression.definitions.findIndex((definition) => isSuspending(definition.body));
      const before = expression.definitions.slice(0, Math.max(index, 0));
      const inner = [
        ...scope,
        ...before.map((definition) => ({
          name: definition.name,
          kind: getBoundKind(definition, scope),
        })),
      ];
      if (index === -1) {
        return {
          ...expression,
          body: transform(expression.body, [
            ...inner,
            ...expression.definitions.map((definition) => ({
              name: definition.name,
              kind: getBoundKind(definition, scope),
            })),
          ]),
        };
      }
      const definition = expression.definitions[index];
      if (definition.kind !== "Operator" || definition.params.length > 0) {
        throw new TlaTypeScriptError("tla-ts can't suspend inside a LET operator");
      }
      const after = expression.definitions.slice(index + 1);
      const rest = after.length === 0 ? expression.body : { ...expression, definitions: after };
      const waited = waitOn(definition.body, definition.name, rest, inner);
      return before.length === 0 ? waited : { ...expression, definitions: before, body: waited };
    }
    if (expression.kind === "If" && !isSuspending(expression.condition)) {
      return {
        ...expression,
        consequent: transform(expression.consequent, scope),
        alternative: transform(expression.alternative, scope),
      };
    }
    if (
      expression.kind === "Case" &&
      expression.arms.every((arm) => !isSuspending(arm.condition))
    ) {
      return {
        ...expression,
        arms: expression.arms.map((arm) => ({ ...arm, body: transform(arm.body, scope) })),
        other: expression.other && transform(expression.other, scope),
      };
    }
    if (
      expression.kind === "Apply" &&
      resumable.has(expression.operator) &&
      expression.args.slice(0, -1).every((argument) => !isSuspending(argument))
    ) {
      const last = expression.args.length - 1;
      return {
        ...expression,
        args: expression.args.map((argument, index) =>
          index === last ? transform(argument, scope) : argument,
        ),
      };
    }
    if (!STRICT_KINDS.has(expression.kind)) {
      throw new TlaTypeScriptError(`tla-ts can't suspend inside a ${expression.kind} expression`);
    }
    let waited: Expression | undefined;
    const name = `susp${steps.length + 1}`;
    const rest = mapChildren(expression, (child, bound) => {
      if (waited !== undefined || !isSuspending(child)) return child;
      if (bound.length > 0) {
        throw new TlaTypeScriptError("tla-ts can't suspend inside a bound variable's scope");
      }
      waited = child;
      return identifier(name);
    });
    if (waited === undefined) {
      throw new TlaTypeScriptError(`tla-ts can't suspend inside a ${expression.kind} expression`);
    }
    return waitOn(waited, name, rest, scope);
  };
  const transformed = definitions.map((definition) => {
    if (!suspending.has(definition.name)) return definition;
    const parsed =
      definition.tree ??
      (definition.code === undefined
        ? parseModule(`---- MODULE Suspended ----\n${definition.text ?? ""}\n====`).definitions[0]
        : materializeDefinition(getCodeStore(), definition.code));
    if (parsed.kind !== "Operator") return definition;
    return {
      name: definition.name,
      arity: definition.arity,
      text: printDefinition({
        ...parsed,
        body: transform(
          suspendingCalls.size === 0 ? parsed.body : renameCalls(parsed.body, suspendingCalls),
          parsed.params.map((param) => ({
            name: param.name,
            kind: PARAMETER_KINDS.get(param.name) ?? "state",
          })),
        ),
      }),
    };
  });
  return {
    definitions: [
      ...transformed,
      ...resumptions.map((resumption) => ({
        name: resumption.name,
        arity: resumption.params.length,
        text: printDefinition(resumption),
      })),
      {
        name: "ResumeCode",
        arity: 2,
        text: [
          "ResumeCode(args, r) ==",
          steps.length === 0
            ? `  Assert(FALSE, "tla-ts can't resume a program without a step")`
            : `  ${getDispatch(steps.length, (id) => `${steps[id - 1].name}(${[...steps[id - 1].captures.map((_value, index) => `args[${index + 2}]`), "r"].join(", ")})`)}`,
        ].join("\n"),
      },
    ],
    codeArgs:
      steps.length === 0
        ? undefined
        : `ProgramCodeArgs == <<${steps.map((step) => `<<${step.captures.map((capture) => FRAME_ARG_KINDS.indexOf(capture.kind)).join(", ")}>>`).join(", ")}>>`,
  };
};

const getDispatch = (count: number, getArm: (id: number) => string) => {
  const dispatch = (low: number, high: number): string => {
    if (low === high) return getArm(low);
    const middle = Math.floor((low + high) / 2);
    return `IF args[1] <= ${middle} THEN ${dispatch(low, middle)} ELSE ${dispatch(middle + 1, high)}`;
  };
  return dispatch(1, count);
};
