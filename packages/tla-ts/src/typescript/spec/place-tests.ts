import ts from "@typescript/typescript6";
import { getPackageName } from "./dom-names";
import { applyEdits } from "./dom-focus";
import { COORDINATES } from "./react";

interface TextEdit {
  position: number;
  /** Puts what opens an outer expression before what opens an inner one, and closes them the other way round. */
  order: number;
  text: string;
}

export interface PlaceMarking {
  /** Has a package's file named a coordinate of a click. */
  isNeeded: boolean;
  /** Was a package's file read before one named a coordinate. */
  hasUnmarked: boolean;
}

const MARK = "$tlaTsMarkPlaceTest";
const FOUND = "$tlaTsPlaceTest";

/** Has a DOM model record the first test that a package runs on where a click happened. */
export const addPlaceTests = (model: string) =>
  applyEdits(model, [
    [
      "const CLICK = {",
      `const places = new Map();
const placeTest = { text: "" };
Object.defineProperty(globalThis, "${FOUND}", { value: placeTest });
Object.defineProperty(globalThis, "${MARK}", {
  value: (value, packageName) => {
    if (placeTest.text === "" && places.has(value)) placeTest.text = \`\${packageName} tests \${places.get(value)}\`;
    return value;
  },
});

const CLICK = {`,
    ],
    [
      "  CLICK[name] = new Proxy({}, { get: () => INTERFACES.click[name] });",
      `{
  CLICK[name] = new Proxy({}, { get: () => (placeTest.text === "" ? INTERFACES.click[name] : () => 0) });
  places.set(CLICK[name], name);
}`,
    ],
  ]);

/** Has the driver's view hold the test that addPlaceTests records, after the event and the page. */
export const showPlaceTest = (driver: string) =>
  applyEdits(driver, [["$tlaTsDomHtml()];", `$tlaTsDomHtml(), globalThis.${FOUND}.text];`]]);

const UNMARKED_PACKAGES = new Set(["react", "react-dom", "scheduler"]);
const NUMBER_TESTS = new Set(["isFinite", "isInteger", "isNaN", "isSafeInteger"]);
const SEARCH_METHODS = new Set(["has", "includes", "indexOf", "lastIndexOf"]);
const EQUALITY_OPERATORS = new Set([
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
]);
const ORDER_OPERATORS = new Set([
  ts.SyntaxKind.LessThanToken,
  ts.SyntaxKind.LessThanEqualsToken,
  ts.SyntaxKind.GreaterThanToken,
  ts.SyntaxKind.GreaterThanEqualsToken,
]);
const CHOICE_OPERATORS = new Set([
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
]);

const isUndefined = (node: ts.Expression) => ts.isIdentifier(node) && node.text === "undefined";

const getPossibleNumbers = (node: ts.Expression): ts.Expression[] => {
  if (ts.isParenthesizedExpression(node)) return getPossibleNumbers(node.expression);
  if (ts.isConditionalExpression(node)) {
    return [...getPossibleNumbers(node.whenTrue), ...getPossibleNumbers(node.whenFalse)];
  }
  if (ts.isBinaryExpression(node)) {
    const operator = node.operatorToken.kind;
    if (CHOICE_OPERATORS.has(operator))
      return [...getPossibleNumbers(node.left), ...getPossibleNumbers(node.right)];
    if (operator === ts.SyntaxKind.CommaToken) return getPossibleNumbers(node.right);
    return operator === ts.SyntaxKind.EqualsToken ? [node] : [];
  }
  return (ts.isIdentifier(node) && !isUndefined(node)) ||
    ts.isPropertyAccessExpression(node) ||
    ts.isElementAccessExpression(node) ||
    ts.isCallExpression(node) ||
    ts.isAwaitExpression(node) ||
    ts.isYieldExpression(node)
    ? [node]
    : [];
};

const isNumberless = (node: ts.Expression): boolean =>
  ts.isParenthesizedExpression(node)
    ? isNumberless(node.expression)
    : ts.isStringLiteralLike(node) ||
      ts.isTemplateExpression(node) ||
      ts.isTypeOfExpression(node) ||
      ts.isVoidExpression(node) ||
      isUndefined(node) ||
      node.kind === ts.SyntaxKind.NullKeyword ||
      node.kind === ts.SyntaxKind.TrueKeyword ||
      node.kind === ts.SyntaxKind.FalseKeyword;

const isAskingForNumber = (node: ts.TypeOfExpression) => {
  const parent = node.parent;
  if (!ts.isBinaryExpression(parent) || !EQUALITY_OPERATORS.has(parent.operatorToken.kind)) {
    return true;
  }
  const other = parent.left === node ? parent.right : parent.left;
  return !ts.isStringLiteralLike(other) || other.text === "number" || other.text === "object";
};

const isTestingCall = (callee: ts.Expression) =>
  ts.isPropertyAccessExpression(callee)
    ? SEARCH_METHODS.has(callee.name.text) ||
      (ts.isIdentifier(callee.expression) &&
        ((callee.expression.text === "Number" && NUMBER_TESTS.has(callee.name.text)) ||
          (callee.expression.text === "Object" && callee.name.text === "is")))
    : ts.isIdentifier(callee) && callee.text === "Boolean";

const getTested = (node: ts.Node): readonly ts.Expression[] => {
  if (ts.isIfStatement(node) || ts.isWhileStatement(node) || ts.isDoStatement(node)) {
    return [node.expression];
  }
  if (ts.isForStatement(node)) return node.condition === undefined ? [] : [node.condition];
  if (ts.isConditionalExpression(node)) return [node.condition];
  if (ts.isPrefixUnaryExpression(node)) {
    return node.operator === ts.SyntaxKind.ExclamationToken ? [node.operand] : [];
  }
  if (ts.isTypeOfExpression(node)) return isAskingForNumber(node) ? [node.expression] : [];
  if (ts.isSwitchStatement(node)) {
    const cases = node.caseBlock.clauses.flatMap((clause) =>
      ts.isCaseClause(clause) && !isNumberless(clause.expression) ? [clause.expression] : [],
    );
    return cases.length === 0 ? [] : [node.expression, ...cases];
  }
  if (ts.isCallExpression(node)) return isTestingCall(node.expression) ? node.arguments : [];
  if (!ts.isBinaryExpression(node)) return [];
  const operator = node.operatorToken.kind;
  if (operator === ts.SyntaxKind.AmpersandAmpersandToken || operator === ts.SyntaxKind.BarBarToken)
    return [node.left];
  return ORDER_OPERATORS.has(operator) ||
    (EQUALITY_OPERATORS.has(operator) && !isNumberless(node.left) && !isNumberless(node.right))
    ? [node.left, node.right]
    : [];
};

const markPlaceTests = (packageName: string, path: string, text: string) => {
  const sourceFile = ts.createSourceFile(path, text, ts.ScriptTarget.ESNext, true);
  const marked = new Set<ts.Expression>();
  const edits: TextEdit[] = [];
  const wrap = (node: ts.Node, opening: string, closing: string) => {
    const order = edits.length + 1;
    edits.push(
      { position: node.getStart(sourceFile), order, text: opening },
      { position: node.end, order: -order, text: closing },
    );
  };
  const visit = (node: ts.Node) => {
    for (const held of getTested(node).flatMap(getPossibleNumbers)) {
      if (marked.has(held)) continue;
      marked.add(held);
      if (ts.isTypeOfExpression(node) && ts.isIdentifier(held)) {
        const plain = `typeof ${held.text}`;
        wrap(node, `(${plain} === "object" ? `, ` : ${plain})`);
      }
      wrap(held, `${MARK}(`, `, ${JSON.stringify(packageName)})`);
    }
  };
  const functions: ts.Node[] = [];
  const outside: ts.Node[] = [sourceFile];
  for (let node = outside.pop(); node !== undefined; node = outside.pop()) {
    if (ts.isFunctionLike(node)) functions.push(node);
    else ts.forEachChild(node, (child) => void outside.push(child));
  }
  for (let node = functions.pop(); node !== undefined; node = functions.pop()) {
    visit(node);
    ts.forEachChild(node, (child) => void functions.push(child));
  }
  const sorted = edits.toSorted(
    (left, right) => left.position - right.position || left.order - right.order,
  );
  return sorted
    .map(
      (edit, index) =>
        `${text.slice(index === 0 ? 0 : sorted[index - 1].position, edit.position)}${edit.text}`,
    )
    .concat(text.slice(sorted.at(-1)?.position ?? 0))
    .join("");
};

/** The code of a package's file, which hands each value that a function of it tests to the DOM model once a package names a coordinate. */
export const readMarked = (marking: PlaceMarking, path: string, text: string) => {
  const packageName = getPackageName(path);
  if (packageName === undefined || UNMARKED_PACKAGES.has(packageName) || path.endsWith(".json")) {
    return text;
  }
  marking.isNeeded ||= COORDINATES.some((name) => text.includes(name));
  if (marking.isNeeded) return markPlaceTests(packageName, path, text);
  marking.hasUnmarked = true;
  return text;
};
