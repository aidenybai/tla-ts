import ts from "@typescript/typescript6";

export const isAssignmentOperator = (kind: ts.SyntaxKind): boolean =>
  kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment;

export const GLOBAL_OBJECTS = new Set(["globalThis", "global", "window", "self"]);

export const KNOWN_PURE_GLOBALS = new Set([
  "undefined",
  "NaN",
  "Infinity",
  "Object",
  "Array",
  "Map",
  "Set",
  "WeakMap",
  "WeakSet",
  "Symbol",
  "BigInt",
  "Number",
  "String",
  "Boolean",
  "Math",
  "Date",
  "RegExp",
  "Promise",
  "Error",
  "TypeError",
  "RangeError",
  "SyntaxError",
  "ReferenceError",
  "URIError",
  "EvalError",
  "AggregateError",
  "Function",
  "Reflect",
  "Proxy",
  "JSON",
  "ArrayBuffer",
  "SharedArrayBuffer",
  "DataView",
  "Int8Array",
  "Uint8Array",
  "Uint8ClampedArray",
  "Int16Array",
  "Uint16Array",
  "Int32Array",
  "Uint32Array",
  "Float32Array",
  "Float64Array",
  "BigInt64Array",
  "BigUint64Array",
  "URL",
  "URLSearchParams",
  "TextEncoder",
  "TextDecoder",
  "AbortController",
  "AbortSignal",
  "EventTarget",
  "Event",
  "CustomEvent",
  "Headers",
  "Request",
  "Response",
  "ReadableStream",
  "WritableStream",
  "TransformStream",
  "MessageChannel",
  "StructuredClone",
  "globalThis",
  "console",
  "queueMicrotask",
  "setTimeout",
  "clearTimeout",
  "setInterval",
  "clearInterval",
  "encodeURI",
  "decodeURI",
  "encodeURIComponent",
  "decodeURIComponent",
  "isNaN",
  "isFinite",
  "parseInt",
  "parseFloat",
]);

const CONSTANTS = new Set(["undefined", "NaN", "Infinity"]);

const LINKS_TO_BUILTINS = new Set(["constructor", "__proto__", "getPrototypeOf"]);

const METHODS_THAT_LEAK = new Set([
  "get",
  "valueOf",
  "__defineGetter__",
  "__defineSetter__",
  "__lookupGetter__",
  "__lookupSetter__",
]);

const PROPERTY_WRITERS = new Set([
  "Function",
  "constructor",
  "assign",
  "set",
  "defineProperty",
  "defineProperties",
  "deleteProperty",
  "setPrototypeOf",
  "__defineGetter__",
  "__defineSetter__",
  "call",
  "apply",
  "bind",
]);

export const COMPARISONS = new Set([
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
]);

const WATCHED_GLOBALS = new Set([
  ...KNOWN_PURE_GLOBALS,
  ...GLOBAL_OBJECTS,
  ...LINKS_TO_BUILTINS,
  "eval",
]);

export const isWatchedGlobal = (name: string): boolean => WATCHED_GLOBALS.has(name);

const isWrapper = (node: ts.Node): boolean =>
  ts.isParenthesizedExpression(node) ||
  ts.isAsExpression(node) ||
  ts.isSatisfiesExpression(node) ||
  ts.isNonNullExpression(node) ||
  ts.isTypeAssertionExpression(node);

type MemberExpression = ts.PropertyAccessExpression | ts.ElementAccessExpression;

const isMember = (node: ts.Node): node is MemberExpression =>
  ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node);

const getMemberName = (node: MemberExpression): string | undefined => {
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  const key = node.argumentExpression;
  return ts.isStringLiteralLike(key) || ts.isNumericLiteral(key) ? key.text : undefined;
};

const isNameOnly = (node: ts.Identifier): boolean => {
  const parent = node.parent;
  if (ts.isShorthandPropertyAssignment(parent) || ts.isComputedPropertyName(parent)) return false;
  if (ts.isBindingElement(parent)) return parent.initializer !== node;
  if (ts.isExportSpecifier(parent)) {
    return (
      parent.parent.parent.moduleSpecifier !== undefined ||
      (parent.propertyName ?? parent.name) !== node
    );
  }
  return (
    ("name" in parent && parent.name === node) ||
    ts.isImportSpecifier(parent) ||
    ts.isLabeledStatement(parent) ||
    ts.isBreakOrContinueStatement(parent)
  );
};

const getDeclaration = (name: ts.Identifier): ts.Node => {
  let declaration: ts.Node = name.parent;
  while (
    ts.isBindingElement(declaration) ||
    ts.isObjectBindingPattern(declaration) ||
    ts.isArrayBindingPattern(declaration)
  ) {
    declaration = declaration.parent;
  }
  return declaration;
};

const isDeclaring = (node: ts.Identifier): boolean => {
  const parent = node.parent;
  return (
    "name" in parent &&
    parent.name === node &&
    (ts.isVariableDeclaration(parent) ||
      ts.isParameter(parent) ||
      ts.isBindingElement(parent) ||
      ts.isFunctionDeclaration(parent) ||
      ts.isFunctionExpression(parent) ||
      ts.isClassLike(parent) ||
      ((ts.isImportClause(parent) ||
        ts.isImportSpecifier(parent) ||
        ts.isNamespaceImport(parent)) &&
        !ts.isTypeOnlyImportDeclaration(parent)))
  );
};

const getScope = (name: ts.Identifier): ts.Node => {
  const declaration = getDeclaration(name);
  if (
    ts.isParameter(declaration) ||
    ts.isFunctionExpression(declaration) ||
    ts.isClassExpression(declaration) ||
    ts.isCatchClause(declaration.parent)
  ) {
    return ts.isParameter(declaration) || ts.isVariableDeclaration(declaration)
      ? declaration.parent
      : declaration;
  }
  const isVar =
    ts.isVariableDeclaration(declaration) &&
    (declaration.parent.flags & ts.NodeFlags.BlockScoped) === 0;
  let scope = ts.isVariableDeclaration(declaration)
    ? declaration.parent.parent
    : declaration.parent;
  while (!ts.isSourceFile(scope)) {
    if (ts.isClassStaticBlockDeclaration(scope)) return scope;
    if (ts.isBlock(scope) && ts.isFunctionLike(scope.parent)) return scope;
    if (
      !isVar &&
      (ts.isBlock(scope) ||
        ts.isCaseBlock(scope) ||
        ts.isForStatement(scope) ||
        ts.isForInStatement(scope) ||
        ts.isForOfStatement(scope))
    ) {
      return scope;
    }
    scope = scope.parent;
  }
  return scope;
};

const isWritten = (target: ts.Node): boolean => {
  let node = target;
  let parent = node.parent;
  while (
    isWrapper(parent) ||
    ts.isArrayLiteralExpression(parent) ||
    ts.isObjectLiteralExpression(parent) ||
    ts.isPropertyAssignment(parent) ||
    ts.isShorthandPropertyAssignment(parent) ||
    ts.isSpreadElement(parent) ||
    ts.isSpreadAssignment(parent)
  ) {
    node = parent;
    parent = node.parent;
  }
  if (ts.isBinaryExpression(parent)) {
    return parent.left === node && isAssignmentOperator(parent.operatorToken.kind);
  }
  if (ts.isPrefixUnaryExpression(parent) || ts.isPostfixUnaryExpression(parent)) {
    return (
      parent.operator === ts.SyntaxKind.PlusPlusToken ||
      parent.operator === ts.SyntaxKind.MinusMinusToken
    );
  }
  return (
    ts.isDeleteExpression(parent) ||
    ((ts.isForInStatement(parent) || ts.isForOfStatement(parent)) && parent.initializer === node)
  );
};

const isSafeGlobalSource = (node: ts.Expression): boolean =>
  ts.isObjectLiteralExpression(node) &&
  node.properties.every(
    (property) =>
      !ts.isSpreadAssignment(property) &&
      !ts.isAccessor(property) &&
      (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) &&
      !isWatchedGlobal(property.name.text),
  );

const isReadArgument = (
  call: ts.CallExpression,
  node: ts.Node,
  builtin: string,
  isFree: (name: ts.Identifier) => boolean,
): boolean => {
  const callee = call.expression;
  if (
    call.arguments[0] !== node ||
    !ts.isPropertyAccessExpression(callee) ||
    !ts.isIdentifier(callee.expression) ||
    callee.expression.text !== "Object" ||
    !isFree(callee.expression)
  ) {
    return false;
  }
  if (GLOBAL_OBJECTS.has(builtin)) {
    return callee.name.text === "assign" && call.arguments.slice(1).every(isSafeGlobalSource);
  }
  const key = call.arguments[1];
  return (
    callee.name.text === "getOwnPropertyDescriptor" &&
    key !== undefined &&
    ts.isStringLiteralLike(key) &&
    key.text !== "prototype" &&
    !LINKS_TO_BUILTINS.has(key.text)
  );
};

const getPatternKey = (node: ts.Node): ts.Node | undefined => {
  if (ts.isBindingElement(node)) {
    return ts.isObjectBindingPattern(node.parent) ? (node.propertyName ?? node.name) : undefined;
  }
  return (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) &&
    isWritten(node.parent)
    ? node.name
    : undefined;
};

const isLinkPattern = (node: ts.Node): boolean => {
  const key = getPatternKey(node);
  return (
    key !== undefined &&
    (ts.isComputedPropertyName(key) ||
      ((ts.isIdentifier(key) || ts.isStringLiteralLike(key)) && LINKS_TO_BUILTINS.has(key.text)))
  );
};

const isAmbient = (node: ts.Node): boolean =>
  (ts.isVariableStatement(node) ||
    ts.isFunctionDeclaration(node) ||
    ts.isClassDeclaration(node) ||
    ts.isEnumDeclaration(node) ||
    ts.isModuleDeclaration(node)) &&
  node.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.DeclareKeyword) === true;

interface BuiltinUses {
  readonly hasBuiltinLeak: boolean;
  readonly hasPropertyWrite: boolean;
  readonly globalKeys: readonly ts.Expression[];
}

export const findBuiltinUses = (sourceFile: ts.SourceFile): BuiltinUses => {
  const scopes = new Map<string, ts.Node[]>();
  const names: ts.Identifier[] = [];
  const links: MemberExpression[] = [];
  const globalKeys: ts.Expression[] = [];
  let hasLinkPattern = false;
  let hasPropertyWrite = false;

  const isFree = (name: ts.Identifier): boolean => {
    for (const scope of scopes.get(name.text) ?? []) {
      const start = ts.isFunctionLike(scope) ? scope.parameters.pos : scope.pos;
      if (start <= name.pos && name.end <= scope.end) return false;
    }
    return true;
  };

  const canLeak = (start: ts.Node, name: string): boolean => {
    let node = start;
    let builtin = name;
    while (true) {
      const parent = node.parent;
      if (isWrapper(parent)) {
        node = parent;
        continue;
      }
      if (isMember(parent) && parent.expression === node) {
        const member = getMemberName(parent);
        if (member !== undefined && METHODS_THAT_LEAK.has(member)) return true;
        if (GLOBAL_OBJECTS.has(builtin)) {
          if (member === undefined) {
            if (ts.isElementAccessExpression(parent)) globalKeys.push(parent.argumentExpression);
            return false;
          }
          if (!isWatchedGlobal(member)) return false;
          if (member === "eval" || LINKS_TO_BUILTINS.has(member) || isWritten(parent)) return true;
          if (CONSTANTS.has(member)) return false;
          builtin = member;
          node = parent;
          continue;
        }
        if (member === undefined) return true;
        let target: ts.Node = parent;
        while (isMember(target.parent) && target.parent.expression === target) {
          target = target.parent;
        }
        if (isWritten(member === "prototype" ? parent : target)) {
          return builtin !== "Error" || member !== "stackTraceLimit";
        }
        if (member !== "prototype") {
          return (
            (builtin === "Function" &&
              (member === "call" || member === "apply" || member === "bind")) ||
            (builtin === "prototype" &&
              ts.isCallExpression(parent.parent) &&
              parent.parent.expression === parent)
          );
        }
        builtin = member;
        node = parent;
        continue;
      }
      if (ts.isCallExpression(parent) || ts.isNewExpression(parent)) {
        if (parent.expression === node) return builtin === "Function";
        return !(ts.isCallExpression(parent) && isReadArgument(parent, node, builtin, isFree));
      }
      if (ts.isBinaryExpression(parent)) {
        const operator = parent.operatorToken.kind;
        return parent.left === node
          ? operator !== ts.SyntaxKind.EqualsToken &&
              operator !== ts.SyntaxKind.AmpersandAmpersandToken &&
              !COMPARISONS.has(operator)
          : operator !== ts.SyntaxKind.InstanceOfKeyword && !COMPARISONS.has(operator);
      }
      if (ts.isExpressionWithTypeArguments(parent)) return builtin === "Function";
      return !(
        ts.isTypeOfExpression(parent) ||
        ts.isIfStatement(parent) ||
        ts.isExpressionStatement(parent) ||
        (ts.isConditionalExpression(parent) && parent.condition === node)
      );
    }
  };

  const canLinkLeak = (link: MemberExpression): boolean =>
    !(
      ts.isIdentifier(link.expression) &&
      GLOBAL_OBJECTS.has(link.expression.text) &&
      isFree(link.expression)
    ) && canLeak(link, "Function");

  const pending: ts.Node[] = [sourceFile];
  const addPending = (node: ts.Node) => {
    pending.push(node);
  };
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (ts.isIdentifier(node)) {
      if (PROPERTY_WRITERS.has(node.text)) hasPropertyWrite = true;
      if (!isWatchedGlobal(node.text)) continue;
      if (!isNameOnly(node)) names.push(node);
      else if (isDeclaring(node)) {
        const others = scopes.get(node.text);
        if (others === undefined) scopes.set(node.text, [getScope(node)]);
        else others.push(getScope(node));
      }
      continue;
    }
    if (isMember(node)) {
      const name = getMemberName(node);
      if (name === undefined || isWritten(node)) hasPropertyWrite = true;
      if (
        name === undefined ||
        LINKS_TO_BUILTINS.has(name) ||
        (name === "prototype" && node.expression.kind === ts.SyntaxKind.SuperKeyword)
      ) {
        if (hasPropertyWrite && canLinkLeak(node)) {
          return { hasBuiltinLeak: true, hasPropertyWrite: true, globalKeys };
        }
        links.push(node);
      }
    } else if (ts.isStringLiteralLike(node)) {
      if (PROPERTY_WRITERS.has(node.text)) hasPropertyWrite = true;
      continue;
    } else if (
      (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) ||
      isAmbient(node)
    ) {
      continue;
    } else if (ts.isPropertyDeclaration(node)) hasPropertyWrite = true;
    else if (isLinkPattern(node)) {
      hasLinkPattern = true;
      hasPropertyWrite = true;
    }
    ts.forEachChild(node, addPending);
  }

  const freeNames = names.filter(isFree);
  if (freeNames.some(isWritten))
    return { hasBuiltinLeak: true, hasPropertyWrite: true, globalKeys };
  const hasBuiltinLeak =
    hasLinkPattern ||
    freeNames.some((name) => !CONSTANTS.has(name.text) && canLeak(name, name.text)) ||
    links.some(canLinkLeak);
  return { hasBuiltinLeak, hasPropertyWrite, globalKeys };
};
