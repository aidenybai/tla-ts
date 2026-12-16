import type {
  Bound,
  ExceptPathStep,
  Expression,
  ModuleUnit,
  OperatorDefinition,
  SourceLocation,
  SourceRange,
} from "../../ast";
import { TlaUnsupportedError } from "../../errors";
import { tokenize, type Token } from "../../lexer";
import { INFIX_OPERATORS, parenthesizedRanges, parse } from "../../parser";
import { formatString } from "../../printer";
import { TokenLocation, TokenRange } from "../../source-location";
import { createLazyShell, type LazyBodies } from "../../lazy-body";
import { getParsedTexts } from "../../tlc/order";
import {
  CODE_KINDS,
  type CodeNode,
  type CodeStore,
  getBlankIndent,
  getCodeStore,
  getIndent,
  getInnerIndent,
  getPlacementId,
  isParenthesizedId,
  PLACEMENT_COUNT,
  Shapes,
} from "./code-store";

class Placement implements SourceLocation {
  readonly line = 0;
  readonly column = 0;
  readonly id: number;
  readonly indent: number;
  readonly isParenthesized: boolean;
  readonly innerIndent: number;
  readonly blankIndent: number;

  constructor(
    id: number,
    indent: number,
    isParenthesized: boolean,
    innerIndent: number,
    blankIndent: number,
  ) {
    this.id = id;
    this.indent = indent;
    this.isParenthesized = isParenthesized;
    this.innerIndent = innerIndent;
    this.blankIndent = blankIndent;
  }
}

const NO_GAP = -2;
const SPACE = -1;

const PLACEMENTS = Array.from(
  { length: PLACEMENT_COUNT },
  (_value, id) =>
    new Placement(id, getIndent(id), isParenthesizedId(id), getInnerIndent(id), getBlankIndent(id)),
);

const INLINE = PLACEMENTS[getPlacementId(SPACE, false, SPACE, -1)];

const getPlacement = (location: SourceLocation) =>
  location instanceof Placement ? location : INLINE;

const ref = (text: string): Expression => ({
  kind: "Identifier",
  name: text,
  location: INLINE,
});

const dot = (record: Operand, field: string): Expression => ({
  kind: "FieldAccess",
  record: toExpression(record),
  field,
  location: INLINE,
});

type Operand = Expression | string;

const toExpression = (operand: Operand): Expression => {
  if (typeof operand !== "string") return operand;
  const fields = operand.split(".");
  return fields.slice(1).reduce<Expression>((record, field) => dot(record, field), ref(fields[0]));
};

const string = (value: string): Expression => ({
  kind: "String",
  value,
  location: INLINE,
});

const PREFIX_WORDS = new Set(["DOMAIN", "SUBSET", "UNION", "ENABLED", "UNCHANGED"]);

const apply = (operator: string, args: readonly Operand[]): Expression => {
  const operands = args.map(toExpression);
  if (operands.length === 2 && INFIX_OPERATORS.has(operator)) {
    return { kind: "Apply", operator, spelling: undefined, args: operands, location: INLINE };
  }
  return operands.length === 1 &&
    (operator === "-." || operator === "~" || PREFIX_WORDS.has(operator))
    ? { kind: "Apply", operator, args: operands, location: INLINE }
    : { kind: "Apply", operator, args: operands, argumentsRange: undefined, location: INLINE };
};

const tuple = (elements: readonly Operand[]): Expression => ({
  kind: "Tuple",
  elements: elements.map(toExpression),
  location: INLINE,
});

const subscript = (value: Operand, args: readonly Operand[]): Expression => ({
  kind: "FunctionApplication",
  function: toExpression(value),
  args: args.map(toExpression),
  location: INLINE,
});

const ifThen = (condition: Operand, consequent: Operand, alternative: Operand): Expression => ({
  kind: "If",
  condition: toExpression(condition),
  consequent: toExpression(consequent),
  alternative: toExpression(alternative),
  location: INLINE,
});

const letIn = (definitions: OperatorDefinition[], body: Operand): Expression => ({
  kind: "Let",
  definitions,
  body: toExpression(body),
  location: INLINE,
});

const boundIn = (variable: string, values: Operand): Bound => ({
  pattern: { kind: "Name", name: variable, ranges: undefined },
  set: toExpression(values),
});

const functionOf = (bounds: Bound[], body: Operand): Expression => ({
  kind: "FunctionConstruction",
  bounds,
  body: toExpression(body),
  location: INLINE,
});

const setOf = (elements: readonly Operand[]): Expression => ({
  kind: "SetEnumeration",
  elements: elements.map(toExpression),
  location: INLINE,
});

const recordOf = (fields: readonly (readonly [string, Operand])[]): Expression => ({
  kind: "Record",
  fields: fields.map((field) => ({
    name: field[0],
    value: toExpression(field[1]),
    location: INLINE,
  })),
  location: INLINE,
});

const UNPLACED_RANGE: SourceRange = {
  module: "",
  start: { line: 0, column: 0 },
  end: { line: 0, column: 0 },
};

const pathTo = (step: string | readonly Operand[]): ExceptPathStep =>
  typeof step === "string"
    ? { kind: "Field", name: step }
    : { kind: "Index", args: step.map(toExpression), tupleRange: UNPLACED_RANGE };

const except = (
  value: Operand,
  updates: readonly (readonly [readonly ExceptPathStep[], Operand])[],
): Expression => ({
  kind: "Except",
  function: toExpression(value),
  updates: updates.map((update) => ({
    path: [...update[0]],
    value: toExpression(update[1]),
    range: UNPLACED_RANGE,
  })),
  location: INLINE,
});

const exceptAt = (): Expression => ({ kind: "ExceptAt", location: INLINE });

const caseOf = (
  arms: readonly (readonly [Operand, Operand, SourceRange?])[],
  other?: Operand,
): Expression => {
  const caseArms = arms.map((arm) => ({
    condition: toExpression(arm[0]),
    body: toExpression(arm[1]),
    range: arm[2],
  }));
  return other === undefined
    ? { kind: "Case", arms: caseArms, other: undefined, location: INLINE }
    : {
        kind: "Case",
        arms: caseArms,
        other: toExpression(other),
        otherRange: undefined,
        location: INLINE,
      };
};

const exists = (bounds: Bound[], body: Operand): Expression => ({
  kind: "Exists",
  bounds,
  body: toExpression(body),
  location: INLINE,
});

const defineOperator = (
  operatorName: string,
  params: readonly string[],
  body: Operand,
): OperatorDefinition => ({
  kind: "Operator",
  name: operatorName,
  params: params.map((param) => ({ name: param, arity: 0, location: INLINE })),
  head: undefined,
  body: toExpression(body),
  bodyRange: undefined,
  isLocal: false,
  isRecursive: false,
  location: INLINE,
});

export const materializeCode = (store: CodeStore, node: CodeNode): Expression => {
  const get = (position: number) => materializeCode(store, store.getOperand(node, position));
  const count = store.counts[node];
  const getAll = (start: number, end: number) =>
    Array.from({ length: end - start }, (_value, position) => get(start + position));
  const getBounds = () =>
    Array.from({ length: count - 1 }, (_value, position) => {
      const bound = store.getOperand(node, position);
      return boundIn(store.getName(bound), materializeCode(store, store.getOperand(bound, 0)));
    });
  const getTree = (): Expression => {
    switch (store.kinds[node]) {
      case CODE_KINDS.Number: {
        const text = store.getName(node);
        return { kind: "Number", value: Number(text), text, location: INLINE };
      }
      case CODE_KINDS.String:
        return string(store.getName(node));
      case CODE_KINDS.Identifier:
        return ref(store.getName(node));
      case CODE_KINDS.ExceptAt:
        return exceptAt();
      case CODE_KINDS.Apply:
        return apply(store.getName(node), getAll(0, count));
      case CODE_KINDS.If:
        return ifThen(get(0), get(1), get(2));
      case CODE_KINDS.Case: {
        const hasOther = store.names[node] === 1;
        const arms = (count - (hasOther ? 1 : 0)) / 2;
        return caseOf(
          Array.from({ length: arms }, (_value, arm) => [get(2 * arm), get(2 * arm + 1)] as const),
          hasOther ? get(count - 1) : undefined,
        );
      }
      case CODE_KINDS.Let:
        return letIn(
          Array.from({ length: count - 1 }, (_value, position) =>
            materializeDefinition(store, store.getOperand(node, position)),
          ),
          get(count - 1),
        );
      case CODE_KINDS.Tuple:
        return tuple(getAll(0, count));
      case CODE_KINDS.Units: {
        const text = store.getName(node);
        return tuple(
          Array.from({ length: text.length }, (_value, position): Expression => {
            const unit = String(text.charCodeAt(position));
            return { kind: "Number", value: Number(unit), text: unit, location: INLINE };
          }),
        );
      }
      case CODE_KINDS.SetEnumeration:
        return setOf(getAll(0, count));
      case CODE_KINDS.Record:
        return recordOf(
          Array.from({ length: count }, (_value, position) => {
            const field = store.getOperand(node, position);
            return [
              store.getName(field),
              materializeCode(store, store.getOperand(field, 0)),
            ] as const;
          }),
        );
      case CODE_KINDS.Except:
        return except(
          get(0),
          Array.from({ length: count - 1 }, (_value, position) => {
            const update = store.getOperand(node, position + 1);
            const steps = store.counts[update] - 1;
            return [
              Array.from({ length: steps }, (_step, index) => {
                const step = store.getOperand(update, index);
                return store.kinds[step] === CODE_KINDS.FieldStep
                  ? pathTo(store.getName(step))
                  : pathTo(
                      Array.from({ length: store.counts[step] }, (_argument, argument) =>
                        materializeCode(store, store.getOperand(step, argument)),
                      ),
                    );
              }),
              materializeCode(store, store.getOperand(update, steps)),
            ] as const;
          }),
        );
      case CODE_KINDS.FunctionApplication:
        return subscript(get(0), getAll(1, count));
      case CODE_KINDS.FieldAccess:
        return dot(get(0), store.getName(node));
      case CODE_KINDS.FunctionConstruction:
        return functionOf(getBounds(), get(count - 1));
      case CODE_KINDS.Exists:
        return exists(getBounds(), get(count - 1));
      default:
        throw new TlaUnsupportedError(`tla-ts can't build a node of kind ${store.kinds[node]}`);
    }
  };
  const tree = getTree();
  tree.location = PLACEMENTS[store.placements[node]];
  return tree;
};

export const materializeDefinition = (store: CodeStore, node: CodeNode): OperatorDefinition => {
  const count = store.counts[node];
  const definition = defineOperator(
    store.getName(node),
    Array.from({ length: count - 1 }, (_value, position) =>
      store.getName(store.getOperand(node, position)),
    ),
    materializeCode(store, store.getOperand(node, count - 1)),
  );
  definition.location = PLACEMENTS[store.placements[node]];
  return definition;
};

export interface CodeDefinition {
  name: string;
  arity: number;
  tree?: OperatorDefinition;
  code?: CodeNode;
  text?: string;
}

interface GrowingPositions {
  module: string;
  lines: Int32Array;
  columns: Int32Array;
  endColumns: Int32Array;
}

const grow = (items: Int32Array) => {
  const grown = new Int32Array(items.length * 2);
  grown.set(items);
  return grown;
};

class Layout {
  readonly positions: GrowingPositions;
  readonly texts: string[] = [];
  readonly isLocating: boolean;
  placements: Int32Array;
  readonly stringTokens: number[] = [];
  readonly stringValues: string[] = [];
  readonly recordFields: string[] = [];
  readonly blankLines: number[] = [];
  readonly blankIndents: number[] = [];
  line = 1;
  column = 1;
  length = 0;
  cursor = -1;

  constructor(module: string, isLocating: boolean, replayed?: GrowingPositions) {
    this.positions = replayed ?? {
      module,
      lines: new Int32Array(1024),
      columns: new Int32Array(1024),
      endColumns: new Int32Array(1024),
    };
    this.isLocating = isLocating;
    this.placements = new Int32Array(isLocating && replayed === undefined ? 1024 : 0);
  }

  replayFrom(token: number) {
    this.cursor = token;
    this.line = this.positions.lines[token - 1];
    this.column = this.positions.endColumns[token - 1] + 1;
  }

  write(text: string, gap: number) {
    if (this.cursor >= 0) {
      const replayed = this.cursor++;
      this.line = this.positions.lines[replayed];
      this.column = this.positions.endColumns[replayed] + 1;
      return replayed;
    }
    const index = this.texts.length;
    const positions = this.positions;
    if (index === positions.lines.length) {
      positions.lines = grow(positions.lines);
      positions.columns = grow(positions.columns);
      positions.endColumns = grow(positions.endColumns);
      if (this.isLocating) this.placements = grow(this.placements);
    }
    if (gap === SPACE) {
      this.column += 1;
      this.length += 1;
    } else if (gap >= 0) {
      this.line += 1;
      this.column = gap + 1;
      this.length += gap + 1;
    }
    positions.lines[index] = this.line;
    positions.columns[index] = this.column;
    positions.endColumns[index] = this.column + text.length - 1;
    this.texts.push(text);
    this.column += text.length;
    this.length += text.length;
    return index;
  }

  writeBlankLine(indent: number) {
    this.line += 1;
    this.length += indent + 1;
    this.blankLines.push(this.line);
    this.blankIndents.push(indent);
  }

  getCount() {
    return this.cursor >= 0 ? this.cursor : this.texts.length;
  }

  getRange(start: number, end: number) {
    return new TokenRange(this.positions.module, this.positions, start, end);
  }

  getLocation(token: number, start: number, end: number) {
    const positions = this.positions;
    const location = new TokenLocation(positions.lines[token], positions.columns[token], positions);
    location.setRange(start, end);
    return location;
  }

  locate(node: { location: SourceLocation }, token: number, start: number) {
    if (!this.isLocating) return;
    this.placements[token] = getPlacement(node.location).id;
    node.location = this.getLocation(token, start, this.getCount() - 1);
  }

  getLocatedPlacement(location: SourceLocation) {
    const positions = this.positions;
    let low = 0;
    let high = this.texts.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      const isBefore =
        positions.lines[middle] < location.line ||
        (positions.lines[middle] === location.line && positions.columns[middle] < location.column);
      if (isBefore) low = middle + 1;
      else high = middle;
    }
    return PLACEMENTS[this.placements[low]];
  }

  print(start: number, end: number, line: number) {
    const positions = this.positions;
    const parts: string[] = [];
    let blank = 0;
    while (blank < this.blankLines.length && this.blankLines[blank] <= line) blank += 1;
    let previousLine = line;
    let previousEnd = 0;
    for (let index = start; index < end; index++) {
      if (positions.lines[index] > previousLine) {
        while (blank < this.blankLines.length && this.blankLines[blank] < positions.lines[index]) {
          parts.push(`\n${" ".repeat(this.blankIndents[blank])}`);
          blank += 1;
        }
        parts.push(`\n${" ".repeat(positions.columns[index] - 1)}`);
      } else if (positions.columns[index] > previousEnd + 1) parts.push(" ");
      parts.push(this.texts[index]);
      previousLine = positions.lines[index];
      previousEnd = positions.endColumns[index];
    }
    return parts.join("");
  }
}

const copyLocated = (expression: Expression, layout: Layout): Expression => {
  const copy = (item: Expression) => copyLocated(item, layout);
  const copyBounds = (bounds: readonly Bound[]) =>
    bounds.map((item) => ({ pattern: { ...item.pattern }, set: copy(item.set) }));
  const getCopy = (): Expression => {
    switch (expression.kind) {
      case "Apply":
        return apply(expression.operator, expression.args.map(copy));
      case "Tuple":
        return tuple(expression.elements.map(copy));
      case "SetEnumeration":
        return setOf(expression.elements.map(copy));
      case "If":
        return ifThen(
          copy(expression.condition),
          copy(expression.consequent),
          copy(expression.alternative),
        );
      case "Case":
        return caseOf(
          expression.arms.map((arm) => [copy(arm.condition), copy(arm.body), arm.range] as const),
          expression.other === undefined ? undefined : copy(expression.other),
        );
      case "Let":
        return letIn(
          expression.definitions.map((definition) => {
            if (definition.kind !== "Operator")
              throw new TlaUnsupportedError(
                "tla-ts can't lay out a LET of a function's definition",
              );
            const definitionCopy = defineOperator(
              definition.name,
              definition.params.map((param) => param.name),
              copy(definition.body),
            );
            definitionCopy.location = layout.getLocatedPlacement(definition.location);
            return definitionCopy;
          }),
          copy(expression.body),
        );
      case "Record":
        return recordOf(expression.fields.map((field) => [field.name, copy(field.value)] as const));
      case "Except":
        return except(
          copy(expression.function),
          expression.updates.map(
            (update) =>
              [
                update.path.map((step) =>
                  step.kind === "Field" ? pathTo(step.name) : pathTo(step.args.map(copy)),
                ),
                copy(update.value),
              ] as const,
          ),
        );
      case "FunctionApplication":
        return subscript(copy(expression.function), expression.args.map(copy));
      case "FieldAccess":
        return dot(copy(expression.record), expression.field);
      case "FunctionConstruction":
        return functionOf(copyBounds(expression.bounds), copy(expression.body));
      case "Exists":
        return exists(copyBounds(expression.bounds), copy(expression.body));
      case "Number":
        return { kind: "Number", value: expression.value, text: expression.text, location: INLINE };
      case "String":
        return string(expression.value);
      case "Identifier":
        return ref(expression.name);
      case "ExceptAt":
        return exceptAt();
      default:
        throw new TlaUnsupportedError(
          `tla-ts can't lay out a ${expression.kind} expression of code`,
        );
    }
  };
  const copied = getCopy();
  copied.location = layout.getLocatedPlacement(expression.location);
  return copied;
};

const writeExpression = (input: Expression, gap: number, layout: Layout): Expression => {
  const expression =
    layout.isLocating && !(input.location instanceof Placement)
      ? copyLocated(input, layout)
      : input;
  const placement = getPlacement(expression.location);
  const first = placement.indent === SPACE ? gap : placement.indent;
  if (placement.blankIndent >= 0) layout.writeBlankLine(placement.blankIndent);
  if (placement.isParenthesized) {
    const open = layout.write("(", first);
    writeTokens(expression, NO_GAP, layout);
    const close = layout.write(")", NO_GAP);
    if (layout.isLocating) parenthesizedRanges.set(expression, layout.getRange(open, close));
    return expression;
  }
  writeTokens(expression, first, layout);
  return expression;
};

const writeList = (items: Expression[], layout: Layout) => {
  for (let position = 0; position < items.length; position++) {
    if (position > 0) layout.write(",", NO_GAP);
    items[position] = writeExpression(items[position], position === 0 ? NO_GAP : SPACE, layout);
  }
};

const writeBounds = (bounds: Bound[], layout: Layout, gap: number) => {
  for (let position = 0; position < bounds.length; position++) {
    const item = bounds[position];

    if (position > 0) layout.write(",", NO_GAP);
    const pattern = item.pattern;
    if (pattern.kind === "Name") {
      const name = layout.write(pattern.name, position === 0 ? gap : SPACE);
      if (layout.isLocating) pattern.ranges = [layout.getRange(name, name)];
    } else {
      layout.write("<<", position === 0 ? gap : SPACE);
      const names = pattern.names.map((patternName, namePosition) => {
        if (namePosition > 0) layout.write(",", NO_GAP);
        return layout.write(patternName, namePosition === 0 ? NO_GAP : SPACE);
      });
      if (layout.isLocating) pattern.ranges = names.map((name) => layout.getRange(name, name));
      layout.write(">>", NO_GAP);
    }
    layout.write("\\in", SPACE);
    item.set = writeExpression(item.set, SPACE, layout);
  }
};

const writeTokens = (expression: Expression, gap: number, layout: Layout): void => {
  const start = layout.getCount();
  switch (expression.kind) {
    case "Number": {
      const token = layout.write(expression.text ?? String(expression.value), gap);
      layout.locate(expression, token, token);
      return;
    }
    case "String": {
      const token = layout.write(formatString(expression.value), gap);
      if (layout.isLocating) {
        layout.stringTokens.push(token);
        layout.stringValues.push(expression.value);
      }
      layout.locate(expression, token, token);
      return;
    }
    case "Identifier":
    case "ExceptAt": {
      const token = layout.write(expression.kind === "Identifier" ? expression.name : "@", gap);
      layout.locate(expression, token, token);
      return;
    }
    case "Apply": {
      const args = expression.args;
      if (args.length === 2 && INFIX_OPERATORS.has(expression.operator)) {
        args[0] = writeExpression(args[0], gap, layout);
        const operator = layout.write(expression.operator, SPACE);
        args[1] = writeExpression(args[1], SPACE, layout);
        layout.locate(expression, operator, start);
        return;
      }
      if (args.length === 1 && (expression.operator === "-." || expression.operator === "~")) {
        const operator = layout.write(expression.operator === "-." ? "-" : "~", gap);
        args[0] = writeExpression(args[0], NO_GAP, layout);
        layout.locate(expression, operator, operator);
        return;
      }
      if (args.length === 1 && PREFIX_WORDS.has(expression.operator)) {
        const operator = layout.write(expression.operator, gap);
        args[0] = writeExpression(args[0], SPACE, layout);
        layout.locate(expression, operator, operator);
        return;
      }
      const name = layout.write(expression.operator, gap);
      const open = layout.write("(", NO_GAP);
      writeList(args, layout);
      const close = layout.write(")", NO_GAP);
      if (layout.isLocating) expression.argumentsRange = layout.getRange(open, close);
      layout.locate(expression, name, name);
      return;
    }
    case "If": {
      const keyword = layout.write("IF", gap);
      expression.condition = writeExpression(expression.condition, SPACE, layout);
      layout.write("THEN", SPACE);
      expression.consequent = writeExpression(expression.consequent, SPACE, layout);
      layout.write("ELSE", SPACE);
      expression.alternative = writeExpression(expression.alternative, SPACE, layout);
      layout.locate(expression, keyword, keyword);
      return;
    }
    case "Case": {
      const innerIndent = getPlacement(expression.location).innerIndent;
      const keyword = layout.write("CASE", gap);
      for (const [position, arm] of expression.arms.entries()) {
        if (position > 0) layout.write("[]", innerIndent);
        const armStart = layout.getCount();
        arm.condition = writeExpression(arm.condition, SPACE, layout);
        layout.write("->", SPACE);
        arm.body = writeExpression(arm.body, SPACE, layout);
        if (layout.isLocating) arm.range = layout.getRange(armStart, layout.getCount() - 1);
      }
      if (expression.other !== undefined) {
        layout.write("[]", innerIndent);
        const other = layout.write("OTHER", SPACE);
        layout.write("->", SPACE);
        expression.other = writeExpression(expression.other, SPACE, layout);
        if (layout.isLocating) {
          expression.otherRange = layout.getRange(other, layout.getCount() - 1);
        }
      }
      layout.locate(expression, keyword, keyword);
      return;
    }
    case "Let": {
      const keyword = layout.write("LET", gap);
      for (const definition of expression.definitions) {
        if (definition.kind !== "Operator") {
          throw new TlaUnsupportedError("tla-ts can't print a LET of a function's definition");
        }
        writeDefinition(definition, SPACE, layout);
      }
      layout.write("IN", getPlacement(expression.location).innerIndent);
      expression.body = writeExpression(expression.body, SPACE, layout);
      layout.locate(expression, keyword, keyword);
      return;
    }
    case "Tuple":
    case "SetEnumeration": {
      const isTuple = expression.kind === "Tuple";
      const open = layout.write(isTuple ? "<<" : "{", gap);
      writeList(expression.elements, layout);
      layout.write(isTuple ? ">>" : "}", NO_GAP);
      layout.locate(expression, open, open);
      return;
    }
    case "Record": {
      const open = layout.write("[", gap);
      for (const [position, field] of expression.fields.entries()) {
        if (position > 0) layout.write(",", NO_GAP);
        const name = layout.write(field.name, position === 0 ? NO_GAP : SPACE);
        layout.recordFields.push(field.name);
        layout.locate(field, name, name);
        layout.write("|->", SPACE);
        field.value = writeExpression(field.value, SPACE, layout);
      }
      layout.write("]", NO_GAP);
      layout.locate(expression, open, open);
      return;
    }
    case "Except": {
      const open = layout.write("[", gap);
      expression.function = writeExpression(expression.function, NO_GAP, layout);
      layout.write("EXCEPT", SPACE);
      for (const [position, update] of expression.updates.entries()) {
        if (position > 0) layout.write(",", NO_GAP);
        const heirStarts = [layout.write("!", SPACE)];
        for (const step of update.path) {
          if (step.kind === "Field") {
            heirStarts.push(layout.write(".", NO_GAP));
            layout.write(step.name, NO_GAP);
            continue;
          }
          heirStarts.push(layout.write("[", NO_GAP));
          writeList(step.args, layout);
          layout.write("]", NO_GAP);
        }
        const equals = layout.write("=", SPACE);
        heirStarts.push(equals, equals + 1);
        update.value = writeExpression(update.value, SPACE, layout);
        heirStarts.push(layout.getCount());
        if (!layout.isLocating) continue;
        const getHeirRange = (index: number) =>
          layout.getRange(heirStarts[index], heirStarts[index + 1] - 1);
        for (const [index, step] of update.path.entries()) {
          // SANY's Generator locates the $Tuple of component i at heir 2i + 1 of its ExceptSpec.
          if (step.kind === "Index") {
            step.tupleRange = getHeirRange(
              2 * index + 1 < heirStarts.length - 1 ? 2 * index + 1 : index + 1,
            );
          }
        }
        update.range = layout.getRange(heirStarts[0], layout.getCount() - 1);
      }
      layout.write("]", NO_GAP);
      layout.locate(expression, open, open);
      return;
    }
    case "FunctionApplication": {
      expression.function = writeExpression(expression.function, gap, layout);
      const open = layout.write("[", NO_GAP);
      writeList(expression.args, layout);
      layout.write("]", NO_GAP);
      layout.locate(expression, open, start);
      return;
    }
    case "FieldAccess": {
      expression.record = writeExpression(expression.record, gap, layout);
      const innerDot = layout.write(".", NO_GAP);
      layout.write(expression.field, NO_GAP);
      layout.locate(expression, innerDot, start);
      return;
    }
    case "FunctionConstruction": {
      const open = layout.write("[", gap);
      writeBounds(expression.bounds, layout, NO_GAP);
      layout.write("|->", SPACE);
      expression.body = writeExpression(expression.body, SPACE, layout);
      layout.write("]", NO_GAP);
      layout.locate(expression, open, open);
      return;
    }
    case "Exists": {
      const keyword = layout.write("\\E", gap);
      writeBounds(expression.bounds, layout, SPACE);
      layout.write(":", SPACE);
      expression.body = writeExpression(expression.body, SPACE, layout);
      layout.locate(expression, keyword, keyword);
      return;
    }
    default:
      throw new TlaUnsupportedError(`tla-ts can't print a ${expression.kind} expression of code`);
  }
};

const writeDefinition = (definition: OperatorDefinition, gap: number, layout: Layout) => {
  const placement = getPlacement(definition.location);
  const name = layout.write(definition.name, placement.indent === SPACE ? gap : placement.indent);
  const params = definition.params.map((param, position) => {
    layout.write(position === 0 ? "(" : ",", NO_GAP);
    return layout.write(param.name, position === 0 ? NO_GAP : SPACE);
  });
  if (params.length > 0) layout.write(")", NO_GAP);
  const head = layout.getCount() - 1;
  layout.write("==", SPACE);
  const bodyStart = layout.getCount();
  definition.body = writeExpression(definition.body, SPACE, layout);
  if (!layout.isLocating) return;
  for (const [position, param] of definition.params.entries()) {
    param.location = layout.getLocation(params[position], params[position], params[position]);
  }
  definition.head = layout.getRange(name, head);
  definition.bodyRange = layout.getRange(bodyStart, layout.getCount() - 1);
  layout.locate(definition, name, name);
};

interface StoredLet {
  kind: "Let";
  node: CodeNode;
  open: number;
  keyword: number;
  definitions: OperatorDefinition[];
}

interface StoredIf {
  kind: "If";
  node: CodeNode;
  open: number;
  keyword: number;
  condition: Expression;
  consequent: Expression;
}

const closeStored = (expression: Expression, open: number, layout: Layout) => {
  if (open >= 0) {
    const close = layout.write(")", NO_GAP);
    parenthesizedRanges.set(expression, layout.getRange(open, close));
  }
  return expression;
};

const writeStoredExpression = (
  store: CodeStore,
  root: CodeNode,
  rootGap: number,
  layout: Layout,
): Expression => {
  let spines: (StoredLet | StoredIf)[] | undefined;
  let node = root;
  let gap = rootGap;
  let expression: Expression | undefined;
  while (expression === undefined) {
    const placement = PLACEMENTS[store.placements[node]];
    const first = placement.indent === SPACE ? gap : placement.indent;
    if (placement.blankIndent >= 0) layout.writeBlankLine(placement.blankIndent);
    const open = placement.isParenthesized ? layout.write("(", first) : -1;
    const tokensGap = placement.isParenthesized ? NO_GAP : first;
    const kind = store.kinds[node];
    if (kind === CODE_KINDS.Let) {
      const keyword = layout.write("LET", tokensGap);
      const definitions: OperatorDefinition[] = [];
      const count = store.counts[node];
      for (let slot = store.firsts[node]; slot < store.firsts[node] + count - 1; slot++) {
        definitions.push(writeStoredDefinition(store, store.operands[slot], SPACE, layout));
      }
      layout.write("IN", placement.innerIndent);
      spines ??= [];
      spines.push({ kind: "Let", node, open, keyword, definitions });
      node = store.getOperand(node, count - 1);
      gap = SPACE;
    } else if (kind === CODE_KINDS.If) {
      const keyword = layout.write("IF", tokensGap);
      const condition = writeStoredExpression(store, store.getOperand(node, 0), SPACE, layout);
      layout.write("THEN", SPACE);
      const consequent = writeStoredExpression(store, store.getOperand(node, 1), SPACE, layout);
      layout.write("ELSE", SPACE);
      spines ??= [];
      spines.push({ kind: "If", node, open, keyword, condition, consequent });
      node = store.getOperand(node, 2);
      gap = SPACE;
    } else {
      expression = closeStored(writeStoredTokens(store, node, tokensGap, layout), open, layout);
    }
  }
  if (spines === undefined) return expression;
  for (let index = spines.length - 1; index >= 0; index--) {
    const spine = spines[index];
    const made =
      spine.kind === "Let"
        ? letIn(spine.definitions, expression)
        : ifThen(spine.condition, spine.consequent, expression);
    locateStored(made, store.placements[spine.node], spine.keyword, spine.keyword, layout);
    expression = closeStored(made, spine.open, layout);
  }
  return expression;
};

const writeStoredList = (store: CodeStore, start: number, end: number, layout: Layout) => {
  const items: Expression[] = [];
  for (let slot = start; slot < end; slot++) {
    if (slot > start) layout.write(",", NO_GAP);
    items.push(
      writeStoredExpression(store, store.operands[slot], slot === start ? NO_GAP : SPACE, layout),
    );
  }
  return items;
};

const writeStoredBounds = (
  store: CodeStore,
  start: number,
  end: number,
  layout: Layout,
  gap: number,
) => {
  const bounds: Bound[] = [];
  for (let slot = start; slot < end; slot++) {
    if (slot > start) layout.write(",", NO_GAP);
    const bound = store.operands[slot];
    const name = layout.write(store.getName(bound), slot === start ? gap : SPACE);
    layout.write("\\in", SPACE);
    const item = boundIn(
      store.getName(bound),
      writeStoredExpression(store, store.getOperand(bound, 0), SPACE, layout),
    );
    if (item.pattern.kind === "Name") item.pattern.ranges = [layout.getRange(name, name)];
    bounds.push(item);
  }
  return bounds;
};

const locateStored = (
  node: { location: SourceLocation },
  placement: number,
  token: number,
  start: number,
  layout: Layout,
) => {
  layout.placements[token] = placement;
  node.location = layout.getLocation(token, start, layout.getCount() - 1);
};

const writeStoredTokens = (
  store: CodeStore,
  node: CodeNode,
  gap: number,
  layout: Layout,
): Expression => {
  const start = layout.getCount();
  const placement = store.placements[node];
  const first = store.firsts[node];
  const count = store.counts[node];
  const located = <Located extends { location: SourceLocation }>(
    expression: Located,
    token: number,
    from: number,
  ) => {
    locateStored(expression, placement, token, from, layout);
    return expression;
  };
  switch (store.kinds[node]) {
    case CODE_KINDS.Number: {
      const text = store.getName(node);
      const token = layout.write(text, gap);
      const numberExpression: Expression = {
        kind: "Number",
        value: Number(text),
        text,
        location: INLINE,
      };
      return located(numberExpression, token, token);
    }
    case CODE_KINDS.String: {
      const value = store.getName(node);
      const token = layout.write(formatString(value), gap);
      layout.stringTokens.push(token);
      layout.stringValues.push(value);
      return located(string(value), token, token);
    }
    case CODE_KINDS.Identifier: {
      const name = store.getName(node);
      return located(ref(name), layout.write(name, gap), start);
    }
    case CODE_KINDS.ExceptAt:
      return located(exceptAt(), layout.write("@", gap), start);
    case CODE_KINDS.Apply: {
      const operator = store.getName(node);
      if (count === 2 && INFIX_OPERATORS.has(operator)) {
        const left = writeStoredExpression(store, store.getOperand(node, 0), gap, layout);
        const token = layout.write(operator, SPACE);
        const right = writeStoredExpression(store, store.getOperand(node, 1), SPACE, layout);
        return located(apply(operator, [left, right]), token, start);
      }
      if (count === 1 && (operator === "-." || operator === "~")) {
        const token = layout.write(operator === "-." ? "-" : "~", gap);
        const operand = writeStoredExpression(store, store.getOperand(node, 0), NO_GAP, layout);
        return located(apply(operator, [operand]), token, token);
      }
      if (count === 1 && PREFIX_WORDS.has(operator)) {
        const token = layout.write(operator, gap);
        const operand = writeStoredExpression(store, store.getOperand(node, 0), SPACE, layout);
        return located(apply(operator, [operand]), token, token);
      }
      const name = layout.write(operator, gap);
      const open = layout.write("(", NO_GAP);
      const args = writeStoredList(store, first, first + count, layout);
      const close = layout.write(")", NO_GAP);
      const expression = apply(operator, args);
      if (expression.kind === "Apply") expression.argumentsRange = layout.getRange(open, close);
      return located(expression, name, name);
    }
    case CODE_KINDS.Case: {
      const innerIndent = PLACEMENTS[placement].innerIndent;
      const hasOther = store.names[node] === 1;
      const keyword = layout.write("CASE", gap);
      const arms: (readonly [Expression, Expression, SourceRange])[] = [];
      for (let arm = 0; arm < (count - (hasOther ? 1 : 0)) / 2; arm++) {
        if (arm > 0) layout.write("[]", innerIndent);
        const armStart = layout.getCount();
        const condition = writeStoredExpression(
          store,
          store.getOperand(node, 2 * arm),
          SPACE,
          layout,
        );
        layout.write("->", SPACE);
        arms.push([
          condition,
          writeStoredExpression(store, store.getOperand(node, 2 * arm + 1), SPACE, layout),
          layout.getRange(armStart, layout.getCount() - 1),
        ]);
      }
      if (!hasOther) return located(caseOf(arms), keyword, keyword);
      layout.write("[]", innerIndent);
      const other = layout.write("OTHER", SPACE);
      layout.write("->", SPACE);
      const expression = caseOf(
        arms,
        writeStoredExpression(store, store.getOperand(node, count - 1), SPACE, layout),
      );
      if (expression.kind === "Case") {
        expression.otherRange = layout.getRange(other, layout.getCount() - 1);
      }
      return located(expression, keyword, keyword);
    }
    case CODE_KINDS.Units: {
      const text = store.getName(node);
      const open = layout.write("<<", gap);
      const elements: Expression[] = [];
      for (let position = 0; position < text.length; position++) {
        if (position > 0) layout.write(",", NO_GAP);
        const unit = String(text.charCodeAt(position));
        const token = layout.write(unit, position === 0 ? NO_GAP : SPACE);
        const element: Expression = {
          kind: "Number",
          value: Number(unit),
          text: unit,
          location: INLINE,
        };
        locateStored(element, INLINE.id, token, token, layout);
        elements.push(element);
      }
      layout.write(">>", NO_GAP);
      return located(tuple(elements), open, open);
    }
    case CODE_KINDS.Tuple:
    case CODE_KINDS.SetEnumeration: {
      const isTuple = store.kinds[node] === CODE_KINDS.Tuple;
      const open = layout.write(isTuple ? "<<" : "{", gap);
      const elements = writeStoredList(store, first, first + count, layout);
      layout.write(isTuple ? ">>" : "}", NO_GAP);
      return located(isTuple ? tuple(elements) : setOf(elements), open, open);
    }
    case CODE_KINDS.Record: {
      const open = layout.write("[", gap);
      const names: number[] = [];
      const fields: (readonly [string, Expression])[] = [];
      for (let slot = first; slot < first + count; slot++) {
        if (slot > first) layout.write(",", NO_GAP);
        const field = store.operands[slot];
        names.push(layout.write(store.getName(field), slot === first ? NO_GAP : SPACE));
        layout.recordFields.push(store.getName(field));
        layout.write("|->", SPACE);
        fields.push([
          store.getName(field),
          writeStoredExpression(store, store.getOperand(field, 0), SPACE, layout),
        ]);
      }
      layout.write("]", NO_GAP);
      const expression = recordOf(fields);
      if (expression.kind === "Record") {
        for (const [position, field] of expression.fields.entries()) {
          const token = names[position];
          layout.placements[token] = INLINE.id;
          field.location = layout.getLocation(token, token, token);
        }
      }
      return located(expression, open, open);
    }
    case CODE_KINDS.Except: {
      const open = layout.write("[", gap);
      const value = writeStoredExpression(store, store.getOperand(node, 0), NO_GAP, layout);
      layout.write("EXCEPT", SPACE);
      const updates: (readonly [ExceptPathStep[], Expression])[] = [];
      const ranges: { steps: number[]; heirStarts: number[] }[] = [];
      for (let slot = first + 1; slot < first + count; slot++) {
        if (slot > first + 1) layout.write(",", NO_GAP);
        const update = store.operands[slot];
        const steps = store.counts[update] - 1;
        const heirStarts = [layout.write("!", SPACE)];
        const path: ExceptPathStep[] = [];
        for (let index = 0; index < steps; index++) {
          const step = store.getOperand(update, index);
          if (store.kinds[step] === CODE_KINDS.FieldStep) {
            heirStarts.push(layout.write(".", NO_GAP));
            layout.write(store.getName(step), NO_GAP);
            path.push(pathTo(store.getName(step)));
            continue;
          }
          heirStarts.push(layout.write("[", NO_GAP));
          const stepFirst = store.firsts[step];
          path.push(
            pathTo(writeStoredList(store, stepFirst, stepFirst + store.counts[step], layout)),
          );
          layout.write("]", NO_GAP);
        }
        const equals = layout.write("=", SPACE);
        heirStarts.push(equals, equals + 1);
        const updateValue = writeStoredExpression(
          store,
          store.getOperand(update, steps),
          SPACE,
          layout,
        );
        heirStarts.push(layout.getCount());
        updates.push([path, updateValue]);
        ranges.push({ steps: [heirStarts[0], layout.getCount() - 1], heirStarts });
      }
      layout.write("]", NO_GAP);
      const expression = except(value, updates);
      if (expression.kind === "Except") {
        for (const [position, update] of expression.updates.entries()) {
          const heirStarts = ranges[position].heirStarts;
          const getHeirRange = (index: number) =>
            layout.getRange(heirStarts[index], heirStarts[index + 1] - 1);
          for (const [index, step] of update.path.entries()) {
            if (step.kind === "Index") {
              step.tupleRange = getHeirRange(
                2 * index + 1 < heirStarts.length - 1 ? 2 * index + 1 : index + 1,
              );
            }
          }
          update.range = layout.getRange(ranges[position].steps[0], ranges[position].steps[1]);
        }
      }
      return located(expression, open, open);
    }
    case CODE_KINDS.FunctionApplication: {
      const value = writeStoredExpression(store, store.getOperand(node, 0), gap, layout);
      const open = layout.write("[", NO_GAP);
      const args = writeStoredList(store, first + 1, first + count, layout);
      layout.write("]", NO_GAP);
      return located(subscript(value, args), open, start);
    }
    case CODE_KINDS.FieldAccess: {
      const record = writeStoredExpression(store, store.getOperand(node, 0), gap, layout);
      const token = layout.write(".", NO_GAP);
      layout.write(store.getName(node), NO_GAP);
      return located(dot(record, store.getName(node)), token, start);
    }
    case CODE_KINDS.FunctionConstruction: {
      const open = layout.write("[", gap);
      const bounds = writeStoredBounds(store, first, first + count - 1, layout, NO_GAP);
      layout.write("|->", SPACE);
      const body = writeStoredExpression(store, store.getOperand(node, count - 1), SPACE, layout);
      layout.write("]", NO_GAP);
      return located(functionOf(bounds, body), open, open);
    }
    case CODE_KINDS.Exists: {
      const keyword = layout.write("\\E", gap);
      const bounds = writeStoredBounds(store, first, first + count - 1, layout, SPACE);
      layout.write(":", SPACE);
      const body = writeStoredExpression(store, store.getOperand(node, count - 1), SPACE, layout);
      return located(exists(bounds, body), keyword, keyword);
    }
    default:
      throw new TlaUnsupportedError(`tla-ts can't print a node of kind ${store.kinds[node]}`);
  }
};

const writeStoredHead = (store: CodeStore, node: CodeNode, gap: number, layout: Layout) => {
  const placement = store.placements[node];
  const params = store.counts[node] - 1;
  const definitionName = store.getName(node);
  const name = layout.write(
    definitionName,
    PLACEMENTS[placement].indent === SPACE ? gap : PLACEMENTS[placement].indent,
  );
  const paramNames: string[] = [];
  const paramTokens: number[] = [];
  for (let position = 0; position < params; position++) {
    layout.write(position === 0 ? "(" : ",", NO_GAP);
    paramNames.push(store.getName(store.getOperand(node, position)));
    paramTokens.push(layout.write(paramNames[position], position === 0 ? NO_GAP : SPACE));
  }
  if (params > 0) layout.write(")", NO_GAP);
  const head = layout.getCount() - 1;
  layout.write("==", SPACE);
  return {
    placement,
    definitionName,
    name,
    paramNames,
    paramTokens,
    head,
    bodyStart: layout.getCount(),
    bodyNode: store.getOperand(node, params),
  };
};

const writeStoredDefinition = (
  store: CodeStore,
  node: CodeNode,
  gap: number,
  layout: Layout,
): OperatorDefinition => {
  const written = writeStoredHead(store, node, gap, layout);
  const body = writeStoredExpression(store, written.bodyNode, SPACE, layout);
  const definition = defineOperator(written.definitionName, written.paramNames, body);
  for (const [position, param] of definition.params.entries()) {
    param.location = layout.getLocation(
      written.paramTokens[position],
      written.paramTokens[position],
      written.paramTokens[position],
    );
  }
  definition.head = layout.getRange(written.name, written.head);
  definition.bodyRange = layout.getRange(written.bodyStart, layout.getCount() - 1);
  locateStored(definition, written.placement, written.name, written.name, layout);
  return definition;
};

export const printCodeDefinition = (definition: OperatorDefinition) => {
  const layout = new Layout("", false);
  writeDefinition(definition, NO_GAP, layout);
  return layout.print(0, layout.getCount(), 1);
};

const getGapLength = (gap: number) => (gap === SPACE ? 1 : gap >= 0 ? gap + 1 : 0);

const getStoredHeadLength = (store: CodeStore, node: CodeNode, gap: number) => {
  const placement = PLACEMENTS[store.placements[node]];
  const params = store.counts[node] - 1;
  let paramsLength = params === 0 ? 0 : 2;
  for (let position = 0; position < params; position++) {
    paramsLength += store.getName(store.getOperand(node, position)).length + (position > 0 ? 2 : 0);
  }
  return (
    getGapLength(placement.indent === SPACE ? gap : placement.indent) +
    store.getName(node).length +
    paramsLength +
    3
  );
};

export interface LengthFloor {
  renamed: Uint8Array;
  shortestName: number;
  getReplacedLength: (node: CodeNode) => number | undefined;
}

const getNameLength = (
  store: CodeStore,
  node: CodeNode,
  name: string,
  floor: LengthFloor | undefined,
) =>
  floor !== undefined && floor.renamed[store.names[node]] === 1
    ? Math.min(name.length, floor.shortestName)
    : name.length;

const getStoredLength = (
  store: CodeStore,
  root: CodeNode,
  rootGap: number,
  floor: LengthFloor | undefined,
) => {
  const nodes = [root];
  const gaps = [rootGap];
  let size = 1;
  let length = 0;
  const push = (node: CodeNode, gap: number) => {
    nodes[size] = node;
    gaps[size] = gap;
    size++;
  };
  const pushList = (start: number, end: number) => {
    for (let slot = start; slot < end; slot++) {
      if (slot > start) length += 1;
      push(store.operands[slot], slot === start ? NO_GAP : SPACE);
    }
  };
  const pushBounds = (start: number, end: number, gap: number) => {
    for (let slot = start; slot < end; slot++) {
      const bound = store.operands[slot];
      length +=
        (slot > start ? 1 : 0) +
        getGapLength(slot === start ? gap : SPACE) +
        store.getName(bound).length +
        4;
      push(store.getOperand(bound, 0), SPACE);
    }
  };
  while (size > 0) {
    size--;
    const node = nodes[size];
    const replaced = floor?.getReplacedLength(node);
    if (replaced !== undefined) {
      length += replaced;
      continue;
    }
    const placement = PLACEMENTS[store.placements[node]];
    const indent = placement.indent === SPACE ? gaps[size] : placement.indent;
    const gap = placement.isParenthesized ? NO_GAP : indent;
    length += placement.blankIndent >= 0 ? placement.blankIndent + 1 : 0;
    if (placement.isParenthesized) length += getGapLength(indent) + 2;
    const first = store.firsts[node];
    const count = store.counts[node];
    const name = store.getName(node);
    switch (store.kinds[node]) {
      case CODE_KINDS.Number:
      case CODE_KINDS.Identifier:
        length += getGapLength(gap) + getNameLength(store, node, name, floor);
        break;
      case CODE_KINDS.String:
        length += getGapLength(gap) + formatString(name).length;
        break;
      case CODE_KINDS.ExceptAt:
        length += getGapLength(gap) + 1;
        break;
      case CODE_KINDS.Apply:
        if (count === 2 && INFIX_OPERATORS.has(name)) {
          length += 1 + name.length;
          push(store.getOperand(node, 0), gap);
          push(store.getOperand(node, 1), SPACE);
        } else if (count === 1 && (name === "-." || name === "~")) {
          length += getGapLength(gap) + 1;
          push(store.getOperand(node, 0), NO_GAP);
        } else if (count === 1 && PREFIX_WORDS.has(name)) {
          length += getGapLength(gap) + name.length;
          push(store.getOperand(node, 0), SPACE);
        } else {
          length += getGapLength(gap) + getNameLength(store, node, name, floor) + 2;
          pushList(first, first + count);
        }
        break;
      case CODE_KINDS.If:
        length += getGapLength(gap) + 2 + 5 + 5;
        push(store.getOperand(node, 0), SPACE);
        push(store.getOperand(node, 1), SPACE);
        push(store.getOperand(node, 2), SPACE);
        break;
      case CODE_KINDS.Case: {
        const innerGap = getGapLength(placement.innerIndent);
        const hasOther = store.names[node] === 1;
        length += getGapLength(gap) + 4;
        for (let arm = 0; arm < (count - (hasOther ? 1 : 0)) / 2; arm++) {
          length += (arm > 0 ? innerGap + 2 : 0) + 3;
          push(store.getOperand(node, 2 * arm), SPACE);
          push(store.getOperand(node, 2 * arm + 1), SPACE);
        }
        if (hasOther) {
          length += innerGap + 2 + 6 + 3;
          push(store.getOperand(node, count - 1), SPACE);
        }
        break;
      }
      case CODE_KINDS.Let:
        length += getGapLength(gap) + 3 + getGapLength(placement.innerIndent) + 2;
        for (let slot = first; slot < first + count - 1; slot++) {
          const definition = store.operands[slot];
          length += getStoredHeadLength(store, definition, SPACE);
          push(store.getOperand(definition, store.counts[definition] - 1), SPACE);
        }
        push(store.getOperand(node, count - 1), SPACE);
        break;
      case CODE_KINDS.Tuple:
        length += getGapLength(gap) + 4;
        pushList(first, first + count);
        break;
      case CODE_KINDS.Units:
        length += getGapLength(gap) + 4 + 2 * (name.length - 1);
        for (let position = 0; position < name.length; position++) {
          const unit = name.charCodeAt(position);
          length += unit < 10 ? 1 : unit < 100 ? 2 : unit < 1000 ? 3 : unit < 10000 ? 4 : 5;
        }
        break;
      case CODE_KINDS.SetEnumeration:
        length += getGapLength(gap) + 2;
        pushList(first, first + count);
        break;
      case CODE_KINDS.Record:
        length += getGapLength(gap) + 2;
        for (let slot = first; slot < first + count; slot++) {
          const field = store.operands[slot];
          length += (slot > first ? 2 : 0) + store.getName(field).length + 4;
          push(store.getOperand(field, 0), SPACE);
        }
        break;
      case CODE_KINDS.Except:
        length += getGapLength(gap) + 1 + 7 + 1;
        push(store.getOperand(node, 0), NO_GAP);
        for (let slot = first + 1; slot < first + count; slot++) {
          const update = store.operands[slot];
          const steps = store.counts[update] - 1;
          length += (slot > first + 1 ? 3 : 2) + 2;
          for (let index = 0; index < steps; index++) {
            const step = store.getOperand(update, index);
            if (store.kinds[step] === CODE_KINDS.FieldStep) {
              length += 1 + store.getName(step).length;
            } else {
              length += 2;
              pushList(store.firsts[step], store.firsts[step] + store.counts[step]);
            }
          }
          push(store.getOperand(update, steps), SPACE);
        }
        break;
      case CODE_KINDS.FunctionApplication:
        length += 2;
        push(store.getOperand(node, 0), gap);
        pushList(first + 1, first + count);
        break;
      case CODE_KINDS.FieldAccess:
        length += 1 + name.length;
        push(store.getOperand(node, 0), gap);
        break;
      case CODE_KINDS.FunctionConstruction:
        length += getGapLength(gap) + 1 + 4 + 1;
        pushBounds(first, first + count - 1, NO_GAP);
        push(store.getOperand(node, count - 1), SPACE);
        break;
      case CODE_KINDS.Exists:
        length += getGapLength(gap) + 2 + 2;
        pushBounds(first, first + count - 1, SPACE);
        push(store.getOperand(node, count - 1), SPACE);
        break;
      default:
        throw new TlaUnsupportedError(`tla-ts can't print a node of kind ${store.kinds[node]}`);
    }
  }
  return length;
};

export const getLeastCodeLength = (node: CodeNode, floor: LengthFloor | undefined) => {
  const store = getCodeStore();
  return (
    getStoredHeadLength(store, node, NO_GAP) +
    getStoredLength(store, store.getOperand(node, store.counts[node] - 1), SPACE, floor)
  );
};

export const getStoredCodeLength = (node: CodeNode) => getLeastCodeLength(node, undefined);

const NODE_LENGTH_CEILING = 48;

export const getStoredLengthUpperBound = (
  store: CodeStore,
  definitions: readonly CodeDefinition[],
) => {
  const seen = new Uint8Array(store.size);
  let total = -1;
  for (let index = 0; index < definitions.length; index++) {
    const definition = definitions[index];
    total += 1;
    if (definition.code === undefined) {
      total += (definition.text ?? "").length;
    } else {
      if (seen[definition.code] === 1) return Infinity;
      seen[definition.code] = 1;
    }
  }
  const operands = store.operands;
  for (let slot = 0; slot < store.operandSize; slot++) {
    const child = operands[slot];
    if (seen[child] === 1) return Infinity;
    seen[child] = 1;
  }
  const kinds = store.kinds;
  const names = store.names;
  const texts = store.texts;
  for (let node = 0; node < store.size; node++) {
    const kind = kinds[node];
    total += NODE_LENGTH_CEILING;
    if (kind === CODE_KINDS.Units) {
      total += 7 * texts[names[node]].length;
    } else if (kind === CODE_KINDS.String) {
      total += 2 * texts[names[node]].length;
    } else if (kind !== CODE_KINDS.Case) {
      const nameId = names[node];
      if (nameId >= 0 && nameId < texts.length) total += texts[nameId].length;
    }
  }
  return total;
};

const printCodeExpression = (expression: Expression) => {
  const layout = new Layout("", false);
  writeExpression(expression, NO_GAP, layout);
  return layout.print(0, layout.getCount(), 1);
};

export const printCode = (node: CodeNode) =>
  printCodeExpression(materializeCode(getCodeStore(), node));

const CAPITALIZED = /\b[A-Z]\w*\b/g;

const NAME = /^[A-Za-z_]\w*$/;

export const walkCode = (
  root: Expression,
  replace: (expression: Expression) => Expression,
  visit?: (name: string, isInString: boolean) => void,
) => {
  const visitWords = (text: string) => {
    if (visit === undefined) return;
    const first = text.charCodeAt(0);
    if (first >= 65 && first <= 90 && NAME.test(text)) visit(text, false);
    else if (first === 34 || first === 92 || (first >= 65 && first <= 90)) {
      for (const match of text.matchAll(CAPITALIZED)) visit(match[0], first === 34);
    }
  };
  const walkList = (items: Expression[]) => {
    for (let position = 0; position < items.length; position++) {
      items[position] = walk(items[position]);
    }
  };
  const walkBounds = (bounds: Bound[]) => {
    for (const item of bounds) {
      const pattern = item.pattern;
      if (pattern.kind === "Name") visitWords(pattern.name);
      else for (const name of pattern.names) visitWords(name);
      item.set = walk(item.set);
    }
  };
  const walk = (input: Expression): Expression => {
    const expression = replace(input);
    switch (expression.kind) {
      case "String":
        if (visit !== undefined) visitWords(formatString(expression.value));
        break;
      case "Identifier":
        visitWords(expression.name);
        break;
      case "Apply": {
        const args = expression.args;
        if (args.length === 2 && INFIX_OPERATORS.has(expression.operator)) {
          args[0] = walk(args[0]);
          visitWords(expression.operator);
          args[1] = walk(args[1]);
        } else if (
          args.length === 1 &&
          (expression.operator === "-." || expression.operator === "~")
        ) {
          args[0] = walk(args[0]);
        } else {
          visitWords(expression.operator);
          walkList(args);
        }
        break;
      }
      case "If":
        visitWords("IF");
        expression.condition = walk(expression.condition);
        visitWords("THEN");
        expression.consequent = walk(expression.consequent);
        visitWords("ELSE");
        expression.alternative = walk(expression.alternative);
        break;
      case "Case":
        visitWords("CASE");
        for (const arm of expression.arms) {
          arm.condition = walk(arm.condition);
          arm.body = walk(arm.body);
        }
        if (expression.other !== undefined) {
          visitWords("OTHER");
          expression.other = walk(expression.other);
        }
        break;
      case "Let":
        visitWords("LET");
        for (const definition of expression.definitions) {
          visitWords(definition.name);
          if (definition.kind === "Operator") {
            for (const param of definition.params) visitWords(param.name);
          }
          definition.body = walk(definition.body);
        }
        visitWords("IN");
        expression.body = walk(expression.body);
        break;
      case "Tuple":
      case "SetEnumeration":
        walkList(expression.elements);
        break;
      case "Record":
        for (const field of expression.fields) {
          visitWords(field.name);
          field.value = walk(field.value);
        }
        break;
      case "Except":
        expression.function = walk(expression.function);
        visitWords("EXCEPT");
        for (const update of expression.updates) {
          for (const step of update.path) {
            if (step.kind === "Field") visitWords(step.name);
            else walkList(step.args);
          }
          update.value = walk(update.value);
        }
        break;
      case "FunctionApplication":
        expression.function = walk(expression.function);
        walkList(expression.args);
        break;
      case "FieldAccess":
        expression.record = walk(expression.record);
        visitWords(expression.field);
        break;
      case "FunctionConstruction":
        walkBounds(expression.bounds);
        expression.body = walk(expression.body);
        break;
      case "Exists":
        visitWords("\\E");
        walkBounds(expression.bounds);
        expression.body = walk(expression.body);
        break;
    }
    return expression;
  };
  return walk(root);
};

const KINDS = new Map<Expression["kind"], number>(
  (
    [
      "Number",
      "String",
      "Identifier",
      "ExceptAt",
      "Apply",
      "If",
      "Case",
      "Let",
      "Tuple",
      "SetEnumeration",
      "Record",
      "Except",
      "FunctionApplication",
      "FieldAccess",
      "FunctionConstruction",
      "Exists",
    ] as const
  ).map((kind, index) => [kind, index]),
);

export class CodeShapes extends Shapes {
  readonly words = new Map<string, number>();

  addWord(word: string) {
    const known = this.words.get(word);
    const id = known ?? this.words.size;
    if (known === undefined) this.words.set(word, id);
    this.add(id);
  }

  addBounds(bounds: readonly Bound[]) {
    this.add(bounds.length);
    for (const item of bounds) {
      const pattern = item.pattern;
      if (pattern.kind === "Name") {
        this.add(-1);
        this.addWord(pattern.name);
      } else {
        this.add(pattern.names.length);
        for (const patternName of pattern.names) this.addWord(patternName);
      }
    }
  }

  addHead(definition: OperatorDefinition) {
    this.add(getPlacement(definition.location).id);
    this.add(definition.params.length);
    for (const param of definition.params) this.addWord(param.name);
  }

  addNode(expression: Expression) {
    const kind = KINDS.get(expression.kind);
    if (kind === undefined) {
      throw new TlaUnsupportedError(`tla-ts can't print a ${expression.kind} expression of code`);
    }
    this.add(kind);
    this.add(getPlacement(expression.location).id);
    switch (expression.kind) {
      case "Number":
        this.addWord(expression.text ?? String(expression.value));
        return;
      case "String":
        this.addWord(expression.value);
        return;
      case "Identifier":
        this.addWord(expression.name);
        return;
      case "Apply":
        this.addWord(expression.operator);
        this.add(expression.args.length);
        return;
      case "Case":
        this.add(expression.arms.length);
        this.add(expression.other === undefined ? 0 : 1);
        return;
      case "Let":
        this.add(expression.definitions.length);
        for (const definition of expression.definitions) {
          this.addWord(definition.name);
          if (definition.kind === "Operator") this.addHead(definition);
        }
        return;
      case "Tuple":
      case "SetEnumeration":
        this.add(expression.elements.length);
        return;
      case "Record":
        this.add(expression.fields.length);
        for (const field of expression.fields) this.addWord(field.name);
        return;
      case "Except":
        this.add(expression.updates.length);
        for (const update of expression.updates) {
          this.add(update.path.length);
          for (const step of update.path) {
            if (step.kind === "Field") {
              this.add(-1);
              this.addWord(step.name);
            } else this.add(step.args.length);
          }
        }
        return;
      case "FunctionApplication":
        this.add(expression.args.length);
        return;
      case "FieldAccess":
        this.addWord(expression.field);
        return;
      case "FunctionConstruction":
      case "Exists":
        this.addBounds(expression.bounds);
        return;
      default:
        return;
    }
  }
}

const keepExpression = (expression: Expression) => expression;

const forEachCodeName = (
  expression: Expression,
  visit: (name: string, isInString: boolean) => void,
) => {
  walkCode(expression, keepExpression, visit);
};

export const forEachTextName = (
  text: string,
  visit: (name: string, isInString: boolean) => void,
) => {
  for (const match of text.matchAll(/"[^"\\]*(?:\\.[^"\\]*)*"|\b[A-Z]\w*\b/g)) {
    if (!match[0].startsWith('"')) visit(match[0], false);
    else for (const name of match[0].matchAll(CAPITALIZED)) visit(name[0], true);
  }
};

export const forEachBodyName = (
  definition: CodeDefinition,
  visit: (name: string, isInString: boolean) => void,
) => {
  if (definition.tree !== undefined) forEachCodeName(definition.tree.body, visit);
  else {
    const text = definition.text ?? "";
    forEachTextName(text.slice(text.indexOf("==")), visit);
  }
};

const getUnitLine = (unit: ModuleUnit) => {
  switch (unit.kind) {
    case "Definition":
      return unit.definition.location.line;
    case "Instance":
      return unit.instance.location.line;
    case "Assumption":
      return unit.assumption.location.line;
    case "Theorem":
      return unit.theorem.location.line;
    case "Use":
      return unit.use.location.line;
    case "Module":
      return unit.module.location.line;
    default:
      return unit.location.line;
  }
};

const mergeByLine = <Item>(
  left: readonly Item[],
  right: readonly Item[],
  getLine: (item: Item) => number,
) => {
  const merged: Item[] = [];
  let position = 0;
  for (const item of left) {
    while (position < right.length && getLine(right[position]) < getLine(item)) {
      merged.push(right[position]);
      position++;
    }
    merged.push(item);
  }
  return [...merged, ...right.slice(position)];
};

interface LaidOutTree {
  definition: OperatorDefinition;
  start: number;
  end: number;
  line: number;
}

// V8 would keep the text's tokens alive in getText's closure context if this were inlined.
const getModuleTexts = (tokens: Token[], trees: readonly LaidOutTree[], layout: Layout) => {
  const parsed = new Set<string>();
  const strings = new Set<string>();
  let position = 0;
  let stringPosition = 0;
  const addTokens = (end: number) => {
    const slice = tokens.slice(position, end);
    position = end;
    for (const parsedText of getParsedTexts(slice)) parsed.add(parsedText);
    for (const token of slice) if (token.kind === "String") strings.add(token.text);
  };
  for (const tree of trees) {
    let end = position;
    while (end < tokens.length && tokens[end].line < tree.line) end++;
    addTokens(end);
    for (let index = tree.start; index < tree.end; index++) parsed.add(layout.texts[index]);
    while (
      stringPosition < layout.stringTokens.length &&
      layout.stringTokens[stringPosition] < tree.end
    ) {
      strings.add(layout.stringValues[stringPosition]);
      stringPosition += 1;
    }
  }
  addTokens(tokens.length);
  return { parsed: [...parsed], strings: [...strings] };
};

export const layOutModule = (name: string, parts: readonly (string | OperatorDefinition)[]) =>
  layOutParts(name, parts, (definition, layout) => {
    writeDefinition(definition, NO_GAP, layout);
    return definition;
  });

export const layOutStoredModule = (name: string, parts: readonly (string | CodeNode)[]) => {
  const store = getCodeStore();
  return layOutParts(name, parts, (definition, layout) =>
    writeStoredDefinition(store, definition, NO_GAP, layout),
  );
};

export interface ShippedLayout {
  lines: Int32Array;
  columns: Int32Array;
  endColumns: Int32Array;
  trees: Int32Array;
  recordFields: string[];
}

const writeLazyDefinition = (
  store: CodeStore,
  node: CodeNode,
  layout: Layout,
  lazyBodies: LazyBodies,
  tree: number,
  end: number,
) => {
  const written = writeStoredHead(store, node, NO_GAP, layout);
  return {
    bodyStart: written.bodyStart,
    bodyNode: written.bodyNode,
    definition: createLazyShell(
      {
        kind: "Operator",
        name: written.definitionName,
        params: written.paramNames.map((param, position) => ({
          name: param,
          arity: 0,
          location: layout.getLocation(
            written.paramTokens[position],
            written.paramTokens[position],
            written.paramTokens[position],
          ),
        })),
        head: layout.getRange(written.name, written.head),
        bodyRange: layout.getRange(written.bodyStart, end - 1),
        isLocal: false,
        isRecursive: false,
        location: layout.getLocation(written.name, written.name, end - 1),
      },
      lazyBodies,
      tree,
    ),
  };
};

export const layOutLazyModule = (
  name: string,
  parts: readonly (string | CodeNode)[],
  shipped: ShippedLayout,
  onBuilt: LazyBodies["onBuilt"],
) => {
  const store = getCodeStore();
  const positions: GrowingPositions = {
    module: name,
    lines: shipped.lines,
    columns: shipped.columns,
    endColumns: shipped.endColumns,
  };
  const treeCount = shipped.trees.length / 3;
  const bodyStarts = new Int32Array(treeCount);
  const bodyNodes = new Int32Array(treeCount);
  const lazyBodies: LazyBodies = {
    build: (tree) => {
      const replay = new Layout(name, true, positions);
      replay.replayFrom(bodyStarts[tree]);
      return writeStoredExpression(store, bodyNodes[tree], SPACE, replay);
    },
    onBuilt,
  };
  const layout = new Layout(name, true, positions);
  const lines: string[] = [];
  const definitions: OperatorDefinition[] = [];
  for (const part of parts) {
    if (typeof part === "string") {
      for (const partLine of part.split("\n")) lines.push(partLine);
      continue;
    }
    const tree = definitions.length;
    layout.cursor = shipped.trees[3 * tree];
    layout.line = shipped.trees[3 * tree + 2];
    layout.column = 1;
    const end = shipped.trees[3 * tree + 1];
    const written = writeLazyDefinition(store, part, layout, lazyBodies, tree, end);
    bodyStarts[tree] = written.bodyStart;
    bodyNodes[tree] = written.bodyNode;
    definitions.push(written.definition);
    for (let blank = lines.length + 1; blank <= shipped.lines[end - 1]; blank++) lines.push("");
  }
  const text = lines.join("\n");
  const module = parse(text, "tlc", tokenize(text));
  const recursive = new Set(
    module.units.flatMap((unit) =>
      unit.kind === "Recursive" ? unit.declarations.map((declaration) => declaration.name) : [],
    ),
  );
  for (const definition of definitions) definition.isRecursive = recursive.has(definition.name);
  return {
    module: {
      ...module,
      definitions: mergeByLine(
        module.definitions,
        definitions,
        (definition) => definition.location.line,
      ),
      units: mergeByLine(
        module.units,
        definitions.map((definition): ModuleUnit => ({ kind: "Definition", definition })),
        getUnitLine,
      ),
      recordFields: shipped.recordFields,
    },
    trees: definitions,
  };
};

const layOutParts = <Tree>(
  name: string,
  parts: readonly (string | Tree)[],
  writeTree: (tree: Tree, layout: Layout) => OperatorDefinition,
) => {
  const layout = new Layout(name, true);
  const lines: string[] = [];
  const trees: LaidOutTree[] = [];
  for (const part of parts) {
    if (typeof part === "string") {
      for (const partLine of part.split("\n")) lines.push(partLine);
      continue;
    }
    layout.line = lines.length + 1;
    layout.column = 1;
    const start = layout.getCount();
    const definition = writeTree(part, layout);
    trees.push({ definition, start, end: layout.getCount(), line: lines.length + 1 });
    for (let blank = lines.length + 1; blank <= layout.line; blank++) lines.push("");
  }
  const text = lines.join("\n");
  const tokens = tokenize(text);
  const module = parse(text, "tlc", tokens);
  const recursive = new Set(
    module.units.flatMap((unit) =>
      unit.kind === "Recursive" ? unit.declarations.map((declaration) => declaration.name) : [],
    ),
  );
  for (const tree of trees) {
    tree.definition.isRecursive = recursive.has(tree.definition.name);
  }
  const texts = getModuleTexts(tokens, trees, layout);
  const definitions = trees.map((tree) => tree.definition);
  const recordFields = [...new Set([...module.recordFields, ...layout.recordFields])].sort();
  return {
    module: {
      ...module,
      definitions: mergeByLine(
        module.definitions,
        definitions,
        (definition) => definition.location.line,
      ),
      units: mergeByLine(
        module.units,
        definitions.map((definition): ModuleUnit => ({ kind: "Definition", definition })),
        getUnitLine,
      ),
      recordFields,
    },
    texts,
    trees: definitions,
    shipped: {
      lines: layout.positions.lines.subarray(0, layout.getCount()),
      columns: layout.positions.columns.subarray(0, layout.getCount()),
      endColumns: layout.positions.endColumns.subarray(0, layout.getCount()),
      trees: Int32Array.from(trees.flatMap((tree) => [tree.start, tree.end, tree.line])),
      recordFields,
    },
    length:
      parts.reduce((total, part) => total + (typeof part === "string" ? part.length : 0), 0) +
      layout.length +
      parts.length -
      1,
    getText: () => {
      let tree = 0;
      return parts
        .map((part) => {
          if (typeof part === "string") return part;
          const laidOut = trees[tree];
          tree += 1;
          return layout.print(laidOut.start, laidOut.end, laidOut.line);
        })
        .join("\n");
    },
  };
};
