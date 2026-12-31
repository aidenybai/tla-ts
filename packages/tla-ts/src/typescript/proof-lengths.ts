import ts from "@typescript/typescript6";
import { skipOuter } from "./proof-translate";

const Kind = ts.SyntaxKind;

/** The length that every write to an array keeps, and the lengths inside it. */
export interface Lengths {
  length?: number;
  elements?: Lengths;
  fields?: ReadonlyMap<string, Lengths>;
}

interface Path {
  root: ts.Identifier;
  keys: readonly string[];
  /** The index that the last key stands for. */
  index?: ts.Expression;
}

const UNKNOWN: Lengths = {};

const ELEMENT = "[]";

const RESIZERS: ReadonlySet<string> = new Set(["push", "pop", "shift", "unshift"]);

const joinLengths = (left: Lengths, right: Lengths): Lengths => ({
  length: left.length === right.length ? left.length : undefined,
  elements:
    left.elements === undefined || right.elements === undefined
      ? undefined
      : joinLengths(left.elements, right.elements),
  fields: new Map(
    [...(left.fields ?? [])].flatMap((field) => {
      const other = right.fields?.get(field[0]);
      return other === undefined ? [] : [[field[0], joinLengths(field[1], other)]];
    }),
  ),
});

const getPath = (node: ts.Expression): Path | undefined => {
  const inner = skipOuter(node);
  if (ts.isIdentifier(inner)) return { root: inner, keys: [] };
  if (ts.isPropertyAccessExpression(inner)) {
    const path = getPath(inner.expression);
    return path && { root: path.root, keys: [...path.keys, inner.name.text] };
  }
  if (ts.isElementAccessExpression(inner)) {
    const path = getPath(inner.expression);
    return (
      path && {
        root: path.root,
        keys: [...path.keys, ELEMENT],
        index: inner.argumentExpression,
      }
    );
  }
  return undefined;
};

const getWrittenLengths = (node: ts.Expression, target: string, current: Lengths): Lengths => {
  const inner = skipOuter(node);
  if (inner.getText() === target) return current;
  if (ts.isConditionalExpression(inner)) {
    return joinLengths(
      getWrittenLengths(inner.whenTrue, target, current),
      getWrittenLengths(inner.whenFalse, target, current),
    );
  }
  if (ts.isArrayLiteralExpression(inner)) {
    if (inner.elements.length === 0 || inner.elements.some(ts.isSpreadElement)) return UNKNOWN;
    return {
      length: inner.elements.length,
      elements: inner.elements
        .map((element) => getWrittenLengths(element, target, current))
        .reduce(joinLengths),
    };
  }
  if (ts.isObjectLiteralExpression(inner)) {
    return {
      fields: new Map(
        inner.properties.flatMap((property) =>
          ts.isPropertyAssignment(property) && ts.isIdentifier(property.name)
            ? [[property.name.text, getWrittenLengths(property.initializer, target, current)]]
            : [],
        ),
      ),
    };
  }
  return ts.isCallExpression(inner) &&
    ts.isPropertyAccessExpression(inner.expression) &&
    inner.expression.name.text === "map" &&
    inner.expression.expression.getText() === target
    ? { length: current.length }
    : UNKNOWN;
};

const changeLengths = (
  lengths: Lengths,
  keys: readonly string[],
  change: (current: Lengths) => Lengths,
): Lengths => {
  if (keys.length === 0) return change(lengths);
  if (keys[0] === ELEMENT) {
    return lengths.elements === undefined
      ? lengths
      : { ...lengths, elements: changeLengths(lengths.elements, keys.slice(1), change) };
  }
  const field = lengths.fields?.get(keys[0]);
  return field === undefined
    ? lengths
    : {
        ...lengths,
        fields: new Map(lengths.fields).set(keys[0], changeLengths(field, keys.slice(1), change)),
      };
};

const readsLength = (node: ts.Node): boolean =>
  (ts.isPropertyAccessExpression(node) && node.name.text === "length") ||
  ts.forEachChild(node, readsLength) === true;

const mayReachLength = (index: ts.Expression) => {
  const owner = ts.findAncestor(index, ts.isFunctionLike);
  const text = index.getText();
  const visit = (node: ts.Node): boolean => {
    if (ts.isBinaryExpression(node)) {
      const operator = node.operatorToken.kind;
      const isLeft = node.left.getText() === text && readsLength(node.right);
      const isRight = node.right.getText() === text && readsLength(node.left);
      if (
        (isLeft && (operator === Kind.GreaterThanToken || operator === Kind.LessThanEqualsToken)) ||
        (isRight && (operator === Kind.LessThanToken || operator === Kind.GreaterThanEqualsToken))
      ) {
        return true;
      }
    }
    return ts.forEachChild(node, visit) === true;
  };
  return owner !== undefined && visit(owner);
};

const canGrow = (index: ts.Expression, length: number | undefined) => {
  const inner = skipOuter(index);
  if (ts.isNumericLiteral(inner)) return length === undefined || Number(inner.text) >= length;
  return (
    mayReachLength(inner) ||
    (readsLength(inner) &&
      !(ts.isBinaryExpression(inner) && inner.operatorToken.kind === Kind.MinusToken))
  );
};

/** Finds the lengths that no write to the state changes. The type invariant claims them, so the proof fails where one is wrong. */
export const findLengths = (
  files: readonly ts.SourceFile[],
  variables: readonly { symbol: ts.Symbol; node: ts.VariableDeclaration }[],
  getSymbol: (node: ts.Node) => ts.Symbol | undefined,
): ReadonlyMap<ts.Symbol, Lengths> => {
  const found = new Map(
    variables.map((variable): [ts.Symbol, Lengths] => [
      variable.symbol,
      variable.node.initializer === undefined
        ? UNKNOWN
        : getWrittenLengths(variable.node.initializer, "", UNKNOWN),
    ]),
  );
  const change = (path: Path, keys: readonly string[], getNext: (current: Lengths) => Lengths) => {
    const symbol = getSymbol(path.root);
    const lengths = symbol && found.get(symbol);
    if (symbol !== undefined && lengths !== undefined) {
      found.set(symbol, changeLengths(lengths, keys, getNext));
    }
  };
  const visit = (node: ts.Node) => {
    ts.forEachChild(node, visit);
    const isCall = ts.isCallExpression(node);
    if (
      !isCall &&
      !(
        ts.isBinaryExpression(node) &&
        node.operatorToken.kind >= Kind.FirstAssignment &&
        node.operatorToken.kind <= Kind.LastAssignment
      )
    ) {
      return;
    }
    const target = isCall ? node.expression : node.left;
    const path = getPath(target);
    const key = path?.keys.at(-1);
    if (path === undefined) return;
    const container = path.keys.slice(0, -1);
    if (isCall) {
      if (key !== undefined && RESIZERS.has(key)) change(path, container, () => UNKNOWN);
      return;
    }
    const index = path.index;
    if (key === "length") change(path, container, () => UNKNOWN);
    if (index !== undefined) {
      change(path, container, (current) =>
        canGrow(index, current.length) ? { ...current, length: undefined } : current,
      );
    }
    change(path, path.keys, (current) =>
      joinLengths(current, getWrittenLengths(node.right, target.getText(), current)),
    );
  };
  for (const file of files) visit(file);
  return found;
};
