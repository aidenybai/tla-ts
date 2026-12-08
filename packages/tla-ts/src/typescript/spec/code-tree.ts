import {
  noteLetOwners,
  type Bound,
  type Definition,
  type ExceptPathStep,
  type Expression,
  type LetOwners,
  type ModuleUnit,
  type OperatorDefinition,
  type SourceLocation,
  type SourceRange,
} from "../../ast";
import { TlaUnsupportedError } from "../../errors";
import { LOCAL_RESOLUTION } from "../../resolve";
import { tokenize, type Token } from "../../lexer";
import { INFIX_OPERATORS, parenthesizedRanges, parseModuleTokens } from "../../parser";
import { formatString } from "../../printer";
import { TokenLocation } from "../../source-location";
import { getParsedTexts } from "../../tlc/order";
import { CODE_KINDS, type CodeNode, type CodeStore, getCodeStore } from "./code-store";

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

const MOST_INDENT = 6;

const INDENTS = MOST_INDENT + 2;

const getPlacementId = (
  indent: number,
  isParenthesized: boolean,
  innerIndent: number,
  blankIndent: number,
) =>
  (((indent + 1) * INDENTS + innerIndent + 1) * INDENTS + blankIndent + 1) * 2 +
  Number(isParenthesized);

const PLACEMENTS = Array.from(
  { length: INDENTS ** 3 * 2 },
  (_value, id) =>
    new Placement(
      id,
      Math.floor(id / (2 * INDENTS * INDENTS)) - 1,
      id % 2 === 1,
      (Math.floor(id / (2 * INDENTS)) % INDENTS) - 1,
      (Math.floor(id / 2) % INDENTS) - 1,
    ),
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

const caseOf = (arms: readonly (readonly [Operand, Operand])[], other?: Operand): Expression => {
  const caseArms = arms.map((arm) => ({
    condition: toExpression(arm[0]),
    body: toExpression(arm[1]),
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
  readonly resolution: StoredResolution | undefined;

  constructor(
    module: string,
    isLocating: boolean,
    capacity = 1024,
    resolution: StoredResolution | undefined = undefined,
  ) {
    this.resolution = resolution;
    this.positions = {
      module,
      lines: new Int32Array(capacity),
      columns: new Int32Array(capacity),
      endColumns: new Int32Array(capacity),
    };
    this.isLocating = isLocating;
    this.placements = new Int32Array(isLocating ? capacity : 0);
  }

  write(text: string, gap: number) {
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
    return this.texts.length;
  }

  getRange(start: number, end: number): SourceRange {
    const positions = this.positions;
    return {
      module: positions.module,
      start: { line: positions.lines[start], column: positions.columns[start] },
      end: { line: positions.lines[end], column: positions.endColumns[end] },
    };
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
    node.location = this.getLocation(token, start, this.texts.length - 1);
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
          expression.arms.map((arm) => [copy(arm.condition), copy(arm.body)] as const),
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
        arm.condition = writeExpression(arm.condition, SPACE, layout);
        layout.write("->", SPACE);
        arm.body = writeExpression(arm.body, SPACE, layout);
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

const resolveStoredName = (expression: Expression, node: CodeNode, layout: Layout) => {
  const resolution = layout.resolution;
  if (resolution === undefined) return expression;
  const key = resolution.keys[node];
  if (key === 0 || (expression.kind !== "Identifier" && expression.kind !== "Apply")) {
    return expression;
  }
  if (key === LOCAL_KEY) expression.resolution = LOCAL_RESOLUTION;
  else if (expression.kind === "Identifier") expression.name = resolution.texts[key - 1];
  else expression.operator = resolution.texts[key - 1];
  return expression;
};

const writeStoredExpression = (
  store: CodeStore,
  node: CodeNode,
  gap: number,
  layout: Layout,
): Expression => {
  const placement = PLACEMENTS[store.placements[node]];
  const first = placement.indent === SPACE ? gap : placement.indent;
  if (placement.blankIndent >= 0) layout.writeBlankLine(placement.blankIndent);
  if (placement.isParenthesized) {
    const open = layout.write("(", first);
    const expression = resolveStoredName(
      writeStoredTokens(store, node, NO_GAP, layout),
      node,
      layout,
    );
    const close = layout.write(")", NO_GAP);
    parenthesizedRanges.set(expression, layout.getRange(open, close));
    return expression;
  }
  return resolveStoredName(writeStoredTokens(store, node, first, layout), node, layout);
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
    case CODE_KINDS.If: {
      const keyword = layout.write("IF", gap);
      const condition = writeStoredExpression(store, store.getOperand(node, 0), SPACE, layout);
      layout.write("THEN", SPACE);
      const consequent = writeStoredExpression(store, store.getOperand(node, 1), SPACE, layout);
      layout.write("ELSE", SPACE);
      const alternative = writeStoredExpression(store, store.getOperand(node, 2), SPACE, layout);
      return located(ifThen(condition, consequent, alternative), keyword, keyword);
    }
    case CODE_KINDS.Case: {
      const innerIndent = PLACEMENTS[placement].innerIndent;
      const hasOther = store.names[node] === 1;
      const keyword = layout.write("CASE", gap);
      const arms: (readonly [Expression, Expression])[] = [];
      for (let arm = 0; arm < (count - (hasOther ? 1 : 0)) / 2; arm++) {
        if (arm > 0) layout.write("[]", innerIndent);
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
    case CODE_KINDS.Let: {
      const keyword = layout.write("LET", gap);
      const definitions: OperatorDefinition[] = [];
      for (let slot = first; slot < first + count - 1; slot++) {
        definitions.push(writeStoredDefinition(store, store.operands[slot], SPACE, layout));
      }
      layout.write("IN", PLACEMENTS[placement].innerIndent);
      const body = writeStoredExpression(store, store.getOperand(node, count - 1), SPACE, layout);
      return located(letIn(definitions, body), keyword, keyword);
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

const writeStoredDefinition = (
  store: CodeStore,
  node: CodeNode,
  gap: number,
  layout: Layout,
): OperatorDefinition => {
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
  const bodyStart = layout.getCount();
  const body = writeStoredExpression(store, store.getOperand(node, params), SPACE, layout);
  const definition = defineOperator(definitionName, paramNames, body);
  for (const [position, param] of definition.params.entries()) {
    param.location = layout.getLocation(
      paramTokens[position],
      paramTokens[position],
      paramTokens[position],
    );
  }
  definition.head = layout.getRange(name, head);
  definition.bodyRange = layout.getRange(bodyStart, layout.getCount() - 1);
  locateStored(definition, placement, name, name, layout);
  return definition;
};

export const printCodeDefinition = (definition: OperatorDefinition) => {
  const layout = new Layout("", false);
  writeDefinition(definition, NO_GAP, layout);
  return layout.print(0, layout.getCount(), 1);
};

class TokenWalk {
  readonly texts: string[] = [];
  readonly stringTokens: number[] = [];
  readonly stringValues: string[] = [];
  readonly recordFields: string[] = [];
  readonly heads: GrowingPositions;
  headCount = 0;
  markedToken = -1;
  markedHead = -1;
  line = 1;
  column = 1;
  length = 0;

  constructor(module: string) {
    this.heads = {
      module,
      lines: new Int32Array(16),
      columns: new Int32Array(16),
      endColumns: new Int32Array(16),
    };
  }

  write(text: string, gap: number) {
    if (gap === SPACE) {
      this.column += 1;
      this.length += 1;
    } else if (gap >= 0) {
      this.line += 1;
      this.column = gap + 1;
      this.length += gap + 1;
    }
    this.texts.push(text);
    this.column += text.length;
    this.length += text.length;
    if (this.texts.length - 1 === this.markedToken) this.markedHead = this.keep();
  }

  writeBlankLine(indent: number) {
    this.line += 1;
    this.length += indent + 1;
  }

  keep() {
    const index = this.headCount;
    const heads = this.heads;
    if (index === heads.lines.length) {
      heads.lines = grow(heads.lines);
      heads.columns = grow(heads.columns);
      heads.endColumns = grow(heads.endColumns);
    }
    const text = this.texts[this.texts.length - 1];
    heads.lines[index] = this.line;
    heads.columns[index] = this.column - text.length;
    heads.endColumns[index] = this.column - 1;
    this.headCount += 1;
    return index;
  }

  getRange(start: number, end: number): SourceRange {
    const heads = this.heads;
    return {
      module: heads.module,
      start: { line: heads.lines[start], column: heads.columns[start] },
      end: { line: heads.lines[end], column: heads.endColumns[end] },
    };
  }

  getLocation(head: number, end: number) {
    const heads = this.heads;
    const location = new TokenLocation(heads.lines[head], heads.columns[head], heads);
    location.setRange(head, end);
    return location;
  }
}

const walkStoredExpression = (
  store: CodeStore,
  node: CodeNode,
  gap: number,
  walk: TokenWalk,
): void => {
  const placement = PLACEMENTS[store.placements[node]];
  const first = placement.indent === SPACE ? gap : placement.indent;
  if (placement.blankIndent >= 0) walk.writeBlankLine(placement.blankIndent);
  if (placement.isParenthesized) {
    walk.write("(", first);
    walkStoredTokens(store, node, NO_GAP, walk);
    walk.write(")", NO_GAP);
    return;
  }
  walkStoredTokens(store, node, first, walk);
};

const walkStoredList = (store: CodeStore, start: number, end: number, walk: TokenWalk) => {
  for (let slot = start; slot < end; slot++) {
    if (slot > start) walk.write(",", NO_GAP);
    walkStoredExpression(store, store.operands[slot], slot === start ? NO_GAP : SPACE, walk);
  }
};

const walkStoredBounds = (
  store: CodeStore,
  start: number,
  end: number,
  walk: TokenWalk,
  gap: number,
) => {
  for (let slot = start; slot < end; slot++) {
    if (slot > start) walk.write(",", NO_GAP);
    const bound = store.operands[slot];
    walk.write(store.getName(bound), slot === start ? gap : SPACE);
    walk.write("\\in", SPACE);
    walkStoredExpression(store, store.getOperand(bound, 0), SPACE, walk);
  }
};

const walkStoredTokens = (store: CodeStore, node: CodeNode, gap: number, walk: TokenWalk): void => {
  const placement = store.placements[node];
  const first = store.firsts[node];
  const count = store.counts[node];
  switch (store.kinds[node]) {
    case CODE_KINDS.Number:
    case CODE_KINDS.Identifier:
      walk.write(store.getName(node), gap);
      return;
    case CODE_KINDS.String: {
      const value = store.getName(node);
      walk.write(formatString(value), gap);
      walk.stringTokens.push(walk.texts.length - 1);
      walk.stringValues.push(value);
      return;
    }
    case CODE_KINDS.ExceptAt:
      walk.write("@", gap);
      return;
    case CODE_KINDS.Apply: {
      const operator = store.getName(node);
      if (count === 2 && INFIX_OPERATORS.has(operator)) {
        walkStoredExpression(store, store.getOperand(node, 0), gap, walk);
        walk.write(operator, SPACE);
        walkStoredExpression(store, store.getOperand(node, 1), SPACE, walk);
        return;
      }
      if (count === 1 && (operator === "-." || operator === "~")) {
        walk.write(operator === "-." ? "-" : "~", gap);
        walkStoredExpression(store, store.getOperand(node, 0), NO_GAP, walk);
        return;
      }
      if (count === 1 && PREFIX_WORDS.has(operator)) {
        walk.write(operator, gap);
        walkStoredExpression(store, store.getOperand(node, 0), SPACE, walk);
        return;
      }
      walk.write(operator, gap);
      walk.write("(", NO_GAP);
      walkStoredList(store, first, first + count, walk);
      walk.write(")", NO_GAP);
      return;
    }
    case CODE_KINDS.If:
      walk.write("IF", gap);
      walkStoredExpression(store, store.getOperand(node, 0), SPACE, walk);
      walk.write("THEN", SPACE);
      walkStoredExpression(store, store.getOperand(node, 1), SPACE, walk);
      walk.write("ELSE", SPACE);
      walkStoredExpression(store, store.getOperand(node, 2), SPACE, walk);
      return;
    case CODE_KINDS.Case: {
      const innerIndent = PLACEMENTS[placement].innerIndent;
      const hasOther = store.names[node] === 1;
      walk.write("CASE", gap);
      for (let arm = 0; arm < (count - (hasOther ? 1 : 0)) / 2; arm++) {
        if (arm > 0) walk.write("[]", innerIndent);
        walkStoredExpression(store, store.getOperand(node, 2 * arm), SPACE, walk);
        walk.write("->", SPACE);
        walkStoredExpression(store, store.getOperand(node, 2 * arm + 1), SPACE, walk);
      }
      if (!hasOther) return;
      walk.write("[]", innerIndent);
      walk.write("OTHER", SPACE);
      walk.write("->", SPACE);
      walkStoredExpression(store, store.getOperand(node, count - 1), SPACE, walk);
      return;
    }
    case CODE_KINDS.Let:
      walk.write("LET", gap);
      for (let slot = first; slot < first + count - 1; slot++) {
        walkStoredDefinition(store, store.operands[slot], SPACE, walk);
      }
      walk.write("IN", PLACEMENTS[placement].innerIndent);
      walkStoredExpression(store, store.getOperand(node, count - 1), SPACE, walk);
      return;
    case CODE_KINDS.Units: {
      const text = store.getName(node);
      walk.write("<<", gap);
      for (let position = 0; position < text.length; position++) {
        if (position > 0) walk.write(",", NO_GAP);
        walk.write(String(text.charCodeAt(position)), position === 0 ? NO_GAP : SPACE);
      }
      walk.write(">>", NO_GAP);
      return;
    }
    case CODE_KINDS.Tuple:
    case CODE_KINDS.SetEnumeration: {
      const isTuple = store.kinds[node] === CODE_KINDS.Tuple;
      walk.write(isTuple ? "<<" : "{", gap);
      walkStoredList(store, first, first + count, walk);
      walk.write(isTuple ? ">>" : "}", NO_GAP);
      return;
    }
    case CODE_KINDS.Record:
      walk.write("[", gap);
      for (let slot = first; slot < first + count; slot++) {
        if (slot > first) walk.write(",", NO_GAP);
        const field = store.operands[slot];
        walk.write(store.getName(field), slot === first ? NO_GAP : SPACE);
        walk.recordFields.push(store.getName(field));
        walk.write("|->", SPACE);
        walkStoredExpression(store, store.getOperand(field, 0), SPACE, walk);
      }
      walk.write("]", NO_GAP);
      return;
    case CODE_KINDS.Except:
      walk.write("[", gap);
      walkStoredExpression(store, store.getOperand(node, 0), NO_GAP, walk);
      walk.write("EXCEPT", SPACE);
      for (let slot = first + 1; slot < first + count; slot++) {
        if (slot > first + 1) walk.write(",", NO_GAP);
        const update = store.operands[slot];
        const steps = store.counts[update] - 1;
        walk.write("!", SPACE);
        for (let index = 0; index < steps; index++) {
          const step = store.getOperand(update, index);
          if (store.kinds[step] === CODE_KINDS.FieldStep) {
            walk.write(".", NO_GAP);
            walk.write(store.getName(step), NO_GAP);
            continue;
          }
          walk.write("[", NO_GAP);
          walkStoredList(store, store.firsts[step], store.firsts[step] + store.counts[step], walk);
          walk.write("]", NO_GAP);
        }
        walk.write("=", SPACE);
        walkStoredExpression(store, store.getOperand(update, steps), SPACE, walk);
      }
      walk.write("]", NO_GAP);
      return;
    case CODE_KINDS.FunctionApplication:
      walkStoredExpression(store, store.getOperand(node, 0), gap, walk);
      walk.write("[", NO_GAP);
      walkStoredList(store, first + 1, first + count, walk);
      walk.write("]", NO_GAP);
      return;
    case CODE_KINDS.FieldAccess:
      walkStoredExpression(store, store.getOperand(node, 0), gap, walk);
      walk.write(".", NO_GAP);
      walk.write(store.getName(node), NO_GAP);
      return;
    case CODE_KINDS.FunctionConstruction:
      walk.write("[", gap);
      walkStoredBounds(store, first, first + count - 1, walk, NO_GAP);
      walk.write("|->", SPACE);
      walkStoredExpression(store, store.getOperand(node, count - 1), SPACE, walk);
      walk.write("]", NO_GAP);
      return;
    case CODE_KINDS.Exists:
      walk.write("\\E", gap);
      walkStoredBounds(store, first, first + count - 1, walk, SPACE);
      walk.write(":", SPACE);
      walkStoredExpression(store, store.getOperand(node, count - 1), SPACE, walk);
      return;
    default:
      throw new TlaUnsupportedError(`tla-ts can't print a node of kind ${store.kinds[node]}`);
  }
};

const walkStoredDefinition = (store: CodeStore, node: CodeNode, gap: number, walk: TokenWalk) => {
  const placement = PLACEMENTS[store.placements[node]];
  const params = store.counts[node] - 1;
  walk.write(store.getName(node), placement.indent === SPACE ? gap : placement.indent);
  for (let position = 0; position < params; position++) {
    walk.write(position === 0 ? "(" : ",", NO_GAP);
    walk.write(store.getName(store.getOperand(node, position)), position === 0 ? NO_GAP : SPACE);
  }
  if (params > 0) walk.write(")", NO_GAP);
  walk.write("==", SPACE);
  walkStoredExpression(store, store.getOperand(node, params), SPACE, walk);
};

export const getStoredCodeLength = (node: CodeNode) => {
  const walk = new TokenWalk("");
  walkStoredDefinition(getCodeStore(), node, NO_GAP, walk);
  return walk.length;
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

export class CodeShapes {
  items = new Int32Array(1 << 16);
  length = 0;
  readonly words = new Map<string, number>();

  add(item: number) {
    if (this.length === this.items.length) this.items = grow(this.items);
    this.items[this.length] = item;
    this.length += 1;
  }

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

  getHash(start: number) {
    let hash = 0x811c9dc5;
    for (let index = start; index < this.length; index++) {
      hash = Math.imul(hash ^ this.items[index], 0x01000193);
    }
    return hash;
  }

  isSame(start: number, end: number, otherStart: number, otherEnd: number) {
    if (end - start !== otherEnd - otherStart) return false;
    for (let index = 0; index < end - start; index++) {
      if (this.items[start + index] !== this.items[otherStart + index]) return false;
    }
    return true;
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

interface PartsWalk {
  readonly texts: string[];
  readonly stringTokens: number[];
  readonly stringValues: string[];
  readonly recordFields: string[];
  line: number;
  column: number;
  length: number;
}

// V8 would keep the text's tokens alive in getText's closure context if this were inlined.
const getModuleTexts = (tokens: Token[], trees: readonly LaidOutTree[], walk: PartsWalk) => {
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
    for (let index = tree.start; index < tree.end; index++) parsed.add(walk.texts[index]);
    while (
      stringPosition < walk.stringTokens.length &&
      walk.stringTokens[stringPosition] < tree.end
    ) {
      strings.add(walk.stringValues[stringPosition]);
      stringPosition += 1;
    }
  }
  addTokens(tokens.length);
  return { parsed: [...parsed], strings: [...strings] };
};

export const layOutModule = (name: string, parts: readonly (string | OperatorDefinition)[]) => {
  const layout = new Layout(name, true);
  return layOutParts(
    parts,
    layout,
    (definition) => {
      writeDefinition(definition, NO_GAP, layout);
      return definition;
    },
    (_definition, laidOut) => layout.print(laidOut.start, laidOut.end, laidOut.line),
  );
};

const UNBUILT_BODY = ref("");

export const LOCAL_KEY = -1;

export interface StoredResolution {
  keys: Int32Array;
  texts: string[];
}

export interface StoredBodies {
  store: CodeStore;
  unbuilt: Map<Definition, CodeNode>;
  walks: Map<Definition, () => void>;
  resolution: StoredResolution | undefined;
  letOwners: LetOwners;
}

export interface StoredDefinition {
  store: CodeStore;
  resolution: StoredResolution;
  node: CodeNode;
}

export const getStoredDefinition = (
  storedModules: readonly StoredBodies[],
  definition: Definition,
): StoredDefinition | undefined => {
  for (const bodies of storedModules) {
    const node = bodies.unbuilt.get(definition);
    if (node !== undefined && bodies.resolution !== undefined) {
      return { store: bodies.store, resolution: bodies.resolution, node };
    }
  }
  return undefined;
};

export const getStoredBody = (stored: StoredDefinition) =>
  stored.store.getOperand(stored.node, stored.store.counts[stored.node] - 1);

export const getStoredName = (stored: StoredDefinition, node: CodeNode) => {
  const key = stored.resolution.keys[node];
  return key === 0
    ? undefined
    : key === LOCAL_KEY
      ? stored.store.getName(node)
      : stored.resolution.texts[key - 1];
};

export const getStoredChildren = (store: CodeStore, node: CodeNode) => {
  const first = store.firsts[node];
  const end = first + store.counts[node];
  const children: CodeNode[] = [];
  switch (store.kinds[node]) {
    case CODE_KINDS.Number:
    case CODE_KINDS.String:
    case CODE_KINDS.Identifier:
    case CODE_KINDS.ExceptAt:
    case CODE_KINDS.Units:
      return children;
    case CODE_KINDS.Record:
      for (let slot = first; slot < end; slot++) {
        children.push(store.getOperand(store.operands[slot], 0));
      }
      return children;
    case CODE_KINDS.FunctionConstruction:
    case CODE_KINDS.Exists:
      for (let slot = first; slot < end - 1; slot++) {
        children.push(store.getOperand(store.operands[slot], 0));
      }
      children.push(store.operands[end - 1]);
      return children;
    case CODE_KINDS.Except:
      children.push(store.operands[first]);
      for (let slot = first + 1; slot < end; slot++) {
        const update = store.operands[slot];
        const steps = store.counts[update] - 1;
        for (let position = 0; position < steps; position++) {
          const step = store.getOperand(update, position);
          if (store.kinds[step] !== CODE_KINDS.IndexStep) continue;
          const stepFirst = store.firsts[step];
          for (let index = stepFirst; index < stepFirst + store.counts[step]; index++) {
            children.push(store.operands[index]);
          }
        }
        children.push(store.getOperand(update, steps));
      }
      return children;
    case CODE_KINDS.Let:
      for (let slot = first; slot < end - 1; slot++) {
        const inner = store.operands[slot];
        children.push(store.getOperand(inner, store.counts[inner] - 1));
      }
      children.push(store.operands[end - 1]);
      return children;
    default:
      for (let slot = first; slot < end; slot++) children.push(store.operands[slot]);
      return children;
  }
};

const deferBody = (definition: OperatorDefinition, bodies: StoredBodies, build: () => Expression) =>
  Object.defineProperty(definition, "body", {
    get: () => {
      bodies.unbuilt.delete(definition);
      const body = build();
      definition.body = body;
      noteLetOwners(definition, bodies.letOwners);
      const walk = bodies.walks.get(definition);
      if (walk !== undefined) {
        bodies.walks.delete(definition);
        walk();
      }
      return body;
    },
    set: (body: Expression) => {
      Object.defineProperty(definition, "body", {
        value: body,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    },
    enumerable: true,
    configurable: true,
  });

const writeStoredModuleDefinition = (
  store: CodeStore,
  node: CodeNode,
  line: number,
  layout: Layout,
) => {
  layout.line = line;
  layout.column = 1;
  return writeStoredDefinition(store, node, NO_GAP, layout);
};

const walkStoredModuleDefinition = (
  store: CodeStore,
  node: CodeNode,
  module: string,
  walk: TokenWalk,
  bodies: StoredBodies,
): OperatorDefinition => {
  const line = walk.line;
  const start = walk.texts.length;
  const placement = PLACEMENTS[store.placements[node]];
  const params = store.counts[node] - 1;
  const definitionName = store.getName(node);
  walk.write(definitionName, placement.indent === SPACE ? NO_GAP : placement.indent);
  const name = walk.keep();
  const paramNames: string[] = [];
  const paramHeads: number[] = [];
  for (let position = 0; position < params; position++) {
    walk.write(position === 0 ? "(" : ",", NO_GAP);
    paramNames.push(store.getName(store.getOperand(node, position)));
    walk.write(paramNames[position], position === 0 ? NO_GAP : SPACE);
    paramHeads.push(walk.keep());
  }
  if (params > 0) walk.write(")", NO_GAP);
  const head = params > 0 ? walk.keep() : name;
  walk.write("==", SPACE);
  walk.markedToken = walk.texts.length;
  walkStoredExpression(store, store.getOperand(node, params), SPACE, walk);
  const bodyStart = walk.markedHead;
  const end = walk.keep();
  const definition: OperatorDefinition = {
    kind: "Operator",
    name: definitionName,
    params: paramNames.map((param, position) => ({
      name: param,
      arity: 0,
      location: walk.getLocation(paramHeads[position], paramHeads[position]),
    })),
    head: walk.getRange(name, head),
    body: UNBUILT_BODY,
    bodyRange: walk.getRange(bodyStart, end),
    isLocal: false,
    isRecursive: false,
    location: walk.getLocation(name, end),
  };
  const count = walk.texts.length - start;
  bodies.unbuilt.set(definition, node);
  return deferBody(
    definition,
    bodies,
    () =>
      writeStoredModuleDefinition(
        store,
        node,
        line,
        new Layout(module, true, count, bodies.resolution),
      ).body,
  );
};

export const layOutStoredModule = (name: string, parts: readonly (string | CodeNode)[]) => {
  const store = getCodeStore();
  const bodies: StoredBodies = {
    store,
    unbuilt: new Map(),
    walks: new Map(),
    resolution: undefined,
    letOwners: new WeakMap(),
  };
  const laidOut = layOutParts(
    parts,
    new TokenWalk(name),
    (node, walk) => walkStoredModuleDefinition(store, node, name, walk, bodies),
    (node, part) => {
      const layout = new Layout(name, false, part.end - part.start);
      writeStoredModuleDefinition(store, node, part.line, layout);
      return layout.print(0, layout.getCount(), part.line);
    },
  );
  return { ...laidOut, bodies };
};

const layOutParts = <Tree, Walk extends PartsWalk>(
  parts: readonly (string | Tree)[],
  walk: Walk,
  writeTree: (tree: Tree, walk: Walk) => OperatorDefinition,
  printTree: (tree: Tree, laidOut: LaidOutTree) => string,
) => {
  const lines: string[] = [];
  const trees: LaidOutTree[] = [];
  for (const part of parts) {
    if (typeof part === "string") {
      for (const partLine of part.split("\n")) lines.push(partLine);
      continue;
    }
    walk.line = lines.length + 1;
    walk.column = 1;
    const start = walk.texts.length;
    const definition = writeTree(part, walk);
    trees.push({ definition, start, end: walk.texts.length, line: lines.length + 1 });
    for (let blank = lines.length + 1; blank <= walk.line; blank++) lines.push("");
  }
  const text = lines.join("\n");
  const tokens = tokenize(text);
  const module = parseModuleTokens(text, tokens);
  const recursive = new Set(
    module.units.flatMap((unit) =>
      unit.kind === "Recursive" ? unit.declarations.map((declaration) => declaration.name) : [],
    ),
  );
  for (const tree of trees) {
    tree.definition.isRecursive = recursive.has(tree.definition.name);
  }
  const texts = getModuleTexts(tokens, trees, walk);
  const definitions = trees.map((tree) => tree.definition);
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
      recordFields: [...new Set([...module.recordFields, ...walk.recordFields])].sort(),
    },
    texts,
    trees: definitions,
    length:
      parts.reduce((total, part) => total + (typeof part === "string" ? part.length : 0), 0) +
      walk.length +
      parts.length -
      1,
    getText: () => {
      let tree = 0;
      return parts
        .map((part) => {
          if (typeof part === "string") return part;
          const laidOut = trees[tree];
          tree += 1;
          return printTree(part, laidOut);
        })
        .join("\n");
    },
  };
};
