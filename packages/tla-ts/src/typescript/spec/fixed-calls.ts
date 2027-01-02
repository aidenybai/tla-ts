import ts from "@typescript/typescript6";
import { skipCasts } from "../context";
import { isPrimitiveType } from "../proof-domains";

type FixedValue = "primitive" | ts.Type;

interface FixedFunction {
  readonly node: ts.ArrowFunction | ts.FunctionExpression;
  readonly values: readonly (FixedValue | undefined)[];
}

const PURE_OPERATORS = new Set([
  ts.SyntaxKind.PlusToken,
  ts.SyntaxKind.MinusToken,
  ts.SyntaxKind.AsteriskToken,
  ts.SyntaxKind.AsteriskAsteriskToken,
  ts.SyntaxKind.SlashToken,
  ts.SyntaxKind.PercentToken,
  ts.SyntaxKind.AmpersandToken,
  ts.SyntaxKind.BarToken,
  ts.SyntaxKind.CaretToken,
  ts.SyntaxKind.LessThanLessThanToken,
  ts.SyntaxKind.GreaterThanGreaterThanToken,
  ts.SyntaxKind.GreaterThanGreaterThanGreaterThanToken,
  ts.SyntaxKind.LessThanToken,
  ts.SyntaxKind.LessThanEqualsToken,
  ts.SyntaxKind.GreaterThanToken,
  ts.SyntaxKind.GreaterThanEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
]);

const isLiteral = (node: ts.Expression): boolean =>
  ts.isNumericLiteral(node) ||
  ts.isBigIntLiteral(node) ||
  ts.isStringLiteral(node) ||
  ts.isNoSubstitutionTemplateLiteral(node) ||
  node.kind === ts.SyntaxKind.TrueKeyword ||
  node.kind === ts.SyntaxKind.FalseKeyword ||
  node.kind === ts.SyntaxKind.NullKeyword;

const getConstInitializer = (declaration: ts.Node | undefined) =>
  declaration !== undefined &&
  ts.isVariableDeclaration(declaration) &&
  ts.isIdentifier(declaration.name) &&
  (declaration.parent.flags & ts.NodeFlags.Const) !== 0 &&
  declaration.initializer !== undefined
    ? skipCasts(declaration.initializer)
    : undefined;

const SK_IDENTIFIER = ts.SyntaxKind.Identifier;
const UNFIXED_KINDS = new Set([
  ts.SyntaxKind.ArrayLiteralExpression,
  ts.SyntaxKind.ArrowFunction,
  ts.SyntaxKind.AwaitExpression,
  ts.SyntaxKind.ElementAccessExpression,
  ts.SyntaxKind.FunctionExpression,
  ts.SyntaxKind.NewExpression,
  ts.SyntaxKind.ObjectLiteralExpression,
  ts.SyntaxKind.ThisKeyword,
]);

const hasUnfixedPart = (node: ts.Node): boolean =>
  UNFIXED_KINDS.has(node.kind) ||
  (ts.isCallExpression(node) && node.expression.kind !== SK_IDENTIFIER) ||
  (ts.forEachChild(node, hasUnfixedPart) ?? false);

const getArgumentValue = (type: ts.Type | undefined): FixedValue | undefined => {
  if (type === undefined || isPrimitiveType(type)) return "primitive";
  return (type.flags & ts.TypeFlags.Object) !== 0 ? type : undefined;
};

export const isFixedCall = (
  declaration: ts.Node,
  types: readonly ts.Type[],
  checker: ts.TypeChecker,
  getSymbol: (node: ts.Node) => ts.Symbol | undefined,
): boolean => {
  const checked = getConstInitializer(declaration);
  if (
    checked === undefined ||
    !(ts.isArrowFunction(checked) || ts.isFunctionExpression(checked)) ||
    hasUnfixedPart(checked.body)
  ) {
    return false;
  }
  const open = new Set<ts.Node>();
  const proved: FixedFunction[] = [];
  const getConstant = (node: ts.Identifier) => {
    const symbol = getSymbol(node);
    return getConstInitializer(
      (symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0
        ? checker.getAliasedSymbol(symbol)
        : symbol
      )?.valueDeclaration,
    );
  };
  const getFieldValue = (record: ts.Type, name: string): FixedValue | undefined => {
    const field = checker.getPropertyOfType(record, name);
    return field?.declarations?.every(
      (written) => ts.isPropertySignature(written) && !written.getSourceFile().isDeclarationFile,
    ) === true && (field.flags & ts.SymbolFlags.Optional) === 0
      ? getArgumentValue(checker.getTypeOfSymbol(field))
      : undefined;
  };
  const isFixedFunction = (
    node: ts.Expression | undefined,
    values: readonly (FixedValue | undefined)[],
  ): boolean => {
    if (
      node === undefined ||
      !(ts.isArrowFunction(node) || ts.isFunctionExpression(node)) ||
      node.asteriskToken !== undefined ||
      node.modifiers !== undefined ||
      open.has(node)
    ) {
      return false;
    }
    if (
      proved.some(
        (known) =>
          known.node === node &&
          known.values.length === values.length &&
          known.values.every((value, index) => value === values[index]),
      )
    ) {
      return true;
    }
    const locals = new Map<ts.Symbol, FixedValue>();
    const setLocal = (name: ts.BindingName, value: FixedValue | undefined): boolean => {
      const symbol = ts.isIdentifier(name) ? getSymbol(name) : undefined;
      if (symbol === undefined) return false;
      if (value !== undefined) locals.set(symbol, value);
      return true;
    };
    const isPrimitiveLocal = (target: ts.Expression): boolean => {
      const symbol = ts.isIdentifier(target) ? getSymbol(target) : undefined;
      return symbol !== undefined && locals.get(symbol) === "primitive";
    };
    const isPrimitive = (expression: ts.Expression) => getValue(expression) === "primitive";
    const isPrimitiveExpression = (expression: ts.Expression): boolean => {
      if (isLiteral(expression)) return true;
      if (ts.isPrefixUnaryExpression(expression)) {
        return expression.operator === ts.SyntaxKind.PlusPlusToken ||
          expression.operator === ts.SyntaxKind.MinusMinusToken
          ? isPrimitiveLocal(expression.operand)
          : isPrimitive(expression.operand);
      }
      if (ts.isPostfixUnaryExpression(expression)) return isPrimitiveLocal(expression.operand);
      if (ts.isTypeOfExpression(expression)) return isPrimitive(expression.expression);
      if (ts.isTemplateExpression(expression)) {
        return expression.templateSpans.every((span) => isPrimitive(span.expression));
      }
      if (ts.isConditionalExpression(expression)) {
        return (
          isPrimitive(expression.condition) &&
          isPrimitive(expression.whenTrue) &&
          isPrimitive(expression.whenFalse)
        );
      }
      if (ts.isBinaryExpression(expression)) {
        const operator = expression.operatorToken.kind;
        const isAssignment =
          operator >= ts.SyntaxKind.FirstAssignment && operator <= ts.SyntaxKind.LastAssignment;
        return (
          isPrimitive(expression.right) &&
          (isAssignment
            ? isPrimitiveLocal(expression.left)
            : PURE_OPERATORS.has(operator) && isPrimitive(expression.left))
        );
      }
      return (
        ts.isCallExpression(expression) &&
        expression.questionDotToken === undefined &&
        ts.isIdentifier(expression.expression) &&
        isFixedCallee(expression.expression, expression.arguments)
      );
    };
    const isFixedCallee = (callee: ts.Identifier, passed: readonly ts.Expression[]): boolean => {
      const inner = passed.map(getValue);
      return !inner.includes(undefined) && isFixedFunction(getConstant(callee), inner);
    };
    const getValue = (written: ts.Expression): FixedValue | undefined => {
      const expression = skipCasts(written);
      if (ts.isIdentifier(expression)) {
        const symbol = getSymbol(expression);
        const local = symbol === undefined ? undefined : locals.get(symbol);
        if (local !== undefined) return local;
        const constant = getConstant(expression);
        return (constant !== undefined && isLiteral(constant)) ||
          (expression.text === "undefined" && symbol?.declarations === undefined)
          ? "primitive"
          : undefined;
      }
      if (ts.isPropertyAccessExpression(expression)) {
        const record =
          expression.questionDotToken === undefined ? getValue(expression.expression) : undefined;
        return record === undefined || record === "primitive"
          ? undefined
          : getFieldValue(record, expression.name.text);
      }
      return isPrimitiveExpression(expression) ? "primitive" : undefined;
    };
    const isFixedStatement = (statement: ts.Statement): boolean => {
      if (ts.isBlock(statement)) return statement.statements.every(isFixedStatement);
      if (ts.isReturnStatement(statement)) {
        return statement.expression === undefined || isPrimitive(statement.expression);
      }
      if (ts.isExpressionStatement(statement)) return isPrimitive(statement.expression);
      if (ts.isIfStatement(statement)) {
        return (
          isPrimitive(statement.expression) &&
          isFixedStatement(statement.thenStatement) &&
          (statement.elseStatement === undefined || isFixedStatement(statement.elseStatement))
        );
      }
      return (
        ts.isVariableStatement(statement) &&
        statement.declarationList.declarations.every((local) => {
          const value = local.initializer === undefined ? "primitive" : getValue(local.initializer);
          return value !== undefined && setLocal(local.name, value);
        })
      );
    };
    open.add(node);
    const isFixed =
      node.parameters.every(
        (parameter, index) =>
          parameter.dotDotDotToken === undefined &&
          parameter.initializer === undefined &&
          setLocal(parameter.name, index < values.length ? values[index] : "primitive"),
      ) && (ts.isBlock(node.body) ? isFixedStatement(node.body) : isPrimitive(node.body));
    open.delete(node);
    if (isFixed) proved.push({ node, values });
    return isFixed;
  };
  return isFixedFunction(checked, types.map(getArgumentValue));
};
