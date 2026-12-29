import ts from "@typescript/typescript6";
import { skipCasts } from "../context";
import { isPrimitiveType } from "../proof-domains";

type FixedValue = "primitive" | ts.Type;

type PlainFunction = ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration;

interface FixedFunction {
  readonly node: PlainFunction;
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

const getArgumentValue = (type: ts.Type | undefined): FixedValue | undefined => {
  if (type === undefined || isPrimitiveType(type)) return "primitive";
  return (type.flags & ts.TypeFlags.Object) !== 0 ? type : undefined;
};

type SymbolReader = (node: ts.Node) => ts.Symbol | undefined;

const createFixedReader = (
  checker: ts.TypeChecker,
  getSymbol: SymbolReader,
  variables: ReadonlySet<ts.Symbol>,
) => {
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
    node: ts.Node | undefined,
    values: readonly (FixedValue | undefined)[],
  ): boolean => {
    if (
      node === undefined ||
      !(
        ts.isArrowFunction(node) ||
        ts.isFunctionExpression(node) ||
        ts.isFunctionDeclaration(node)
      ) ||
      node.body === undefined ||
      node.asteriskToken !== undefined ||
      node.modifiers?.some((modifier) => modifier.kind !== ts.SyntaxKind.ExportKeyword) === true ||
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
      return symbol !== undefined && (locals.get(symbol) === "primitive" || variables.has(symbol));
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
        if (symbol !== undefined && variables.has(symbol)) return "primitive";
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
  return isFixedFunction;
};

export const isFixedCall = (
  declaration: ts.Node,
  types: readonly ts.Type[],
  checker: ts.TypeChecker,
  getSymbol: SymbolReader,
): boolean =>
  createFixedReader(
    checker,
    getSymbol,
    new Set(),
  )(getConstInitializer(declaration), types.map(getArgumentValue));

const REFLECTIVE_NAMES = new Set([
  "Function",
  "arguments",
  "constructor",
  "eval",
  "exports",
  "getBuiltinModule",
  "global",
  "globalThis",
  "module",
  "node:module",
  "process",
  "require",
]);

const isReflective = (node: ts.Node): boolean =>
  node.kind === ts.SyntaxKind.ThisKeyword ||
  ts.isImportEqualsDeclaration(node) ||
  ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
    node.moduleSpecifier !== undefined &&
    !(ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text.startsWith("node:"))) ||
  node.kind === ts.SyntaxKind.ImportKeyword ||
  ((ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && REFLECTIVE_NAMES.has(node.text)) ||
  ts.forEachChild(node, isReflective) === true;

const isExported = (statement: ts.Statement): boolean =>
  ts.canHaveModifiers(statement) &&
  ts.getModifiers(statement)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) ===
    true;

const isPlainStart = (initializer: ts.Expression | undefined): boolean =>
  initializer === undefined ||
  isLiteral(initializer) ||
  (ts.isPrefixUnaryExpression(initializer) &&
    initializer.operator === ts.SyntaxKind.MinusToken &&
    isLiteral(initializer.operand));

export const findClosedFunctions = (
  sourceFile: ts.SourceFile,
  checker: ts.TypeChecker,
  getSymbol: SymbolReader,
): ReadonlySet<ts.Node> | undefined => {
  if (isReflective(sourceFile)) return undefined;
  const variables = new Set<ts.Symbol>();
  const variableNames = new Set<string>();
  for (const statement of sourceFile.statements) {
    if (
      !ts.isVariableStatement(statement) ||
      isExported(statement) ||
      (statement.declarationList.flags & ts.NodeFlags.BlockScoped) !== ts.NodeFlags.Let
    ) {
      continue;
    }
    for (const declared of statement.declarationList.declarations) {
      const symbol = getSymbol(declared.name);
      if (
        !ts.isIdentifier(declared.name) ||
        symbol === undefined ||
        !isPlainStart(declared.initializer)
      ) {
        return undefined;
      }
      variables.add(symbol);
      variableNames.add(declared.name.text);
    }
  }
  const isFixedFunction = createFixedReader(checker, getSymbol, variables);
  const closed = new Set<ts.Node>();
  const closedNames = new Set<string>();
  const names = new Map<string, number>();
  const countNames = (node: ts.Node) => {
    if (ts.isIdentifier(node)) names.set(node.text, (names.get(node.text) ?? 0) + 1);
    ts.forEachChild(node, countNames);
  };
  const hasVariable = (node: ts.Node): boolean =>
    (ts.isIdentifier(node) && variableNames.has(node.text)) ||
    ts.forEachChild(node, hasVariable) === true;
  countNames(sourceFile);
  for (const statement of sourceFile.statements) {
    if (ts.isVariableStatement(statement) && !isExported(statement)) {
      const declared = statement.declarationList.declarations;
      const isLet = (statement.declarationList.flags & ts.NodeFlags.Let) !== 0;
      if (!isLet && declared.some(hasVariable)) return undefined;
      continue;
    }
    if (!hasVariable(statement)) continue;
    const declaration =
      ts.isVariableStatement(statement) && statement.declarationList.declarations.length === 1
        ? statement.declarationList.declarations[0]
        : statement;
    const node = ts.isFunctionDeclaration(declaration)
      ? declaration
      : getConstInitializer(declaration);
    const name =
      ts.isFunctionDeclaration(declaration) || ts.isVariableDeclaration(declaration)
        ? declaration.name
        : undefined;
    if (
      !isExported(statement) ||
      name === undefined ||
      !ts.isIdentifier(name) ||
      node === undefined ||
      !isFixedFunction(
        node,
        ts.isFunctionLike(node)
          ? node.parameters.map((parameter) =>
              isPrimitiveType(checker.getTypeAtLocation(parameter)) ? "primitive" : undefined,
            )
          : [],
      )
    ) {
      return undefined;
    }
    closed.add(declaration);
    closedNames.add(name.text);
  }
  return [...closedNames].every((name) => names.get(name) === 1) ? closed : undefined;
};
