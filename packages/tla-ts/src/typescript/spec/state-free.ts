import ts from "@typescript/typescript6";
import { skipCasts } from "../context";
import { isPrimitiveType } from "../proof-domains";

type SymbolReader = (node: ts.Node) => ts.Symbol | undefined;

const OPENING_NAMES = new Set([
  "Function",
  "Reflect",
  "TZ",
  "__defineGetter__",
  "__defineSetter__",
  "__lookupGetter__",
  "__lookupSetter__",
  "__proto__",
  "constructor",
  "createRequire",
  "defineProperties",
  "defineProperty",
  "eval",
  "getBuiltinModule",
  "getOwnPropertyDescriptor",
  "getOwnPropertyDescriptors",
  "getPrototypeOf",
  "global",
  "globalThis",
  "prototype",
  "require",
  "setPrototypeOf",
]);

const OPENING_MODULES = new Set([
  "node:inspector",
  "node:module",
  "node:repl",
  "node:vm",
  "node:worker_threads",
]);

const BUILT_INS = new Set([
  "Array",
  "ArrayBuffer",
  "BigInt",
  "BigInt64Array",
  "BigUint64Array",
  "Boolean",
  "DataView",
  "Error",
  "Float32Array",
  "Float64Array",
  "Infinity",
  "Int16Array",
  "Int32Array",
  "Int8Array",
  "JSON",
  "Map",
  "Math",
  "NaN",
  "Number",
  "Object",
  "RangeError",
  "ReferenceError",
  "RegExp",
  "Set",
  "String",
  "Symbol",
  "SyntaxError",
  "TypeError",
  "Uint16Array",
  "Uint32Array",
  "Uint8Array",
  "Uint8ClampedArray",
  "WeakMap",
  "WeakSet",
  "isFinite",
  "isNaN",
  "parseFloat",
  "parseInt",
]);

const OBJECT_MEMBERS = new Set([
  "assign",
  "entries",
  "freeze",
  "fromEntries",
  "hasOwn",
  "is",
  "isFrozen",
  "keys",
  "values",
]);

const GLOBAL_OBJECTS = new Set(["frames", "parent", "self", "top", "window"]);

const isAssigning = (node: ts.Node): node is ts.BinaryExpression =>
  ts.isBinaryExpression(node) &&
  node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
  node.operatorToken.kind <= ts.SyntaxKind.LastAssignment;

const isUpdating = (node: ts.Node): node is ts.PrefixUnaryExpression | ts.PostfixUnaryExpression =>
  (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
  (node.operator === ts.SyntaxKind.PlusPlusToken ||
    node.operator === ts.SyntaxKind.MinusMinusToken);

const getWritten = (node: ts.Node): ts.Node | undefined => {
  if (isAssigning(node)) return node.left;
  if (isUpdating(node)) return node.operand;
  if (ts.isDeleteExpression(node)) return node.expression;
  return ts.isForInStatement(node) || ts.isForOfStatement(node) ? node.initializer : undefined;
};

const isWriteTarget = (node: ts.Node): boolean => {
  let inner = node;
  while (
    ts.isParenthesizedExpression(inner.parent) ||
    ts.isAsExpression(inner.parent) ||
    ts.isTypeAssertionExpression(inner.parent) ||
    ts.isNonNullExpression(inner.parent) ||
    ts.isSatisfiesExpression(inner.parent) ||
    ts.isArrayLiteralExpression(inner.parent) ||
    ts.isObjectLiteralExpression(inner.parent) ||
    ts.isPropertyAssignment(inner.parent) ||
    ts.isShorthandPropertyAssignment(inner.parent) ||
    ts.isSpreadElement(inner.parent) ||
    ts.isSpreadAssignment(inner.parent)
  ) {
    inner = inner.parent;
  }
  return getWritten(inner.parent) === inner;
};

const getOuterCast = (node: ts.Node): ts.Node => {
  let outer = node;
  while (
    ts.isParenthesizedExpression(outer.parent) ||
    ts.isAsExpression(outer.parent) ||
    ts.isTypeAssertionExpression(outer.parent) ||
    ts.isNonNullExpression(outer.parent) ||
    ts.isSatisfiesExpression(outer.parent)
  ) {
    outer = outer.parent;
  }
  return outer;
};

const isCallee = (node: ts.Node): boolean => {
  const outer = getOuterCast(node);
  return ts.isCallExpression(outer.parent) && outer.parent.expression === outer;
};

const isClassUse = (node: ts.Node): boolean => {
  const outer = getOuterCast(node);
  return (
    (ts.isNewExpression(outer.parent) && outer.parent.expression === outer) ||
    (ts.isBinaryExpression(outer.parent) &&
      outer.parent.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword &&
      outer.parent.right === outer) ||
    (ts.isExpressionWithTypeArguments(outer.parent) && ts.isHeritageClause(outer.parent.parent))
  );
};

const getMember = (node: ts.Node): ts.PropertyAccessExpression | undefined => {
  const outer = getOuterCast(node);
  return ts.isPropertyAccessExpression(outer.parent) && outer.parent.expression === outer
    ? outer.parent
    : undefined;
};

const isBuiltInUse = (node: ts.Node): boolean => {
  const member = getMember(node);
  return member === undefined
    ? isCallee(node) || isClassUse(node) || ts.isTypeOfExpression(getOuterCast(node).parent)
    : !isWriteTarget(member);
};

const isNameOnly = (node: ts.Identifier): boolean =>
  (ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) ||
  (ts.isPropertyAssignment(node.parent) && node.parent.name === node) ||
  (ts.isMethodDeclaration(node.parent) && node.parent.name === node) ||
  (ts.isAccessor(node.parent) && node.parent.name === node) ||
  (ts.isPropertyDeclaration(node.parent) && node.parent.name === node) ||
  ((ts.isFunctionDeclaration(node.parent) || ts.isClassDeclaration(node.parent)) &&
    node.parent.name === node) ||
  (ts.isBindingElement(node.parent) && node.parent.propertyName === node) ||
  ts.isLabeledStatement(node.parent) ||
  ts.isBreakOrContinueStatement(node.parent);

const isNamePart = (node: ts.Node): boolean =>
  (ts.isIdentifier(node) && isNameOnly(node)) || ts.isExpressionWithTypeArguments(node);

const isErased = (node: ts.Node): boolean =>
  (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) ||
  ts.isInterfaceDeclaration(node) ||
  ts.isTypeAliasDeclaration(node) ||
  ts.isTypeParameterDeclaration(node) ||
  (ts.isHeritageClause(node) && node.token === ts.SyntaxKind.ImplementsKeyword);

const isGlobal = (symbol: ts.Symbol | undefined): boolean =>
  symbol?.declarations === undefined ||
  symbol.declarations.every((declaration) => declaration.getSourceFile().isDeclarationFile);

const hasOwnThis = (node: ts.Node): boolean => {
  const holder = ts.findAncestor(
    node.parent,
    (outer) =>
      ts.isPropertyDeclaration(outer) ||
      ts.isSourceFile(outer) ||
      (ts.isFunctionLike(outer) && !ts.isArrowFunction(outer)),
  );
  return (
    holder !== undefined &&
    (ts.isClassLike(holder.parent) || ts.isObjectLiteralExpression(holder.parent))
  );
};

const isLibraryMethod = (symbol: ts.Symbol | undefined): boolean =>
  symbol?.declarations?.some(
    (declaration) =>
      declaration.getSourceFile().isDeclarationFile &&
      (ts.isMethodSignature(declaration) || ts.isMethodDeclaration(declaration)),
  ) === true;

const createOpeningReader = (checker: ts.TypeChecker, getSymbol: SymbolReader) => {
  const isPlainObject = (written: ts.Expression): boolean => {
    const found = checker.getTypeAtLocation(skipCasts(written));
    const type = found.isTypeParameter() ? checker.getBaseConstraintOfType(found) : found;
    if (type === undefined) return false;
    const parts = type.isUnion() ? type.types : [type];
    return parts.every(
      (part) =>
        (part.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)) !== 0 ||
        ((part.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection)) !== 0 &&
          part.getCallSignatures().length === 0 &&
          part.getConstructSignatures().length === 0),
    );
  };
  const isSafeKey = (key: ts.Expression): boolean => {
    const type = checker.getTypeAtLocation(skipCasts(key));
    const parts = type.isUnion() ? type.types : [type];
    return parts.every(
      (part) =>
        (part.flags &
          (ts.TypeFlags.NumberLike | ts.TypeFlags.StringLiteral | ts.TypeFlags.UniqueESSymbol)) !==
        0,
    );
  };
  const isOpenWrite = (target: ts.Node): boolean => {
    const written = ts.isExpression(target) ? skipCasts(target) : target;
    if (ts.isPropertyAccessExpression(written) || ts.isElementAccessExpression(written)) {
      return !isPlainObject(written.expression);
    }
    if (ts.isIdentifier(written)) return isGlobal(getSymbol(written));
    if (ts.isVariableDeclarationList(written)) return false;
    if (ts.isArrayLiteralExpression(written)) {
      return written.elements.some((element) =>
        isOpenWrite(ts.isSpreadElement(element) ? element.expression : element),
      );
    }
    if (ts.isObjectLiteralExpression(written)) {
      return written.properties.some((property) => {
        if (ts.isPropertyAssignment(property)) return isOpenWrite(property.initializer);
        return ts.isSpreadAssignment(property) ? isOpenWrite(property.expression) : true;
      });
    }
    if (ts.isBinaryExpression(written)) return isOpenWrite(written.left);
    return !ts.isOmittedExpression(written);
  };
  const isOpenMember = (node: ts.PropertyAccessExpression): boolean => {
    const owner = skipCasts(node.expression);
    if (ts.isIdentifier(owner) && owner.text === "Object" && isGlobal(getSymbol(owner))) {
      return !OBJECT_MEMBERS.has(node.name.text) || !isCallee(node);
    }
    if (isCallee(node) || isWriteTarget(node)) return false;
    return isLibraryMethod(
      checker.getPropertyOfType(checker.getTypeAtLocation(owner), node.name.text),
    );
  };
  const isOpening = (node: ts.Node): boolean => {
    if (isErased(node)) return false;
    if (ts.isImportEqualsDeclaration(node) || node.kind === ts.SyntaxKind.ImportKeyword) {
      return true;
    }
    if (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) {
      if (OPENING_NAMES.has(node.text)) return true;
      if (!ts.isIdentifier(node) || isNameOnly(node)) return false;
      return (
        (GLOBAL_OBJECTS.has(node.text) && isGlobal(getSymbol(node))) ||
        (BUILT_INS.has(node.text) && isGlobal(getSymbol(node)) && !isBuiltInUse(node))
      );
    }
    if (node.kind === ts.SyntaxKind.ThisKeyword) return !hasOwnThis(node);
    const target = getWritten(node);
    if (target !== undefined && isOpenWrite(target)) return true;
    if (ts.isPropertyAccessExpression(node) && isOpenMember(node)) return true;
    if (
      ts.isElementAccessExpression(node) &&
      !isSafeKey(node.argumentExpression) &&
      !isWriteTarget(node) &&
      !isPrimitiveType(checker.getTypeAtLocation(node))
    ) {
      return true;
    }
    if (
      ts.isBindingElement(node) &&
      ts.isObjectBindingPattern(node.parent) &&
      node.dotDotDotToken === undefined &&
      isLibraryMethod(checker.getTypeAtLocation(node.name).symbol)
    ) {
      return true;
    }
    if (
      ts.isBindingElement(node) &&
      node.propertyName !== undefined &&
      ts.isComputedPropertyName(node.propertyName) &&
      !isSafeKey(node.propertyName.expression)
    ) {
      return true;
    }
    return ts.forEachChild(node, isOpening) === true;
  };
  return isOpening;
};

export const findOpening = (
  files: readonly ts.SourceFile[],
  checker: ts.TypeChecker,
  getSymbol: SymbolReader,
): ts.Node | undefined => {
  const isOpening = createOpeningReader(checker, getSymbol);
  for (const file of files) {
    if (file.isDeclarationFile) continue;
    for (const statement of file.statements) {
      const specifier =
        (ts.isImportDeclaration(statement) && statement.importClause?.isTypeOnly !== true) ||
        (ts.isExportDeclaration(statement) && !statement.isTypeOnly)
          ? statement.moduleSpecifier
          : undefined;
      if (specifier !== undefined && ts.isStringLiteral(specifier)) {
        const imported = checker.getSymbolAtLocation(specifier)?.valueDeclaration;
        const isClosed = specifier.text.startsWith("node:")
          ? !OPENING_MODULES.has(specifier.text)
          : imported !== undefined && ts.isSourceFile(imported) && !imported.isDeclarationFile;
        if (!isClosed) return statement;
      }
      if (isOpening(statement)) return statement;
    }
  }
  return undefined;
};

const isLiteral = (written: ts.Expression): boolean => {
  const node = skipCasts(written);
  return (
    ts.isLiteralExpression(node) ||
    node.kind === ts.SyntaxKind.TrueKeyword ||
    node.kind === ts.SyntaxKind.FalseKeyword ||
    node.kind === ts.SyntaxKind.NullKeyword ||
    (ts.isPrefixUnaryExpression(node) &&
      node.operator === ts.SyntaxKind.MinusToken &&
      isLiteral(node.operand))
  );
};

interface StateFreeCode {
  readonly isFree: boolean;
  readonly called: ReadonlySet<ts.Node>;
}

export const createStateFreeReader = (checker: ts.TypeChecker, getSymbol: SymbolReader) => {
  const known = new Map<ts.Node, StateFreeCode>();
  const isReassigned = (declaration: ts.FunctionDeclaration | ts.ClassDeclaration): boolean => {
    const name = declaration.name?.text;
    const hasWrite = (node: ts.Node): boolean =>
      (ts.isIdentifier(node) && node.text === name && isWriteTarget(node)) ||
      ts.forEachChild(node, hasWrite) === true;
    return hasWrite(declaration.getSourceFile());
  };
  const resolve = (node: ts.Identifier) => {
    const symbol = ts.isShorthandPropertyAssignment(node.parent)
      ? checker.getShorthandAssignmentValueSymbol(node.parent)
      : getSymbol(node);
    return symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0
      ? checker.getAliasedSymbol(symbol)
      : symbol;
  };
  const getProgramCode = (symbol: ts.Symbol, node: ts.Identifier): ts.Node | undefined => {
    const declaration =
      symbol.declarations?.find((found) => ts.isFunctionDeclaration(found) && found.body) ??
      symbol.valueDeclaration;
    if (declaration === undefined) return undefined;
    if (ts.isFunctionDeclaration(declaration)) {
      return isCallee(node) && !isReassigned(declaration) ? declaration : undefined;
    }
    if (ts.isClassDeclaration(declaration)) {
      return isClassUse(node) && !isReassigned(declaration) ? declaration : undefined;
    }
    const initializer =
      ts.isVariableDeclaration(declaration) &&
      (declaration.parent.flags & ts.NodeFlags.Const) !== 0 &&
      declaration.initializer !== undefined
        ? skipCasts(declaration.initializer)
        : undefined;
    return initializer !== undefined &&
      isCallee(node) &&
      (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))
      ? initializer
      : undefined;
  };
  const isConstantLiteral = (declaration: ts.Declaration | undefined): boolean =>
    declaration !== undefined &&
    ts.isVariableDeclaration(declaration) &&
    (declaration.parent.flags & ts.NodeFlags.Const) !== 0 &&
    declaration.initializer !== undefined &&
    isLiteral(declaration.initializer) &&
    !ts.isRegularExpressionLiteral(skipCasts(declaration.initializer));
  const readCode = (root: ts.Node): StateFreeCode => {
    const called = new Set<ts.Node>();
    const isFreeName = (node: ts.Identifier): boolean => {
      const symbol = resolve(node);
      if (symbol?.valueDeclaration === undefined) return node.text === "undefined";
      if (
        ts.findAncestor(symbol.valueDeclaration.parent, (outer) => outer === root) !== undefined
      ) {
        return true;
      }
      if (isGlobal(symbol)) {
        const member = getMember(node)?.name.text;
        return (
          BUILT_INS.has(node.text) &&
          isBuiltInUse(node) &&
          !(node.text === "Math" && member === "random") &&
          !(node.text === "RegExp" && member !== undefined)
        );
      }
      if (isConstantLiteral(symbol.valueDeclaration)) return true;
      const code = getProgramCode(symbol, node);
      if (code !== undefined) called.add(code);
      return code !== undefined;
    };
    const isFree = (node: ts.Node): boolean => {
      if (isErased(node)) return true;
      if (
        (ts.isExpression(node) || ts.isBindingName(node)) &&
        !isNamePart(node) &&
        (checker.getTypeAtLocation(node).flags & ts.TypeFlags.Any) !== 0
      ) {
        return false;
      }
      if (ts.isIdentifier(node)) return isNameOnly(node) || isFreeName(node);
      if (
        node.kind === ts.SyntaxKind.AsyncKeyword ||
        node.kind === ts.SyntaxKind.StaticKeyword ||
        node.kind === ts.SyntaxKind.ImportKeyword ||
        ts.isMetaProperty(node) ||
        ts.isDecorator(node) ||
        ts.isEnumDeclaration(node) ||
        ts.isTaggedTemplateExpression(node) ||
        ts.isJsxElement(node) ||
        ts.isJsxSelfClosingElement(node) ||
        ts.isJsxFragment(node) ||
        (ts.isFunctionLike(node) && "asteriskToken" in node && node.asteriskToken !== undefined)
      ) {
        return false;
      }
      return ts.forEachChild(node, (child) => !isFree(child)) !== true;
    };
    return { isFree: isFree(root), called };
  };
  return (roots: readonly ts.Node[]): boolean => {
    const reached = new Set(roots);
    for (const root of reached) {
      const code = known.get(root) ?? readCode(root);
      known.set(root, code);
      if (!code.isFree) return false;
      for (const called of code.called) reached.add(called);
    }
    return true;
  };
};
