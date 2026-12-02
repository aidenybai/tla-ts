import ts from "@typescript/typescript6";
import { printCodeExpression } from "./code-tree";
import { getNumber } from "./specialize";
import { getPresent } from "../../get-present";
import { TlaInvariantError } from "../../errors";

const getIdentifierText = (node: ts.Node) => {
  if (!ts.isIdentifier(node)) throw new TlaInvariantError("A name must be an identifier");
  return node.text;
};

const METHODS = new Set(["push", "pop", "shift", "includes", "has", "add", "delete", "get", "set"]);
const MUTATORS = new Set(["push", "pop", "shift", "add", "delete", "set"]);

const getComparatorOrder = (node: ts.Expression) => {
  if (!ts.isArrowFunction(node) || node.parameters.length !== 2) return undefined;
  const names = node.parameters.map((parameter) =>
    ts.isIdentifier(parameter.name) &&
    parameter.initializer === undefined &&
    parameter.dotDotDotToken === undefined
      ? parameter.name.text
      : undefined,
  );
  const body = node.body;
  if (names.includes(undefined) || names[0] === names[1] || !ts.isBinaryExpression(body)) {
    return undefined;
  }
  if (body.operatorToken.kind !== ts.SyntaxKind.MinusToken) return undefined;
  if (!ts.isIdentifier(body.left) || !ts.isIdentifier(body.right)) return undefined;
  const operands = [body.left.text, body.right.text].join(" ");
  return operands === `${names[0]} ${names[1]}`
    ? "ascending"
    : operands === `${names[1]} ${names[0]}`
      ? "descending"
      : undefined;
};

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
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
  ts.SyntaxKind.LessThanToken,
  ts.SyntaxKind.LessThanEqualsToken,
  ts.SyntaxKind.GreaterThanToken,
  ts.SyntaxKind.GreaterThanEqualsToken,
  ts.SyntaxKind.PlusToken,
  ts.SyntaxKind.MinusToken,
  ts.SyntaxKind.AsteriskToken,
  ts.SyntaxKind.SlashToken,
  ts.SyntaxKind.PercentToken,
  ts.SyntaxKind.AsteriskAsteriskToken,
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
  [ts.SyntaxKind.PlusToken, "+"],
  [ts.SyntaxKind.MinusToken, "-"],
  [ts.SyntaxKind.AsteriskToken, "*"],
  [ts.SyntaxKind.SlashToken, "/"],
  [ts.SyntaxKind.PercentToken, "%"],
  [ts.SyntaxKind.AsteriskAsteriskToken, "**"],
]);

const COMPOUND = new Map([
  [ts.SyntaxKind.PlusEqualsToken, "+"],
  [ts.SyntaxKind.MinusEqualsToken, "-"],
  [ts.SyntaxKind.AsteriskEqualsToken, "*"],
  [ts.SyntaxKind.SlashEqualsToken, "/"],
  [ts.SyntaxKind.PercentEqualsToken, "%"],
]);

const RELATIONS = new Map([
  [ts.SyntaxKind.LessThanToken, "<"],
  [ts.SyntaxKind.GreaterThanToken, ">"],
  [ts.SyntaxKind.LessThanEqualsToken, "<="],
  [ts.SyntaxKind.GreaterThanEqualsToken, ">="],
]);

const PLAIN_OPERATORS = new Map<ts.SyntaxKind, { name: string; kind: PlainKind }>([
  [ts.SyntaxKind.PlusToken, { name: "PlainAdd", kind: "int" }],
  [ts.SyntaxKind.MinusToken, { name: "PlainSub", kind: "int" }],
  [ts.SyntaxKind.AsteriskToken, { name: "PlainMul", kind: "int" }],
  [ts.SyntaxKind.PercentToken, { name: "PlainMod", kind: "int" }],
  [ts.SyntaxKind.AsteriskAsteriskToken, { name: "PlainPow", kind: "int" }],
  [ts.SyntaxKind.LessThanToken, { name: "PlainLt", kind: "bool" }],
  [ts.SyntaxKind.LessThanEqualsToken, { name: "PlainLe", kind: "bool" }],
  [ts.SyntaxKind.GreaterThanToken, { name: "PlainGt", kind: "bool" }],
  [ts.SyntaxKind.GreaterThanEqualsToken, { name: "PlainGe", kind: "bool" }],
]);

const PLAIN_LIMIT = 2 ** 30;

type PlainKind = "int" | "bool";

interface PlainValue {
  text: string;
  kind: PlainKind;
}

interface PlainFunction {
  name: string;
  operator: string;
  arity: number;
  kind: PlainKind;
  isRecursive: boolean;
}

const getUnits = (text: string) =>
  `<<${Array.from({ length: text.length }, (_value, index) => text.charCodeAt(index)).join(", ")}>>`;

export const isIndexKey = (text: string) =>
  /^(?:0|[1-9][0-9]*)$/.test(text) && Number(text) < 2 ** 32 - 1;

interface Scope {
  m: string;
  w: string;
  locals: ReadonlyMap<string, string>;
  body: ts.Node;
  fresh: ReadonlySet<string>;
  fields?: ReadonlyMap<string, ReadonlyMap<string, string>>;
}

interface Value {
  text: string;
  isFresh: boolean;
}

type Rest = (mName: string, wName: string) => string | undefined;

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

export interface NativeFunctions {
  definitions: string[];
  getOperator: (name: string) => string | undefined;
  getExpressionOperator: (node: ts.Expression, parameters: string[]) => string | undefined;
}

export const getNativeFunctions = (
  file: ts.SourceFile,
  lowered: readonly string[],
): NativeFunctions => {
  const functions = new Map<string, FunctionNode>();
  const mutable = new Set<string>();
  for (const statement of file.statements) {
    if (
      ts.isVariableStatement(statement) &&
      (statement.declarationList.flags & ts.NodeFlags.Let) !== 0
    ) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) mutable.add(declaration.name.text);
      }
    }
    if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
      functions.set(statement.name.text, statement);
    }
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        const initializer = declaration.initializer;
        if (
          ts.isIdentifier(declaration.name) &&
          initializer !== undefined &&
          (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))
        ) {
          functions.set(declaration.name.text, initializer);
        }
      }
    }
  }
  const bindings = new Set(lowered);
  const definitions: string[] = [];
  const compiled = new Map<string, Compiled | undefined>();
  const compiling: { name: string; operator: string; isRecursive: boolean }[] = [];
  let count = 0;
  const fresh = (prefix: string) => {
    count += 1;
    return `${prefix === "Native" ? prefix : `nv${prefix}`}${count}`;
  };
  const isBinding = (name: string, scope: Scope) => !scope.locals.has(name) && bindings.has(name);
  const isReadOnlyParameter = (
    functionNode: FunctionNode,
    index: number,
    visiting = new Set<FunctionNode>(),
  ): boolean => {
    const param = functionNode.parameters[index];
    if (param === undefined || !ts.isIdentifier(param.name) || param.dotDotDotToken !== undefined) {
      return false;
    }
    if (param.initializer !== undefined || functionNode.body === undefined) return false;
    if (visiting.has(functionNode)) return true;
    const inner = new Set([...visiting, functionNode]);
    const name = param.name.text;
    let isReadOnly = true;
    const visit = (node: ts.Node, isNested: boolean) => {
      if (!isReadOnly) return;
      if (ts.isIdentifier(node) && node.text === "arguments") isReadOnly = false;
      const declared =
        ts.isVariableDeclaration(node) ||
        ts.isParameter(node) ||
        ts.isFunctionDeclaration(node) ||
        ts.isBindingElement(node)
          ? node.name
          : undefined;
      const isRedeclared =
        declared !== undefined &&
        node !== param &&
        (!ts.isIdentifier(declared) || declared.text === name);
      if (isRedeclared) isReadOnly = false;
      if (ts.isIdentifier(node) && node.text === name && node !== param.name && !isNameOnly(node)) {
        if (isNested || !isReadUse(node, inner)) isReadOnly = false;
      }
      ts.forEachChild(node, (child) =>
        visit(
          child,
          isNested ||
            ts.isArrowFunction(child) ||
            ts.isFunctionExpression(child) ||
            ts.isFunctionDeclaration(child),
        ),
      );
    };
    visit(functionNode.body, false);
    return isReadOnly;
  };
  const isNameOnly = (node: ts.Identifier) => {
    const parent = node.parent;
    return (
      (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
      (ts.isPropertyAssignment(parent) && parent.name === node) ||
      (ts.isMethodDeclaration(parent) && parent.name === node)
    );
  };
  const getFieldReads = (functionNode: FunctionNode, index: number): string[] | undefined => {
    const param = functionNode.parameters[index];
    if (param === undefined || !ts.isIdentifier(param.name)) return undefined;
    const name = param.name.text;
    const fields: string[] = [];
    const visit = (node: ts.Node) => {
      if (
        ts.isPropertyAccessExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === name &&
        ts.isIdentifier(node.name) &&
        !fields.includes(node.name.text)
      ) {
        fields.push(node.name.text);
      }
      ts.forEachChild(node, visit);
    };
    if (functionNode.body !== undefined) visit(functionNode.body);
    return fields.length > 0 ? fields : undefined;
  };
  const isReadUse = (node: ts.Expression, visiting: Set<FunctionNode>): boolean => {
    const parent = node.parent;
    if (
      ts.isParenthesizedExpression(parent) ||
      ts.isAsExpression(parent) ||
      ts.isNonNullExpression(parent) ||
      ts.isSatisfiesExpression(parent)
    ) {
      return isReadUse(parent, visiting);
    }
    if (ts.isPropertyAccessExpression(parent) && parent.expression === node) {
      const call = parent.parent;
      return ts.isCallExpression(call) && call.expression === parent
        ? READING_METHODS.has(parent.name.text) && isReadUse(call, visiting)
        : isReadUse(parent, visiting);
    }
    if (ts.isElementAccessExpression(parent)) {
      return parent.argumentExpression === node || isReadUse(parent, visiting);
    }
    if (ts.isCallExpression(parent) && parent.expression !== node) {
      const callee = ts.isIdentifier(parent.expression)
        ? functions.get(parent.expression.text)
        : undefined;
      return (
        callee !== undefined &&
        isReadOnlyParameter(callee, parent.arguments.indexOf(node), visiting)
      );
    }
    if (ts.isBinaryExpression(parent)) {
      const kind = parent.operatorToken.kind;
      if (
        kind === ts.SyntaxKind.AmpersandAmpersandToken ||
        kind === ts.SyntaxKind.BarBarToken ||
        kind === ts.SyntaxKind.QuestionQuestionToken
      ) {
        return isReadUse(parent, visiting);
      }
      return READING_OPERATORS.has(kind);
    }
    if (ts.isPrefixUnaryExpression(parent)) {
      return (
        parent.operator !== ts.SyntaxKind.PlusPlusToken &&
        parent.operator !== ts.SyntaxKind.MinusMinusToken
      );
    }
    if (ts.isConditionalExpression(parent)) {
      return parent.condition === node || isReadUse(parent, visiting);
    }
    return (
      ts.isTypeOfExpression(parent) ||
      ((ts.isIfStatement(parent) || ts.isWhileStatement(parent) || ts.isDoStatement(parent)) &&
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
    ts.isIdentifier(node) && !scope.locals.has(node.text) && !bindings.has(node.text)
      ? compileFunction(node.text)
      : undefined;

  const compileArguments = (
    args: readonly ts.Expression[],
    scope: Scope,
    isOwned: boolean,
  ): string[] | undefined => {
    const values = args.map((argument) => compileExpression(argument, scope));
    return values.some((value) => value === undefined)
      ? undefined
      : values.map((value) =>
          isOwned && value !== undefined && !value.isFresh
            ? `LOwn(${value.text})`
            : (value?.text ?? ""),
        );
  };

  const compileCallback = (
    node: ts.Expression | undefined,
    scope: Scope,
    isOwned: boolean,
  ): string | undefined => {
    if (node !== undefined && ts.isIdentifier(node)) {
      const callee = getCallee(node, scope);
      const functionNode = functions.get(node.text);
      if (
        callee === undefined ||
        functionNode === undefined ||
        !callee.isPure ||
        functionNode.parameters.length > 2
      ) {
        return undefined;
      }
      const params = [fresh("p"), fresh("p")];
      const call = `LValue(${callee.operator}(${[scope.m, scope.w, ...params.slice(0, functionNode.parameters.length)].join(", ")}))`;
      return `LAMBDA ${params.join(", ")} : ${isOwned && !callee.isFresh ? `LOwn(${call})` : call}`;
    }
    if (
      node === undefined ||
      !ts.isArrowFunction(node) ||
      node.parameters.length > 2 ||
      node.parameters.some(
        (parameter) =>
          !ts.isIdentifier(parameter.name) ||
          parameter.initializer !== undefined ||
          parameter.dotDotDotToken !== undefined,
      ) ||
      (ts.getModifiers(node) ?? []).length > 0
    ) {
      return undefined;
    }
    const params = [fresh("p"), fresh("p")];
    const locals = new Map(scope.locals);
    for (const [index, parameter] of node.parameters.entries())
      locals.set(getIdentifierText(parameter.name), params[index]);
    const inner = { ...scope, locals };
    const state = { isPure: true, isFresh: true };
    const body = ts.isBlock(node.body)
      ? (() => {
          const text = compileStatements(
            node.body.statements,
            inner,
            (mName, wName) => result(mName, wName, "Undefined"),
            state,
          );
          return text === undefined ? undefined : { text: `LValue(${text})`, isFresh: false };
        })()
      : compileExpression(node.body, inner);
    return body === undefined || !state.isPure
      ? undefined
      : `LAMBDA ${params.join(", ")} : ${isOwned && !body.isFresh ? `LOwn(${body.text})` : body.text}`;
  };

  const isRealmGlobal = (name: string, scope: Scope) =>
    !scope.locals.has(name) && !bindings.has(name) && !functions.has(name);

  const compileIterator = (node: ts.Expression, scope: Scope): Value | undefined => {
    if (
      !ts.isCallExpression(node) ||
      node.questionDotToken !== undefined ||
      !ts.isPropertyAccessExpression(node.expression) ||
      node.expression.questionDotToken !== undefined ||
      !ts.isIdentifier(node.expression.name)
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
    const callback = compileCallback(node.arguments[0], scope, method === "map");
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
    const twin = getTwin(getIdentifierText(node.expression));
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
      if (argument === undefined || !ts.isObjectLiteralExpression(argument)) return undefined;
      const locals = new Map<string, string>();
      let literal = "LEmptyObject";
      for (const property of argument.properties) {
        const isPlain =
          ts.isPropertyAssignment(property) ||
          (ts.isShorthandPropertyAssignment(property) &&
            property.objectAssignmentInitializer === undefined);
        const key =
          isPlain && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))
            ? property.name.text
            : undefined;
        if (key === undefined || key === "__proto__" || isIndexKey(key)) return undefined;
        const value = ts.isPropertyAssignment(property)
          ? compileExpression(property.initializer, scope)
          : ts.isShorthandPropertyAssignment(property)
            ? compileExpression(property.name, scope)
            : undefined;
        if (value === undefined) return undefined;
        const local = fresh("f");
        lets.push(`LET ${local} == ${value.text} IN`);
        bails.push(`${local}.type = "bail"`);
        literal = `LPut(${literal}, ${getUnits(key)}, ${local})`;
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

  const compileCall = (node: ts.CallExpression, scope: Scope): Value | undefined => {
    const callee = getCallee(node.expression, scope);
    if (callee !== undefined) {
      const functionNode = functions.get(getIdentifierText(node.expression));
      const values = node.arguments.map((argument, index) =>
        ts.isObjectLiteralExpression(argument) &&
        functionNode !== undefined &&
        isReadOnlyParameter(functionNode, index)
          ? compileObjectLiteral(argument, scope, true)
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
    const source = node.arguments[0];
    if (
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === "Array" &&
      !scope.locals.has("Array") &&
      !bindings.has("Array") &&
      !functions.has("Array") &&
      node.expression.name.text === "from" &&
      node.arguments.length === 2 &&
      source !== undefined &&
      ts.isObjectLiteralExpression(source) &&
      source.properties.length === 1 &&
      ts.isPropertyAssignment(source.properties[0]) &&
      ts.isIdentifier(source.properties[0].name) &&
      source.properties[0].name.text === "length"
    ) {
      const length = compileExpression(source.properties[0].initializer, scope);
      const callback = compileCallback(node.arguments[1], scope, true);
      return length === undefined || callback === undefined
        ? undefined
        : { text: `LFrom(${length.text}, ${callback})`, isFresh: true };
    }
    if (
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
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
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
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
    if (ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.name)) {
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
        const receiver = iterator ?? compileExpression(node.expression.expression, scope);
        if (receiver === undefined || (iterator !== undefined && method === "slice")) {
          return undefined;
        }
        if (method === "slice") {
          const args = compileArguments(node.arguments, scope, false);
          return args === undefined || args.length > 2
            ? undefined
            : {
                text: `LSlice(${receiver.text}, ${args[0] ?? "Undefined"}, ${args[1] ?? "Undefined"})`,
                isFresh: false,
              };
        }
        const callback =
          node.arguments.length === 1
            ? compileCallback(node.arguments[0], scope, method === "map")
            : undefined;
        return callback === undefined || iterating === undefined
          ? undefined
          : {
              text: `${iterating}(${receiver.text}, ${callback})`,
              isFresh: method === "map",
            };
      }
      if (method === "sort") {
        const receiver = compileExpression(node.expression.expression, scope);
        const order =
          node.arguments.length === 0 ? "string" : getComparatorOrder(node.arguments[0]);
        return receiver === undefined ||
          !receiver.isFresh ||
          order === undefined ||
          node.arguments.length > 1
          ? undefined
          : { text: `LSort(${receiver.text}, "${order}")`, isFresh: true };
      }
      if (method === "with") {
        const receiver = compileExpression(node.expression.expression, scope);
        const args = compileArguments(node.arguments, scope, false);
        return receiver === undefined || args?.length !== 2
          ? undefined
          : { text: `LWith(${receiver.text}, ${args[0]}, ${args[1]})`, isFresh: true };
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
    isBorrowed: boolean,
  ): Value | undefined => {
    let text = "LEmptyObject";
    for (const property of node.properties) {
      if (ts.isSpreadAssignment(property)) {
        const value = compileExpression(property.expression, scope);
        if (value === undefined) return undefined;
        text = `LSpread(${text}, ${value.text})`;
        continue;
      }
      const name = property.name;
      const key =
        name !== undefined && (ts.isIdentifier(name) || ts.isStringLiteral(name))
          ? name.text
          : undefined;
      if (key === undefined || key === "__proto__" || isIndexKey(key)) return undefined;
      const value = ts.isPropertyAssignment(property)
        ? compileExpression(property.initializer, scope)
        : ts.isShorthandPropertyAssignment(property) &&
            property.objectAssignmentInitializer === undefined
          ? compileExpression(property.name, scope)
          : undefined;
      if (value === undefined) return undefined;
      text = `LPut(${text}, ${getUnits(key)}, ${value.isFresh || isBorrowed ? value.text : `LOwn(${value.text})`})`;
    }
    return { text, isFresh: true };
  };

  const compileExpression = (node: ts.Expression, scope: Scope): Value | undefined => {
    if (
      ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isNonNullExpression(node) ||
      ts.isSatisfiesExpression(node) ||
      ts.isTypeAssertionExpression(node)
    ) {
      return compileExpression(node.expression, scope);
    }
    if (ts.isNumericLiteral(node)) {
      return {
        text: getConstant(`Num(${printCodeExpression(getNumber(Number(node.text)))})`),
        isFresh: false,
      };
    }
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      return { text: getConstant(`Str(${getUnits(node.text)})`), isFresh: false };
    }
    if (node.kind === ts.SyntaxKind.TrueKeyword) return { text: "True", isFresh: false };
    if (node.kind === ts.SyntaxKind.FalseKeyword) return { text: "False", isFresh: false };
    if (node.kind === ts.SyntaxKind.NullKeyword) return { text: "Null", isFresh: false };
    if (ts.isIdentifier(node)) {
      const local = scope.locals.get(node.text);
      if (local !== undefined) return { text: local, isFresh: false };
      if (bindings.has(node.text)) return { text: `${scope.m}.${node.text}`, isFresh: false };
      return node.text === "undefined" && !functions.has(node.text)
        ? { text: "Undefined", isFresh: false }
        : undefined;
    }
    if (ts.isPropertyAccessExpression(node)) {
      const field =
        ts.isIdentifier(node.expression) && node.questionDotToken === undefined
          ? scope.fields?.get(node.expression.text)?.get(node.name.text)
          : undefined;
      if (field !== undefined) return { text: field, isFresh: false };
      const object = compileExpression(node.expression, scope);
      return node.questionDotToken !== undefined ||
        !ts.isIdentifier(node.name) ||
        object === undefined
        ? undefined
        : { text: `LGet(${object.text}, ${getUnits(node.name.text)})`, isFresh: false };
    }
    if (ts.isElementAccessExpression(node)) {
      const object = compileExpression(node.expression, scope);
      const key = compileExpression(node.argumentExpression, scope);
      return node.questionDotToken !== undefined || object === undefined || key === undefined
        ? undefined
        : { text: `LIndex(${object.text}, ${key.text})`, isFresh: false };
    }
    if (ts.isPrefixUnaryExpression(node)) {
      const operand = compileExpression(node.operand, scope);
      if (operand === undefined) return undefined;
      const operator = new Map([
        [ts.SyntaxKind.ExclamationToken, "LNot"],
        [ts.SyntaxKind.MinusToken, "LNegate"],
        [ts.SyntaxKind.PlusToken, "LPlus"],
      ]).get(node.operator);
      return operator === undefined
        ? undefined
        : { text: `${operator}(${operand.text})`, isFresh: false };
    }
    if (ts.isConditionalExpression(node)) {
      const condition = compileExpression(node.condition, scope);
      const whenTrue = compileExpression(node.whenTrue, scope);
      const whenFalse = compileExpression(node.whenFalse, scope);
      if (condition === undefined || whenTrue === undefined || whenFalse === undefined)
        return undefined;
      const name = fresh("c");
      return {
        text: `(LET ${name} == ${condition.text} IN IF ${name}.type = "bail" THEN LBail ELSE IF LTruthy(${name}) THEN ${whenTrue.text} ELSE ${whenFalse.text})`,
        isFresh: whenTrue.isFresh && whenFalse.isFresh,
      };
    }
    if (ts.isBinaryExpression(node)) {
      const kind = node.operatorToken.kind;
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
        [ts.SyntaxKind.EqualsEqualsEqualsToken, `LStrict(${left.text}, ${right.text})`],
        [ts.SyntaxKind.ExclamationEqualsEqualsToken, `LNot(LStrict(${left.text}, ${right.text}))`],
        [ts.SyntaxKind.EqualsEqualsToken, `LLoose(${left.text}, ${right.text})`],
        [ts.SyntaxKind.ExclamationEqualsToken, `LNot(LLoose(${left.text}, ${right.text}))`],
      ]).get(kind);
      if (equality !== undefined) return { text: equality, isFresh: false };
      const name = fresh("c");
      const isFresh = left.isFresh && right.isFresh;
      if (kind === ts.SyntaxKind.AmpersandAmpersandToken || kind === ts.SyntaxKind.BarBarToken) {
        const isAnd = kind === ts.SyntaxKind.AmpersandAmpersandToken;
        return {
          text: `(LET ${name} == ${left.text} IN IF ${name}.type = "bail" THEN LBail ELSE IF ${isAnd ? "" : "~"}LTruthy(${name}) THEN ${right.text} ELSE ${name})`,
          isFresh,
        };
      }
      if (kind === ts.SyntaxKind.QuestionQuestionToken) {
        return {
          text: `(LET ${name} == ${left.text} IN IF ${name}.type = "bail" THEN LBail ELSE IF ${name}.type \\in {"undefined", "null"} THEN ${right.text} ELSE ${name})`,
          isFresh,
        };
      }
      return undefined;
    }
    if (ts.isObjectLiteralExpression(node)) return compileObjectLiteral(node, scope, false);
    if (ts.isArrayLiteralExpression(node)) {
      if (node.elements.some(ts.isOmittedExpression)) return undefined;
      const parts: string[] = [];
      for (const [index, element] of node.elements.entries()) {
        if (ts.isSpreadElement(element)) {
          const spread = compileExpression(element.expression, scope);
          if (spread === undefined) return undefined;
          parts.push(`LSpreadElems(${spread.text})`);
        } else if (index === 0 || ts.isSpreadElement(node.elements[index - 1])) {
          const end = node.elements.findIndex(
            (other, otherIndex) => otherIndex > index && ts.isSpreadElement(other),
          );
          const owned = compileArguments(
            node.elements.slice(index, end === -1 ? undefined : end),
            scope,
            true,
          );
          if (owned === undefined) return undefined;
          parts.push(`<<${owned.join(", ")}>>`);
        }
      }
      return {
        text: `LArray(${parts.length === 0 ? "<<>>" : parts.join(" \\o ")})`,
        isFresh: true,
      };
    }
    if (ts.isCallExpression(node) && node.questionDotToken === undefined)
      return compileCall(node, scope);
    if (
      ts.isNewExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "Set" &&
      isRealmGlobal("Set", scope) &&
      (node.arguments ?? []).length <= 1
    ) {
      const source = node.arguments?.[0];
      const values =
        source === undefined
          ? { text: "Undefined", isFresh: false }
          : (compileIterator(source, scope) ?? compileExpression(source, scope));
      return values === undefined ? undefined : { text: `LNewSet(${values.text})`, isFresh: true };
    }
    return undefined;
  };

  const getPath = (
    node: ts.Expression,
    scope: Scope,
  ): { root: string; keys: string[] } | undefined => {
    if (
      ts.isParenthesizedExpression(node) ||
      ts.isNonNullExpression(node) ||
      ts.isAsExpression(node)
    ) {
      return getPath(node.expression, scope);
    }
    if (ts.isIdentifier(node)) {
      return isBinding(node.text, scope) ? { root: node.text, keys: [] } : undefined;
    }
    if (
      ts.isPropertyAccessExpression(node) &&
      node.questionDotToken === undefined &&
      ts.isIdentifier(node.name)
    ) {
      const base = getPath(node.expression, scope);
      return base === undefined
        ? undefined
        : { root: base.root, keys: [...base.keys, `Str(${getUnits(node.name.text)})`] };
    }
    if (ts.isElementAccessExpression(node) && node.questionDotToken === undefined) {
      const base = getPath(node.expression, scope);
      const key = compileExpression(node.argumentExpression, scope);
      return base === undefined || key === undefined
        ? undefined
        : { root: base.root, keys: [...base.keys, key.text] };
    }
    return undefined;
  };

  const updatePath = (
    path: { root: string; keys: string[] },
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

  const getPathRoot = (node: ts.Expression): { root: string; depth: number } | undefined => {
    if (
      ts.isParenthesizedExpression(node) ||
      ts.isNonNullExpression(node) ||
      ts.isAsExpression(node)
    ) {
      return getPathRoot(node.expression);
    }
    if (ts.isIdentifier(node)) return { root: node.text, depth: 0 };
    if (!ts.isPropertyAccessExpression(node) && !ts.isElementAccessExpression(node))
      return undefined;
    const base = getPathRoot(node.expression);
    return base === undefined ? undefined : { root: base.root, depth: base.depth + 1 };
  };

  const getChange = (node: ts.Node): { root: string; depth: number } | "any" | undefined => {
    if (
      ts.isBinaryExpression(node) &&
      (node.operatorToken.kind === ts.SyntaxKind.EqualsToken ||
        COMPOUND.has(node.operatorToken.kind))
    ) {
      if (ts.isIdentifier(node.left)) return undefined;
      const target = getPathRoot(node.left);
      return target === undefined ? "any" : { root: target.root, depth: target.depth - 1 };
    }
    if (
      (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
      (node.operator === ts.SyntaxKind.PlusPlusToken ||
        node.operator === ts.SyntaxKind.MinusMinusToken)
    ) {
      if (ts.isIdentifier(node.operand)) return undefined;
      const target = getPathRoot(node.operand);
      return target === undefined ? "any" : { root: target.root, depth: target.depth - 1 };
    }
    if (ts.isDeleteExpression(node)) return "any";
    if (!ts.isCallExpression(node)) return undefined;
    if (ts.isIdentifier(node.expression) && functions.has(node.expression.text)) {
      return compileFunction(node.expression.text)?.isPure === true ? undefined : "any";
    }
    if (
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.name) &&
      MUTATORS.has(node.expression.name.text)
    ) {
      return getPathRoot(node.expression.expression) ?? "any";
    }
    return undefined;
  };

  const isChangedAfter = (body: ts.Node, position: number, root: string, depth: number) => {
    const isChanged = (node: ts.Node): boolean => {
      if (node.getStart() >= position) {
        const change = getChange(node);
        if (
          change === "any" ||
          (change !== undefined &&
            (!bindings.has(change.root) || (change.root === root && change.depth >= depth)))
        ) {
          return true;
        }
      }
      return ts.forEachChild(node, isChanged) ?? false;
    };
    return isChanged(body);
  };

  const isReadAfter = (body: ts.Node, position: number, name: string) => {
    const isRead = (node: ts.Node): boolean =>
      (ts.isIdentifier(node) && node.text === name && node.getStart() >= position) ||
      (ts.forEachChild(node, isRead) ?? false);
    return isRead(body);
  };

  const isDeclaredOnce = (body: ts.Node, name: string) => {
    let innerCount = 0;
    const visit = (node: ts.Node): void => {
      if (
        (ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isBindingElement(node)) &&
        ts.isIdentifier(node.name) &&
        node.name.text === name
      ) {
        innerCount += 1;
      }
      ts.forEachChild(node, visit);
    };
    visit(body);
    return innerCount === 1;
  };

  const isExiting = (statement: ts.Statement): boolean =>
    ts.isReturnStatement(statement) ||
    (ts.isBlock(statement) && statement.statements.some(isExiting)) ||
    (ts.isIfStatement(statement) &&
      statement.elseStatement !== undefined &&
      isExiting(statement.thenStatement) &&
      isExiting(statement.elseStatement));

  const result = (mName: string, wName: string, value: string) =>
    `[type |-> "ok", m |-> ${mName}, w |-> ${wName}, v |-> ${value}]`;

  const compileStatements = (
    statements: readonly ts.Statement[],
    scope: Scope,
    rest: Rest,
    state: { isPure: boolean; isFresh: boolean },
  ): string | undefined => {
    if (statements.length === 0) return rest(scope.m, scope.w);
    const statement = statements[0];
    const after = statements.slice(1);
    const next: Rest = (mName, wName) =>
      compileStatements(after, { ...scope, m: mName, w: wName }, rest, state);
    if (ts.isEmptyStatement(statement)) return next(scope.m, scope.w);
    if (ts.isReturnStatement(statement)) {
      const value =
        statement.expression === undefined
          ? { text: "Undefined", isFresh: false }
          : compileExpression(statement.expression, scope);
      if (value === undefined) return undefined;
      const local =
        statement.expression !== undefined && ts.isIdentifier(statement.expression)
          ? scope.locals.get(statement.expression.text)
          : undefined;
      if (!value.isFresh && (local === undefined || !scope.fresh.has(local))) state.isFresh = false;
      const name = fresh("v");
      return `LET ${name} == ${value.text} IN IF ${name}.type = "bail" THEN LBail ELSE ${result(scope.m, scope.w, name)}`;
    }
    if (ts.isBlock(statement)) {
      return compileStatements(
        statement.statements,
        scope,
        (mName, wName) => next(mName, wName),
        state,
      );
    }
    if (ts.isVariableStatement(statement)) {
      const isBlockScoped = (statement.declarationList.flags & ts.NodeFlags.BlockScoped) !== 0;
      const declarations = statement.declarationList.declarations;
      if (
        !isBlockScoped ||
        declarations.some(
          (declaration) =>
            !ts.isIdentifier(declaration.name) || declaration.initializer === undefined,
        )
      ) {
        return undefined;
      }
      const locals = new Map(scope.locals);
      const held = new Set(scope.fresh);
      const lines: string[] = [];
      for (const declaration of declarations) {
        const initializer = getPresent(declaration.initializer);
        const inner = { ...scope, locals };
        const value = compileExpression(initializer, inner);
        if (value === undefined) return undefined;
        const name = fresh("l");
        const text = getIdentifierText(declaration.name);
        const path = value.isFresh ? undefined : getPath(initializer, inner);
        const isHeld =
          value.isFresh ||
          (path !== undefined &&
            !isChangedAfter(scope.body, statement.getEnd(), path.root, path.keys.length));
        lines.push(`${name} == ${isHeld ? value.text : `LOwn(${value.text})`}`);
        if (value.isFresh && isDeclaredOnce(scope.body, text)) held.add(name);
        locals.set(text, name);
      }
      const body = compileStatements(after, { ...scope, locals, fresh: held }, rest, state);
      const names = [...locals.values()].slice(scope.locals.size);
      return body === undefined
        ? undefined
        : `LET ${lines.join("\n      ")}\n  IN IF ${names.map((name) => `${name}.type = "bail"`).join(" \\/ ")} THEN LBail ELSE\n  ${body}`;
    }
    if (ts.isIfStatement(statement)) {
      const condition = compileExpression(statement.expression, scope);
      if (condition === undefined) return undefined;
      const name = fresh("c");
      const isJoined =
        !isExiting(statement.thenStatement) ||
        (statement.elseStatement !== undefined && !isExiting(statement.elseStatement));
      const joined = fresh("j");
      const branchRest: Rest = isJoined
        ? (mName, wName) => `[type |-> "next", m |-> ${mName}, w |-> ${wName}, v |-> Undefined]`
        : next;
      const whenTrue = compileStatements([statement.thenStatement], scope, branchRest, state);
      const whenFalse =
        statement.elseStatement === undefined
          ? branchRest(scope.m, scope.w)
          : compileStatements([statement.elseStatement], scope, branchRest, state);
      if (whenTrue === undefined || whenFalse === undefined) return undefined;
      const choice = `LET ${name} == ${condition.text} IN IF ${name}.type = "bail" THEN LBail ELSE IF LTruthy(${name}) THEN\n  ${whenTrue}\n  ELSE\n  ${whenFalse}`;
      if (!isJoined) return choice;
      const tail = next(`${joined}.m`, `${joined}.w`);
      return tail === undefined
        ? undefined
        : `LET ${joined} == ${choice}\n  IN IF ${joined}.type # "next" THEN ${joined} ELSE\n  ${tail}`;
    }
    if (ts.isExpressionStatement(statement)) {
      return compileEffect(statement.expression, scope, next, state);
    }
    return undefined;
  };

  const compileEffect = (
    node: ts.Expression,
    scope: Scope,
    next: Rest,
    state: { isPure: boolean; isFresh: boolean },
  ): string | undefined => {
    const written = (mName: string) => {
      state.isPure = false;
      return next(mName, "TRUE");
    };
    if (ts.isParenthesizedExpression(node))
      return compileEffect(node.expression, scope, next, state);
    if (ts.isBinaryExpression(node)) {
      const kind = node.operatorToken.kind;
      const operator = COMPOUND.get(kind);
      if (kind !== ts.SyntaxKind.EqualsToken && operator === undefined) return undefined;
      const value = compileExpression(node.right, scope);
      const target = node.left;
      if (value === undefined) return undefined;
      const local = ts.isIdentifier(node.right) ? scope.locals.get(node.right.text) : undefined;
      const isGiven =
        local !== undefined &&
        ts.isIdentifier(node.right) &&
        scope.fresh.has(local) &&
        !isReadAfter(scope.body, node.getEnd(), node.right.text);
      const owned = value.isFresh || isGiven ? value.text : `LOwn(${value.text})`;
      if (ts.isIdentifier(target)) {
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
        ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target)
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
    if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) {
      const delta =
        node.operator === ts.SyntaxKind.PlusPlusToken
          ? 1
          : node.operator === ts.SyntaxKind.MinusMinusToken
            ? -1
            : 0;
      if (delta === 0) return undefined;
      const target = node.operand;
      if (ts.isIdentifier(target)) {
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
    if (ts.isCallExpression(node) && node.questionDotToken === undefined) {
      const callee = getCallee(node.expression, scope);
      const functionNode = ts.isIdentifier(node.expression)
        ? functions.get(node.expression.text)
        : undefined;
      if (callee !== undefined && functionNode !== undefined) {
        const args = compileArguments(node.arguments, scope, !callee.isPure);
        if (args === undefined || args.length > functionNode.parameters.length) return undefined;
        const padded = [
          ...args,
          ...functionNode.parameters.slice(args.length).map(() => "Undefined"),
        ];
        const name = fresh("r");
        if (!callee.isPure) state.isPure = false;
        const body = next(`${name}.m`, `${name}.w`);
        return body === undefined
          ? undefined
          : `LET ${name} == ${callee.operator}(${[scope.m, scope.w, ...padded].join(", ")}) IN IF ${name}.type = "bail" THEN LBail ELSE\n  ${body}`;
      }
      if (ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.name)) {
        const method = node.expression.name.text;
        const path = getPath(node.expression.expression, scope);
        const values = node.arguments.map((argument) => compileExpression(argument, scope));
        const args = values.some((value) => value === undefined)
          ? undefined
          : values.map((value) =>
              value === undefined || value.isFresh ? (value?.text ?? "") : `LOwn(${value.text})`,
            );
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
    const body = next(scope.m, scope.w);
    return body === undefined
      ? undefined
      : `LET ${name} == ${value.text} IN IF ${name}.type = "bail" THEN LBail ELSE\n  ${body}`;
  };

  const plainCompiled = new Map<string, PlainFunction | undefined>();
  const plainCompiling: PlainFunction[] = [];

  const compilePlain = (
    node: ts.Expression,
    locals: ReadonlyMap<string, string>,
  ): PlainValue | undefined => {
    if (
      ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isNonNullExpression(node) ||
      ts.isSatisfiesExpression(node)
    ) {
      return compilePlain(node.expression, locals);
    }
    if (ts.isNumericLiteral(node)) {
      const value = Number(node.text);
      return Number.isInteger(value) && value < PLAIN_LIMIT
        ? { text: String(value), kind: "int" }
        : undefined;
    }
    if (node.kind === ts.SyntaxKind.TrueKeyword) return { text: "1", kind: "bool" };
    if (node.kind === ts.SyntaxKind.FalseKeyword) return { text: "0", kind: "bool" };
    if (ts.isIdentifier(node)) {
      const local = locals.get(node.text);
      return local === undefined ? undefined : { text: local, kind: "int" };
    }
    if (ts.isPrefixUnaryExpression(node)) {
      const operand = compilePlain(node.operand, locals);
      if (node.operator === ts.SyntaxKind.MinusToken && operand?.kind === "int") {
        return { text: `PlainNeg(${operand.text})`, kind: "int" };
      }
      return node.operator === ts.SyntaxKind.ExclamationToken && operand?.kind === "bool"
        ? { text: `PlainNot(${operand.text})`, kind: "bool" }
        : undefined;
    }
    if (ts.isConditionalExpression(node)) {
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
    if (ts.isBinaryExpression(node)) {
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
        (kind === ts.SyntaxKind.EqualsEqualsEqualsToken ||
          kind === ts.SyntaxKind.ExclamationEqualsEqualsToken) &&
        left.kind === right.kind
      ) {
        const equal = `PlainEqual(${left.text}, ${right.text})`;
        return {
          text: kind === ts.SyntaxKind.EqualsEqualsEqualsToken ? equal : `PlainNot(${equal})`,
          kind: "bool",
        };
      }
      if (
        (kind === ts.SyntaxKind.AmpersandAmpersandToken || kind === ts.SyntaxKind.BarBarToken) &&
        left.kind === "bool" &&
        right.kind === "bool"
      ) {
        const name = fresh("pc");
        const stop = kind === ts.SyntaxKind.AmpersandAmpersandToken ? 0 : 1;
        return {
          text: `(LET ${name} == ${left.text} IN IF ${name} = PlainBail \\/ ${name} = ${stop} THEN ${name} ELSE ${right.text})`,
          kind: "bool",
        };
      }
      return undefined;
    }
    if (!ts.isCallExpression(node) || node.questionDotToken !== undefined) return undefined;
    const quotient = node.arguments[0];
    if (
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === "Math" &&
      !locals.has("Math") &&
      !bindings.has("Math") &&
      !functions.has("Math") &&
      node.expression.name.text === "floor" &&
      node.arguments.length === 1 &&
      quotient !== undefined &&
      ts.isBinaryExpression(quotient) &&
      quotient.operatorToken.kind === ts.SyntaxKind.SlashToken
    ) {
      const dividend = compilePlain(quotient.left, locals);
      const divisor = compilePlain(quotient.right, locals);
      return dividend?.kind === "int" && divisor?.kind === "int"
        ? { text: `PlainFloorDiv(${dividend.text}, ${divisor.text})`, kind: "int" }
        : undefined;
    }
    const callee = ts.isIdentifier(node.expression) ? node.expression.text : undefined;
    if (callee === undefined || locals.has(callee) || bindings.has(callee)) return undefined;
    const plain = compilePlainFunction(callee);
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

  const compilePlainFunction = (name: string): PlainFunction | undefined => {
    if (plainCompiled.has(name)) return plainCompiled.get(name);
    const innermost = plainCompiling.at(-1);
    if (innermost?.name === name) {
      innermost.isRecursive = true;
      return innermost;
    }
    if (plainCompiling.some((entry) => entry.name === name)) return undefined;
    const functionNode = functions.get(name);
    const body = functionNode?.body;
    if (
      functionNode === undefined ||
      body === undefined ||
      functionNode.asteriskToken !== undefined ||
      (ts.getModifiers(functionNode) ?? []).length > 0 ||
      functionNode.parameters.some(
        (parameter) =>
          !ts.isIdentifier(parameter.name) ||
          parameter.initializer !== undefined ||
          parameter.dotDotDotToken !== undefined ||
          parameter.questionToken !== undefined,
      )
    ) {
      plainCompiled.set(name, undefined);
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
        name,
        operator: fresh("Plain"),
        arity: params.length,
        kind,
        isRecursive: false,
      };
      plainCompiling.push(entry);
      const value = ts.isBlock(body)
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
      plainCompiled.set(name, entry);
      return entry;
    }
    plainCompiled.set(name, undefined);
    return undefined;
  };

  const compilePlainReturns = (
    statements: readonly ts.Statement[],
    locals: ReadonlyMap<string, string>,
  ): PlainValue | undefined => {
    const [first, ...rest] = statements;
    if (first === undefined) return undefined;
    if (ts.isReturnStatement(first)) {
      return rest.length === 0 && first.expression !== undefined
        ? compilePlain(first.expression, locals)
        : undefined;
    }
    if (!ts.isIfStatement(first)) return undefined;
    const condition = compilePlain(first.expression, locals);
    const branch = (statement: ts.Statement | undefined) =>
      statement === undefined
        ? compilePlainReturns(rest, locals)
        : compilePlainReturns(ts.isBlock(statement) ? statement.statements : [statement], locals);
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

  const compileBody = (
    functionNode: FunctionNode,
    scope: Scope,
    state: { isPure: boolean; isFresh: boolean },
  ) => {
    const body = functionNode.body;
    if (body === undefined) return undefined;
    if (ts.isBlock(body)) {
      return compileStatements(
        body.statements,
        scope,
        (mName, wName) => {
          state.isFresh = false;
          return result(mName, wName, "Undefined");
        },
        state,
      );
    }
    const value = compileExpression(body, scope);
    const vName = fresh("v");
    if (value?.isFresh !== true) state.isFresh = false;
    return value === undefined
      ? undefined
      : `LET ${vName} == ${value.text} IN IF ${vName}.type = "bail" THEN LBail ELSE ${result("m", "w", vName)}`;
  };

  const twins = new Map<string, Twin | undefined>();
  const getTwin = (name: string): Twin | undefined => {
    if (twins.has(name)) return twins.get(name);
    twins.set(name, undefined);
    const functionNode = functions.get(name);
    const generic = compiled.get(name);
    if (
      functionNode === undefined ||
      generic === undefined ||
      compiling.some((entry) => entry.name === name)
    ) {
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
      m: "m",
      w: "w",
      body: functionNode,
      fresh: new Set(),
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
    twins.set(name, twin);
    return twin;
  };

  const compileFunction = (name: string): Compiled | undefined => {
    if (compiled.has(name)) return compiled.get(name);
    const innermost = compiling.at(-1);
    if (innermost?.name === name) {
      innermost.isRecursive = true;
      return { operator: innermost.operator, isPure: true, isFresh: false };
    }
    if (compiling.some((entry) => entry.name === name)) return undefined;
    const functionNode = functions.get(name);
    compiled.set(name, undefined);
    if (
      functionNode === undefined ||
      functionNode.asteriskToken !== undefined ||
      (ts.getModifiers(functionNode) ?? []).some(
        (modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword,
      )
    ) {
      return undefined;
    }
    const usesThis = (node: ts.Node): boolean =>
      node.kind === ts.SyntaxKind.ThisKeyword ||
      (ts.isIdentifier(node) && node.text === "arguments") ||
      ((!ts.isFunctionLike(node) || node === functionNode) &&
        (ts.forEachChild(node, usesThis) ?? false));
    if (
      functionNode.parameters.some(
        (parameter) =>
          !ts.isIdentifier(parameter.name) ||
          parameter.initializer !== undefined ||
          parameter.dotDotDotToken !== undefined,
      ) ||
      usesThis(functionNode)
    ) {
      return undefined;
    }
    const params = functionNode.parameters.map(() => fresh("p"));
    const operator = fresh("Native");
    const entry = { name, operator, isRecursive: false };
    compiled.delete(name);
    compiling.push(entry);
    const scope: Scope = {
      m: "m",
      w: "w",
      body: functionNode,
      fresh: new Set(),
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
      compiled.set(name, undefined);
      return undefined;
    }
    const formals = ["m", "w", ...params];
    const plain = params.length === 0 ? undefined : compilePlainFunction(name);
    const plainValue = fresh("pv");
    const plainText =
      plain === undefined
        ? text
        : `LET ${plainValue} == IF ${params.map((param) => `${param}.type = "number" /\\ ${param}.value.k = "int"`).join(" /\\ ")} THEN ${plain.operator}(${params.map((param) => `${param}.value.i`).join(", ")}) ELSE PlainBail IN\n  IF ${plainValue} = PlainBail THEN ${text} ELSE ${result("m", "w", plain.kind === "int" ? `Num(NumIntNum(${plainValue}))` : `IF ${plainValue} = 1 THEN True ELSE False`)}`;
    if (entry.isRecursive)
      definitions.push(`RECURSIVE ${operator}(${formals.map(() => "_").join(", ")})`);
    definitions.push(`${operator}(${formals.join(", ")}) ==\n  ${plainText}`);
    const done = { operator, isPure: state.isPure, isFresh: state.isFresh && !entry.isRecursive };
    compiled.set(name, done);
    return done;
  };

  const getExpressionOperator = (node: ts.Expression, parameters: string[]) => {
    const params = parameters.map(() => fresh("p"));
    const scope: Scope = {
      m: "m",
      w: "w",
      body: node,
      fresh: new Set(),
      locals: new Map(parameters.map((parameter, index) => [parameter, params[index]])),
    };
    const value = compileExpression(node, scope);
    if (value === undefined) return undefined;
    const operator = fresh("Native");
    const vName = fresh("v");
    definitions.push(
      `${operator}(${["m", "w", ...params].join(", ")}) ==\n  LET ${vName} == ${value.text} IN IF ${vName}.type = "bail" THEN LBail ELSE ${result("m", "w", vName)}`,
    );
    return operator;
  };

  return {
    definitions,
    getOperator: (name) => compileFunction(name)?.operator,
    getExpressionOperator,
  };
};
