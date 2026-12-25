import ts from "@typescript/typescript6";
import type { Loops } from "./loops";
import type { Machine } from "./machine";
import type { Operators } from "./operators";
import type { Operator } from "./terms";
import type { Item, Value } from "./values";

type Call = (callee: Value, given: readonly Value[], node: ts.Node) => Value;

const MATH_FUNCTIONS = new Map<string, Operator>([
  ["abs", "absolute"],
  ["ceil", "ceiling"],
  ["floor", "floor"],
  ["pow", "power"],
  ["round", "round"],
  ["sqrt", "root"],
  ["trunc", "truncate"],
]);

const OPERATOR_ARITY = new Map<Operator, number>([["power", 2]]);

const TEXT_TESTS = new Map<string, Operator>([
  ["endsWith", "endsWith"],
  ["includes", "includes"],
  ["startsWith", "startsWith"],
]);

const TEXT_CHANGES = new Map<string, Operator>([
  ["toLowerCase", "lowerCase"],
  ["toUpperCase", "upperCase"],
  ["trim", "trim"],
]);

const CALLBACK_METHODS = new Set(["every", "filter", "find", "forEach", "map", "reduce", "some"]);

export const ERROR_NAMES = new Set([
  "Error",
  "EvalError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "TypeError",
  "URIError",
]);

export const STATIC_OWNERS = new Set(["Array", "Math", "Number"]);

export const BUILTIN_FUNCTIONS = new Set(["Boolean", "Number", "String"]);

export const createBuiltins = (
  machine: Machine,
  operators: Operators,
  loops: Loops,
  call: Call,
) => {
  const terms = machine.terms;
  const dropped = new Set<ts.Node>();

  const getUnsupported = (node: ts.Node) => `it doesn't model ${node.getText()}`;

  const callBack = (callback: Value, given: readonly Value[], node: ts.Node): Value =>
    machine.split(callback, (item) =>
      item.kind === "function" &&
      (item.node.parameters.length > given.length ||
        item.node.parameters.some((parameter) => parameter.dotDotDotToken !== undefined))
        ? machine.stop(item.node, "it doesn't model the index that an array method passes yet")
        : call(machine.toValue(item), given, node),
    );

  const push = (id: number, value: Value) => {
    const object = machine.getObject(id);
    if (object.kind !== "array") return;
    machine.setObject(id, {
      ...object,
      parts: [...object.parts, { kind: "element", guard: terms.TRUE, value }],
    });
  };

  const collect = (add: (push: (value: Value) => void) => void): Value => {
    const made = machine.addMade({ kind: "array", parts: [] });
    if (made.kind === "reference") add((value) => push(made.id, value));
    return machine.toValue(made);
  };

  const search = (
    id: number,
    node: ts.Node,
    visit: (element: Value) => void,
    otherwise: Value,
  ): Value =>
    machine.join("return", undefined, () => {
      loops.iterate(id, {}, visit, node);
      return otherwise;
    });

  const leaveIf = (test: Value, value: Value) => {
    machine.exit("return", value, undefined, operators.getTruth(test));
  };

  const getLength = (id: number, node: ts.Node): Value => {
    const count = machine.createCell(operators.number(0));
    loops.iterate(
      id,
      {},
      () =>
        machine.writeCell(
          count,
          operators.applyNumbers("add", [machine.readCell(count), operators.number(1)], node),
        ),
      node,
    );
    return machine.readCell(count);
  };

  const isSameValueZero = (left: Value, right: Value, node: ts.Node) =>
    machine.split(left, (leftItem) =>
      machine.split(right, (rightItem) =>
        leftItem.kind === "number" && rightItem.kind === "number"
          ? operators.boolean(
              terms.or(
                terms.apply("isSameNumber", leftItem.term, rightItem.term),
                terms.and(
                  terms.apply("isNaN", leftItem.term),
                  terms.apply("isNaN", rightItem.term),
                ),
              ),
            )
          : operators.isIdentical(machine.toValue(leftItem), machine.toValue(rightItem), node),
      ),
    );

  const reduce = (id: number, callback: Value, initial: Value, node: ts.Node) => {
    const total = machine.createCell(initial);
    loops.iterate(
      id,
      {},
      (element) =>
        machine.writeCell(total, callBack(callback, [machine.readCell(total), element], node)),
      node,
    );
    return machine.readCell(total);
  };

  const callArrayMethod = (
    id: number,
    name: string,
    given: readonly Value[],
    node: ts.Node,
  ): Value => {
    const first = given[0];
    if (name === "push") {
      const refusal = given
        .map((value) => machine.getChangeRefusal(id, value))
        .find((reason) => reason !== undefined);
      if (refusal !== undefined) return machine.stop(node, refusal);
      if (!ts.isExpressionStatement(node.parent) && !dropped.has(node)) {
        return machine.stop(node, "it doesn't model the length that push returns");
      }
      for (const value of given) push(id, value);
      return machine.UNDEFINED;
    }
    if (name === "slice" && given.length === 0) {
      return collect((add) => loops.iterate(id, {}, add, node));
    }
    if (given.length === 0) return machine.stop(node, getUnsupported(node));
    if (CALLBACK_METHODS.has(name)) {
      machine.split(first, (item) =>
        item.kind === "function" || item.kind === "builtin"
          ? machine.UNDEFINED
          : machine.stop(node, getUnsupported(node)),
      );
    }
    if (name === "includes" && given.length === 1) {
      return search(
        id,
        node,
        (element) => leaveIf(isSameValueZero(element, first, node), operators.boolean(terms.TRUE)),
        operators.boolean(terms.FALSE),
      );
    }
    if (name === "reduce" && given.length === 2) return reduce(id, first, given[1], node);
    if (given.length !== 1) return machine.stop(node, getUnsupported(node));
    if (name === "concat") {
      return collect((add) => {
        loops.iterate(id, {}, add, node);
        machine.split(first, (item) => {
          if (item.kind !== "reference" || machine.getObject(item.id).kind !== "array") {
            return machine.stop(node, getUnsupported(node));
          }
          loops.iterate(item.id, {}, add, node);
          return machine.UNDEFINED;
        });
      });
    }
    if (name === "forEach") {
      const bodies = first.flatMap((entry) =>
        entry.item.kind === "function" && entry.item.node.body !== undefined
          ? [entry.item.node.body]
          : [],
      );
      for (const body of bodies) dropped.add(body);
      loops.iterate(id, {}, (element) => callBack(first, [element], node), node);
      for (const body of bodies) dropped.delete(body);
      return machine.UNDEFINED;
    }
    if (name === "map") {
      return collect((add) =>
        loops.iterate(id, {}, (element) => add(callBack(first, [element], node)), node),
      );
    }
    if (name === "filter") {
      return collect((add) =>
        loops.iterate(
          id,
          {},
          (element) =>
            machine.when(operators.getTruth(callBack(first, [element], node)), () => add(element)),
          node,
        ),
      );
    }
    if (name === "some") {
      return search(
        id,
        node,
        (element) => leaveIf(callBack(first, [element], node), operators.boolean(terms.TRUE)),
        operators.boolean(terms.FALSE),
      );
    }
    if (name === "every") {
      return search(
        id,
        node,
        (element) => {
          const isKept = operators.getTruth(callBack(first, [element], node));
          leaveIf(operators.boolean(terms.not(isKept)), operators.boolean(terms.FALSE));
        },
        operators.boolean(terms.TRUE),
      );
    }
    if (name === "find") {
      return search(
        id,
        node,
        (element) => leaveIf(callBack(first, [element], node), element),
        machine.UNDEFINED,
      );
    }
    return machine.stop(node, getUnsupported(node));
  };

  const callTextMethod = (
    text: Item,
    name: string,
    given: readonly Value[],
    node: ts.Node,
  ): Value => {
    const test = TEXT_TESTS.get(name);
    if (test !== undefined && given.length === 1 && text.kind === "string") {
      return machine.split(given[0], (part) =>
        part.kind === "string"
          ? operators.boolean(terms.apply(test, text.term, part.term))
          : machine.stop(node, getUnsupported(node)),
      );
    }
    const change = TEXT_CHANGES.get(name);
    return change !== undefined && given.length === 0 && text.kind === "string"
      ? operators.primitive("string", terms.apply(change, text.term))
      : machine.stop(node, getUnsupported(node));
  };

  const callMethod = (receiver: Value, name: string, given: readonly Value[], node: ts.Node) =>
    machine.split(receiver, (item) =>
      item.kind === "string"
        ? callTextMethod(item, name, given, node)
        : item.kind === "reference" && machine.getObject(item.id).kind === "array"
          ? callArrayMethod(item.id, name, given, node)
          : machine.stop(node, getUnsupported(node)),
    );

  const callMath = (name: string, given: readonly Value[], node: ts.Node): Value => {
    if (name === "max" || name === "min") {
      if (given.length === 0) return operators.number(name === "max" ? -Infinity : Infinity);
      return given
        .slice(1)
        .reduce(
          (best, value) =>
            operators.applyNumbers(name === "max" ? "larger" : "smaller", [best, value], node),
          operators.toNumber(given[0], node),
        );
    }
    const operator = MATH_FUNCTIONS.get(name);
    return operator === undefined || given.length !== (OPERATOR_ARITY.get(operator) ?? 1)
      ? machine.stop(node, getUnsupported(node))
      : operators.applyNumbers(operator, given, node);
  };

  const callStatic = (owner: string, name: string, given: readonly Value[], node: ts.Node) => {
    if (owner === "Math") return callMath(name, given, node);
    const first = given[0];
    if (given.length === 1 && owner === "Array" && name === "isArray") {
      return machine.split(first, (item) => {
        if (item.kind !== "reference") return operators.boolean(terms.FALSE);
        const object = machine.getObject(item.id);
        if (object.origin !== undefined) machine.assumptions.add("object");
        return operators.boolean(object.kind === "array" ? terms.TRUE : terms.FALSE);
      });
    }
    if (given.length === 1 && owner === "Number" && name === "isNaN") {
      return machine.split(first, (item) =>
        operators.boolean(item.kind === "number" ? terms.apply("isNaN", item.term) : terms.FALSE),
      );
    }
    return machine.stop(node, getUnsupported(node));
  };

  const callFunction = (name: string, given: readonly Value[], node: ts.Node): Value => {
    const value = given.length === 0 ? undefined : given[0];
    if (name === "Boolean") {
      return operators.boolean(value === undefined ? terms.FALSE : operators.getTruth(value));
    }
    if (name === "String") {
      return value === undefined ? operators.string("") : operators.toText(value, node);
    }
    return value === undefined ? operators.number(0) : operators.toNumber(value, node);
  };

  const createError = (name: string, given: readonly Value[], node: ts.Node): Value => {
    if (given.length > 1) return machine.stop(node, getUnsupported(node));
    const message = machine.split(given[0] ?? machine.UNDEFINED, (item) =>
      item.kind === "undefined"
        ? operators.string("")
        : operators.toText(machine.toValue(item), node),
    );
    return machine.toValue(machine.addMade({ kind: "error", name, message }));
  };

  const spread = (
    elements: readonly { getValue: () => Value; isSpread: boolean }[],
    node: ts.Node,
  ) =>
    collect((add) => {
      for (const element of elements) {
        const value = element.getValue();
        if (!element.isSpread) {
          add(value);
          continue;
        }
        machine.split(value, (item) => {
          if (item.kind !== "reference" || machine.getObject(item.id).kind !== "array") {
            return machine.stop(node, getUnsupported(node));
          }
          loops.iterate(item.id, {}, add, node);
          return machine.UNDEFINED;
        });
      }
    });

  return { callMethod, callStatic, callFunction, createError, getLength, spread };
};

export type Builtins = ReturnType<typeof createBuiltins>;
