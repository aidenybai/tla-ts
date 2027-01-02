import ts from "@typescript/typescript6";
import { getValueSymbol } from "../../contracts/subject";
import { skipCasts } from "../context";
import { isInTarget } from "../same/top-level";
import { isOfProgram } from "./class-members";
import { getOutermostCast, isCalled, isConst } from "./read-state";
import { getKey, isMemberAccess } from "./skipped-writes";
import { ANY_KEY, ANY_SYMBOL, type Key } from "./values";

/** A write with a computed key, or one that only adds a key, whose effect the code shows. */
export interface ResolvedWrite {
  /** The object, if the code names one of JavaScript's own. */
  host: object | undefined;
  /** The keys, with ANY_KEY where the code doesn't show them. */
  keys: readonly Key[];
  /** Whether the code first checks that the object doesn't have the key. */
  isAdding: boolean;
}

export interface ResolvedWrites {
  writes: ReadonlyMap<ts.Node, ResolvedWrite>;
  /** The names of the objects in these writes and in the checks before them. */
  names: ReadonlySet<ts.Node>;
  /** The names of the objects that the program hands to a function that only writes them in this way. */
  handed: ReadonlySet<ts.Node>;
}

interface Contents {
  literal: ts.ArrayLiteralExpression | ts.ObjectLiteralExpression;
  /** The values that other code puts into it. */
  values: (ts.Expression | undefined)[];
  /** The keys that other code gives it. */
  keys: string[];
}

interface Target {
  holder: ts.Expression;
  /** The key, or nothing where the code writes many keys or the prototype. */
  key: ts.Expression | string | undefined;
  /** The object whose keys the code copies, defines or lets the other object inherit. */
  source: ts.Expression | undefined;
  /** The objects that the checks before the write read. */
  checked: ts.Node[];
}

interface Asked {
  /** Whether the code runs where the check is true. */
  isTrue: boolean;
  target: Target;
}

const READING_METHODS = new Set([
  "at",
  "every",
  "filter",
  "find",
  "forEach",
  "includes",
  "indexOf",
  "join",
  "map",
  "slice",
  "some",
]);

const ADDING_METHODS = new Set(["push", "unshift"]);

const COPYING_METHODS = new Set(["assign", "defineProperties"]);

const LISTING_METHODS = new Set(["entries", "keys", "values"]);

const LINKS = new Set(["__proto__", "constructor", "prototype"]);

const DEFAULTING = new Set([
  ts.SyntaxKind.BarBarEqualsToken,
  ts.SyntaxKind.QuestionQuestionEqualsToken,
]);

const EQUALITIES = new Map([
  [ts.SyntaxKind.EqualsEqualsToken, true],
  [ts.SyntaxKind.EqualsEqualsEqualsToken, true],
  [ts.SyntaxKind.ExclamationEqualsToken, false],
  [ts.SyntaxKind.ExclamationEqualsEqualsToken, false],
]);

const isObject = (value: unknown): value is object =>
  (typeof value === "object" && value !== null) || typeof value === "function";

const getText = (key: ts.Expression | string) => {
  if (typeof key === "string") return key;
  const literal = skipCasts(key);
  return ts.isStringLiteralLike(literal) || ts.isNumericLiteral(literal) ? literal.text : undefined;
};

const isSame = (left: ts.Expression | string, right: ts.Expression | string): boolean => {
  const text = getText(left);
  if (text !== undefined) return text === getText(right);
  if (typeof left === "string" || typeof right === "string") return false;
  const first = skipCasts(left);
  const second = skipCasts(right);
  if (ts.isIdentifier(first)) return ts.isIdentifier(second) && first.text === second.text;
  if (!isMemberAccess(first) || !isMemberAccess(second)) return false;
  return (
    isSame(first.expression, second.expression) && isSame(getAccessKey(first), getAccessKey(second))
  );
};

const getAccessKey = (access: ts.PropertyAccessExpression | ts.ElementAccessExpression) =>
  ts.isPropertyAccessExpression(access) ? access.name.text : access.argumentExpression;

const isPassingOn = (kind: ts.SyntaxKind) =>
  kind === ts.SyntaxKind.AmpersandAmpersandToken ||
  kind === ts.SyntaxKind.BarBarToken ||
  kind === ts.SyntaxKind.QuestionQuestionToken ||
  kind === ts.SyntaxKind.CommaToken;

const isForEachCallback = (value: ts.Node) => {
  const call = value.parent;
  return (
    ts.isCallExpression(call) &&
    call.arguments[0] === value &&
    ts.isPropertyAccessExpression(call.expression) &&
    call.expression.name.text === "forEach"
  );
};

const isLeaving = (statement: ts.Statement) => {
  let first: ts.Statement | undefined = statement;
  while (first !== undefined && ts.isBlock(first)) first = first.statements.at(0);
  return (
    first !== undefined &&
    (ts.isReturnStatement(first) ||
      ts.isThrowStatement(first) ||
      ts.isBreakOrContinueStatement(first))
  );
};

const isUsingItself = (node: ts.Node): boolean =>
  node.kind === ts.SyntaxKind.ThisKeyword ||
  node.kind === ts.SyntaxKind.SuperKeyword ||
  ts.forEachChild(node, isUsingItself) === true;

const getObjectMethod = (call: ts.Node) =>
  ts.isCallExpression(call) &&
  ts.isPropertyAccessExpression(call.expression) &&
  call.expression.expression.getText() === "Object"
    ? call.expression.name.text
    : undefined;

const listObjectKeys = (contents: Contents | undefined) => {
  if (contents === undefined || !ts.isObjectLiteralExpression(contents.literal)) return undefined;
  const keys = [...contents.keys];
  for (const property of contents.literal.properties) {
    if (property.name === undefined || ts.isComputedPropertyName(property.name)) return undefined;
    keys.push(property.name.text);
  }
  return keys;
};

const isPlainAssignment = (node: ts.Node, target: ts.Node): node is ts.BinaryExpression =>
  ts.isBinaryExpression(node) &&
  node.left === target &&
  (node.operatorToken.kind === ts.SyntaxKind.EqualsToken ||
    DEFAULTING.has(node.operatorToken.kind));

/** Finds the writes into JavaScript's own objects whose keys the program's text shows. */
export const findResolvedWrites = (
  files: readonly ts.SourceFile[],
  checker: ts.TypeChecker,
  getConstantText: (declaration: ts.Declaration) => string | undefined,
): ResolvedWrites => {
  const writes = new Map<ts.Node, ResolvedWrite>();
  const names = new Set<ts.Node>();
  const handed = new Set<ts.Node>();
  const holders = new Set<ts.Node>();
  let uses: Map<ts.Declaration, ts.Identifier[]> | undefined;

  const getDeclaration = (node: ts.Node) => getValueSymbol(checker, node)?.valueDeclaration;

  const getConstant = (node: ts.Expression) => {
    const declaration = ts.isIdentifier(node) ? getDeclaration(node) : undefined;
    return declaration !== undefined &&
      ts.isVariableDeclaration(declaration) &&
      ts.isIdentifier(declaration.name) &&
      isConst(declaration)
      ? declaration.initializer
      : undefined;
  };

  const listUses = (declaration: ts.Declaration) => {
    if (uses === undefined) {
      const found = new Map<ts.Declaration, ts.Identifier[]>();
      const visit = (node: ts.Node) => {
        const declared = ts.isIdentifier(node) ? getDeclaration(node) : undefined;
        if (declared !== undefined && ts.isIdentifier(node)) {
          const known = found.get(declared);
          if (known === undefined) found.set(declared, [node]);
          else known.push(node);
        }
        ts.forEachChild(node, visit);
      };
      for (const file of files) visit(file);
      uses = found;
    }
    return uses.get(declaration) ?? [];
  };

  const isKeepingList = (argument: ts.Expression) =>
    ts.isArrowFunction(argument)
      ? argument.parameters.length < 3 &&
        argument.parameters.every((parameter) => parameter.dotDotDotToken === undefined)
      : (checker.getTypeAtLocation(argument).flags &
          (ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike)) !==
        0;

  const isReadonlyList = (type: ts.Type | undefined) => type?.symbol?.name === "ReadonlyArray";

  const isExported = (declaration: ts.Declaration) =>
    (ts.getCombinedModifierFlags(declaration) & ts.ModifierFlags.Export) !== 0;

  const isGivenOut = (holder: ts.Node) => {
    if (ts.isExportSpecifier(holder)) return true;
    const owner =
      ts.isReturnStatement(holder) || ts.isArrowFunction(holder)
        ? (ts.findAncestor(holder, ts.isFunctionLike) ?? holder)
        : undefined;
    const declaration = owner && getFunctionName(owner);
    return (
      declaration !== undefined &&
      isExported(declaration) &&
      listUses(declaration).every((use) => use === declaration.name)
    );
  };

  const isNumber = (node: ts.Node) =>
    (checker.getTypeAtLocation(node).flags & ts.TypeFlags.NumberLike) !== 0;

  const addWritten = (
    access: ts.PropertyAccessExpression | ts.ElementAccessExpression,
    contents: Contents,
  ) => {
    const target = getOutermostCast(access);
    const isList = ts.isArrayLiteralExpression(contents.literal);
    const key = getKey(access);
    if (isList && key === "length") return true;
    const isOfList = ts.isElementAccessExpression(access) && isNumber(access.argumentExpression);
    if (!isPlainAssignment(target.parent, target) || (isList ? !isOfList : key === undefined)) {
      return false;
    }
    contents.values.push(target.parent.right);
    if (key !== undefined) contents.keys.push(key);
    return true;
  };

  const addUse = (use: ts.Identifier, contents: Contents): boolean => {
    const value = getOutermostCast(use);
    const outer = value.parent;
    if (ts.isTypeQueryNode(outer) || ts.isTypeOfExpression(outer)) return true;
    if (ts.isSpreadElement(outer) || ts.isSpreadAssignment(outer)) return true;
    if (ts.isForInStatement(outer) || ts.isForOfStatement(outer)) {
      return outer.expression === value;
    }
    if (ts.isBinaryExpression(outer) && outer.operatorToken.kind === ts.SyntaxKind.InKeyword) {
      return true;
    }
    if (isMemberAccess(outer) && outer.expression === value) {
      const member = getOutermostCast(outer);
      const call = member.parent;
      if (isInTarget(member)) return addWritten(outer, contents);
      if (ts.isTaggedTemplateExpression(call)) return false;
      if (!isCalled(member)) return true;
      if (!ts.isCallExpression(call)) return false;
      const name = getKey(outer) ?? "";
      if (READING_METHODS.has(name)) return call.arguments.every(isKeepingList);
      const isAdding =
        ADDING_METHODS.has(name) &&
        ts.isArrayLiteralExpression(contents.literal) &&
        !call.arguments.some(ts.isSpreadElement);
      if (isAdding) contents.values.push(...call.arguments);
      return isAdding;
    }
    const method = getObjectMethod(outer) ?? "";
    if (LISTING_METHODS.has(method)) return true;
    if (COPYING_METHODS.has(method) && ts.isCallExpression(outer)) {
      if (outer.arguments[0] !== value) return true;
      const isStored = !ts.isExpressionStatement(outer.parent);
      const isOne = method === "assign" && outer.arguments.length === 2;
      const source = isOne ? createContents(skipCasts(outer.arguments[1])) : undefined;
      const keys = listObjectKeys(source);
      if (isStored || source === undefined || keys === undefined) return false;
      contents.keys.push(...keys);
      contents.values.push(...listValues(source));
      return true;
    }
    return value === use && isReadonlyList(checker.getTypeAtLocation(use)) && isGivenOut(outer);
  };

  const listValues = (contents: Contents) => [
    ...contents.values,
    ...(ts.isArrayLiteralExpression(contents.literal)
      ? contents.literal.elements.map((element) =>
          ts.isSpreadElement(element) ? undefined : element,
        )
      : contents.literal.properties.map((property) =>
          ts.isPropertyAssignment(property) ? property.initializer : undefined,
        )),
  ];

  const createContents = (node: ts.Expression): Contents | undefined => {
    const literal = skipCasts(
      getObjectMethod(node) === "freeze" && ts.isCallExpression(node) ? node.arguments[0] : node,
    );
    return ts.isArrayLiteralExpression(literal) || ts.isObjectLiteralExpression(literal)
      ? { literal, values: [], keys: [] }
      : undefined;
  };

  const getContents = (node: ts.Expression): Contents | undefined => {
    const given = skipCasts(node);
    const declaration = ts.isIdentifier(given) ? getDeclaration(given) : undefined;
    if (declaration === undefined) return createContents(given);
    const constant = getConstant(given);
    const contents = constant && createContents(skipCasts(constant));
    if (contents === undefined || isUsingItself(contents.literal)) return undefined;
    if (isExported(declaration) && !isReadonlyList(checker.getTypeAtLocation(given))) {
      return undefined;
    }
    const isShown = listUses(declaration).every(
      (use) => use.parent === declaration || addUse(use, contents),
    );
    return isShown ? contents : undefined;
  };

  const listAssigned = (declaration: ts.Declaration) => {
    const assigned: ts.Expression[] = [];
    for (const use of listUses(declaration)) {
      const target = getOutermostCast(use);
      const isDeclaring = "name" in declaration && declaration.name === use;
      if (isDeclaring || !isInTarget(target)) continue;
      if (!isPlainAssignment(target.parent, target)) return undefined;
      assigned.push(target.parent.right);
    }
    return assigned;
  };

  let writtenFields: Set<Key> | undefined;

  const isFixed = (node: ts.Expression | string): boolean => {
    if (typeof node === "string") return true;
    const value = skipCasts(node);
    if (isMemberAccess(value)) {
      const key = getKey(value);
      if (writtenFields === undefined) {
        const found = new Set<Key>();
        const visit = (inner: ts.Node) => {
          const written = findTarget(inner);
          if (written !== undefined && findHost(written.holder, [], new Set()) === undefined) {
            for (const name of listTargetKeys(written)) found.add(name);
          }
          ts.forEachChild(inner, visit);
        };
        for (const file of files) visit(file);
        writtenFields = found;
      }
      return (
        isFixed(value.expression) &&
        key !== undefined &&
        !writtenFields.has(key) &&
        !writtenFields.has(ANY_KEY)
      );
    }
    const declaration = ts.isIdentifier(value) ? getDeclaration(value) : undefined;
    return declaration === undefined || listAssigned(declaration)?.length === 0;
  };

  const getFunctionName = (owner: ts.Node) => {
    const holder = getOutermostCast(owner).parent;
    if (ts.isVariableDeclaration(holder) && isConst(holder)) return holder;
    return ts.isFunctionDeclaration(owner) ? owner : undefined;
  };

  const isResultDropped = (node: ts.Node, seen: Set<ts.Node>): boolean => {
    const value = getOutermostCast(node);
    const outer = value.parent;
    if (ts.isExpressionStatement(outer) || ts.isVoidExpression(outer)) return true;
    if (ts.isAwaitExpression(outer)) return isResultDropped(outer, seen);
    if (ts.isConditionalExpression(outer)) {
      return outer.condition !== value && isResultDropped(outer, seen);
    }
    if (ts.isBinaryExpression(outer)) {
      const operator = outer.operatorToken.kind;
      if (outer.left === value) return operator === ts.SyntaxKind.CommaToken;
      return isPassingOn(operator) && isResultDropped(outer, seen);
    }
    const isReturned = ts.isReturnStatement(outer) || ts.isArrowFunction(outer);
    const owner = isReturned ? ts.findAncestor(outer, ts.isFunctionLike) : undefined;
    if (owner === undefined) return false;
    if (seen.has(owner) || isForEachCallback(getOutermostCast(owner))) return true;
    seen.add(owner);
    const declaration = getFunctionName(owner);
    return (
      declaration !== undefined &&
      listUses(declaration).every(
        (use) =>
          use === declaration.name ||
          ts.isImportSpecifier(use.parent) ||
          ts.isExportSpecifier(use.parent) ||
          (ts.isCallExpression(use.parent) &&
            use.parent.expression === use &&
            isResultDropped(use.parent, seen)),
      )
    );
  };

  const findHost = (
    node: ts.Expression,
    found: ts.Node[],
    seen: Set<ts.Node>,
  ): object | undefined => {
    const value = skipCasts(node);
    if (seen.has(value)) return undefined;
    seen.add(value);
    if (ts.isIdentifier(value)) {
      const constant = getConstant(value);
      if (constant !== undefined && isOfProgram(value, checker)) {
        return findHost(constant, [], seen);
      }
      if (isOfProgram(value, checker) || value.text === "process") return undefined;
      const host: unknown = Reflect.get(globalThis, value.text);
      found.push(value);
      return isObject(host) ? host : undefined;
    }
    const key = getKey(value);
    if (!ts.isPropertyAccessExpression(value) || key === undefined) return undefined;
    const holder = findHost(value.expression, found, seen);
    if (holder === undefined || (key !== "prototype" && holder !== globalThis)) return undefined;
    const member: unknown = Reflect.get(holder, key);
    found.push(value.name);
    return isObject(member) ? member : undefined;
  };

  const joinKeys = (
    nodes: readonly (ts.Expression | undefined)[],
    seen: Set<ts.Node>,
  ): string[] | undefined => {
    const keys: string[] = [];
    for (const node of nodes) {
      const found = node && listKeys(node, seen);
      if (found === undefined) return undefined;
      keys.push(...found);
    }
    return keys;
  };

  const listElements = (
    node: ts.Expression,
    options: { seen: Set<ts.Node>; isPair: boolean },
  ): string[] | undefined => {
    const listed = skipCasts(getConstant(skipCasts(node)) ?? node);
    if (getObjectMethod(listed) === (options.isPair ? "entries" : "keys")) {
      return ts.isCallExpression(listed)
        ? listObjectKeys(getContents(listed.arguments[0]))
        : undefined;
    }
    const contents = options.isPair ? undefined : getContents(node);
    return contents !== undefined && ts.isArrayLiteralExpression(contents.literal)
      ? joinKeys(listValues(contents), options.seen)
      : undefined;
  };

  const listMemberTexts = (
    access: ts.PropertyAccessExpression | ts.ElementAccessExpression,
    seen: Set<ts.Node>,
  ) => {
    const contents = getContents(access.expression);
    const key = getKey(access);
    if (contents === undefined) return undefined;
    if (ts.isArrayLiteralExpression(contents.literal)) {
      const isElement = ts.isElementAccessExpression(access) && isNumber(access.argumentExpression);
      if (!isElement) return undefined;
      const elements = contents.literal.elements;
      const isOne = contents.values.length === 0 && !elements.some(ts.isSpreadElement);
      const element = isOne && key !== undefined ? elements.at(Number(key)) : undefined;
      return element === undefined ? joinKeys(listValues(contents), seen) : listKeys(element, seen);
    }
    const isOwn = key === undefined || listObjectKeys(contents)?.includes(key) === true;
    return isOwn ? joinKeys(listValues(contents), seen) : undefined;
  };

  const listInheritedKeys = (contents: Contents | undefined): string[] | undefined => {
    const keys = listObjectKeys(contents);
    if (contents === undefined || contents.keys.includes("__proto__")) return undefined;
    if (!keys?.includes("__proto__") || !ts.isObjectLiteralExpression(contents.literal)) {
      return keys;
    }
    const link = contents.literal.properties.find(
      (property) =>
        property.name !== undefined &&
        !ts.isComputedPropertyName(property.name) &&
        property.name.text === "__proto__",
    );
    const inherited =
      link !== undefined && ts.isPropertyAssignment(link)
        ? listInheritedKeys(createContents(skipCasts(link.initializer)))
        : undefined;
    return inherited && [...keys.filter((key) => key !== "__proto__"), ...inherited];
  };

  const listParameterKeys = (parameter: ts.ParameterDeclaration, seen: Set<ts.Node>) => {
    const owner = parameter.parent;
    const index = owner.parameters.indexOf(parameter);
    if (parameter.dotDotDotToken !== undefined) return undefined;
    const holder = getOutermostCast(owner).parent;
    if (ts.isCallExpression(holder)) {
      const callee = skipCasts(holder.expression);
      return index === 0 && ts.isPropertyAccessExpression(callee) && callee.name.text === "forEach"
        ? listElements(callee.expression, {
            seen,
            isPair: ts.isArrayBindingPattern(parameter.name),
          })
        : undefined;
    }
    const declaration = getFunctionName(owner);
    if (declaration === undefined) return undefined;
    if (isExported(declaration)) return undefined;
    const given: (ts.Expression | undefined)[] = [];
    for (const use of listUses(declaration)) {
      if (use === declaration.name) continue;
      const call = use.parent;
      const isPlainCall =
        ts.isCallExpression(call) &&
        call.expression === use &&
        !call.arguments.some(ts.isSpreadElement);
      if (!isPlainCall) return undefined;
      given.push(call.arguments[index] ?? parameter.initializer);
    }
    return joinKeys(given, seen);
  };

  let hasForgedType: boolean | undefined;

  const listTypeTexts = (node: ts.Node) => {
    const type = checker.getTypeAtLocation(node);
    const parts = type.isUnion() ? type.types : [type];
    if (!parts.every((part) => part.isStringLiteral())) return undefined;
    if (hasForgedType === undefined) {
      const isForging = (inner: ts.Node): boolean => {
        const isCast = ts.isAsExpression(inner) || ts.isTypeAssertionExpression(inner);
        if (isCast && !ts.isConstTypeReference(inner.type) && !ts.isToken(inner.type)) {
          const given = checker.getTypeAtLocation(inner.expression);
          const isUnknown = (given.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0;
          const isFitting =
            !isUnknown && checker.isTypeAssignableTo(given, checker.getTypeAtLocation(inner.type));
          if (!isFitting) return true;
        }
        return ts.forEachChild(inner, isForging) === true;
      };
      hasForgedType = files.some(isForging);
    }
    return hasForgedType ? undefined : parts.map((part) => part.value);
  };

  const listKeys = (node: ts.Expression, seen: Set<ts.Node>) =>
    listFoundTexts(node, seen) ?? listTypeTexts(node);

  const listFoundTexts = (node: ts.Expression, seen: Set<ts.Node>): string[] | undefined => {
    let key = skipCasts(node);
    for (;;) {
      const text = getText(key);
      if (text !== undefined) return [text];
      if (ts.isConditionalExpression(key)) return joinKeys([key.whenTrue, key.whenFalse], seen);
      const isNewSymbol =
        ts.isCallExpression(key) &&
        ts.isIdentifier(key.expression) &&
        key.expression.text === "Symbol" &&
        !isOfProgram(key.expression, checker);
      if (isNewSymbol) return [];
      if (isMemberAccess(key)) return listMemberTexts(key, seen);
      const declaration = ts.isIdentifier(key) ? getDeclaration(key) : undefined;
      if (declaration === undefined) return undefined;
      if (seen.has(declaration)) return [];
      seen.add(declaration);
      const constantText = getConstantText(declaration);
      if (constantText !== undefined) return [constantText];
      const constant = getConstant(key);
      if (constant !== undefined) {
        key = skipCasts(constant);
        continue;
      }
      const assigned = listAssigned(declaration);
      const later = assigned && joinKeys(assigned, seen);
      const first = later && listFirstTexts(declaration, seen);
      return first && [...first, ...later];
    }
  };

  const listFirstTexts = (declaration: ts.Declaration, seen: Set<ts.Node>) => {
    if (ts.isParameter(declaration)) return listParameterKeys(declaration, seen);
    const isFirst =
      ts.isBindingElement(declaration) &&
      ts.isArrayBindingPattern(declaration.parent) &&
      declaration.parent.elements[0] === declaration;
    const variable = isFirst ? declaration.parent.parent : declaration;
    if (!ts.isVariableDeclaration(variable)) return undefined;
    const loop = variable.parent.parent;
    if (ts.isForOfStatement(loop)) return listElements(loop.expression, { seen, isPair: isFirst });
    if (isFirst) return undefined;
    if (ts.isForInStatement(loop)) return listInheritedKeys(getContents(loop.expression));
    return variable.initializer === undefined ? [] : listKeys(variable.initializer, seen);
  };

  const isAskingFor = (node: ts.Expression, target: Target) => {
    const access = skipCasts(node);
    const isAsking =
      isMemberAccess(access) &&
      target.key !== undefined &&
      isSame(access.expression, target.holder) &&
      isSame(getAccessKey(access), target.key);
    if (isAsking) target.checked.push(skipCasts(access.expression));
    return isAsking;
  };

  const isAskingOwn = (node: ts.Expression, target: Target) => {
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return false;
    const key = node.arguments.at(-1);
    if (key === undefined || target.key === undefined || !isSame(key, target.key)) return false;
    const name = node.expression.name.text;
    const holder =
      name === "hasOwnProperty" && node.arguments.length === 1
        ? node.expression.expression
        : (name === "hasOwn" || name === "call") && node.arguments.length === 2
          ? node.arguments[0]
          : undefined;
    const isAsking = holder !== undefined && isSame(holder, target.holder);
    if (isAsking) target.checked.push(skipCasts(holder));
    return isAsking;
  };

  const isShowingAbsence = (node: ts.Expression, asked: Asked): boolean => {
    const isTrue = asked.isTrue;
    const target = asked.target;
    const check = skipCasts(node);
    if (ts.isPrefixUnaryExpression(check) && check.operator === ts.SyntaxKind.ExclamationToken) {
      return isShowingAbsence(check.operand, { isTrue: !isTrue, target });
    }
    if (!ts.isBinaryExpression(check)) {
      return !isTrue && (isAskingFor(check, target) || isAskingOwn(check, target));
    }
    const operator = check.operatorToken.kind;
    if (operator === ts.SyntaxKind.InKeyword) {
      const isAsking = target.key !== undefined && isSame(check.left, target.key);
      if (isTrue || !isAsking || !isSame(check.right, target.holder)) return false;
      target.checked.push(skipCasts(check.right));
      return true;
    }
    const joining = isTrue ? ts.SyntaxKind.AmpersandAmpersandToken : ts.SyntaxKind.BarBarToken;
    if (operator === joining) {
      return isShowingAbsence(check.left, asked) || isShowingAbsence(check.right, asked);
    }
    const isEqual = EQUALITIES.get(operator);
    if (isEqual === undefined) return false;
    const left = skipCasts(check.left);
    const right = skipCasts(check.right);
    if (ts.isTypeOfExpression(left)) {
      const isAbsent = getText(right) === "undefined";
      return (isEqual === isTrue) === isAbsent && isAskingFor(left.expression, target);
    }
    const isNothing =
      right.kind === ts.SyntaxKind.NullKeyword ||
      (ts.isIdentifier(right) && right.text === "undefined");
    return isNothing && isEqual === isTrue && isAskingFor(left, target);
  };

  const isKeepingValue = (node: ts.Expression, target: Target) => {
    const value = skipCasts(node);
    if (ts.isConditionalExpression(value)) {
      return (
        (isAskingFor(value.whenTrue, target) &&
          isShowingAbsence(value.condition, { isTrue: false, target })) ||
        (isAskingFor(value.whenFalse, target) &&
          isShowingAbsence(value.condition, { isTrue: true, target }))
      );
    }
    const isDefaulting =
      ts.isBinaryExpression(value) &&
      (value.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
        value.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken);
    return isDefaulting && isAskingFor(value.left, target);
  };

  const isAddingOnly = (write: ts.Node, target: Target) => {
    const assignment = getOutermostCast(write).parent;
    if (ts.isBinaryExpression(assignment)) {
      const operator = assignment.operatorToken.kind;
      if (DEFAULTING.has(operator)) return true;
      const isAssigning = operator === ts.SyntaxKind.EqualsToken;
      if (isAssigning && isKeepingValue(assignment.right, target)) return true;
    }
    for (let node = write; !ts.isFunctionLike(node) && !ts.isSourceFile(node); node = node.parent) {
      const outer = node.parent;
      if (ts.isIfStatement(outer) && outer.expression !== node) {
        if (isShowingAbsence(outer.expression, { isTrue: outer.thenStatement === node, target }))
          return true;
      } else if (ts.isConditionalExpression(outer) && outer.condition !== node) {
        if (isShowingAbsence(outer.condition, { isTrue: outer.whenTrue === node, target }))
          return true;
      } else if (ts.isBinaryExpression(outer) && outer.right === node) {
        const isAnd = outer.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken;
        const isOr = outer.operatorToken.kind === ts.SyntaxKind.BarBarToken;
        if ((isAnd || isOr) && isShowingAbsence(outer.left, { isTrue: isAnd, target })) return true;
      } else if (ts.isBlock(outer) || ts.isSourceFile(outer)) {
        for (const statement of outer.statements) {
          if (statement === node) break;
          const isGuard = ts.isIfStatement(statement) && isLeaving(statement.thenStatement);
          if (isGuard && isShowingAbsence(statement.expression, { isTrue: false, target }))
            return true;
        }
      }
    }
    return false;
  };

  const findTarget = (node: ts.Node): (Target & { isLinking: boolean }) | undefined => {
    if (isMemberAccess(node)) {
      const value = getOutermostCast(node);
      return isInTarget(value) || ts.isDeleteExpression(value.parent)
        ? {
            holder: node.expression,
            key: getAccessKey(node),
            source: undefined,
            checked: [],
            isLinking: false,
          }
        : undefined;
    }
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) {
      return undefined;
    }
    const method = node.expression.expression;
    const isReflecting =
      ts.isIdentifier(method) &&
      (method.text === "Object" || method.text === "Reflect") &&
      !isOfProgram(method, checker) &&
      !node.arguments.some(ts.isSpreadElement);
    if (!isReflecting) return undefined;
    const name = node.expression.name.text;
    const isLinking = name === "setPrototypeOf" && node.arguments.length === 2;
    const isNaming =
      (name === "defineProperty" && node.arguments.length === 3) ||
      (name === "set" && method.text === "Reflect" && node.arguments.length === 3);
    const isCopying =
      (name === "defineProperties" || (name === "assign" && method.text === "Object")) &&
      node.arguments.length === 2;
    return isLinking || isNaming || isCopying
      ? {
          holder: node.arguments[0],
          key: isNaming ? node.arguments[1] : undefined,
          source: isNaming ? undefined : node.arguments[1],
          checked: [],
          isLinking,
        }
      : undefined;
  };

  const resolve = (node: ts.Node) => {
    const target = findTarget(node);
    if (target === undefined) return;
    const used: ts.Node[] = [];
    const host = findHost(target.holder, used, new Set());
    const isAdding =
      target.isLinking ||
      (isFixed(target.holder) && isFixed(target.key ?? "") && isAddingOnly(node, target));
    const isLiteral = target.key !== undefined && getText(target.key) !== undefined;
    const isPlain = host !== undefined && Object.getPrototypeOf(host) === Object.prototype;
    const keys = target.isLinking && !isPlain ? [ANY_KEY, ANY_SYMBOL] : listTargetKeys(target);
    const isOfKnown =
      (host !== undefined && host !== globalThis) ||
      (!target.isLinking && (isAdding || !keys.includes(ANY_KEY)));
    if (!isOfKnown || (host === undefined && isLiteral && !isAdding)) return;
    if (keys.some((key) => typeof key === "string" && LINKS.has(key))) return;
    writes.set(node, { host, keys, isAdding });
    const isGivingBack =
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.expression.getText() === "Object" &&
      !isResultDropped(node, new Set());
    if (isGivingBack) return;
    const holder = skipCasts(target.holder);
    holders.add(holder);
    for (const checked of target.checked) holders.add(checked);
    for (const name of host === undefined ? [] : [...used, ...target.checked]) names.add(name);
  };

  const listTargetKeys = (target: Target): readonly Key[] => {
    if (target.source !== undefined) {
      return listObjectKeys(getContents(target.source)) ?? [ANY_KEY, ANY_SYMBOL];
    }
    if (target.key === undefined) return [ANY_KEY, ANY_SYMBOL];
    if (typeof target.key === "string") return [target.key];
    const keys = listKeys(target.key, new Set());
    if (keys !== undefined) return keys;
    const isString = checker.getTypeAtLocation(target.key).flags & ts.TypeFlags.StringLike;
    return isString ? [ANY_KEY] : [ANY_KEY, ANY_SYMBOL];
  };

  const addHanded = (parameter: ts.ParameterDeclaration) => {
    const owner = parameter.parent;
    const holder = getOutermostCast(owner).parent;
    const declaration = ts.isVariableDeclaration(holder) ? holder : owner;
    const isOnlyWritten = listUses(parameter).every(
      (use) => use === parameter.name || holders.has(use),
    );
    if (!isOnlyWritten) return;
    const index = owner.parameters.indexOf(parameter);
    for (const use of listUses(declaration)) {
      const call = use.parent;
      const given = ts.isCallExpression(call) && call.expression === use && call.arguments[index];
      if (given) handed.add(skipCasts(given));
    }
  };

  const visit = (node: ts.Node) => {
    resolve(node);
    ts.forEachChild(node, visit);
  };
  for (const file of files) visit(file);
  const parameters = new Set<ts.ParameterDeclaration>();
  for (const holder of holders) {
    const declaration = ts.isIdentifier(holder) ? getDeclaration(holder) : undefined;
    if (declaration !== undefined && ts.isParameter(declaration)) parameters.add(declaration);
  }
  for (const parameter of parameters) addHanded(parameter);
  return { writes, names, handed };
};
