import { getChildren, type Expression, type OperatorDefinition } from "../../ast";
import { TlaTypeScriptError } from "../../errors";
import { mapChildren } from "../../instances";
import { parseModule } from "../../parser";
import { printDefinition } from "../../printer";
import { CODE_KINDS, type CodeNode, getCodeStore, walkStoredCode } from "./code-store";
import { type CodeDefinition, forEachBodyName, materializeDefinition, walkCode } from "./code-tree";

const printText = (definition: OperatorDefinition) => printDefinition(definition).join("\n");

const SUSPENDING = ["YieldThen", "YieldStarThen", "AwaitThen", "ReturnThen", "DisposeThen"];

const LOCATION = { line: 0, column: 0 };

const LOOP_BASE = "LoopBase";

const getLinkedLoopName = (base: string, local: string) =>
  base.startsWith(LOOP_BASE) ? `Loop${base.slice(LOOP_BASE.length)}x${local}` : undefined;

const getLoopName = (value: Expression) => {
  if (value.kind === "Number") return `Loop${value.text ?? value.value}`;
  return value.kind === "Apply" &&
    value.operator === "+" &&
    value.args[0].kind === "Identifier" &&
    value.args[1].kind === "Number"
    ? getLinkedLoopName(value.args[0].name, value.args[1].text ?? String(value.args[1].value))
    : undefined;
};

const getStoredLoopName = (value: CodeNode) => {
  const store = getCodeStore();
  if (store.kinds[value] === CODE_KINDS.Number) return `Loop${store.getName(value)}`;
  if (store.kinds[value] !== CODE_KINDS.Apply || store.getName(value) !== "+") return undefined;
  const base = store.getOperand(value, 0);
  const local = store.getOperand(value, 1);
  return store.kinds[base] === CODE_KINDS.Identifier && store.kinds[local] === CODE_KINDS.Number
    ? getLinkedLoopName(store.getName(base), store.getName(local))
    : undefined;
};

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

const getReferencedNames = (definition: CodeDefinition) => {
  const names = new Set<string>();
  if (definition.tree === undefined && definition.code === undefined) {
    forEachBodyName(definition, (name) => names.add(name));
    const text = definition.text ?? "";
    for (const match of text
      .slice(text.indexOf("=="))
      .matchAll(/\bid \|-> (?:LoopBase([\da-z]+) \+ )?(\d+), labels \|->/g)) {
      names.add(match[1] === undefined ? `Loop${match[2]}` : `Loop${match[1]}x${match[2]}`);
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
          const loop =
            store.getName(field) === "id" &&
            store.getName(store.getOperand(node, position + 1)) === "labels"
              ? getStoredLoopName(value)
              : undefined;
          if (loop !== undefined) names.add(loop);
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
          const loop =
            field.name === "id" && next?.name === "labels" ? getLoopName(field.value) : undefined;
          if (loop !== undefined) names.add(loop);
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

export const suspendDefinitions = (
  definitions: readonly CodeDefinition[],
  resumable: ReadonlySet<string>,
): CodeDefinition[] => {
  const readers = new Map<string, string[]>();
  for (const definition of definitions) {
    if (/^Code[\da-z]+$/.test(definition.name)) continue;
    for (const name of getReferencedNames(definition)) {
      const names = readers.get(name);
      if (names === undefined) readers.set(name, [definition.name]);
      else names.push(definition.name);
    }
  }
  const suspending = new Set(SUSPENDING);
  const pending = [...SUSPENDING];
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
    expression.fields.some(
      (field) => field.name === "id" && suspending.has(getLoopName(field.value) ?? ""),
    );
  const isSuspending = (expression: Expression): boolean =>
    (expression.kind === "Apply" &&
      (suspending.has(expression.operator) || expression.args.some(isSuspendingLoop))) ||
    (expression.kind === "Identifier" && suspending.has(expression.name)) ||
    (expression.kind === "Let" &&
      expression.definitions.some((definition) => isSuspending(definition.body))) ||
    getChildren(expression).some(isSuspending);
  const steps: { name: string; captures: string[] }[] = [];
  const resumptions: OperatorDefinition[] = [];
  const waitOn = (
    value: Expression,
    name: string,
    rest: Expression,
    scope: readonly string[],
  ): Expression => {
    const read = getNames(rest);
    const captures = scope.filter((local) => local !== name && read.has(local));
    const id = steps.length + 1;
    const step = `Resume${id}`;
    steps.push({ name: step, captures });
    resumptions.push({
      kind: "Operator",
      name: step,
      params: [...captures, name].map((param) => ({ name: param, arity: 0, location: LOCATION })),
      body: transform(rest, [...captures, name]),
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
              ...captures.map(identifier),
            ],
            location: LOCATION,
          },
        ]),
        alternative: apply(step, [...captures, name].map(identifier)),
        location: LOCATION,
      },
      location: LOCATION,
    };
  };
  const transform = (expression: Expression, scope: readonly string[]): Expression => {
    if (!isSuspending(expression) || !getChildren(expression).some(isSuspending)) {
      return expression;
    }
    if (expression.kind === "Let") {
      const index = expression.definitions.findIndex((definition) => isSuspending(definition.body));
      const before = expression.definitions.slice(0, Math.max(index, 0));
      const inner = [...scope, ...before.map((definition) => definition.name)];
      if (index === -1) {
        return {
          ...expression,
          body: transform(expression.body, [
            ...inner,
            ...expression.definitions.map((definition) => definition.name),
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
      text: printText({
        ...parsed,
        body: transform(
          parsed.body,
          parsed.params.map((param) => param.name),
        ),
      }),
    };
  });
  return [
    ...transformed,
    ...resumptions.map((resumption) => ({
      name: resumption.name,
      arity: resumption.params.length,
      text: printText(resumption),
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
  ];
};

const getDispatch = (count: number, getArm: (id: number) => string) => {
  const dispatch = (low: number, high: number): string => {
    if (low === high) return getArm(low);
    const middle = Math.floor((low + high) / 2);
    return `IF args[1] <= ${middle} THEN ${dispatch(low, middle)} ELSE ${dispatch(middle + 1, high)}`;
  };
  return dispatch(1, count);
};
