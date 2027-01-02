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

const isThisParameter = (parameter: ts.ParameterDeclaration) =>
  ts.isIdentifier(parameter.name) && parameter.name.text === "this";

export const getThisParameter = (node: ts.SignatureDeclaration) =>
  node.parameters.find(isThisParameter);

export const getPassedParameters = (node: ts.SignatureDeclaration) =>
  node.parameters.filter((parameter) => !isThisParameter(parameter));

export const isCast = (node: ts.Expression): boolean => {
  let current = node;
  for (;;) {
    if (ts.isAsExpression(current) || ts.isTypeAssertionExpression(current)) return true;
    if (
      !(
        ts.isParenthesizedExpression(current) ||
        ts.isNonNullExpression(current) ||
        ts.isSatisfiesExpression(current)
      )
    )
      return false;
    current = current.expression;
  }
};

export const isObjectType = (type: ts.Type): type is ts.ObjectType =>
  (type.flags & ts.TypeFlags.Object) !== 0;

export const isTypeReference = (type: ts.Type): type is ts.TypeReference =>
  isObjectType(type) && (type.objectFlags & ts.ObjectFlags.Reference) !== 0;

export const skipCasts = (node: ts.Expression): ts.Expression => {
  let current = node;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isTypeAssertionExpression(current)
  )
    current = current.expression;
  return current;
};

export const isPlain = (node: FunctionNode | ts.MethodDeclaration) =>
  node.asteriskToken === undefined &&
  !(node.modifiers ?? []).some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword);

export const getAnyFunction = (node: ts.Node | undefined): FunctionNode | undefined => {
  let current = node;
  for (;;) {
    if (
      current !== undefined &&
      (ts.isFunctionDeclaration(current) ||
        ts.isArrowFunction(current) ||
        ts.isFunctionExpression(current))
    )
      return current;
    if (
      current !== undefined &&
      ts.isVariableDeclaration(current) &&
      current.initializer !== undefined
    ) {
      current = skipCasts(current.initializer);
      continue;
    }
    if (
      current !== undefined &&
      ts.isExportAssignment(current) &&
      current.isExportEquals !== true
    ) {
      current = skipCasts(current.expression);
      continue;
    }
    return undefined;
  }
};

export const getReturned = (body: ts.ConciseBody): ts.Expression[] => {
  if (!ts.isBlock(body)) return [body];
  const returned: ts.Expression[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isReturnStatement(node) && node.expression !== undefined) returned.push(node.expression);
    else if (!ts.isFunctionLike(node)) ts.forEachChild(node, visit);
  };
  visit(body);
  return returned;
};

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

export interface ClassMember {
  kind: "method" | "getter";
  name: string;
  isStatic: boolean;
  declaration: ts.ClassElement;
  node: FunctionNode | ts.MethodDeclaration | ts.GetAccessorDeclaration;
  body: ts.ConciseBody;
}

export type ClassStatement = ts.ClassDeclaration & { name: ts.Identifier };

const isExportedByName = (sourceFile: ts.SourceFile, name: string) =>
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

export const getClassMembers = (statement: ts.ClassLikeDeclaration): ClassMember[] => {
  const found = statement.members.flatMap((member): ClassMember[] => {
    const name = member.name;
    if (
      name === undefined ||
      !(ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) ||
      hasModifier(member, ts.SyntaxKind.PrivateKeyword) ||
      hasModifier(member, ts.SyntaxKind.ProtectedKeyword)
    ) {
      return [];
    }
    const base = {
      name: name.text,
      isStatic: hasModifier(member, ts.SyntaxKind.StaticKeyword),
      declaration: member,
    };
    if (ts.isMethodDeclaration(member) && member.body !== undefined) {
      return [{ ...base, kind: "method", node: member, body: member.body }];
    }
    if (ts.isGetAccessorDeclaration(member) && member.body !== undefined) {
      return [{ ...base, kind: "getter", node: member, body: member.body }];
    }
    const value =
      ts.isPropertyDeclaration(member) && member.initializer !== undefined
        ? skipCasts(member.initializer)
        : undefined;
    return value !== undefined && (ts.isArrowFunction(value) || ts.isFunctionExpression(value))
      ? [{ ...base, kind: "method", node: value, body: value.body }]
      : [];
  });
  const getSlot = (member: ClassMember) => `${member.isStatic} ${member.name}`;
  const last = new Map(found.map((member) => [getSlot(member), member]));
  return found.filter((member) => last.get(getSlot(member)) === member);
};

const isExportedClass = (
  sourceFile: ts.SourceFile,
  statement: ts.Statement,
): statement is ClassStatement =>
  ts.isClassDeclaration(statement) &&
  statement.name !== undefined &&
  (hasModifier(statement, ts.SyntaxKind.ExportKeyword) ||
    isExportedByName(sourceFile, statement.name.text)) &&
  !hasModifier(statement, ts.SyntaxKind.DeclareKeyword);

const isConstructible = (statement: ts.ClassLikeDeclaration) =>
  !hasModifier(statement, ts.SyntaxKind.AbstractKeyword) &&
  !statement.members.some(
    (member) =>
      ts.isConstructorDeclaration(member) &&
      (hasModifier(member, ts.SyntaxKind.PrivateKeyword) ||
        hasModifier(member, ts.SyntaxKind.ProtectedKeyword)),
  );

export const getBaseName = (statement: ts.ClassLikeDeclaration) => {
  const base = statement.heritageClauses?.find(
    (clause) => clause.token === ts.SyntaxKind.ExtendsKeyword,
  )?.types[0].expression;
  return base !== undefined && ts.isIdentifier(base) ? base.text : undefined;
};

const getImportedNames = (clause: ts.ImportClause) => [
  ...(clause.name === undefined ? [] : [clause.name.text]),
  ...(clause.namedBindings !== undefined && ts.isNamedImports(clause.namedBindings)
    ? clause.namedBindings.elements.map((element) => element.name.text)
    : []),
];

const mayHoldMethods = (sourceFile: ts.SourceFile, statement: ts.ClassLikeDeclaration): boolean => {
  if (getClassMembers(statement).some((member) => !member.isStatic)) return true;
  const base = getBaseName(statement);
  if (base === undefined) return false;
  return sourceFile.statements.some((other) =>
    ts.isImportDeclaration(other)
      ? ts.isStringLiteral(other.moduleSpecifier) &&
        /^\.\.?\//.test(other.moduleSpecifier.text) &&
        other.importClause !== undefined &&
        getImportedNames(other.importClause).includes(base)
      : ts.isClassDeclaration(other) &&
        other.pos < statement.pos &&
        other.name?.text === base &&
        mayHoldMethods(sourceFile, other),
  );
};

export const getExportedClasses = (sourceFile: ts.SourceFile) =>
  sourceFile.statements.filter((statement) => isExportedClass(sourceFile, statement));

export const getBuiltClasses = (sourceFile: ts.SourceFile) =>
  getExportedClasses(sourceFile).filter(
    (statement) => isConstructible(statement) && mayHoldMethods(sourceFile, statement),
  );

const hasMemberCode = (sourceFile: ts.SourceFile, written: ts.Node | undefined) => {
  const value = written !== undefined && ts.isExpression(written) ? skipCasts(written) : written;
  if (value === undefined) return false;
  if (ts.isCallExpression(value) || ts.isNewExpression(value)) {
    const callee = value.expression;
    return (
      ts.isIdentifier(callee) &&
      (isFunctionName(sourceFile, callee.text) ||
        sourceFile.statements.some(
          (other) => ts.isClassDeclaration(other) && other.name?.text === callee.text,
        ))
    );
  }
  if (ts.isObjectLiteralExpression(value)) {
    return value.properties.some((property) => {
      const held = getPropertyValue(property);
      return ts.isIdentifier(held)
        ? isFunctionName(sourceFile, held.text)
        : ts.isFunctionLike(held);
    });
  }
  return (
    ts.isClassLike(value) &&
    (getClassMembers(value).length > 0 ||
      mayHoldMethods(sourceFile, value) ||
      (value.heritageClauses ?? []).some(
        (clause) =>
          clause.token === ts.SyntaxKind.ExtendsKeyword &&
          !ts.isIdentifier(clause.types[0].expression),
      ))
  );
};

const isExportingMembers = (sourceFile: ts.SourceFile, statement: ts.Statement) => {
  if (ts.isExportAssignment(statement)) return hasMemberCode(sourceFile, statement.expression);
  const isExported = (name: ts.Node | undefined) =>
    hasModifier(statement, ts.SyntaxKind.ExportKeyword) ||
    (name !== undefined && ts.isIdentifier(name) && isExportedByName(sourceFile, name.text));
  return ts.isClassDeclaration(statement)
    ? isExported(statement.name) && hasMemberCode(sourceFile, statement)
    : ts.isVariableStatement(statement) &&
        statement.declarationList.declarations.some(
          (declaration) =>
            isExported(declaration.name) && hasMemberCode(sourceFile, declaration.initializer),
        );
};

export const isScript = (sourceFile: ts.SourceFile, commonJs: CommonJsExports) =>
  !hasCommonJsExports(commonJs) &&
  sourceFile.statements.every(
    (statement) =>
      !isExportingMembers(sourceFile, statement) &&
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

export const isGlobalType = (
  checker: ts.TypeChecker,
  type: ts.Type,
  names: readonly string[],
): boolean => {
  const symbol = type.getSymbol();
  return (
    symbol !== undefined &&
    names.includes(symbol.name) &&
    checker.resolveName(symbol.name, undefined, ts.SymbolFlags.Type, false) === symbol
  );
};
