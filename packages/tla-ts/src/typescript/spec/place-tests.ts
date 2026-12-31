import ts from "@typescript/typescript6";
import { getPackageName } from "./dom-names";
import { applyEdits } from "./dom-focus";
import { PLACE_OPERATORS } from "./library";
import { getUnitsOf } from "./units";

const MARK = "$tlaTsMarkPlaceTest";
const FOUND = "$tlaTsPlaceTest";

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

const getGlobal = (state: string, name: string) =>
  `Get(${state}, Intrinsic(${state}, "GlobalObject"), Str(${getUnitsOf(name)}))`;

export const READ_PLACE_TEST = `UnitsToString(Val(Get(s, Val(${getGlobal("s", FOUND)}), Str(${getUnitsOf("text")}))).value)`;

export const getPlaceTestDefinitions = (packages: readonly string[]) => [
  `${PLACE_OPERATORS.packages} == <<${packages.map(getUnitsOf).join(", ")}>>`,
  `${PLACE_OPERATORS.tested}(r, package) ==
  IF IsAbrupt(r) THEN r ELSE
  IF ~IsObject(Val(r)) THEN r ELSE
  IF O(r.s, Val(r)).class # "proxy" THEN r ELSE
  LET f == ${getGlobal("r.s", MARK)} IN
  Call(f.s, Val(f), Undefined, <<Val(r), Str(${PLACE_OPERATORS.packages}[package])>>)`,
  `${PLACE_OPERATORS.typeOf}(r, package) ==
  IF IsAbrupt(r) THEN r ELSE
  IF Val(r).type = "reference" /\\ IsUnresolvableReference(Val(r)) THEN TypeofThen(r) ELSE
  TypeofThen(${PLACE_OPERATORS.tested}(GetValue(r.s, Val(r)), package))`,
];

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

const TESTING_KINDS = new Set([
  ts.SyntaxKind.BinaryExpression,
  ts.SyntaxKind.CallExpression,
  ts.SyntaxKind.CaseClause,
  ts.SyntaxKind.ConditionalExpression,
  ts.SyntaxKind.DoStatement,
  ts.SyntaxKind.ForStatement,
  ts.SyntaxKind.IfStatement,
  ts.SyntaxKind.ParenthesizedExpression,
  ts.SyntaxKind.PrefixUnaryExpression,
  ts.SyntaxKind.SwitchStatement,
  ts.SyntaxKind.TypeOfExpression,
  ts.SyntaxKind.WhileStatement,
]);

const isUndefined = (node: ts.Expression) => ts.isIdentifier(node) && node.text === "undefined";

const isPossibleNumber = (node: ts.Expression) =>
  (ts.isIdentifier(node) && !isUndefined(node)) ||
  ts.isPropertyAccessExpression(node) ||
  ts.isElementAccessExpression(node) ||
  ts.isCallExpression(node) ||
  ts.isAwaitExpression(node) ||
  ts.isYieldExpression(node) ||
  (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken);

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

const isTestedBy = (parent: ts.Node, node: ts.Expression) => {
  if (ts.isBinaryExpression(parent)) {
    const operator = parent.operatorToken.kind;
    return operator === ts.SyntaxKind.AmpersandAmpersandToken ||
      operator === ts.SyntaxKind.BarBarToken
      ? parent.left === node
      : ORDER_OPERATORS.has(operator) ||
          (EQUALITY_OPERATORS.has(operator) &&
            !isNumberless(parent.left) &&
            !isNumberless(parent.right));
  }
  if (ts.isCallExpression(parent)) {
    return parent.expression !== node && isTestingCall(parent.expression);
  }
  if (ts.isConditionalExpression(parent) || ts.isForStatement(parent)) {
    return parent.condition === node;
  }
  if (ts.isPrefixUnaryExpression(parent)) {
    return parent.operator === ts.SyntaxKind.ExclamationToken;
  }
  if (ts.isTypeOfExpression(parent)) return isAskingForNumber(parent);
  if (ts.isSwitchStatement(parent)) {
    return parent.caseBlock.clauses.some(
      (clause) => ts.isCaseClause(clause) && !isNumberless(clause.expression),
    );
  }
  return (
    ts.isIfStatement(parent) ||
    ts.isWhileStatement(parent) ||
    ts.isDoStatement(parent) ||
    ts.isCaseClause(parent)
  );
};

const isPassingOn = (parent: ts.Node, child: ts.Node) => {
  if (ts.isParenthesizedExpression(parent)) return true;
  if (ts.isConditionalExpression(parent)) return parent.condition !== child;
  if (!ts.isBinaryExpression(parent)) return false;
  const operator = parent.operatorToken.kind;
  return (
    CHOICE_OPERATORS.has(operator) ||
    (operator === ts.SyntaxKind.CommaToken && parent.right === child)
  );
};

const isTested = (node: ts.Expression): boolean => {
  const parent = node.parent;
  return (
    isTestedBy(parent, node) ||
    (isPassingOn(parent, node) && ts.isExpression(parent) && isTested(parent))
  );
};

export const isPlaceTested = (node: ts.Expression) =>
  TESTING_KINDS.has(node.parent.kind) &&
  isPossibleNumber(node) &&
  isTested(node) &&
  ts.findAncestor(node, ts.isFunctionLike) !== undefined;

export const getMarkedPackage = (path: string) => {
  const name = getPackageName(path);
  return name === undefined || UNMARKED_PACKAGES.has(name) ? undefined : name;
};
