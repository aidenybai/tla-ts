import ts from "@typescript/typescript6";
import { hasModifier } from "../context";
import { printCode } from "./code-tree";
import { getNumber } from "./code-store";
import { getPresent } from "../../get-present";
import { TlaInvariantError } from "../../errors";
import type { Imports } from "./imports";
import { getUnitsOf } from "./units";

const {
  isArrayLiteralExpression,
  isArrowFunction,
  isAsExpression,
  isBinaryExpression,
  isBindingElement,
  isBlock,
  isBreakStatement,
  isCallExpression,
  isConditionalExpression,
  isContinueStatement,
  isDeleteExpression,
  isDoStatement,
  isElementAccessExpression,
  isEmptyStatement,
  isExpressionStatement,
  isForOfStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isFunctionLike,
  isIdentifier,
  isIfStatement,
  isMethodDeclaration,
  isNewExpression,
  isNoSubstitutionTemplateLiteral,
  isNonNullExpression,
  isNumericLiteral,
  isObjectBindingPattern,
  isObjectLiteralExpression,
  isOmittedExpression,
  isParameter,
  isParenthesizedExpression,
  isPostfixUnaryExpression,
  isPrefixUnaryExpression,
  isPropertyAccessExpression,
  isPropertyAssignment,
  isReturnStatement,
  isSatisfiesExpression,
  isShorthandPropertyAssignment,
  isSpreadAssignment,
  isSpreadElement,
  isStringLiteral,
  isTypeAssertionExpression,
  isTypeOfExpression,
  isVariableDeclaration,
  isVariableDeclarationList,
  isVariableStatement,
  isWhileStatement,
} = ts;

const SK = ts.SyntaxKind;
const NF = ts.NodeFlags;
const forEachChild = ts.forEachChild;

const getIdentifierText = (node: ts.Node) => {
  if (!isIdentifier(node)) throw new TlaInvariantError("A name must be an identifier");
  return node.text;
};

const METHODS = new Set(["push", "pop", "shift", "includes", "has", "add", "delete", "get", "set"]);
const MUTATORS = new Set(["push", "pop", "shift", "add", "delete", "set"]);

const isMirrored = (left: ts.Node, right: ts.Node, param: string, otherParam: string): boolean => {
  if (isIdentifier(left)) {
    return (
      isIdentifier(right) &&
      left.text !== otherParam &&
      right.text === (left.text === param ? otherParam : left.text)
    );
  }
  const children = left.getChildren();
  const others = right.getChildren();
  return left.kind === right.kind && children.length === others.length && children.length > 0
    ? children.every((child, index) => isMirrored(child, others[index], param, otherParam))
    : left.getText() === right.getText();
};

const getOrTerms = (node: ts.Expression): ts.Expression[] =>
  isParenthesizedExpression(node)
    ? getOrTerms(node.expression)
    : isBinaryExpression(node) && node.operatorToken.kind === SK.BarBarToken
      ? [...getOrTerms(node.left), ...getOrTerms(node.right)]
      : [node];

const NEW_ARRAY_METHODS = new Set(["filter", "map", "slice", "sort"]);

const isNewArray = (node: ts.Expression): boolean =>
  isParenthesizedExpression(node)
    ? isNewArray(node.expression)
    : isArrayLiteralExpression(node) ||
      (isCallExpression(node) &&
        isPropertyAccessExpression(node.expression) &&
        NEW_ARRAY_METHODS.has(node.expression.name.text));

const READING_METHODS = new Set([
  "every",
  "some",
  "map",
  "filter",
  "find",
  "slice",
  "includes",
  "has",
  "get",
  "with",
  "values",
  "keys",
]);

const READING_OPERATORS = new Set([
  SK.EqualsEqualsEqualsToken,
  SK.ExclamationEqualsEqualsToken,
  SK.EqualsEqualsToken,
  SK.ExclamationEqualsToken,
  SK.LessThanToken,
  SK.LessThanEqualsToken,
  SK.GreaterThanToken,
  SK.GreaterThanEqualsToken,
  SK.PlusToken,
  SK.MinusToken,
  SK.AsteriskToken,
  SK.SlashToken,
  SK.PercentToken,
  SK.AsteriskAsteriskToken,
]);

const CALLBACK_METHODS = new Map([
  ["every", "LEvery"],
  ["some", "LSome"],
  ["map", "LMap"],
  ["filter", "LFilter"],
  ["find", "LFind"],
]);

const SET_METHODS = new Set([
  "union",
  "intersection",
  "difference",
  "symmetricDifference",
  "isSubsetOf",
  "isSupersetOf",
  "isDisjointFrom",
]);
const SET_MAKERS = new Set(["union", "intersection", "difference", "symmetricDifference"]);

const MATH_FUNCTIONS = new Set(
  "abs acos acosh asin asinh atan atanh cbrt ceil clz32 cos cosh exp expm1 f16round floor fround log log2 log10 log1p round sign sin sinh sqrt tan tanh trunc".split(
    " ",
  ),
);

const ARITHMETIC = new Map([
  [SK.PlusToken, "+"],
  [SK.MinusToken, "-"],
  [SK.AsteriskToken, "*"],
  [SK.SlashToken, "/"],
  [SK.PercentToken, "%"],
  [SK.AsteriskAsteriskToken, "**"],
]);

const COMPOUND = new Map([
  [SK.PlusEqualsToken, "+"],
  [SK.MinusEqualsToken, "-"],
  [SK.AsteriskEqualsToken, "*"],
  [SK.SlashEqualsToken, "/"],
  [SK.PercentEqualsToken, "%"],
]);

const RELATIONS = new Map([
  [SK.LessThanToken, "<"],
  [SK.GreaterThanToken, ">"],
  [SK.LessThanEqualsToken, "<="],
  [SK.GreaterThanEqualsToken, ">="],
]);

const PLAIN_OPERATORS = new Map<ts.SyntaxKind, { name: string; kind: PlainKind }>([
  [SK.PlusToken, { name: "PlainAdd", kind: "int" }],
  [SK.MinusToken, { name: "PlainSub", kind: "int" }],
  [SK.AsteriskToken, { name: "PlainMul", kind: "int" }],
  [SK.PercentToken, { name: "PlainMod", kind: "int" }],
  [SK.AsteriskAsteriskToken, { name: "PlainPow", kind: "int" }],
  [SK.LessThanToken, { name: "PlainLt", kind: "bool" }],
  [SK.LessThanEqualsToken, { name: "PlainLe", kind: "bool" }],
  [SK.GreaterThanToken, { name: "PlainGt", kind: "bool" }],
  [SK.GreaterThanEqualsToken, { name: "PlainGe", kind: "bool" }],
]);

const PLAIN_LIMIT = 2 ** 30;

type PlainKind = "int" | "bool";

interface PlainValue {
  text: string;
  kind: PlainKind;
}

interface PlainFunction {
  functionNode: FunctionNode;
  operator: string;
  arity: number;
  kind: PlainKind;
  isRecursive: boolean;
}

export const isIndexKey = (text: string) =>
  /^(?:0|[1-9][0-9]*)$/.test(text) && Number(text) < 2 ** 32 - 1;

interface Scope {
  m: string;
  w: string;
  locals: ReadonlyMap<string, string>;
  body: ts.Node;
  fresh: ReadonlySet<string>;
  fields?: ReadonlyMap<string, ReadonlyMap<string, string>>;
  isBorrowing: boolean;
  returned: string | undefined;
  lets: ReadonlySet<string>;
  carried: readonly string[];
}

interface Source {
  key: string;
  taken: readonly string[];
}

const ROOT_SCOPE = {
  m: "m",
  w: "w",
  fresh: new Set<string>(),
  isBorrowing: false,
  returned: undefined,
  lets: new Set<string>(),
  carried: [],
};

const createSource = (key = ""): Source => ({ key, taken: [] });

interface Value {
  text: string;
  isFresh: boolean;
}

interface Bound {
  locals: ReadonlyMap<string, string>;
  lines: readonly string[];
  names: readonly string[];
}

type Rest = (scope: Scope) => string | undefined;

type FunctionNode = ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression;

interface Twin {
  operator: string;
  fields: (string[] | undefined)[];
  isFresh: boolean;
}

interface Compiled {
  operator: string;
  isPure: boolean;
  isFresh: boolean;
}

interface Compiling {
  functionNode: FunctionNode;
  operator: string;
  isRecursive: boolean;
}

interface NativeFunctions {
  definitions: string[];
  getOperator: (name: string) => string | undefined;
  getExpressionOperator: (node: ts.Expression, parameters: string[]) => string | undefined;
}

interface Purity {
  isPure: boolean;
  isFresh: boolean;
}

interface PropertyPath {
  root: string;
  keys: string[];
}

interface PathRoot {
  root: string;
  depth: number;
}

export const getNativeFunctions = (
  file: ts.SourceFile,
  lowered: readonly string[],
  imports: Imports,
): NativeFunctions => {
  const mutable = new Set<string>();
  for (const statement of file.statements) {
    if (isVariableStatement(statement) && (statement.declarationList.flags & NF.Let) !== 0) {
      for (const declaration of statement.declarationList.declarations) {
        if (isIdentifier(declaration.name)) mutable.add(declaration.name.text);
      }
    }
  }
  const bindings = new Set(lowered);
  const definitions: string[] = [];
  const compiled = new Map<FunctionNode, Compiled | undefined>();
  const compiling: Compiling[] = [];
  let count = 0;
  const fresh = (prefix: string) => {
    count += 1;
    return `${prefix === "Native" ? prefix : `nv${prefix}`}${count}`;
  };
  const getFunction = (node: ts.Identifier) => imports.getFunction(node.getSourceFile(), node.text);
  const isBinding = (name: string, scope: Scope) =>
    !scope.locals.has(name) &&
    scope.fields?.has(name) !== true &&
    bindings.has(name) &&
    scope.body.getSourceFile() === file;
  const isReadOnlyParameter = (
    functionNode: FunctionNode,
    index: number,
    visiting = new Set<FunctionNode>(),
  ): boolean => {
    const param = functionNode.parameters[index];
    if (param === undefined || !isIdentifier(param.name) || param.dotDotDotToken !== undefined) {
      return false;
    }
    if (param.initializer !== undefined || functionNode.body === undefined) return false;
    if (visiting.has(functionNode)) return true;
    const inner = new Set([...visiting, functionNode]);
    const name = param.name.text;
    let isReadOnly = true;
    const visit = (node: ts.Node, isNested: boolean) => {
      if (!isReadOnly) return;
      if (isIdentifier(node) && node.text === "arguments") isReadOnly = false;
      const declared =
        isVariableDeclaration(node) ||
        isParameter(node) ||
        isFunctionDeclaration(node) ||
        isBindingElement(node)
          ? node.name
          : undefined;
      const isRedeclared =
        declared !== undefined &&
        node !== param &&
        (!isIdentifier(declared) || declared.text === name);
      if (isRedeclared) isReadOnly = false;
      if (isIdentifier(node) && node.text === name && node !== param.name && !isNameOnly(node)) {
        if (isNested || !isReadUse(node, inner)) isReadOnly = false;
      }
      forEachChild(node, (child) =>
        visit(
          child,
          isNested ||
            isArrowFunction(child) ||
            isFunctionExpression(child) ||
            isFunctionDeclaration(child),
        ),
      );
    };
    visit(functionNode.body, false);
    return isReadOnly;
  };
  const isNameOnly = (node: ts.Identifier) => {
    const parent = node.parent;
    return (
      (isPropertyAccessExpression(parent) && parent.name === node) ||
      (isPropertyAssignment(parent) && parent.name === node) ||
      (isMethodDeclaration(parent) && parent.name === node)
    );
  };
  const getFieldReads = (functionNode: FunctionNode, index: number): string[] | undefined => {
    const param = functionNode.parameters[index];
    if (param === undefined || !isIdentifier(param.name)) return undefined;
    const name = param.name.text;
    const fields: string[] = [];
    const visit = (node: ts.Node) => {
      if (
        isPropertyAccessExpression(node) &&
        isIdentifier(node.expression) &&
        node.expression.text === name &&
        isIdentifier(node.name) &&
        !fields.includes(node.name.text)
      ) {
        fields.push(node.name.text);
      }
      forEachChild(node, visit);
    };
    if (functionNode.body !== undefined) visit(functionNode.body);
    return fields.length > 0 ? fields : undefined;
  };
  const isReadUse = (node: ts.Expression, visiting: Set<FunctionNode>): boolean => {
    const parent = node.parent;
    if (
      isParenthesizedExpression(parent) ||
      isAsExpression(parent) ||
      isNonNullExpression(parent) ||
      isSatisfiesExpression(parent)
    ) {
      return isReadUse(parent, visiting);
    }
    if (isPropertyAccessExpression(parent) && parent.expression === node) {
      const call = parent.parent;
      return isCallExpression(call) && call.expression === parent
        ? READING_METHODS.has(parent.name.text) && isReadUse(call, visiting)
        : isReadUse(parent, visiting);
    }
    if (isElementAccessExpression(parent)) {
      return parent.argumentExpression === node || isReadUse(parent, visiting);
    }
    if (isCallExpression(parent) && parent.expression !== node) {
      const callee = isIdentifier(parent.expression) ? getFunction(parent.expression) : undefined;
      return (
        callee !== undefined &&
        isReadOnlyParameter(callee, parent.arguments.indexOf(node), visiting)
      );
    }
    if (isBinaryExpression(parent)) {
      const kind = parent.operatorToken.kind;
      if (
        kind === SK.AmpersandAmpersandToken ||
        kind === SK.BarBarToken ||
        kind === SK.QuestionQuestionToken
      ) {
        return isReadUse(parent, visiting);
      }
      return READING_OPERATORS.has(kind);
    }
    if (isPrefixUnaryExpression(parent)) {
      return parent.operator !== SK.PlusPlusToken && parent.operator !== SK.MinusMinusToken;
    }
    if (isConditionalExpression(parent)) {
      return parent.condition === node || isReadUse(parent, visiting);
    }
    return (
      isTypeOfExpression(parent) ||
      (isForOfStatement(parent) && parent.expression === node) ||
      ((isIfStatement(parent) || isWhileStatement(parent) || isDoStatement(parent)) &&
        parent.expression === node)
    );
  };
  const constants = new Map<string, string>();
  const getConstant = (text: string) => {
    const known = constants.get(text);
    if (known !== undefined) return known;
    const name = fresh("Constant");
    constants.set(text, name);
    definitions.push(`${name} == ${text}`);
    return name;
  };

  const getCallee = (node: ts.Expression, scope: Scope) =>
    isIdentifier(node) &&
    !scope.locals.has(node.text) &&
    scope.fields?.has(node.text) !== true &&
    !isBinding(node.text, scope)
      ? compileFunction(getFunction(node))
      : undefined;

  const own = (value: Value, scope: Scope) =>
    value.isFresh || scope.isBorrowing ? value.text : `LOwn(${value.text})`;

  const compileArguments = (
    args: readonly ts.Expression[],
    scope: Scope,
    isOwned: boolean,
    source?: Source,
  ): string[] | undefined => {
    const texts: string[] = [];
    for (const argument of args) {
      const value = compileExpression(argument, scope, source);
      if (value === undefined) return undefined;
      texts.push(isOwned ? own(value, scope) : value.text);
    }
    return texts;
  };

  const getSourceKey = (node: ts.Expression, scope: Scope): string | undefined => {
    if (isParenthesizedExpression(node) || isNonNullExpression(node) || isAsExpression(node)) {
      return getSourceKey(node.expression, scope);
    }
    if (isIdentifier(node)) {
      return (
        scope.locals.get(node.text) ??
        (isBinding(node.text, scope) ? `${scope.m}.${node.text}` : undefined)
      );
    }
    const isProperty = isPropertyAccessExpression(node);
    if ((!isProperty && !isElementAccessExpression(node)) || node.questionDotToken !== undefined) {
      return undefined;
    }
    const base = getSourceKey(node.expression, scope);
    const key = isProperty
      ? `.${node.name.text}`
      : compileExpression(node.argumentExpression, scope)?.text;
    return base === undefined || key === undefined
      ? undefined
      : isProperty
        ? `${base} ${key}`
        : `${base} [${key}]`;
  };

  const isPartOf = (key: string, whole: string) =>
    key.startsWith(whole) && /^(?: \.\S+)*$/.test(key.slice(whole.length));

  const takeSource = (node: ts.Expression, scope: Scope, source: Source) => {
    const key = getSourceKey(node, scope);
    const isGiven =
      isIdentifier(node) &&
      key !== undefined &&
      scope.fresh.has(key) &&
      !isReadAfter(scope.body, node.getEnd(), node.text);
    if (
      key === undefined ||
      (!isGiven && !isPartOf(key, source.key)) ||
      source.taken.some((taken) => isPartOf(key, taken) || isPartOf(taken, key))
    ) {
      return false;
    }
    source.taken = [...source.taken, key];
    return true;
  };

  const compileEither = (
    first: ts.Expression,
    second: ts.Expression,
    scope: Scope,
    source: Source | undefined,
  ) => {
    const before = source?.taken ?? [];
    const left = compileExpression(first, scope, source);
    const leftTaken = source?.taken ?? [];
    if (source !== undefined) source.taken = before;
    const right = compileExpression(second, scope, source);
    if (left === undefined || right === undefined) return undefined;
    const taken = [...leftTaken, ...(source?.taken ?? [])];
    if (source !== undefined) source.taken = taken;
    return taken.length > 2 * before.length
      ? { left: own(left, scope), right: own(right, scope), isFresh: !scope.isBorrowing }
      : { left: left.text, right: right.text, isFresh: left.isFresh && right.isFresh };
  };

  const bindName = (name: ts.BindingName, text: string): Bound | undefined => {
    if (isIdentifier(name)) return { locals: new Map([[name.text, text]]), lines: [], names: [] };
    if (!isObjectBindingPattern(name)) return undefined;
    const locals = new Map<string, string>();
    const lines: string[] = [];
    const names: string[] = [];
    for (const element of name.elements) {
      const key = element.propertyName ?? element.name;
      if (
        element.dotDotDotToken !== undefined ||
        element.initializer !== undefined ||
        (!isIdentifier(key) && !isStringLiteral(key))
      ) {
        return undefined;
      }
      const part = fresh("l");
      const bound = bindName(element.name, part);
      if (bound === undefined) return undefined;
      lines.push(`${part} == LGet(${text}, ${getUnitsOf(key.text)})`, ...bound.lines);
      names.push(part, ...bound.names);
      for (const [local, innerText] of bound.locals) locals.set(local, innerText);
    }
    return { locals, lines, names };
  };

  const letBound = (lines: readonly string[], names: readonly string[], body: string) =>
    lines.length === 0
      ? body
      : `LET ${lines.join("\n      ")}\n  IN IF ${names.map((name) => `${name}.type = "bail"`).join(" \\/ ")} THEN LBail ELSE\n  ${body}`;

  const compileCallback = (
    node: ts.Expression | undefined,
    scope: Scope,
    isOwned: boolean,
    isElementFresh: boolean,
  ): string | undefined => {
    const params = [fresh("p"), fresh("p")];
    if (node !== undefined && isIdentifier(node)) {
      const callee = getCallee(node, scope);
      const functionNode = getFunction(node);
      if (
        callee === undefined ||
        functionNode === undefined ||
        !callee.isPure ||
        functionNode.parameters.length > 2
      ) {
        return undefined;
      }
      const call = {
        text: `LValue(${callee.operator}(${[scope.m, scope.w, ...params.slice(0, functionNode.parameters.length)].join(", ")}))`,
        isFresh: callee.isFresh,
      };
      return `LAMBDA ${params.join(", ")} : ${isOwned ? own(call, scope) : call.text}`;
    }
    if (
      node === undefined ||
      !isArrowFunction(node) ||
      node.parameters.length > 2 ||
      node.parameters.some(
        (parameter) =>
          parameter.initializer !== undefined || parameter.dotDotDotToken !== undefined,
      ) ||
      (ts.getModifiers(node) ?? []).length > 0
    ) {
      return undefined;
    }
    const locals = new Map(scope.locals);
    const lines: string[] = [];
    const names: string[] = [];
    for (const [index, parameter] of node.parameters.entries()) {
      const bound = bindName(parameter.name, params[index]);
      if (bound === undefined) return undefined;
      for (const [local, text] of bound.locals) locals.set(local, text);
      lines.push(...bound.lines);
      names.push(...bound.names);
    }
    const returned = isOwned && isElementFresh ? params[0] : undefined;
    const inner: Scope = {
      ...scope,
      locals,
      returned,
      fresh: new Set(),
      lets: new Set(),
      carried: [],
    };
    const state = { isPure: true, isFresh: true };
    const body = isBlock(node.body)
      ? (() => {
          const text = compileStatements(
            node.body.statements,
            inner,
            (end) => result(end, "Undefined"),
            state,
          );
          return text === undefined
            ? undefined
            : { text: `LValue(${text})`, isFresh: state.isFresh };
        })()
      : compileExpression(node.body, inner, isOwned ? createSource(returned) : undefined);
    return body === undefined || !state.isPure
      ? undefined
      : `LAMBDA ${params.join(", ")} : ${letBound(lines, names, isOwned ? own(body, scope) : body.text)}`;
  };

  const isRealmGlobal = (name: string, scope: Scope) =>
    !scope.locals.has(name) && !imports.hasTopLevelName(scope.body.getSourceFile(), name);

  const getSortOrder = (comparator: ts.Expression | undefined, scope: Scope) => {
    const param = fresh("p");
    if (comparator === undefined) return `<<"string">>, LAMBDA ${param} : <<${param}>>`;
    if (!isArrowFunction(comparator) || comparator.parameters.length !== 2) return undefined;
    const names = comparator.parameters.map((parameter) =>
      isIdentifier(parameter.name) &&
      parameter.initializer === undefined &&
      parameter.dotDotDotToken === undefined
        ? parameter.name.text
        : undefined,
    );
    const first = names[0];
    const second = names[1];
    if (first === undefined || second === undefined || first === second) return undefined;
    if (isBlock(comparator.body)) return undefined;
    const locals = new Map(scope.locals).set(first, param);
    locals.delete(second);
    const orders: string[] = [];
    const keys: string[] = [];
    for (const term of getOrTerms(comparator.body)) {
      if (!isBinaryExpression(term) || term.operatorToken.kind !== SK.MinusToken) return undefined;
      const isAscending = isMirrored(term.left, term.right, first, second);
      if (!isAscending && !isMirrored(term.right, term.left, first, second)) return undefined;
      const key = compileExpression(isAscending ? term.left : term.right, { ...scope, locals });
      if (key === undefined) return undefined;
      orders.push(isAscending ? '"ascending"' : '"descending"');
      keys.push(key.text);
    }
    return `<<${orders.join(", ")}>>, LAMBDA ${param} : <<${keys.join(", ")}>>`;
  };

  const compileIterator = (node: ts.Expression, scope: Scope): Value | undefined => {
    if (
      !isCallExpression(node) ||
      node.questionDotToken !== undefined ||
      !isPropertyAccessExpression(node.expression) ||
      node.expression.questionDotToken !== undefined ||
      !isIdentifier(node.expression.name)
    ) {
      return undefined;
    }
    const method = node.expression.name.text;
    if ((method === "values" || method === "keys") && node.arguments.length === 0) {
      const receiver = compileExpression(node.expression.expression, scope);
      return receiver === undefined
        ? undefined
        : {
            text: `${method === "values" ? "LValues" : "LKeys"}(${receiver.text})`,
            isFresh: false,
          };
    }
    if ((method !== "filter" && method !== "map") || node.arguments.length !== 1) return undefined;
    const iterator = compileIterator(node.expression.expression, scope);
    const callback = compileCallback(node.arguments[0], scope, method === "map", false);
    return iterator === undefined || callback === undefined
      ? undefined
      : {
          text: `${method === "map" ? "LMap" : "LFilter"}(${iterator.text}, ${callback})`,
          isFresh: false,
        };
  };

  const compileTwinCall = (
    node: ts.CallExpression,
    functionNode: FunctionNode,
    callee: Compiled,
    padded: string[],
    scope: Scope,
  ): Value | undefined => {
    const twin = getTwin(functionNode);
    if (twin === undefined) return undefined;
    const lets: string[] = [];
    const bails: string[] = [];
    const calleeArgs = [...padded];
    const twinArgs: string[] = [];
    for (let index = 0; index < functionNode.parameters.length; index++) {
      const read = twin.fields[index];
      const argument = node.arguments[index];
      if (read === undefined) {
        twinArgs.push(padded[index]);
        continue;
      }
      if (argument === undefined || !isObjectLiteralExpression(argument)) return undefined;
      const locals = new Map<string, string>();
      let literal = "LEmptyObject";
      for (const property of argument.properties) {
        const isPlain =
          isPropertyAssignment(property) ||
          (isShorthandPropertyAssignment(property) &&
            property.objectAssignmentInitializer === undefined);
        const key =
          isPlain && (isIdentifier(property.name) || isStringLiteral(property.name))
            ? property.name.text
            : undefined;
        if (key === undefined || key === "__proto__" || isIndexKey(key)) return undefined;
        const value = isPropertyAssignment(property)
          ? compileExpression(property.initializer, scope)
          : isShorthandPropertyAssignment(property)
            ? compileExpression(property.name, scope)
            : undefined;
        if (value === undefined) return undefined;
        const local = fresh("f");
        lets.push(`LET ${local} == ${value.text} IN`);
        bails.push(`${local}.type = "bail"`);
        literal = `LPut(${literal}, ${getUnitsOf(key)}, ${local})`;
        locals.set(key, local);
      }
      const fields = read.map((field) => locals.get(field));
      if (fields.some((field) => field === undefined)) return undefined;
      calleeArgs[index] = literal;
      twinArgs.push(...fields.map((field) => field ?? ""));
    }
    return {
      text: `(${lets.join(" ")} IF ${bails.join(" \\/ ")} THEN LValue(${callee.operator}(${[scope.m, scope.w, ...calleeArgs].join(", ")})) ELSE LValue(${twin.operator}(${[scope.m, scope.w, ...twinArgs].join(", ")})))`,
      isFresh: callee.isFresh && twin.isFresh,
    };
  };

  const compileCall = (
    node: ts.CallExpression,
    scope: Scope,
    source: Source | undefined,
  ): Value | undefined => {
    const callee = getCallee(node.expression, scope);
    if (callee !== undefined && isIdentifier(node.expression)) {
      const functionNode = getFunction(node.expression);
      const values = node.arguments.map((argument, index) =>
        isObjectLiteralExpression(argument) &&
        functionNode !== undefined &&
        isReadOnlyParameter(functionNode, index)
          ? compileObjectLiteral(argument, { ...scope, isBorrowing: true })
          : compileExpression(argument, scope),
      );
      const args = values.some((value) => value === undefined)
        ? undefined
        : values.map((value) => value?.text ?? "");
      if (!callee.isPure || args === undefined || functionNode === undefined) return undefined;
      if (args.length > functionNode.parameters.length) return undefined;
      const padded = [
        ...args,
        ...functionNode.parameters.slice(args.length).map(() => "Undefined"),
      ];
      return (
        compileTwinCall(node, functionNode, callee, padded, scope) ?? {
          text: `LValue(${callee.operator}(${[scope.m, scope.w, ...padded].join(", ")}))`,
          isFresh: callee.isFresh,
        }
      );
    }
    const lengthOnly = node.arguments[0];
    if (
      isPropertyAccessExpression(node.expression) &&
      isIdentifier(node.expression.expression) &&
      node.expression.expression.text === "Array" &&
      !scope.locals.has("Array") &&
      isRealmGlobal("Array", scope) &&
      node.expression.name.text === "from" &&
      node.arguments.length === 2 &&
      lengthOnly !== undefined &&
      isObjectLiteralExpression(lengthOnly) &&
      lengthOnly.properties.length === 1 &&
      isPropertyAssignment(lengthOnly.properties[0]) &&
      isIdentifier(lengthOnly.properties[0].name) &&
      lengthOnly.properties[0].name.text === "length"
    ) {
      const length = compileExpression(lengthOnly.properties[0].initializer, scope);
      const callback = compileCallback(node.arguments[1], scope, true, false);
      return length === undefined || callback === undefined
        ? undefined
        : { text: `LFrom(${length.text}, ${callback})`, isFresh: !scope.isBorrowing };
    }
    if (
      isPropertyAccessExpression(node.expression) &&
      isIdentifier(node.expression.expression) &&
      node.expression.expression.text === "Math" &&
      isRealmGlobal("Math", scope) &&
      MATH_FUNCTIONS.has(node.expression.name.text) &&
      node.arguments.length >= 1
    ) {
      const args = compileArguments(node.arguments, scope, false);
      return args === undefined
        ? undefined
        : { text: `LMath("${node.expression.name.text}", ${args[0]})`, isFresh: false };
    }
    if (
      isPropertyAccessExpression(node.expression) &&
      isIdentifier(node.expression.expression) &&
      node.expression.expression.text === "Object" &&
      isRealmGlobal("Object", scope) &&
      node.expression.name.text === "values" &&
      node.arguments.length === 1
    ) {
      const object = compileExpression(node.arguments[0], scope);
      return object === undefined
        ? undefined
        : { text: `LObjectValues(${object.text})`, isFresh: false };
    }
    if (isPropertyAccessExpression(node.expression) && isIdentifier(node.expression.name)) {
      const method = node.expression.name.text;
      if (SET_METHODS.has(method) && node.arguments.length === 1) {
        const receiver = compileExpression(node.expression.expression, scope);
        const other = compileExpression(node.arguments[0], scope);
        return receiver === undefined || other === undefined
          ? undefined
          : {
              text: `LSetMethod(${receiver.text}, "${method}", ${other.text})`,
              isFresh: SET_MAKERS.has(method),
            };
      }
      const iterating = CALLBACK_METHODS.get(method);
      if (iterating !== undefined || method === "slice") {
        const iterator = compileIterator(node.expression.expression, scope);
        if (iterator !== undefined && (method === "filter" || method === "map")) return undefined;
        const receiver = iterator ?? compileExpression(node.expression.expression, scope, source);
        if (receiver === undefined || (iterator !== undefined && method === "slice")) {
          return undefined;
        }
        if (method === "slice") {
          const args = compileArguments(node.arguments, scope, false);
          return args === undefined || args.length > 2
            ? undefined
            : {
                text: `LSlice(${receiver.text}, ${args[0] ?? "Undefined"}, ${args[1] ?? "Undefined"})`,
                isFresh: receiver.isFresh,
              };
        }
        const callback =
          node.arguments.length === 1
            ? compileCallback(node.arguments[0], scope, method === "map", receiver.isFresh)
            : undefined;
        return callback === undefined || iterating === undefined
          ? undefined
          : {
              text: `${iterating}(${receiver.text}, ${callback})`,
              isFresh:
                method === "map" ? !scope.isBorrowing : method === "filter" && receiver.isFresh,
            };
      }
      if (method === "sort") {
        const list = node.expression.expression;
        const receiver = compileExpression(list, scope, isNewArray(list) ? source : undefined);
        const order = getSortOrder(node.arguments[0], scope);
        return receiver === undefined ||
          !(receiver.isFresh || isNewArray(list)) ||
          order === undefined ||
          node.arguments.length > 1
          ? undefined
          : { text: `LSort(${receiver.text}, ${order})`, isFresh: receiver.isFresh };
      }
      if (method === "with" && node.arguments.length === 2) {
        const receiver = compileExpression(node.expression.expression, scope, source);
        const index = compileExpression(node.arguments[0], scope);
        const value = compileExpression(node.arguments[1], scope);
        return receiver === undefined || index === undefined || value === undefined
          ? undefined
          : {
              text: `${receiver.isFresh || scope.isBorrowing ? "LReplace" : "LWith"}(${receiver.text}, ${index.text}, ${own(value, scope)})`,
              isFresh: !scope.isBorrowing,
            };
      }
      if (!METHODS.has(method) || MUTATORS.has(method)) return undefined;
      const receiver = compileExpression(node.expression.expression, scope);
      const args = compileArguments(node.arguments, scope, false);
      if (receiver === undefined || args === undefined) return undefined;
      return {
        text: `LMethod(${receiver.text}, "${method}", <<${args.join(", ")}>>).v`,
        isFresh: false,
      };
    }
    return undefined;
  };

  const compileObjectLiteral = (
    node: ts.ObjectLiteralExpression,
    scope: Scope,
    source?: Source,
  ): Value | undefined => {
    let text = "LEmptyObject";
    let spread: string | undefined;
    for (const property of node.properties) {
      if (isSpreadAssignment(property)) {
        const value = compileExpression(property.expression, scope, source);
        if (value === undefined) return undefined;
        text = `${value.isFresh || scope.isBorrowing ? "LMerge" : "LSpread"}(${text}, ${value.text})`;
        spread = value.isFresh ? getSourceKey(property.expression, scope) : undefined;
        continue;
      }
      const name = property.name;
      const key =
        name !== undefined && (isIdentifier(name) || isStringLiteral(name)) ? name.text : undefined;
      if (key === undefined || key === "__proto__" || isIndexKey(key)) return undefined;
      const replaced = spread === undefined ? source : createSource(`${spread} .${key}`);
      const value = isPropertyAssignment(property)
        ? compileExpression(property.initializer, scope, replaced)
        : isShorthandPropertyAssignment(property) &&
            property.objectAssignmentInitializer === undefined
          ? compileExpression(property.name, scope, replaced)
          : undefined;
      if (value === undefined) return undefined;
      text = `LPut(${text}, ${getUnitsOf(key)}, ${own(value, scope)})`;
    }
    return { text, isFresh: !scope.isBorrowing };
  };

  const compileExpression = (
    node: ts.Expression,
    scope: Scope,
    source?: Source,
  ): Value | undefined => {
    if (source !== undefined && takeSource(node, scope, source)) {
      const value = compileExpression(node, scope);
      return value === undefined ? undefined : { ...value, isFresh: true };
    }
    if (
      isParenthesizedExpression(node) ||
      isAsExpression(node) ||
      isNonNullExpression(node) ||
      isSatisfiesExpression(node) ||
      isTypeAssertionExpression(node)
    ) {
      return compileExpression(node.expression, scope, source);
    }
    if (isNumericLiteral(node)) {
      return {
        text: getConstant(`Num(${printCode(getNumber(Number(node.text)))})`),
        isFresh: false,
      };
    }
    if (isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node)) {
      return { text: getConstant(`Str(${getUnitsOf(node.text)})`), isFresh: false };
    }
    if (node.kind === SK.TrueKeyword) return { text: "True", isFresh: false };
    if (node.kind === SK.FalseKeyword) return { text: "False", isFresh: false };
    if (node.kind === SK.NullKeyword) return { text: "Null", isFresh: false };
    if (isIdentifier(node)) {
      const local = scope.locals.get(node.text);
      if (local !== undefined) return { text: local, isFresh: false };
      if (isBinding(node.text, scope)) return { text: `${scope.m}.${node.text}`, isFresh: false };
      if (node.text === "undefined" && isRealmGlobal(node.text, scope)) {
        return { text: "Undefined", isFresh: false };
      }
      const constant = getImportedConstant(node);
      return (
        constant &&
        compileExpression(constant, { ...ROOT_SCOPE, body: constant, locals: new Map() })
      );
    }
    if (isPropertyAccessExpression(node)) {
      const field =
        isIdentifier(node.expression) &&
        node.questionDotToken === undefined &&
        !scope.locals.has(node.expression.text)
          ? scope.fields?.get(node.expression.text)?.get(node.name.text)
          : undefined;
      if (field !== undefined) return { text: field, isFresh: false };
      const object = compileExpression(node.expression, scope);
      return node.questionDotToken !== undefined || !isIdentifier(node.name) || object === undefined
        ? undefined
        : { text: `LGet(${object.text}, ${getUnitsOf(node.name.text)})`, isFresh: false };
    }
    if (isElementAccessExpression(node)) {
      const object = compileExpression(node.expression, scope);
      const key = compileExpression(node.argumentExpression, scope);
      return node.questionDotToken !== undefined || object === undefined || key === undefined
        ? undefined
        : { text: `LIndex(${object.text}, ${key.text})`, isFresh: false };
    }
    if (isPrefixUnaryExpression(node)) {
      const operand = compileExpression(node.operand, scope);
      if (operand === undefined) return undefined;
      const operator = new Map([
        [SK.ExclamationToken, "LNot"],
        [SK.MinusToken, "LNegate"],
        [SK.PlusToken, "LPlus"],
      ]).get(node.operator);
      return operator === undefined
        ? undefined
        : { text: `${operator}(${operand.text})`, isFresh: false };
    }
    if (isConditionalExpression(node)) {
      const condition = compileExpression(node.condition, scope);
      const branches = compileEither(node.whenTrue, node.whenFalse, scope, source);
      if (condition === undefined || branches === undefined) return undefined;
      const name = fresh("c");
      return {
        text: `(LET ${name} == ${condition.text} IN IF ${name}.type = "bail" THEN LBail ELSE IF LTruthy(${name}) THEN ${branches.left} ELSE ${branches.right})`,
        isFresh: branches.isFresh,
      };
    }
    if (isBinaryExpression(node)) {
      const kind = node.operatorToken.kind;
      if (
        kind === SK.AmpersandAmpersandToken ||
        kind === SK.BarBarToken ||
        kind === SK.QuestionQuestionToken
      ) {
        const either = compileEither(node.left, node.right, scope, source);
        if (either === undefined) return undefined;
        const name = fresh("c");
        const isLeft =
          kind === SK.QuestionQuestionToken
            ? `${name}.type \\notin {"undefined", "null"}`
            : `${kind === SK.BarBarToken ? "" : "~"}LTruthy(${name})`;
        return {
          text: `(LET ${name} == ${either.left} IN IF ${name}.type = "bail" THEN LBail ELSE IF ${isLeft} THEN ${name} ELSE ${either.right})`,
          isFresh: either.isFresh,
        };
      }
      const left = compileExpression(node.left, scope);
      const right = compileExpression(node.right, scope);
      if (left === undefined || right === undefined) return undefined;
      const arithmetic = ARITHMETIC.get(kind);
      if (arithmetic !== undefined) {
        return { text: `LArith("${arithmetic}", ${left.text}, ${right.text})`, isFresh: false };
      }
      const relation = RELATIONS.get(kind);
      if (relation !== undefined) {
        return { text: `LRelation("${relation}", ${left.text}, ${right.text})`, isFresh: false };
      }
      const equality = new Map([
        [SK.EqualsEqualsEqualsToken, `LStrict(${left.text}, ${right.text})`],
        [SK.ExclamationEqualsEqualsToken, `LNot(LStrict(${left.text}, ${right.text}))`],
        [SK.EqualsEqualsToken, `LLoose(${left.text}, ${right.text})`],
        [SK.ExclamationEqualsToken, `LNot(LLoose(${left.text}, ${right.text}))`],
      ]).get(kind);
      return equality === undefined ? undefined : { text: equality, isFresh: false };
    }
    if (isTypeOfExpression(node)) {
      const operand = compileExpression(node.expression, scope);
      return operand === undefined
        ? undefined
        : { text: `LTypeOf(${operand.text})`, isFresh: false };
    }
    if (isObjectLiteralExpression(node)) return compileObjectLiteral(node, scope, source);
    if (isArrayLiteralExpression(node)) {
      if (node.elements.some(isOmittedExpression)) return undefined;
      const parts: string[] = [];
      for (const [index, element] of node.elements.entries()) {
        if (isSpreadElement(element)) {
          const spread = compileExpression(element.expression, scope, source);
          if (spread === undefined) return undefined;
          parts.push(
            `${spread.isFresh || scope.isBorrowing ? "LElems" : "LSpreadElems"}(${spread.text})`,
          );
        } else if (index === 0 || isSpreadElement(node.elements[index - 1])) {
          const end = node.elements.findIndex(
            (other, otherIndex) => otherIndex > index && isSpreadElement(other),
          );
          const owned = compileArguments(
            node.elements.slice(index, end === -1 ? undefined : end),
            scope,
            true,
            source,
          );
          if (owned === undefined) return undefined;
          parts.push(`<<${owned.join(", ")}>>`);
        }
      }
      return {
        text: `LArray(${parts.length === 0 ? "<<>>" : parts.join(" \\o ")})`,
        isFresh: !scope.isBorrowing,
      };
    }
    if (isCallExpression(node) && node.questionDotToken === undefined)
      return compileCall(node, scope, source);
    if (
      isNewExpression(node) &&
      isIdentifier(node.expression) &&
      node.expression.text === "Set" &&
      isRealmGlobal("Set", scope) &&
      (node.arguments ?? []).length <= 1
    ) {
      const iterable = node.arguments?.[0];
      const values =
        iterable === undefined
          ? { text: "Undefined", isFresh: false }
          : (compileIterator(iterable, scope) ?? compileExpression(iterable, scope));
      return values === undefined ? undefined : { text: `LNewSet(${values.text})`, isFresh: true };
    }
    return undefined;
  };

  const getPath = (node: ts.Expression, scope: Scope): PropertyPath | undefined => {
    if (isParenthesizedExpression(node) || isNonNullExpression(node) || isAsExpression(node)) {
      return getPath(node.expression, scope);
    }
    if (isIdentifier(node)) {
      return isBinding(node.text, scope) ? { root: node.text, keys: [] } : undefined;
    }
    if (
      isPropertyAccessExpression(node) &&
      node.questionDotToken === undefined &&
      isIdentifier(node.name)
    ) {
      const base = getPath(node.expression, scope);
      return base === undefined
        ? undefined
        : { root: base.root, keys: [...base.keys, `Str(${getUnitsOf(node.name.text)})`] };
    }
    if (isElementAccessExpression(node) && node.questionDotToken === undefined) {
      const base = getPath(node.expression, scope);
      const key = compileExpression(node.argumentExpression, scope);
      return base === undefined || key === undefined
        ? undefined
        : { root: base.root, keys: [...base.keys, key.text] };
    }
    return undefined;
  };

  const updatePath = (
    path: PropertyPath,
    scope: Scope,
    change: (value: string) => string,
    rest: (mName: string, result: string) => string | undefined,
  ): string | undefined => {
    const names = path.keys.map(() => fresh("k"));
    const containers = [`${scope.m}.${path.root}`, ...path.keys.map(() => fresh("o"))];
    const reads = path.keys.map(
      (key, index) =>
        `${names[index]} == ${key}\n  ${containers[index + 1]} == LIndex(${containers[index]}, ${names[index]})`,
    );
    const changed = fresh("r");
    const rebuilt = path.keys.reduceRight(
      (inner, _index, index) => `LAssign(${containers[index]}, ${names[index]}, ${inner})`,
      `${changed}.c`,
    );
    const updated = fresh("u");
    const mName = fresh("m");
    const next = rest(mName, `${changed}.v`);
    return next === undefined
      ? undefined
      : `LET ${[...reads, `${changed} == ${change(containers.at(-1) ?? "")}`, `${updated} == ${rebuilt}`].join("\n  ")}\n  IN IF ${updated}.type = "bail" THEN LBail ELSE\n  LET ${mName} == [${scope.m} EXCEPT !.${path.root} = ${updated}] IN\n  ${next}`;
  };

  const getPathRoot = (node: ts.Expression): PathRoot | undefined => {
    if (isParenthesizedExpression(node) || isNonNullExpression(node) || isAsExpression(node)) {
      return getPathRoot(node.expression);
    }
    if (isIdentifier(node)) return { root: node.text, depth: 0 };
    if (!isPropertyAccessExpression(node) && !isElementAccessExpression(node)) return undefined;
    const base = getPathRoot(node.expression);
    return base === undefined ? undefined : { root: base.root, depth: base.depth + 1 };
  };

  const getChange = (node: ts.Node): PathRoot | "any" | undefined => {
    if (
      isBinaryExpression(node) &&
      (node.operatorToken.kind === SK.EqualsToken || COMPOUND.has(node.operatorToken.kind))
    ) {
      if (isIdentifier(node.left)) return undefined;
      const target = getPathRoot(node.left);
      return target === undefined ? "any" : { root: target.root, depth: target.depth - 1 };
    }
    if (
      (isPrefixUnaryExpression(node) || isPostfixUnaryExpression(node)) &&
      (node.operator === SK.PlusPlusToken || node.operator === SK.MinusMinusToken)
    ) {
      if (isIdentifier(node.operand)) return undefined;
      const target = getPathRoot(node.operand);
      return target === undefined ? "any" : { root: target.root, depth: target.depth - 1 };
    }
    if (isDeleteExpression(node)) return "any";
    if (!isCallExpression(node)) return undefined;
    const functionNode = isIdentifier(node.expression) ? getFunction(node.expression) : undefined;
    if (functionNode !== undefined) {
      return compileFunction(functionNode)?.isPure === true ? undefined : "any";
    }
    if (
      isPropertyAccessExpression(node.expression) &&
      isIdentifier(node.expression.name) &&
      MUTATORS.has(node.expression.name.text)
    ) {
      return getPathRoot(node.expression.expression) ?? "any";
    }
    return undefined;
  };

  const isChangedAfter = (body: ts.Node, position: number, path?: PropertyPath) => {
    const isAssigned = (node: ts.Node): boolean =>
      (isBinaryExpression(node) &&
        node.operatorToken.kind === SK.EqualsToken &&
        node.getStart() >= position &&
        getPathRoot(node.left)?.root === path?.root) ||
      (forEachChild(node, isAssigned) ?? false);
    const isMoved = path !== undefined && isAssigned(body);
    const isChanged = (node: ts.Node): boolean => {
      if (node.getStart() >= position) {
        const change = getChange(node);
        if (
          change === "any" ||
          (change !== undefined &&
            (path === undefined ||
              !bindings.has(change.root) ||
              (change.root === path.root && (isMoved || change.depth >= path.keys.length))))
        ) {
          return true;
        }
      }
      return forEachChild(node, isChanged) ?? false;
    };
    return isChanged(body);
  };

  const isOnlyRead = (body: ts.Node, name: ts.Identifier) => {
    const isStored = (node: ts.Node): boolean =>
      isIdentifier(node) && node.text === name.text && node !== name && !isNameOnly(node)
        ? !isReadUse(node, new Set())
        : (forEachChild(node, isStored) ?? false);
    return !isStored(body);
  };

  const getAssigned = (body: ts.Node, names: ReadonlySet<string>) => {
    const assigned = new Set<string>();
    const visit = (node: ts.Node): void => {
      const target =
        isBinaryExpression(node) &&
        node.operatorToken.kind >= SK.FirstAssignment &&
        node.operatorToken.kind <= SK.LastAssignment
          ? node.left
          : isPrefixUnaryExpression(node) || isPostfixUnaryExpression(node)
            ? node.operand
            : undefined;
      if (target !== undefined && isIdentifier(target)) assigned.add(target.text);
      forEachChild(node, visit);
    };
    visit(body);
    return [...names].filter((name) => assigned.has(name));
  };

  const isReadAfter = (body: ts.Node, position: number, name: string) => {
    const isRead = (node: ts.Node): boolean =>
      (isIdentifier(node) && node.text === name && node.getStart() >= position) ||
      (forEachChild(node, isRead) ?? false);
    return isRead(body);
  };

  const isDeclaredOnce = (body: ts.Node, name: string) => {
    let innerCount = 0;
    const visit = (node: ts.Node): void => {
      if (
        (isVariableDeclaration(node) || isParameter(node) || isBindingElement(node)) &&
        isIdentifier(node.name) &&
        node.name.text === name
      ) {
        innerCount += 1;
      }
      forEachChild(node, visit);
    };
    visit(body);
    return innerCount === 1;
  };

  const isExiting = (statement: ts.Statement): boolean =>
    isReturnStatement(statement) ||
    isBreakStatement(statement) ||
    isContinueStatement(statement) ||
    (isBlock(statement) && statement.statements.some(isExiting)) ||
    (isIfStatement(statement) &&
      statement.elseStatement !== undefined &&
      isExiting(statement.thenStatement) &&
      isExiting(statement.elseStatement));

  const getOutcome = (type: string, scope: Scope, value: string) =>
    `[type |-> "${type}", m |-> ${scope.m}, w |-> ${scope.w}, v |-> ${value}]`;

  const result = (scope: Scope, value: string) => getOutcome("ok", scope, value);

  const carry = (scope: Scope, names: readonly string[]) =>
    names.length === 0
      ? "Undefined"
      : `<<${names.map((name) => getPresent(scope.locals.get(name))).join(", ")}>>`;

  const resume = (scope: Scope, outcome: string, names: readonly string[]): Scope => ({
    ...scope,
    m: `${outcome}.m`,
    w: `${outcome}.w`,
    locals: new Map([
      ...scope.locals,
      ...names.map((name, index): [string, string] => [name, `${outcome}.v[${index + 1}]`]),
    ]),
  });

  const leaveBlock = (outer: Scope, inner: Scope): Scope => ({
    ...outer,
    m: inner.m,
    w: inner.w,
    locals: new Map(
      [...outer.locals].map((local) => [
        local[0],
        outer.lets.has(local[0]) ? getPresent(inner.locals.get(local[0])) : local[1],
      ]),
    ),
  });

  const compileLet = (value: ts.Expression, scope: Scope): string | undefined => {
    if (!isChangedAfter(scope.body, scope.body.getStart())) {
      return compileExpression(value, { ...scope, isBorrowing: true })?.text;
    }
    const compiledValue = compileExpression(value, scope);
    return compiledValue && own(compiledValue, scope);
  };

  const assignLet = (name: string, text: string, scope: Scope, next: Rest) => {
    const local = fresh("l");
    const body = next({ ...scope, locals: new Map(scope.locals).set(name, local) });
    return body === undefined
      ? undefined
      : `LET ${local} == ${text} IN IF ${local}.type = "bail" THEN LBail ELSE\n  ${body}`;
  };

  const compileDeclarations = (
    statement: ts.VariableStatement,
    scope: Scope,
    next: Rest,
  ): string | undefined => {
    const isLet = (statement.declarationList.flags & NF.Let) !== 0;
    if (!isLet && (statement.declarationList.flags & NF.Const) === 0) return undefined;
    const locals = new Map(scope.locals);
    const held = new Set(scope.fresh);
    const lets = new Set(scope.lets);
    const lines: string[] = [];
    const names: string[] = [];
    for (const declaration of statement.declarationList.declarations) {
      const initializer = declaration.initializer;
      const inner: Scope = { ...scope, locals, fresh: held };
      const name = fresh("l");
      const declared = declaration.name;
      names.push(name);
      if (
        isLet &&
        isIdentifier(declared) &&
        getAssigned(scope.body, new Set([declared.text])).length > 0
      ) {
        const text = initializer === undefined ? "Undefined" : compileLet(initializer, inner);
        if (text === undefined || !isDeclaredOnce(scope.body, declared.text)) return undefined;
        lines.push(`${name} == ${text}`);
        lets.add(declared.text);
        locals.set(declared.text, name);
        continue;
      }
      if (initializer === undefined) return undefined;
      const isStable = !isChangedAfter(scope.body, statement.getEnd());
      const isBorrowing = isStable && isIdentifier(declared) && isOnlyRead(scope.body, declared);
      const value = isBorrowing
        ? compileExpression(initializer, { ...inner, isBorrowing })
        : compileExpression(initializer, inner, createSource());
      const bound = bindName(declared, name);
      if (value === undefined || bound === undefined) return undefined;
      const path = value.isFresh ? undefined : getPath(initializer, inner);
      const isHeld =
        value.isFresh ||
        isStable ||
        (path !== undefined && !isChangedAfter(scope.body, statement.getEnd(), path));
      lines.push(`${name} == ${isHeld ? value.text : `LOwn(${value.text})`}`, ...bound.lines);
      names.push(...bound.names);
      for (const [local, text] of bound.locals) locals.set(local, text);
      if (value.isFresh && isIdentifier(declared) && isDeclaredOnce(scope.body, declared.text)) {
        held.add(name);
      }
    }
    const body = next({ ...scope, locals, fresh: held, lets });
    return body === undefined ? undefined : letBound(lines, names, body);
  };

  const compileLoop = (
    statement: ts.ForOfStatement,
    scope: Scope,
    next: Rest,
    state: Purity,
  ): string | undefined => {
    const list = statement.initializer;
    if (
      statement.awaitModifier !== undefined ||
      !isVariableDeclarationList(list) ||
      (list.flags & NF.BlockScoped) === 0
    ) {
      return undefined;
    }
    const path = getPath(statement.expression, scope);
    if (isChangedAfter(statement, statement.getStart(), path && { root: path.root, keys: [] })) {
      return undefined;
    }
    const borrowing = { ...scope, isBorrowing: true };
    const iterated =
      compileIterator(statement.expression, borrowing) ??
      compileExpression(statement.expression, borrowing);
    const before = fresh("a");
    const element = fresh("p");
    const bound = bindName(list.declarations[0].name, element);
    if (iterated === undefined || bound === undefined) return undefined;
    const carried = getAssigned(statement.statement, scope.lets);
    const start = resume(scope, before, carried);
    const body = compileStatements(
      [statement.statement],
      {
        ...start,
        locals: new Map([...start.locals, ...bound.locals]),
        fresh: new Set(),
        carried,
      },
      (end) => getOutcome("continue", end, carry(end, carried)),
      state,
    );
    const ended = fresh("j");
    const tail = next(resume(scope, ended, carried));
    return body === undefined || tail === undefined
      ? undefined
      : `LET ${ended} == LEach(${iterated.text}, ${getOutcome("continue", scope, carry(scope, carried))}, LAMBDA ${before}, ${element} : ${letBound(bound.lines, bound.names, body)})\n  IN IF ${ended}.type \\notin {"continue", "break"} THEN ${ended} ELSE\n  ${tail}`;
  };

  const compileStatements = (
    statements: readonly ts.Statement[],
    scope: Scope,
    rest: Rest,
    state: Purity,
  ): string | undefined => {
    if (statements.length === 0) return rest(scope);
    const statement = statements[0];
    const after = statements.slice(1);
    const next: Rest = (end) => compileStatements(after, end, rest, state);
    if (isEmptyStatement(statement)) return next(scope);
    if (isReturnStatement(statement)) {
      const value =
        statement.expression === undefined
          ? { text: "Undefined", isFresh: false }
          : compileExpression(statement.expression, scope, createSource(scope.returned));
      if (value === undefined) return undefined;
      const local =
        statement.expression !== undefined && isIdentifier(statement.expression)
          ? scope.locals.get(statement.expression.text)
          : undefined;
      if (!value.isFresh && (local === undefined || !scope.fresh.has(local))) state.isFresh = false;
      const name = fresh("v");
      return `LET ${name} == ${value.text} IN IF ${name}.type = "bail" THEN LBail ELSE ${result(scope, name)}`;
    }
    if (isBreakStatement(statement) || isContinueStatement(statement)) {
      return statement.label === undefined
        ? getOutcome(
            isBreakStatement(statement) ? "break" : "continue",
            scope,
            carry(scope, scope.carried),
          )
        : undefined;
    }
    if (isBlock(statement)) {
      return compileStatements(
        statement.statements,
        scope,
        (end) => next(leaveBlock(scope, end)),
        state,
      );
    }
    if (isVariableStatement(statement)) return compileDeclarations(statement, scope, next);
    if (isForOfStatement(statement)) return compileLoop(statement, scope, next, state);
    if (isIfStatement(statement)) {
      const condition = compileExpression(statement.expression, scope);
      if (condition === undefined) return undefined;
      const name = fresh("c");
      const isJoined =
        !isExiting(statement.thenStatement) ||
        (statement.elseStatement !== undefined && !isExiting(statement.elseStatement));
      const joined = fresh("j");
      const assigned = getAssigned(statement, scope.lets);
      const branchRest: Rest = isJoined
        ? (end) => getOutcome("next", end, carry(end, assigned))
        : next;
      const whenTrue = compileStatements([statement.thenStatement], scope, branchRest, state);
      const whenFalse =
        statement.elseStatement === undefined
          ? branchRest(scope)
          : compileStatements([statement.elseStatement], scope, branchRest, state);
      if (whenTrue === undefined || whenFalse === undefined) return undefined;
      const choice = `LET ${name} == ${condition.text} IN IF ${name}.type = "bail" THEN LBail ELSE IF LTruthy(${name}) THEN\n  ${whenTrue}\n  ELSE\n  ${whenFalse}`;
      if (!isJoined) return choice;
      const tail = next(resume(scope, joined, assigned));
      return tail === undefined
        ? undefined
        : `LET ${joined} == ${choice}\n  IN IF ${joined}.type # "next" THEN ${joined} ELSE\n  ${tail}`;
    }
    if (isExpressionStatement(statement)) {
      return compileEffect(statement.expression, scope, next, state);
    }
    return undefined;
  };

  const compileEffect = (
    node: ts.Expression,
    scope: Scope,
    next: Rest,
    state: Purity,
  ): string | undefined => {
    const written = (mName: string) => {
      state.isPure = false;
      return next({ ...scope, m: mName, w: "TRUE" });
    };
    if (isParenthesizedExpression(node)) return compileEffect(node.expression, scope, next, state);
    if (isBinaryExpression(node)) {
      const kind = node.operatorToken.kind;
      const operator = COMPOUND.get(kind);
      if (kind !== SK.EqualsToken && operator === undefined) return undefined;
      const target = node.left;
      if (isIdentifier(target) && scope.lets.has(target.text)) {
        const text = compileLet(node.right, scope);
        return text === undefined
          ? undefined
          : assignLet(
              target.text,
              operator === undefined
                ? text
                : `LArith("${operator}", ${scope.locals.get(target.text)}, ${text})`,
              scope,
              next,
            );
      }
      const value = compileExpression(
        node.right,
        scope,
        operator === undefined ? createSource(getSourceKey(target, scope)) : undefined,
      );
      if (value === undefined) return undefined;
      const owned = own(value, scope);
      if (isIdentifier(target)) {
        if (!isBinding(target.text, scope) || !mutable.has(target.text)) return undefined;
        const name = fresh("v");
        const mName = fresh("m");
        const assigned =
          operator === undefined
            ? owned
            : `LArith("${operator}", ${scope.m}.${target.text}, ${value.text})`;
        const body = written(mName);
        return body === undefined
          ? undefined
          : `LET ${name} == ${assigned} IN IF ${name}.type = "bail" THEN LBail ELSE\n  LET ${mName} == [${scope.m} EXCEPT !.${target.text} = ${name}] IN\n  ${body}`;
      }
      const path =
        isPropertyAccessExpression(target) || isElementAccessExpression(target)
          ? getPath(target, scope)
          : undefined;
      if (path === undefined || path.keys.length === 0) return undefined;
      const container = { root: path.root, keys: path.keys.slice(0, -1) };
      const key = fresh("k");
      return updatePath(
        container,
        scope,
        (object) =>
          `LET ${key} == ${path.keys.at(-1)} IN [c |-> LAssign(${object}, ${key}, ${operator === undefined ? owned : `LArith("${operator}", LIndex(${object}, ${key}), ${value.text})`}), v |-> Undefined]`,
        (mName) => written(mName),
      );
    }
    if (isPrefixUnaryExpression(node) || isPostfixUnaryExpression(node)) {
      const delta =
        node.operator === SK.PlusPlusToken ? 1 : node.operator === SK.MinusMinusToken ? -1 : 0;
      if (delta === 0) return undefined;
      const target = node.operand;
      if (isIdentifier(target)) {
        if (scope.lets.has(target.text)) {
          return assignLet(
            target.text,
            `LIncrement(${scope.locals.get(target.text)}, ${delta})`,
            scope,
            next,
          );
        }
        if (!isBinding(target.text, scope) || !mutable.has(target.text)) return undefined;
        const name = fresh("v");
        const mName = fresh("m");
        const body = written(mName);
        return body === undefined
          ? undefined
          : `LET ${name} == LIncrement(${scope.m}.${target.text}, ${delta}) IN IF ${name}.type = "bail" THEN LBail ELSE\n  LET ${mName} == [${scope.m} EXCEPT !.${target.text} = ${name}] IN\n  ${body}`;
      }
      const path = getPath(target, scope);
      if (path === undefined || path.keys.length === 0) return undefined;
      const key = fresh("k");
      return updatePath(
        { root: path.root, keys: path.keys.slice(0, -1) },
        scope,
        (object) =>
          `LET ${key} == ${path.keys.at(-1)} IN [c |-> LAssign(${object}, ${key}, LIncrement(LIndex(${object}, ${key}), ${delta})), v |-> Undefined]`,
        (mName) => written(mName),
      );
    }
    if (isCallExpression(node) && node.questionDotToken === undefined) {
      const callee = getCallee(node.expression, scope);
      const functionNode = isIdentifier(node.expression) ? getFunction(node.expression) : undefined;
      if (callee !== undefined && functionNode !== undefined) {
        const args = compileArguments(
          node.arguments,
          scope,
          !callee.isPure,
          callee.isPure ? undefined : createSource(),
        );
        if (args === undefined || args.length > functionNode.parameters.length) return undefined;
        const padded = [
          ...args,
          ...functionNode.parameters.slice(args.length).map(() => "Undefined"),
        ];
        const name = fresh("r");
        if (!callee.isPure) state.isPure = false;
        const body = next({ ...scope, m: `${name}.m`, w: `${name}.w` });
        return body === undefined
          ? undefined
          : `LET ${name} == ${callee.operator}(${[scope.m, scope.w, ...padded].join(", ")}) IN IF ${name}.type = "bail" THEN LBail ELSE\n  ${body}`;
      }
      if (isPropertyAccessExpression(node.expression) && isIdentifier(node.expression.name)) {
        const method = node.expression.name.text;
        const path = getPath(node.expression.expression, scope);
        const source = createSource();
        const values = node.arguments.map((argument) => compileExpression(argument, scope, source));
        const args = values.some((value) => value === undefined)
          ? undefined
          : values.map((value) => (value === undefined ? "" : own(value, scope)));
        const owned =
          (method === "set" && values.length === 2 && values[1]?.isFresh === true) ||
          (method === "add" && values.length === 1 && values[0]?.isFresh === true)
            ? `${method}Owned`
            : method;
        if (MUTATORS.has(method) && path !== undefined && args !== undefined) {
          return updatePath(
            path,
            scope,
            (object) => `LMethod(${object}, "${owned}", <<${args.join(", ")}>>)`,
            (mName) => written(mName),
          );
        }
      }
    }
    const value = compileExpression(node, scope);
    if (value === undefined) return undefined;
    const name = fresh("v");
    const body = next(scope);
    return body === undefined
      ? undefined
      : `LET ${name} == ${value.text} IN IF ${name}.type = "bail" THEN LBail ELSE\n  ${body}`;
  };

  const isConstant = (node: ts.Expression): boolean =>
    isParenthesizedExpression(node)
      ? isConstant(node.expression)
      : isPrefixUnaryExpression(node)
        ? node.operator !== SK.PlusPlusToken &&
          node.operator !== SK.MinusMinusToken &&
          isConstant(node.operand)
        : isBinaryExpression(node)
          ? (node.operatorToken.kind < SK.FirstAssignment ||
              node.operatorToken.kind > SK.LastAssignment) &&
            isConstant(node.left) &&
            isConstant(node.right)
          : isNumericLiteral(node) ||
            isStringLiteral(node) ||
            isNoSubstitutionTemplateLiteral(node) ||
            node.kind === SK.TrueKeyword ||
            node.kind === SK.FalseKeyword ||
            node.kind === SK.NullKeyword;

  const getImportedConstant = (node: ts.Identifier) => {
    const declaration = imports.getDeclaration(node.getSourceFile(), node.text);
    return declaration !== undefined &&
      isVariableDeclaration(declaration) &&
      isVariableDeclarationList(declaration.parent) &&
      (declaration.parent.flags & NF.Const) !== 0 &&
      declaration.getSourceFile() !== file &&
      declaration.initializer !== undefined &&
      isConstant(declaration.initializer)
      ? declaration.initializer
      : undefined;
  };

  const plainCompiled = new Map<FunctionNode, PlainFunction | undefined>();
  const plainCompiling: PlainFunction[] = [];

  const compilePlain = (
    node: ts.Expression,
    locals: ReadonlyMap<string, string>,
  ): PlainValue | undefined => {
    if (
      isParenthesizedExpression(node) ||
      isAsExpression(node) ||
      isNonNullExpression(node) ||
      isSatisfiesExpression(node)
    ) {
      return compilePlain(node.expression, locals);
    }
    if (isNumericLiteral(node)) {
      const value = Number(node.text);
      return Number.isInteger(value) && value < PLAIN_LIMIT
        ? { text: String(value), kind: "int" }
        : undefined;
    }
    if (node.kind === SK.TrueKeyword) return { text: "1", kind: "bool" };
    if (node.kind === SK.FalseKeyword) return { text: "0", kind: "bool" };
    if (isIdentifier(node)) {
      const local = locals.get(node.text);
      return local === undefined ? undefined : { text: local, kind: "int" };
    }
    if (isPrefixUnaryExpression(node)) {
      const operand = compilePlain(node.operand, locals);
      if (node.operator === SK.MinusToken && operand?.kind === "int") {
        return { text: `PlainNeg(${operand.text})`, kind: "int" };
      }
      return node.operator === SK.ExclamationToken && operand?.kind === "bool"
        ? { text: `PlainNot(${operand.text})`, kind: "bool" }
        : undefined;
    }
    if (isConditionalExpression(node)) {
      const condition = compilePlain(node.condition, locals);
      const whenTrue = compilePlain(node.whenTrue, locals);
      const whenFalse = compilePlain(node.whenFalse, locals);
      if (
        condition?.kind !== "bool" ||
        whenTrue === undefined ||
        whenTrue.kind !== whenFalse?.kind
      ) {
        return undefined;
      }
      const name = fresh("pc");
      return {
        text: `(LET ${name} == ${condition.text} IN IF ${name} = PlainBail THEN PlainBail ELSE IF ${name} = 1 THEN ${whenTrue.text} ELSE ${whenFalse.text})`,
        kind: whenTrue.kind,
      };
    }
    if (isBinaryExpression(node)) {
      const kind = node.operatorToken.kind;
      const left = compilePlain(node.left, locals);
      const right = compilePlain(node.right, locals);
      if (left === undefined || right === undefined) return undefined;
      const operator = PLAIN_OPERATORS.get(kind);
      if (operator !== undefined) {
        return left.kind === "int" && right.kind === "int"
          ? { text: `${operator.name}(${left.text}, ${right.text})`, kind: operator.kind }
          : undefined;
      }
      if (
        (kind === SK.EqualsEqualsEqualsToken || kind === SK.ExclamationEqualsEqualsToken) &&
        left.kind === right.kind
      ) {
        const equal = `PlainEqual(${left.text}, ${right.text})`;
        return {
          text: kind === SK.EqualsEqualsEqualsToken ? equal : `PlainNot(${equal})`,
          kind: "bool",
        };
      }
      if (
        (kind === SK.AmpersandAmpersandToken || kind === SK.BarBarToken) &&
        left.kind === "bool" &&
        right.kind === "bool"
      ) {
        const name = fresh("pc");
        const stop = kind === SK.AmpersandAmpersandToken ? 0 : 1;
        return {
          text: `(LET ${name} == ${left.text} IN IF ${name} = PlainBail \\/ ${name} = ${stop} THEN ${name} ELSE ${right.text})`,
          kind: "bool",
        };
      }
      return undefined;
    }
    if (!isCallExpression(node) || node.questionDotToken !== undefined) return undefined;
    const quotient = node.arguments[0];
    if (
      isPropertyAccessExpression(node.expression) &&
      isIdentifier(node.expression.expression) &&
      node.expression.expression.text === "Math" &&
      !locals.has("Math") &&
      !imports.hasTopLevelName(node.getSourceFile(), "Math") &&
      node.expression.name.text === "floor" &&
      node.arguments.length === 1 &&
      quotient !== undefined &&
      isBinaryExpression(quotient) &&
      quotient.operatorToken.kind === SK.SlashToken
    ) {
      const dividend = compilePlain(quotient.left, locals);
      const divisor = compilePlain(quotient.right, locals);
      return dividend?.kind === "int" && divisor?.kind === "int"
        ? { text: `PlainFloorDiv(${dividend.text}, ${divisor.text})`, kind: "int" }
        : undefined;
    }
    const callee = node.expression;
    if (!isIdentifier(callee) || locals.has(callee.text)) return undefined;
    const functionNode = getFunction(callee);
    const plain = functionNode && compilePlainFunction(functionNode);
    const args = node.arguments.map((argument) => compilePlain(argument, locals));
    return plain === undefined ||
      args.length !== plain.arity ||
      args.some((argument) => argument?.kind !== "int")
      ? undefined
      : {
          text: `${plain.operator}(${args.map((argument) => argument?.text).join(", ")})`,
          kind: plain.kind,
        };
  };

  const compilePlainFunction = (functionNode: FunctionNode): PlainFunction | undefined => {
    if (plainCompiled.has(functionNode)) return plainCompiled.get(functionNode);
    const innermost = plainCompiling.at(-1);
    if (innermost?.functionNode === functionNode) {
      innermost.isRecursive = true;
      return innermost;
    }
    if (plainCompiling.some((entry) => entry.functionNode === functionNode)) return undefined;
    const body = functionNode.body;
    if (
      body === undefined ||
      functionNode.asteriskToken !== undefined ||
      (ts.getModifiers(functionNode) ?? []).length > 0 ||
      functionNode.parameters.some(
        (parameter) =>
          !isIdentifier(parameter.name) ||
          parameter.initializer !== undefined ||
          parameter.dotDotDotToken !== undefined ||
          parameter.questionToken !== undefined,
      )
    ) {
      plainCompiled.set(functionNode, undefined);
      return undefined;
    }
    const params = functionNode.parameters.map(() => fresh("pp"));
    const locals = new Map(
      functionNode.parameters.map((parameter, index) => [
        getIdentifierText(parameter.name),
        params[index],
      ]),
    );
    for (const kind of ["int", "bool"] as const) {
      const entry: PlainFunction = {
        functionNode,
        operator: fresh("Plain"),
        arity: params.length,
        kind,
        isRecursive: false,
      };
      plainCompiling.push(entry);
      const value = isBlock(body)
        ? compilePlainReturns(body.statements, locals)
        : compilePlain(body, locals);
      plainCompiling.pop();
      if (value === undefined && !entry.isRecursive) break;
      if (value === undefined || (entry.isRecursive && value.kind !== kind)) continue;
      entry.kind = value.kind;
      if (entry.isRecursive) {
        definitions.push(`RECURSIVE ${entry.operator}(${params.map(() => "_").join(", ")})`);
      }
      definitions.push(`${entry.operator}(${params.join(", ")}) ==\n  ${value.text}`);
      plainCompiled.set(functionNode, entry);
      return entry;
    }
    plainCompiled.set(functionNode, undefined);
    return undefined;
  };

  const compilePlainReturns = (
    statements: readonly ts.Statement[],
    locals: ReadonlyMap<string, string>,
  ): PlainValue | undefined => {
    const [first, ...rest] = statements;
    if (first === undefined) return undefined;
    if (isReturnStatement(first)) {
      return rest.length === 0 && first.expression !== undefined
        ? compilePlain(first.expression, locals)
        : undefined;
    }
    if (!isIfStatement(first)) return undefined;
    const condition = compilePlain(first.expression, locals);
    const branch = (statement: ts.Statement | undefined) =>
      statement === undefined
        ? compilePlainReturns(rest, locals)
        : compilePlainReturns(isBlock(statement) ? statement.statements : [statement], locals);
    const whenTrue = branch(first.thenStatement);
    const whenFalse =
      first.elseStatement === undefined ? branch(undefined) : branch(first.elseStatement);
    if (
      condition?.kind !== "bool" ||
      whenTrue === undefined ||
      whenTrue.kind !== whenFalse?.kind ||
      (first.elseStatement !== undefined && rest.length > 0)
    ) {
      return undefined;
    }
    const name = fresh("pc");
    return {
      text: `(LET ${name} == ${condition.text} IN IF ${name} = PlainBail THEN PlainBail ELSE IF ${name} = 1 THEN ${whenTrue.text} ELSE ${whenFalse.text})`,
      kind: whenTrue.kind,
    };
  };

  const compileBody = (functionNode: FunctionNode, scope: Scope, state: Purity) => {
    const body = functionNode.body;
    if (body === undefined) return undefined;
    if (isBlock(body)) {
      return compileStatements(
        body.statements,
        scope,
        (end) => {
          state.isFresh = false;
          return result(end, "Undefined");
        },
        state,
      );
    }
    const value = compileExpression(body, scope);
    const vName = fresh("v");
    if (value?.isFresh !== true) state.isFresh = false;
    return value === undefined
      ? undefined
      : `LET ${vName} == ${value.text} IN IF ${vName}.type = "bail" THEN LBail ELSE ${result(scope, vName)}`;
  };

  const twins = new Map<FunctionNode, Twin | undefined>();
  const getTwin = (functionNode: FunctionNode): Twin | undefined => {
    if (twins.has(functionNode)) return twins.get(functionNode);
    twins.set(functionNode, undefined);
    const generic = compiled.get(functionNode);
    if (generic === undefined || compiling.some((entry) => entry.functionNode === functionNode)) {
      return undefined;
    }
    const fields = functionNode.parameters.map((_parameter, index) =>
      getFieldReads(functionNode, index),
    );
    if (fields.every((read) => read === undefined)) return undefined;
    const formals = functionNode.parameters.map((_parameter, index) =>
      (fields[index] ?? [undefined]).map(() => fresh("p")),
    );
    const names = functionNode.parameters.map((parameter) => getIdentifierText(parameter.name));
    const scope: Scope = {
      ...ROOT_SCOPE,
      body: functionNode,
      locals: new Map(
        names.flatMap((paramName, index) =>
          fields[index] === undefined ? [[paramName, formals[index][0]]] : [],
        ),
      ),
      fields: new Map(
        names.flatMap((paramName, index) => {
          const read = fields[index];
          return read === undefined
            ? []
            : [
                [
                  paramName,
                  new Map(read.map((field, position) => [field, formals[index][position]])),
                ],
              ];
        }),
      ),
    };
    const state = { isPure: true, isFresh: true };
    const text = compileBody(functionNode, scope, state);
    if (text === undefined || !state.isPure) return undefined;
    const operator = `${generic.operator}Fields`;
    definitions.push(`${operator}(${["m", "w", ...formals.flat()].join(", ")}) ==\n  ${text}`);
    const twin = { operator, fields, isFresh: state.isFresh };
    twins.set(functionNode, twin);
    return twin;
  };

  const compileFunction = (functionNode: FunctionNode | undefined): Compiled | undefined => {
    if (functionNode === undefined) return undefined;
    if (compiled.has(functionNode)) return compiled.get(functionNode);
    const innermost = compiling.at(-1);
    if (innermost?.functionNode === functionNode) {
      innermost.isRecursive = true;
      return { operator: innermost.operator, isPure: true, isFresh: false };
    }
    if (compiling.some((entry) => entry.functionNode === functionNode)) return undefined;
    compiled.set(functionNode, undefined);
    if (functionNode.asteriskToken !== undefined || hasModifier(functionNode, SK.AsyncKeyword)) {
      return undefined;
    }
    const usesThis = (node: ts.Node): boolean =>
      node.kind === SK.ThisKeyword ||
      (isIdentifier(node) && node.text === "arguments") ||
      ((!isFunctionLike(node) || node === functionNode) && (forEachChild(node, usesThis) ?? false));
    if (
      functionNode.parameters.some(
        (parameter) =>
          !isIdentifier(parameter.name) ||
          parameter.initializer !== undefined ||
          parameter.dotDotDotToken !== undefined,
      ) ||
      usesThis(functionNode)
    ) {
      return undefined;
    }
    const params = functionNode.parameters.map(() => fresh("p"));
    const operator = fresh("Native");
    const entry = { functionNode, operator, isRecursive: false };
    compiled.delete(functionNode);
    compiling.push(entry);
    const scope: Scope = {
      ...ROOT_SCOPE,
      body: functionNode,
      locals: new Map(
        functionNode.parameters.map((parameter, index) => [
          getIdentifierText(parameter.name),
          params[index],
        ]),
      ),
    };
    const state = { isPure: true, isFresh: true };
    const text = compileBody(functionNode, scope, state);
    compiling.pop();
    if (text === undefined || (entry.isRecursive && !state.isPure)) {
      compiled.set(functionNode, undefined);
      return undefined;
    }
    const formals = ["m", "w", ...params];
    const plain = params.length === 0 ? undefined : compilePlainFunction(functionNode);
    const plainValue = fresh("pv");
    const plainText =
      plain === undefined
        ? text
        : `LET ${plainValue} == IF ${params.map((param) => `${param}.type = "number" /\\ ${param}.value.k = "int"`).join(" /\\ ")} THEN ${plain.operator}(${params.map((param) => `${param}.value.i`).join(", ")}) ELSE PlainBail IN\n  IF ${plainValue} = PlainBail THEN ${text} ELSE ${result(scope, plain.kind === "int" ? `Num(NumIntNum(${plainValue}))` : `IF ${plainValue} = 1 THEN True ELSE False`)}`;
    if (entry.isRecursive)
      definitions.push(`RECURSIVE ${operator}(${formals.map(() => "_").join(", ")})`);
    definitions.push(`${operator}(${formals.join(", ")}) ==\n  ${plainText}`);
    const done = { operator, isPure: state.isPure, isFresh: state.isFresh && !entry.isRecursive };
    compiled.set(functionNode, done);
    return done;
  };

  const getExpressionOperator = (node: ts.Expression, parameters: string[]) => {
    const params = parameters.map(() => fresh("p"));
    const scope: Scope = {
      ...ROOT_SCOPE,
      body: node,
      locals: new Map(parameters.map((parameter, index) => [parameter, params[index]])),
    };
    const value = compileExpression(node, scope);
    if (value === undefined) return undefined;
    const operator = fresh("Native");
    const vName = fresh("v");
    definitions.push(
      `${operator}(${["m", "w", ...params].join(", ")}) ==\n  LET ${vName} == ${value.text} IN IF ${vName}.type = "bail" THEN LBail ELSE ${result(scope, vName)}`,
    );
    return operator;
  };

  return {
    definitions,
    getOperator: (name) => compileFunction(imports.getFunction(file, name))?.operator,
    getExpressionOperator,
  };
};
