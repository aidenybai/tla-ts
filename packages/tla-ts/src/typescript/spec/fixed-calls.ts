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

interface OwnState {
  readonly variables: ReadonlySet<ts.Symbol>;
  readonly fields: ReadonlyMap<ts.Symbol, ReadonlySet<string>>;
}

const getFieldName = (target: ts.Expression) => {
  if (ts.isPropertyAccessExpression(target) && target.questionDotToken === undefined) {
    return { owner: target.expression, name: target.name.text };
  }
  return ts.isElementAccessExpression(target) &&
    target.questionDotToken === undefined &&
    ts.isNumericLiteral(target.argumentExpression)
    ? { owner: target.expression, name: target.argumentExpression.text }
    : undefined;
};

const NO_STATE: OwnState = { variables: new Set(), fields: new Map() };

const createFixedReader = (checker: ts.TypeChecker, getSymbol: SymbolReader, state: OwnState) => {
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
    const isOwnField = (target: ts.Expression): boolean => {
      const field = getFieldName(target);
      if (field === undefined) return false;
      const owner = skipCasts(field.owner);
      const symbol = ts.isIdentifier(owner) ? getSymbol(owner) : undefined;
      return symbol !== undefined && state.fields.get(symbol)?.has(field.name) === true;
    };
    const isPrimitiveLocal = (target: ts.Expression): boolean => {
      if (isOwnField(target)) return true;
      const symbol = ts.isIdentifier(target) ? getSymbol(target) : undefined;
      return (
        symbol !== undefined && (locals.get(symbol) === "primitive" || state.variables.has(symbol))
      );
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
        if (symbol !== undefined && state.variables.has(symbol)) return "primitive";
        const constant = getConstant(expression);
        return (constant !== undefined && isLiteral(constant)) ||
          (expression.text === "undefined" && symbol?.declarations === undefined)
          ? "primitive"
          : undefined;
      }
      if (ts.isPropertyAccessExpression(expression)) {
        if (isOwnField(expression)) return "primitive";
        const record =
          expression.questionDotToken === undefined ? getValue(expression.expression) : undefined;
        return record === undefined || record === "primitive"
          ? undefined
          : getFieldValue(record, expression.name.text);
      }
      return isOwnField(expression) || isPrimitiveExpression(expression) ? "primitive" : undefined;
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
    NO_STATE,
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

const getOwnFields = (initializer: ts.Expression | undefined) => {
  const literal = initializer === undefined ? undefined : skipCasts(initializer);
  if (literal === undefined) return undefined;
  if (ts.isArrayLiteralExpression(literal)) {
    return literal.elements.every(isPlainStart)
      ? new Set(literal.elements.map((_element, index) => String(index)))
      : undefined;
  }
  if (!ts.isObjectLiteralExpression(literal)) return undefined;
  const fields = new Set<string>();
  for (const property of literal.properties) {
    if (
      !ts.isPropertyAssignment(property) ||
      !ts.isIdentifier(property.name) ||
      property.name.text === "__proto__" ||
      !isPlainStart(property.initializer)
    ) {
      return undefined;
    }
    fields.add(property.name.text);
  }
  return fields;
};

const getOwnState = (sourceFile: ts.SourceFile, getSymbol: SymbolReader) => {
  const variables = new Set<ts.Symbol>();
  const fields = new Map<ts.Symbol, ReadonlySet<string>>();
  const names = new Set<string>();
  const holders = new Set<ts.Node>();
  for (const statement of sourceFile.statements) {
    if (!ts.isVariableStatement(statement) || isExported(statement)) continue;
    const kind = statement.declarationList.flags & ts.NodeFlags.BlockScoped;
    for (const declared of statement.declarationList.declarations) {
      const symbol = getSymbol(declared.name);
      if (!ts.isIdentifier(declared.name) || symbol === undefined) continue;
      const isVariable = kind === ts.NodeFlags.Let && isPlainStart(declared.initializer);
      const ownFields =
        kind === ts.NodeFlags.Const ? getOwnFields(declared.initializer) : undefined;
      if (isVariable) variables.add(symbol);
      if (ownFields !== undefined) fields.set(symbol, ownFields);
      if (!isVariable && ownFields === undefined) continue;
      names.add(declared.name.text);
      holders.add(declared);
    }
  }
  return { variables, fields, names, holders };
};

const getModuleSpecifiers = (file: ts.SourceFile) =>
  file.statements.flatMap((statement) =>
    (ts.isImportDeclaration(statement) && statement.importClause?.isTypeOnly !== true) ||
    (ts.isExportDeclaration(statement) && !statement.isTypeOnly)
      ? (statement.moduleSpecifier ?? [])
      : [],
  );

const REENTRY =
  /\bimport\s*(?:\(|\/[/*])|\bimport\s+\w+\s*=|\brequire\b|\bcreateRequire\b|\bgetBuiltinModule\b|\bregisterHooks\b|\bmodule\b|\beval\b|\bFunction\b|\bconstructor["'`\]]|\.\s*constructor\b/;

export const canImportAgain = (
  sourceFile: ts.SourceFile,
  files: readonly ts.SourceFile[],
  checker: ts.TypeChecker,
): boolean =>
  files.some(
    (file) =>
      (file !== sourceFile && REENTRY.test(file.text)) ||
      getModuleSpecifiers(file).some((specifier) => {
        if (ts.isStringLiteral(specifier) && specifier.text.startsWith("node:")) {
          return specifier.text === "node:module";
        }
        const imported = checker.getSymbolAtLocation(specifier)?.valueDeclaration;
        return (
          imported === undefined ||
          !ts.isSourceFile(imported) ||
          imported === sourceFile ||
          !files.includes(imported)
        );
      }),
  );

export const findClosedFunctions = (
  sourceFile: ts.SourceFile,
  steps: readonly ts.Node[],
  checker: ts.TypeChecker,
  getSymbol: SymbolReader,
): ReadonlySet<ts.Node> | undefined => {
  const own = getOwnState(sourceFile, getSymbol);
  const isFixedFunction = createFixedReader(checker, getSymbol, own);
  const isClosed = (declaration: ts.Node): boolean => {
    const node = ts.isFunctionDeclaration(declaration)
      ? declaration
      : getConstInitializer(declaration);
    return (
      node !== undefined &&
      ts.isFunctionLike(node) &&
      isFixedFunction(
        node,
        node.parameters.map((parameter) =>
          isPrimitiveType(checker.getTypeAtLocation(parameter)) ? "primitive" : undefined,
        ),
      )
    );
  };
  if (!steps.every(isClosed) || isReflective(sourceFile)) return undefined;
  const hasState = (node: ts.Node): boolean =>
    !own.holders.has(node) &&
    ((ts.isIdentifier(node) && own.names.has(node.text)) ||
      ts.forEachChild(node, hasState) === true);
  const closed = new Set<ts.Node>(steps);
  for (const statement of sourceFile.statements) {
    if (!hasState(statement)) continue;
    const declaration =
      ts.isVariableStatement(statement) && statement.declarationList.declarations.length === 1
        ? statement.declarationList.declarations[0]
        : statement;
    if (!isExported(statement) || !isClosed(declaration)) return undefined;
    closed.add(declaration);
  }
  const closedNames = new Set<string>();
  for (const declaration of closed) {
    const name =
      ts.isFunctionDeclaration(declaration) || ts.isVariableDeclaration(declaration)
        ? declaration.name
        : undefined;
    if (name === undefined || !ts.isIdentifier(name) || declaration.getSourceFile() !== sourceFile)
      return undefined;
    closedNames.add(name.text);
  }
  const seen = new Set<string>();
  const isNamedOnce = (node: ts.Node): boolean => {
    if (ts.isIdentifier(node) && closedNames.has(node.text)) {
      if (seen.has(node.text)) return false;
      seen.add(node.text);
    }
    return ts.forEachChild(node, (child) => !isNamedOnce(child)) !== true;
  };
  return isNamedOnce(sourceFile) ? closed : undefined;
};
