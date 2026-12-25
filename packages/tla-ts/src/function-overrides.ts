import type { Module } from "./ast";
import { defineOperator, getJavaClassName, isOutOfRange } from "./builtins";
import { TlaEvaluationError, TlaUnsupportedError } from "./errors";
import type { Builtin } from "./evaluate";
import {
  createEnumeratedSet,
  createRecord,
  createTuple,
  formatValue,
  getSequenceElements,
  isTlcEnumerable,
  rankString,
  toFiniteFunction,
  toFiniteSet,
  type Value,
} from "./values";

export interface FunctionOverride {
  module: string;
  operator: string;
}

const toJavaScript = (value: Value): unknown => {
  if (typeof value !== "object") return value;
  const elements = getSequenceElements(value);
  if (elements) return elements.map(toJavaScript);
  if (isTlcEnumerable(value)) return new Set(toFiniteSet(value).elements.map(toJavaScript));
  if (value.kind === "Function" || value.kind === "LazyFunction") {
    const functionValue = toFiniteFunction(value);
    const names = functionValue.domain.filter((name) => typeof name === "string");
    if (names.length === functionValue.domain.length) {
      return Object.fromEntries(
        names.map((name, index) => [name, toJavaScript(functionValue.range[index])]),
      );
    }
  }
  throw new TlaUnsupportedError(
    `tla-ts can't pass a ${getJavaClassName(value)} to JavaScript:\n${formatValue(value)}`,
  );
};

const isPlainObject = (value: object) => {
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

const fromJavaScript = (value: unknown, override: string): Value => {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") return rankString(value);
  if (typeof value === "number" && Number.isInteger(value) && !isOutOfRange(value)) {
    return value || 0;
  }
  if (Array.isArray(value))
    return createTuple(value.map((element) => fromJavaScript(element, override)));
  if (value instanceof Set)
    return createEnumeratedSet([...value].map((element) => fromJavaScript(element, override)));
  if (typeof value === "object" && value !== null && isPlainObject(value)) {
    return createRecord(
      Object.entries(value).map((field): [string, Value] => [
        rankString(field[0]),
        fromJavaScript(field[1], override),
      ]),
    );
  }
  throw new TlaUnsupportedError(
    `The JavaScript override ${override} returned ${String(value)}, which TLA+ has no value for`,
  );
};

export const createFunctionOverrides = (
  module: Module,
  functions: Readonly<Record<string, unknown>>,
): Builtin[] =>
  Object.entries(functions).map((exported) => {
    const name = exported[0];
    const implementation = exported[1];
    const definition = module.definitions.find((candidate) => candidate.name === name);
    if (definition?.kind !== "Operator") {
      throw new TlaUnsupportedError(
        `The JavaScript override of ${module.name} exports ${name}, but the module defines no operator ${name}`,
      );
    }
    const override = `${module.name}.${name}`;
    if (typeof implementation !== "function") {
      throw new TlaUnsupportedError(`The JavaScript override ${override} is not a function`);
    }
    return defineOperator(name, definition.params.length, (args) => {
      const inputs = args.map(toJavaScript);
      let output: unknown;
      try {
        output = implementation(...inputs);
      } catch (error) {
        throw new TlaEvaluationError(
          `The JavaScript override ${override} threw:\n${String(error)}`,
          error,
        );
      }
      return fromJavaScript(output, override);
    });
  });
