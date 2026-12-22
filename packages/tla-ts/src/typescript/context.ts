import ts from "@typescript/typescript6";

export const isJavaScriptFile = (fileName: string) => /\.[cm]?js$/.test(fileName);

export const getModifier = (node: ts.Node, kind: ts.SyntaxKind) => {
  const modifiers = ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined;
  if (modifiers === undefined) return undefined;
  for (let index = 0; index < modifiers.length; index++) {
    if (modifiers[index].kind === kind) return modifiers[index];
  }
  return undefined;
};

export const hasModifier = (node: ts.Node, kind: ts.SyntaxKind) =>
  getModifier(node, kind) !== undefined;

const isExportSyntax = (node: ts.Node) =>
  ts.isExportDeclaration(node) ||
  ts.isExportAssignment(node) ||
  hasModifier(node, ts.SyntaxKind.ExportKeyword);

export const isImportOrExport = (node: ts.Node) =>
  ts.isImportDeclaration(node) || isExportSyntax(node);

const isModuleSyntax = (statement: ts.Statement) =>
  ts.isImportDeclaration(statement) ||
  ts.isImportEqualsDeclaration(statement) ||
  isExportSyntax(statement);

export const hasTopLevelAwait = (node: ts.Node): boolean => {
  if (
    ts.isAwaitExpression(node) ||
    (ts.isForOfStatement(node) && node.awaitModifier !== undefined) ||
    (ts.isVariableDeclarationList(node) &&
      (node.flags & ts.NodeFlags.BlockScoped) === ts.NodeFlags.AwaitUsing)
  )
    return true;
  if (ts.isClassStaticBlockDeclaration(node)) return false;
  if (ts.isFunctionLike(node) || ts.isPropertyDeclaration(node)) {
    return (
      node.name !== undefined && ts.isComputedPropertyName(node.name) && hasTopLevelAwait(node.name)
    );
  }
  return ts.forEachChild(node, (child) => (hasTopLevelAwait(child) ? true : undefined)) ?? false;
};

export const findTimerValue = (node: ts.Node): ts.Node | undefined =>
  ts.isIdentifier(node) &&
  node.text === "setTimeout" &&
  !(
    ts.isCallExpression(node.parent) &&
    node.parent.expression === node &&
    ts.isExpressionStatement(node.parent.parent)
  ) &&
  !(
    (ts.isPropertyAccessExpression(node.parent) ||
      ts.isPropertyAssignment(node.parent) ||
      ts.isPropertyDeclaration(node.parent) ||
      ts.isPropertySignature(node.parent) ||
      ts.isMethodDeclaration(node.parent) ||
      ts.isMethodSignature(node.parent)) &&
    node.parent.name === node
  )
    ? node
    : ts.forEachChild(node, findTimerValue);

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

export const isPlain = (node: FunctionNode | ts.MethodDeclaration) =>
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

const isExports = (node: ts.Expression) =>
  (ts.isIdentifier(node) && node.text === "exports") ||
  (ts.isPropertyAccessExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === "module" &&
    node.name.text === "exports");

interface CommonJsProperty {
  left: ts.Expression;
  identifier: ts.Identifier;
  value: ts.Expression | ts.ObjectLiteralElementLike;
}

const getCommonJsProperties = (sourceFile: ts.SourceFile) => {
  const properties = new Map<string, CommonJsProperty>();
  let whole: { left: ts.Expression; right: ts.Expression } | undefined;
  for (const statement of sourceFile.statements) {
    if (!ts.isExpressionStatement(statement)) continue;
    const expression = statement.expression;
    if (
      !ts.isBinaryExpression(expression) ||
      expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken
    ) {
      continue;
    }
    const left = expression.left;
    const right = skipCasts(expression.right);
    if (isExports(left)) {
      whole = { left, right };
      if (ts.isIdentifier(left)) continue;
      properties.clear();
      if (ts.isObjectLiteralExpression(right)) {
        for (const property of right.properties) {
          if (property.name !== undefined && ts.isIdentifier(property.name)) {
            properties.set(property.name.text, {
              left,
              identifier: property.name,
              value: property,
            });
          }
        }
      }
      continue;
    }
    if (
      ts.isPropertyAccessExpression(left) &&
      ts.isIdentifier(left.name) &&
      isExports(left.expression) &&
      (whole === undefined || !ts.isIdentifier(left.expression))
    ) {
      properties.set(left.name.text, { left, identifier: left.name, value: right });
    }
  }
  return { properties, whole };
};

export interface CommonJsFunction {
  label: string;
  identifier: ts.Identifier;
  tagged: ts.Node;
  node: FunctionNode | ts.MethodDeclaration;
  body: ts.ConciseBody;
}

interface CommonJsExports {
  locals: Map<string, string>;
  functions: Map<string, CommonJsFunction>;
  unnamed: ts.Expression | undefined;
}

const getPropertyValue = (value: ts.Expression | ts.ObjectLiteralElementLike) =>
  ts.isPropertyAssignment(value)
    ? skipCasts(value.initializer)
    : ts.isShorthandPropertyAssignment(value)
      ? value.name
      : value;

export const getCommonJsExports = (sourceFile: ts.SourceFile): CommonJsExports => {
  const locals = new Map<string, string>();
  const functions = new Map<string, CommonJsFunction>();
  let unnamed: ts.Expression | undefined;
  if (sourceFile.statements.some(isImportOrExport)) return { locals, functions, unnamed };
  const assigned = getCommonJsProperties(sourceFile);
  for (const [name, property] of assigned.properties) {
    const value = getPropertyValue(property.value);
    if (ts.isIdentifier(value)) {
      locals.set(name, value.text);
      continue;
    }
    const node = ts.isMethodDeclaration(value) ? value : getAnyFunction(value);
    if (node?.body !== undefined && isPlain(node)) {
      const isDirect = ts.isExpression(property.value);
      functions.set(name, {
        label: isDirect ? property.left.getText() : `${property.left.getText()}.${name}`,
        identifier: property.identifier,
        tagged: isDirect ? property.left.parent.parent : property.value,
        node,
        body: node.body,
      });
    } else if (ts.isFunctionLike(value)) {
      unnamed ??= property.left;
    }
  }
  const whole = assigned.whole;
  if (
    whole !== undefined &&
    unnamed === undefined &&
    (ts.isFunctionLike(whole.right) ||
      (ts.isIdentifier(whole.right) && isFunctionName(sourceFile, whole.right.text)) ||
      (ts.isObjectLiteralExpression(whole.right) &&
        whole.right.properties.some(
          (property) =>
            !(property.name !== undefined && ts.isIdentifier(property.name)) &&
            ts.isFunctionLike(getPropertyValue(property)),
        )))
  ) {
    unnamed = whole.left;
  }
  return { locals, functions, unnamed };
};

const hasCommonJsExports = (commonJs: CommonJsExports) =>
  commonJs.locals.size > 0 || commonJs.functions.size > 0 || commonJs.unnamed !== undefined;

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

export const hasExports = (sourceFile: ts.SourceFile, commonJs: CommonJsExports) =>
  hasCommonJsExports(commonJs) ||
  sourceFile.statements.some(
    (statement) =>
      ts.isExportAssignment(statement) ||
      (ts.isExportDeclaration(statement) &&
        (statement.exportClause === undefined ||
          !ts.isNamedExports(statement.exportClause) ||
          statement.exportClause.elements.length > 0)) ||
      hasModifier(statement, ts.SyntaxKind.ExportKeyword),
  );

const isFunctionName = (sourceFile: ts.SourceFile, name: string) =>
  sourceFile.statements.some((other) =>
    ts.isFunctionDeclaration(other)
      ? other.name?.text === name && other.body !== undefined
      : ts.isVariableStatement(other) &&
        other.declarationList.declarations.some(
          (declaration) =>
            ts.isIdentifier(declaration.name) &&
            declaration.name.text === name &&
            getAnyFunction(declaration)?.body !== undefined,
        ),
  );

const isFunctionExportedByDefault = (sourceFile: ts.SourceFile, statement: ts.ExportAssignment) => {
  const expression = statement.expression;
  return ts.isIdentifier(expression) && statement.isExportEquals !== true
    ? isFunctionName(sourceFile, expression.text)
    : getFunction(statement)?.body !== undefined;
};

const HIDDEN_MODIFIERS = [
  ts.SyntaxKind.StaticKeyword,
  ts.SyntaxKind.PrivateKeyword,
  ts.SyntaxKind.ProtectedKeyword,
];

export interface InstanceMethod extends ts.MethodDeclaration {
  readonly name: ts.Identifier;
  readonly body: ts.Block;
}

export const isExportedByName = (sourceFile: ts.SourceFile, name: string) =>
  sourceFile.statements.some(
    (statement) =>
      (ts.isExportAssignment(statement) &&
        statement.isExportEquals !== true &&
        ts.isIdentifier(statement.expression) &&
        statement.expression.text === name) ||
      (ts.isExportDeclaration(statement) &&
        !statement.isTypeOnly &&
        statement.moduleSpecifier === undefined &&
        statement.exportClause !== undefined &&
        ts.isNamedExports(statement.exportClause) &&
        statement.exportClause.elements.some(
          (element) => !element.isTypeOnly && (element.propertyName ?? element.name).text === name,
        )),
  );

export const importsReact = (file: ts.SourceFile) =>
  file.statements.some(
    (statement) =>
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      statement.moduleSpecifier.text === "react",
  );

export const isComponentClass = (file: ts.SourceFile, statement: ts.ClassDeclaration) =>
  importsReact(file) &&
  (statement.heritageClauses ?? []).some(
    (clause) =>
      clause.token === ts.SyntaxKind.ExtendsKeyword &&
      clause.types.some((type) =>
        /^(?:React\.)?(?:Pure)?Component$/.test(type.expression.getText(file)),
      ),
  );

export const getInstanceMethods = (sourceFile: ts.SourceFile, statement: ts.Statement) => {
  if (
    !ts.isClassDeclaration(statement) ||
    statement.name === undefined ||
    isComponentClass(sourceFile, statement) ||
    !(
      hasModifier(statement, ts.SyntaxKind.ExportKeyword) ||
      isExportedByName(sourceFile, statement.name.text)
    ) ||
    hasModifier(statement, ts.SyntaxKind.AbstractKeyword) ||
    hasModifier(statement, ts.SyntaxKind.DeclareKeyword) ||
    statement.members.some(
      (member) =>
        ts.isConstructorDeclaration(member) &&
        HIDDEN_MODIFIERS.some((modifier) => hasModifier(member, modifier)),
    )
  ) {
    return [];
  }
  const members = statement.members;
  return members.filter((member): member is InstanceMethod => {
    if (
      !ts.isMethodDeclaration(member) ||
      member.body === undefined ||
      !ts.isIdentifier(member.name) ||
      HIDDEN_MODIFIERS.some((modifier) => hasModifier(member, modifier))
    ) {
      return false;
    }
    const name = member.name.text;
    return members.every(
      (other) =>
        other === member ||
        !ts.isMethodDeclaration(other) ||
        !ts.isIdentifier(other.name) ||
        other.name.text !== name,
    );
  });
};

const EXOTIC_CALLS = new Set(["memo", "forwardRef", "lazy"]);

const getCalledName = (node: ts.Expression) => {
  const call = skipCasts(node);
  if (!ts.isCallExpression(call)) return undefined;
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return callee.text;
  return ts.isPropertyAccessExpression(callee) && callee.expression.getText() === "React"
    ? callee.name.text
    : undefined;
};

export const isExoticCall = (node: ts.Expression) => EXOTIC_CALLS.has(getCalledName(node) ?? "");

export const getComponentNames = (file: ts.SourceFile, statement: ts.Statement): string[] => {
  const isExported = (name: string) =>
    hasModifier(statement, ts.SyntaxKind.ExportKeyword) || isExportedByName(file, name);
  if (ts.isClassDeclaration(statement)) {
    return statement.name !== undefined &&
      isComponentClass(file, statement) &&
      !hasModifier(statement, ts.SyntaxKind.AbstractKeyword) &&
      isExported(statement.name.text)
      ? [statement.name.text]
      : [];
  }
  if (!ts.isVariableStatement(statement) || !importsReact(file)) return [];
  return statement.declarationList.declarations.flatMap((declaration) =>
    ts.isIdentifier(declaration.name) &&
    declaration.initializer !== undefined &&
    isExoticCall(declaration.initializer) &&
    isExported(declaration.name.text)
      ? [declaration.name.text]
      : [],
  );
};

export const isScript = (sourceFile: ts.SourceFile, commonJs: CommonJsExports) =>
  !hasCommonJsExports(commonJs) &&
  sourceFile.statements.every(
    (statement) =>
      getInstanceMethods(sourceFile, statement).length === 0 &&
      getComponentNames(sourceFile, statement).length === 0 &&
      !(ts.isExportAssignment(statement) && isFunctionExportedByDefault(sourceFile, statement)) &&
      !(ts.isExportDeclaration(statement) && !statement.isTypeOnly) &&
      (!hasModifier(statement, ts.SyntaxKind.ExportKeyword) ||
        !(ts.isVariableStatement(statement)
          ? statement.declarationList.declarations.some(
              (declaration) =>
                getAnyFunction(declaration)?.body !== undefined || isPossiblyCallable(declaration),
            )
          : getAnyFunction(statement)?.body !== undefined)),
  );
