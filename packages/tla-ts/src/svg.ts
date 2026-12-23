import { defineOperator, getJavaClassName, getValue, overrideWithJava } from "./builtins";
import { TlaEvaluationError } from "./errors";
import type { Builtin } from "./evaluate";
import { createValueCastError } from "./json";
import { createTlcRecord } from "./tlc/tlcext-operators";
import {
  applyFunction,
  formatValue,
  getPrintedPairs,
  getWrittenPairs,
  isFunctionValue,
  rankString,
  toFiniteFunction,
  toTlcRecord,
  type Value,
} from "./values";

const VALUE = "tlc2.value.impl.Value";
const INT_VALUE = "tlc2.value.impl.IntValue";
const RECORD_VALUE = "tlc2.value.impl.RecordValue";

const getText = (record: Value, field: string) => {
  const value = applyFunction(record, field);
  if (typeof value !== "string") throw createValueCastError(value, "StringValue");
  return value;
};

const formatAttributes = (value: Value) => {
  const attributes =
    getJavaClassName(value) === "RecordValue" ? toFiniteFunction(value) : toTlcRecord(value);
  if (!attributes) {
    throw new TlaEvaluationError(
      `Was unable to convert element to a record: ${formatValue(value)}`,
    );
  }
  return getPrintedPairs(attributes)
    .map((pair) => {
      if (typeof pair[1] !== "string") throw createValueCastError(pair[1], "StringValue");
      return ` ${String(pair[0]).replaceAll("_", "-")}='${pair[1]}'`;
    })
    .join("");
};

const formatElement = (element: Value): string => {
  if (getJavaClassName(element) !== "RecordValue") {
    throw new TlaEvaluationError(
      `An SVG element must be a record. Value given is of type: tlc2.value.impl.${getJavaClassName(element)}`,
    );
  }
  const name = getText(element, "name");
  const attributes = formatAttributes(applyFunction(element, "attrs"));
  const children = applyFunction(element, "children");
  if (!isFunctionValue(children)) {
    throw new TlaEvaluationError(
      `Was unable to convert element to a tuple or (function) record: ${formatValue(children)}`,
    );
  }
  const childText = getWrittenPairs(toFiniteFunction(children))
    .map((pair) => formatElement(pair[1]))
    .join("");
  const innerText = getText(element, "innerText")
    .replaceAll("<<", "&lt;&lt;")
    .replaceAll(">>", "&gt;&gt;");
  return `<${name}${attributes}>${innerText}${childText}</${name}>`;
};

const toCoordinate = (value: number) =>
  Number.isNaN(value) ? 0 : Math.trunc(Math.min(Math.max(value, -(2 ** 31)), 2 ** 31 - 1)) || 0;

const createPoint = (left: number, top: number) =>
  createTlcRecord([
    [rankString("x"), toCoordinate(left)],
    [rankString("y"), toCoordinate(top)],
  ]);

const createArgumentCastError = (value: Value, javaClass: string) =>
  new TlaEvaluationError(`Cannot cast tlc2.value.impl.${getJavaClassName(value)} to ${javaClass}`);

const getInteger = (value: Value) => {
  if (typeof value !== "number") throw createArgumentCastError(value, INT_VALUE);
  return value;
};

const getPoint = (value: Value) => {
  if (getJavaClassName(value) !== "RecordValue") {
    throw createArgumentCastError(value, RECORD_VALUE);
  }
  return value;
};

const getCoordinate = (point: Value, field: string) => {
  // Deviation from TLC: the Java method crashes with a NullPointerException when a point has no x or y field.
  const value = applyFunction(point, field);
  if (typeof value !== "number") throw createValueCastError(value, "IntValue");
  return value;
};

export const SVG_OPERATORS: Builtin[] = [
  overrideWithJava(
    defineOperator("SVGElemToString", 1, (args) =>
      rankString(formatElement(getValue(args, 0, "SVGElemToString"))),
    ),
    `public static ${VALUE} tlc2.overrides.SVG.SVGElemToString(${VALUE}) throws java.lang.Exception`,
  ),
  overrideWithJava(
    defineOperator("NodeOfRingNetwork", 5, (args) => {
      const getArgument = (index: number) => getInteger(getValue(args, index, "NodeOfRingNetwork"));
      const count = getArgument(4);
      const angle = ((2 * Math.PI) / count) * getArgument(3);
      const radius = getArgument(2);
      const centerY = getArgument(1);
      return createPoint(
        getArgument(0) + radius * Math.cos(angle),
        centerY + radius * Math.sin(angle),
      );
    }),
    `public static ${VALUE} tlc2.overrides.SVG.ringNetwork(${INT_VALUE},${INT_VALUE},${INT_VALUE},${INT_VALUE},${INT_VALUE}) throws java.lang.Exception`,
  ),
  overrideWithJava(
    defineOperator("PointOnLine", 3, (args) => {
      const segment = getInteger(getValue(args, 2, "PointOnLine"));
      const end = getPoint(getValue(args, 1, "PointOnLine"));
      const start = getPoint(getValue(args, 0, "PointOnLine"));
      const startX = getCoordinate(start, "x");
      const startY = getCoordinate(start, "y");
      const endX = getCoordinate(end, "x");
      const endY = getCoordinate(end, "y");
      // Deviation from TLC: the Java method divides by 0 to 2147483647 and overflows on distant points, where the definition fails and doesn't overflow.
      if (segment === 0) throw new TlaEvaluationError("The second argument of \\div is 0.");
      return createPoint(startX + (endX - startX) / segment, startY + (endY - startY) / segment);
    }),
    `public static ${VALUE} tlc2.overrides.SVG.pointOnLine(${RECORD_VALUE},${RECORD_VALUE},${INT_VALUE}) throws java.lang.Exception`,
  ),
];
