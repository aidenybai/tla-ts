import ts from "@typescript/typescript6";
import { isJavaScriptFile } from "./common-js";

const isModuleSyntax = (statement: ts.Statement) =>
  ts.isImportDeclaration(statement) ||
  ts.isImportEqualsDeclaration(statement) ||
  ts.isExportDeclaration(statement) ||
  ts.isExportAssignment(statement) ||
  (ts.canHaveModifiers(statement) &&
    (ts.getModifiers(statement) ?? []).some(
      (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
    ));

const hasTopLevelAwait = (node: ts.Node): boolean =>
  ts.isAwaitExpression(node) ||
  (ts.isForOfStatement(node) && node.awaitModifier !== undefined) ||
  (!ts.isFunctionLike(node) && (ts.forEachChild(node, hasTopLevelAwait) ?? false));

export const isModuleFile = (file: ts.SourceFile) =>
  isJavaScriptFile(file.fileName)
    ? file.impliedNodeFormat === ts.ModuleKind.ESNext
    : file.statements.some(isModuleSyntax) || hasTopLevelAwait(file);

export const isEsModule = (sourceFile: ts.SourceFile) =>
  ts.getImpliedNodeFormatForFile(sourceFile.fileName, undefined, ts.sys, {
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
  }) === ts.ModuleKind.ESNext || isModuleFile(sourceFile);

export type FunctionNode = ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression;

export const isCast = (node: ts.Expression): boolean =>
  ts.isAsExpression(node) ||
  ts.isTypeAssertionExpression(node) ||
  ((ts.isParenthesizedExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isSatisfiesExpression(node)) &&
    isCast(node.expression));

export const isObjectType = (type: ts.Type): type is ts.ObjectType =>
  (type.flags & ts.TypeFlags.Object) !== 0;

export const isTypeReference = (type: ts.Type): type is ts.TypeReference =>
  isObjectType(type) && (type.objectFlags & ts.ObjectFlags.Reference) !== 0;

export const skipCasts = (node: ts.Expression): ts.Expression =>
  ts.isParenthesizedExpression(node) ||
  ts.isNonNullExpression(node) ||
  ts.isAsExpression(node) ||
  ts.isSatisfiesExpression(node) ||
  ts.isTypeAssertionExpression(node)
    ? skipCasts(node.expression)
    : node;

export const isPlain = (node: FunctionNode) =>
  node.asteriskToken === undefined &&
  !(node.modifiers ?? []).some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword);

export const getAnyFunction = (node: ts.Node | undefined): FunctionNode | undefined =>
  node !== undefined &&
  (ts.isFunctionDeclaration(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node))
    ? node
    : node !== undefined && ts.isVariableDeclaration(node) && node.initializer !== undefined
      ? getAnyFunction(skipCasts(node.initializer))
      : node !== undefined && ts.isExportAssignment(node) && node.isExportEquals !== true
        ? getAnyFunction(skipCasts(node.expression))
        : undefined;

export const getFunction = (node: ts.Node | undefined) => {
  const found = getAnyFunction(node);
  return found !== undefined && isPlain(found) ? found : undefined;
};

const hasModuleSyntax = (sourceFile: ts.SourceFile) =>
  sourceFile.statements.some(
    (statement) =>
      ts.isImportDeclaration(statement) ||
      ts.isExportDeclaration(statement) ||
      ts.isExportAssignment(statement) ||
      (ts.canHaveModifiers(statement) &&
        (ts.getModifiers(statement) ?? []).some(
          (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
        )),
  );

interface CommonJsAssignment {
  name: ts.Identifier | undefined;
  target: ts.Expression;
  left: ts.Expression;
  right: ts.Expression;
}

const getCommonJsAssignments = (sourceFile: ts.SourceFile) =>
  hasModuleSyntax(sourceFile)
    ? []
    : sourceFile.statements.flatMap((statement): CommonJsAssignment[] => {
        const expression = ts.isExpressionStatement(statement) ? statement.expression : undefined;
        if (
          expression === undefined ||
          !ts.isBinaryExpression(expression) ||
          expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken
        ) {
          return [];
        }
        const isExports = (node: ts.Expression) =>
          (ts.isIdentifier(node) && node.text === "exports") ||
          (ts.isPropertyAccessExpression(node) &&
            ts.isIdentifier(node.expression) &&
            node.expression.text === "module" &&
            node.name.text === "exports");
        const left = expression.left;
        const right = skipCasts(expression.right);
        if (isExports(left)) return [{ name: undefined, target: left, left, right }];
        return ts.isPropertyAccessExpression(left) &&
          ts.isIdentifier(left.name) &&
          isExports(left.expression)
          ? [{ name: left.name, target: left.expression, left, right }]
          : [];
      });

const getCommonJsProperties = (sourceFile: ts.SourceFile) =>
  getCommonJsAssignments(sourceFile).reduce(
    (exported, assignment) => {
      const right = assignment.right;
      const isBinding = ts.isIdentifier(assignment.target);
      if (assignment.name !== undefined) {
        return isBinding && exported.isDetached
          ? exported
          : {
              ...exported,
              properties: new Map([
                ...exported.properties,
                [
                  assignment.name.text,
                  { left: assignment.left, identifier: assignment.name, value: right },
                ],
              ]),
            };
      }
      return {
        isDetached: true,
        properties: isBinding
          ? exported.properties
          : new Map(
              ts.isObjectLiteralExpression(right)
                ? right.properties.flatMap((property) =>
                    property.name !== undefined && ts.isIdentifier(property.name)
                      ? [
                          [
                            property.name.text,
                            { left: assignment.left, identifier: property.name, value: property },
                          ] as const,
                        ]
                      : [],
                  )
                : [],
            ),
      };
    },
    {
      isDetached: false,
      properties: new Map<
        string,
        {
          left: ts.Expression;
          identifier: ts.Identifier;
          value: ts.Expression | ts.ObjectLiteralElementLike;
        }
      >(),
    },
  ).properties;

export const getCommonJsExports = (sourceFile: ts.SourceFile) =>
  new Map(
    [...getCommonJsProperties(sourceFile)].flatMap((entry): [string, string][] => {
      const value = entry[1].value;
      const local = ts.isShorthandPropertyAssignment(value)
        ? value.name
        : ts.isPropertyAssignment(value)
          ? skipCasts(value.initializer)
          : value;
      return ts.isIdentifier(local) ? [[entry[0], local.text]] : [];
    }),
  );

export const getCommonJsFunctions = (sourceFile: ts.SourceFile) =>
  [...getCommonJsProperties(sourceFile)].flatMap((entry) => {
    const value = entry[1].value;
    const node = ts.isMethodDeclaration(value)
      ? value
      : getFunction(ts.isPropertyAssignment(value) ? skipCasts(value.initializer) : value);
    const body = node?.body;
    return node !== undefined &&
      body !== undefined &&
      node.asteriskToken === undefined &&
      !(node.modifiers ?? []).some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword)
      ? [
          {
            name: entry[0],
            label: ts.isExpression(value)
              ? entry[1].left.getText()
              : `${entry[1].left.getText()}.${entry[0]}`,
            identifier: entry[1].identifier,
            tagged: ts.isExpression(value) ? entry[1].left.parent.parent : value,
            node,
            body,
          },
        ]
      : [];
  });

export const findUnnamedCommonJsExport = (sourceFile: ts.SourceFile) => {
  const called = new Set<ts.Node>(
    getCommonJsFunctions(sourceFile).map((exported) => exported.node),
  );
  const isUncalled = (node: ts.Node): boolean =>
    ts.isPropertyAssignment(node)
      ? isUncalled(skipCasts(node.initializer))
      : (ts.isFunctionLike(node) || ts.isAccessor(node)) && !called.has(node);
  const whole = getCommonJsAssignments(sourceFile).findLast(
    (assignment) => assignment.name === undefined,
  );
  return (
    [...getCommonJsProperties(sourceFile).values()].find((property) => isUncalled(property.value))
      ?.left ??
    (whole !== undefined &&
    (ts.isFunctionLike(whole.right) ||
      (ts.isObjectLiteralExpression(whole.right) &&
        whole.right.properties.some(
          (property) =>
            !(property.name !== undefined && ts.isIdentifier(property.name)) &&
            isUncalled(property),
        )))
      ? whole.left
      : undefined)
  );
};

const isPossiblyCallable = (declaration: ts.VariableDeclaration) => {
  const type = declaration.type;
  const initializer =
    declaration.initializer === undefined ? undefined : skipCasts(declaration.initializer);
  return (
    initializer !== undefined &&
    (type === undefined
      ? ts.isIdentifier(initializer) || ts.isPropertyAccessExpression(initializer)
      : ts.isFunctionTypeNode(type) ||
        ts.isTypeReferenceNode(type) ||
        (ts.isTypeLiteralNode(type) && type.members.some(ts.isCallSignatureDeclaration)))
  );
};

export const getBoundNames = (name: ts.BindingName): ts.Identifier[] =>
  ts.isIdentifier(name)
    ? [name]
    : name.elements.flatMap((element) =>
        ts.isOmittedExpression(element) ? [] : getBoundNames(element.name),
      );

export const hasExports = (sourceFile: ts.SourceFile) =>
  getCommonJsExports(sourceFile).size > 0 ||
  getCommonJsFunctions(sourceFile).length > 0 ||
  findUnnamedCommonJsExport(sourceFile) !== undefined ||
  sourceFile.statements.some(
    (statement) =>
      ts.isExportAssignment(statement) ||
      (ts.isExportDeclaration(statement) &&
        (statement.exportClause === undefined ||
          !ts.isNamedExports(statement.exportClause) ||
          statement.exportClause.elements.length > 0)) ||
      (ts.canHaveModifiers(statement) &&
        (ts.getModifiers(statement) ?? []).some(
          (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
        )),
  );

const isFunctionExportedByDefault = (sourceFile: ts.SourceFile, statement: ts.ExportAssignment) => {
  const expression = statement.expression;
  return ts.isIdentifier(expression) && statement.isExportEquals !== true
    ? sourceFile.statements.some((other) =>
        ts.isFunctionDeclaration(other)
          ? other.name?.text === expression.text && other.body !== undefined
          : ts.isVariableStatement(other) &&
            other.declarationList.declarations.some(
              (declaration) =>
                ts.isIdentifier(declaration.name) &&
                declaration.name.text === expression.text &&
                getAnyFunction(declaration)?.body !== undefined,
            ),
      )
    : getFunction(statement)?.body !== undefined;
};

export const isScript = (sourceFile: ts.SourceFile) =>
  getCommonJsExports(sourceFile).size === 0 &&
  getCommonJsFunctions(sourceFile).length === 0 &&
  findUnnamedCommonJsExport(sourceFile) === undefined &&
  sourceFile.statements.every(
    (statement) =>
      !(ts.isExportAssignment(statement) && isFunctionExportedByDefault(sourceFile, statement)) &&
      !(ts.isExportDeclaration(statement) && !statement.isTypeOnly) &&
      (!ts.canHaveModifiers(statement) ||
        !(ts.getModifiers(statement) ?? []).some(
          (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
        ) ||
        !(ts.isVariableStatement(statement)
          ? statement.declarationList.declarations.some(
              (declaration) =>
                getAnyFunction(declaration)?.body !== undefined || isPossiblyCallable(declaration),
            )
          : getAnyFunction(statement)?.body !== undefined)),
  );
