import ts from "@typescript/typescript6";
import { TlaTypeScriptError } from "../errors";
import { getPresent } from "../get-present";
import { hasModifier, isTypeReference } from "./context";
import { createNames, type Names } from "./names";
import { getTags } from "./spec/tags";
import {
  formatProofString,
  getDomain,
  getIndexValueType,
  isBooleanType,
  isNumberType,
  isPrimitiveType,
  isSetType,
  isStringType,
} from "./proof-domains";
import { hasLooseCheck } from "./proof-checks";
import type { Lengths } from "./proof-lengths";
import {
  applyEffect,
  closeDelta,
  closeValue,
  getEffectDelta,
  getLoopEffect,
  getOnceEffect,
  getRangeDomain,
  getSequenced,
  isDependent,
  mentions,
  type Carried,
  type Delta,
  type LoopEffect,
  type LoopRange,
} from "./proof-loops";
import {
  PROOF_NAMES,
  type Action,
  type Definition,
  type Operator,
  type Parameter,
} from "./proof-module";
import {
  ANY_SHAPE,
  copyEnvironment,
  extendShape,
  formatTree,
  getCondition,
  getHeldShape,
  getLeaves,
  hasExit,
  isOwnLabel,
  isUnder,
  leaf,
  mapLeaves,
  mergePicked,
  mergeTree,
  prune,
  runAfter,
  runThen,
  withFunction,
  withValue,
  type Closure,
  type Environment,
  type FunctionNode,
  type Leaf,
  type Tree,
} from "./proof-tree";
import {
  ATOM,
  AT_LEAST,
  AT_MOST,
  CONCATENATION,
  CONDITIONAL,
  CONJUNCTION,
  DIFFERENCE,
  DISJUNCTION,
  EMPTY_SET,
  EQUAL,
  FALSE,
  LESS,
  LINE_WIDTH,
  MEMBER,
  MINUS,
  MORE,
  PLUS,
  POWER,
  PREFIX_DOMAIN,
  PREFIX_MINUS,
  TIMES,
  TRUE,
  UNEQUAL,
  UNION,
  atom,
  formatEquated,
  formatLets,
  formatValue,
  getApplication,
  getArithmetic,
  getBinary,
  getConditional,
  getConstant,
  getEqual,
  getLength,
  getNegation,
  getNot,
  getNumber,
  getOr,
  getQuantified,
  getRead,
  getTuple,
  getTyped,
  simple,
  wrap,
  type BinaryOperator,
  type Binding,
  type BoundedWrite,
  type Value,
} from "./proof-values";

const Kind = ts.SyntaxKind;

export interface StateVariable {
  symbol: ts.Symbol;
  name: string;
  node: ts.VariableDeclaration;
  type: ts.Type;
}

export interface ProofConstant {
  symbol: ts.Symbol;
  name: string;
  node: ts.VariableDeclaration;
}

export interface ProofFunction {
  symbol: ts.Symbol;
  name: string;
  node: FunctionNode;
  isExported: boolean;
  isWriting: boolean;
  reads: ReadonlySet<ts.Symbol>;
}

export interface ProofModule {
  checker: ts.TypeChecker;
  variables: readonly StateVariable[];
  constants: ReadonlyMap<ts.Symbol, ProofConstant>;
  functions: ReadonlyMap<ts.Symbol, ProofFunction>;
  /** The names the module defines at its top level, which a parameter or a bound name avoids. */
  takenNames: ReadonlySet<string>;
  written: ReadonlySet<ts.Symbol>;
  lengths: ReadonlyMap<ts.Symbol, Lengths>;
  /** Whether a method such as forEach may pass over the gap that a write past the end of an array leaves. */
  isSkippingGaps: boolean;
}

interface Loop {
  iterationScopes: readonly ts.Node[];
  reads: Map<ts.Symbol, ts.Node>;
  outerCarried: ReadonlyMap<ts.Symbol, Carried>;
  parent: Loop | undefined;
}

interface Scope {
  environment: Environment;
  names: Names;
  lets: Binding[];
  writableScopes: readonly ts.Node[] | undefined;
  loop: Loop | undefined;
}

type PathKey =
  | { kind: "field"; name: string }
  | { kind: "index"; value: Value }
  | { kind: "element"; value: Value; index: Value; isLoose: boolean };

type Target =
  | {
      kind: "value";
      symbol: ts.Symbol;
      root: Value;
      keys: PathKey[];
      /** The path as an alias shape, for a target rooted at a state variable. */
      shape: string | undefined;
      isFresh: boolean;
      isImport: boolean;
    }
  | { kind: "carried"; symbol: ts.Symbol; isImport: boolean };

interface Mutation {
  environment: Environment;
  value: Value | undefined;
}

type Callable =
  | { kind: "function"; proofFunction: ProofFunction }
  | { kind: "closure"; closure: Closure };

type Argument = { kind: "node"; node: ts.Expression } | { kind: "value"; value: Value };

type Bound = { kind: "closure"; closure: Closure } | { kind: "value"; value: Value };

interface Counting {
  symbol: ts.Symbol;
  low: Value;
  high: Value;
  isDescending: boolean;
  iterations: Value;
}

interface Iteration {
  node: ts.Node;
  range: LoopRange;
  name: string;
  dependencies: readonly ts.Symbol[];
  bind: (environment: Environment) => Environment;
  run: (scope: Scope) => Tree;
}

type Segment = { kind: "spread"; value: Value } | { kind: "elements"; values: Value[] };

const UNROLL_LIMIT = 64;

const RELATIONS = new Map<ts.SyntaxKind, BinaryOperator>([
  [Kind.LessThanToken, LESS],
  [Kind.LessThanEqualsToken, AT_MOST],
  [Kind.GreaterThanToken, MORE],
  [Kind.GreaterThanEqualsToken, AT_LEAST],
]);

const ARITHMETIC = new Map<ts.SyntaxKind, BinaryOperator>([
  [Kind.PlusToken, PLUS],
  [Kind.MinusToken, MINUS],
  [Kind.AsteriskToken, TIMES],
  [Kind.AsteriskAsteriskToken, POWER],
]);

const COMPOUND = new Map<ts.SyntaxKind, ts.SyntaxKind>([
  [Kind.PlusEqualsToken, Kind.PlusToken],
  [Kind.MinusEqualsToken, Kind.MinusToken],
  [Kind.AsteriskEqualsToken, Kind.AsteriskToken],
  [Kind.PercentEqualsToken, Kind.PercentToken],
  [Kind.AsteriskAsteriskEqualsToken, Kind.AsteriskAsteriskToken],
]);

export const MUTATORS: ReadonlySet<string> = new Set([
  "push",
  "pop",
  "shift",
  "unshift",
  "add",
  "delete",
  "clear",
]);

const ZERO = getNumber(0n);

const ONE = getNumber(1n);

export const describe = (node: ts.Node) => {
  const text = node.getText().replace(/\s+/g, " ");
  return text.length > 40 ? `${text.slice(0, 37)}...` : text;
};

const countArguments = (count: number) => `${count} argument${count === 1 ? "" : "s"}`;

const getFunctionName = (node: FunctionNode) =>
  ts.isFunctionDeclaration(node)
    ? (node.name?.text ?? "default")
    : ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name)
      ? node.parent.name.text
      : ts.isExportAssignment(node.parent)
        ? "default"
        : "a function";

const formatKeys = (keys: readonly PathKey[]) =>
  keys.map((key) => (key.kind === "field" ? `.${key.name}` : `[${key.value.text}]`)).join("");

const getShape = (name: string, keys: readonly PathKey[]) =>
  `${name}${keys.map((key) => (key.kind === "field" ? `.${key.name}` : "[]")).join("")}`;

export const getReturnedExpressions = (node: FunctionNode): (ts.Expression | undefined)[] => {
  const body = node.body;
  if (body === undefined) return [undefined];
  if (!ts.isBlock(body)) return [body];
  const returned: (ts.Expression | undefined)[] = [];
  const visit = (inner: ts.Node) => {
    if (ts.isReturnStatement(inner)) returned.push(inner.expression);
    if (!ts.isFunctionLike(inner)) ts.forEachChild(inner, visit);
  };
  ts.forEachChild(body, visit);
  return returned;
};

const isWithin = (node: ts.Node, container: ts.Node) =>
  node.getSourceFile() === container.getSourceFile() &&
  node.pos >= container.pos &&
  node.end <= container.end;

export const skipOuter = (node: ts.Expression): ts.Expression =>
  ts.isParenthesizedExpression(node) ||
  ts.isAsExpression(node) ||
  ts.isNonNullExpression(node) ||
  ts.isSatisfiesExpression(node) ||
  ts.isTypeAssertionExpression(node)
    ? skipOuter(node.expression)
    : node;

const getUse = (node: ts.Node): ts.Node => {
  const parent = node.parent;
  return (ts.isParenthesizedExpression(parent) ||
    ts.isAsExpression(parent) ||
    ts.isNonNullExpression(parent) ||
    ts.isSatisfiesExpression(parent) ||
    ts.isTypeAssertionExpression(parent)) &&
    parent.expression === node
    ? getUse(parent)
    : node;
};

const isEscaping = (node: ts.Node) => {
  const use = getUse(node);
  const parent = use.parent;
  return !(
    ((ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent)) &&
      parent.expression === use) ||
    (ts.isSpreadElement(parent) && ts.isArrayLiteralExpression(parent.parent)) ||
    ts.isSpreadAssignment(parent) ||
    ((ts.isForOfStatement(parent) || ts.isForInStatement(parent)) && parent.expression === use)
  );
};

const joinDefinition = (signature: string, body: string) =>
  body.includes("\n") || signature.length + body.length + 4 > LINE_WIDTH
    ? `${signature} ==\n  ${body}`
    : `${signature} == ${body}`;

const isLiteral = (value: Value) =>
  value.constant !== undefined && value.isSimple === true && !/^[A-Za-z_]/.test(value.text);

const isBooleanLiteral = (value: Value) => value === TRUE || value === FALSE;

const getFolded = (
  value: Value,
  operands: readonly Value[],
  constant: bigint | boolean | string | undefined,
  node: ts.Node,
): Value => {
  if (constant === undefined) return value;
  return operands.every((operand) => isLiteral(operand) || isBooleanLiteral(operand))
    ? getConstant(constant, node)
    : { ...value, constant };
};

const getFloorQuotient = (dividend: bigint, divisor: bigint) => {
  const quotient = dividend / divisor;
  return quotient * divisor !== dividend && dividend < 0n !== divisor < 0n
    ? quotient - 1n
    : quotient;
};

const isFunctionType = (type: ts.Type): boolean =>
  type.getCallSignatures().length > 0 || (type.isUnion() && type.types.some(isFunctionType));

export const getValueSymbol = (checker: ts.TypeChecker, symbol: ts.Symbol | undefined) =>
  symbol !== undefined && symbol.flags & ts.SymbolFlags.Alias
    ? checker.getAliasedSymbol(symbol)
    : symbol;

export interface ListedExport {
  /** The name of the export, after the names of the namespaces that hold it. */
  path: string;
  symbol: ts.Symbol;
}

const getNamespace = (checker: ts.TypeChecker, symbol: ts.Symbol) => {
  const file = getValueSymbol(checker, symbol)?.valueDeclaration;
  return file !== undefined && ts.isSourceFile(file) ? file : undefined;
};

export const listExports = (
  file: ts.SourceFile,
  checker: ts.TypeChecker,
  holders: readonly ts.SourceFile[] = [file],
): ListedExport[] => {
  const module = checker.getSymbolAtLocation(file);
  return (module === undefined ? [] : checker.getExportsOfModule(module)).flatMap((symbol) => {
    const namespace = getNamespace(checker, symbol);
    if (namespace === undefined) return [{ path: symbol.name, symbol }];
    if (namespace.isDeclarationFile || holders.includes(namespace)) return [];
    return listExports(namespace, checker, [...holders, namespace]).map((held) => ({
      path: `${symbol.name}.${held.path}`,
      symbol: held.symbol,
    }));
  });
};

export const listMarkedExports = (file: ts.SourceFile, checker: ts.TypeChecker) =>
  listExports(file, checker).flatMap((listed) => {
    const node = getValueSymbol(checker, listed.symbol)?.declarations?.[0];
    const tags = node === undefined ? new Map<string, string>() : getTags(node);
    return node === undefined || tags.size === 0 ? [] : [{ name: listed.path, node, tags }];
  });

export const createTranslator = (module: ProofModule) => {
  const checker = module.checker;
  const definitions: Definition[] = [];
  const compiled = new Map<ts.Symbol, Operator>();
  const constantValues = new Map<ts.Symbol, Value>();
  const compiling = new Set<ts.Symbol>();
  const inlining: FunctionNode[] = [];
  const variableSymbols = new Map(module.variables.map((variable) => [variable.symbol, variable]));
  const stateValues: ReadonlyMap<ts.Symbol, Value> = new Map(
    module.variables.map((variable) => [variable.symbol, getTyped(simple(variable.name))]),
  );

  const getSymbol = (node: ts.Node) =>
    getValueSymbol(
      checker,
      ts.isShorthandPropertyAssignment(node.parent) && node.parent.name === node
        ? checker.getShorthandAssignmentValueSymbol(node.parent)
        : checker.getSymbolAtLocation(node),
    );

  const getType = (node: ts.Node) => checker.getTypeAtLocation(node);

  const isArray = (node: ts.Node) => {
    const type = getType(node);
    return checker.isArrayType(type) || checker.isTupleType(type);
  };

  const isRecordMap = (node: ts.Node) => getIndexValueType(checker, getType(node)) !== undefined;

  const isGlobal = (node: ts.Expression, name: string) =>
    ts.isIdentifier(node) &&
    node.text === name &&
    getSymbol(node)?.valueDeclaration?.getSourceFile().isDeclarationFile === true;

  const isModuleSymbol = (symbol: ts.Symbol | undefined) =>
    symbol !== undefined &&
    (symbol.flags & ts.SymbolFlags.ValueModule) !== 0 &&
    symbol.valueDeclaration !== undefined &&
    ts.isSourceFile(symbol.valueDeclaration);

  const getNamespaceMember = (node: ts.Expression) =>
    ts.isPropertyAccessExpression(node) &&
    ts.isIdentifier(node.expression) &&
    ts.isIdentifier(node.name) &&
    isModuleSymbol(getSymbol(node.expression))
      ? node.name
      : undefined;

  const isDeclaredWithin = (symbol: ts.Symbol, container: ts.Node) => {
    const declaration = symbol.valueDeclaration;
    return declaration !== undefined && isWithin(declaration, container);
  };

  const createFunctionNames = () => createNames(new Set([...PROOF_NAMES, ...module.takenNames]));

  const createEnvironment = (values: Map<ts.Symbol, Value>): Environment => ({
    values,
    functions: new Map(),
    carried: new Map(),
    returned: undefined,
    returnedClosure: undefined,
  });

  const createScope = (
    values: Map<ts.Symbol, Value>,
    names: Names,
    writableScopes: readonly ts.Node[] | undefined,
  ): Scope => ({
    environment: createEnvironment(values),
    names,
    lets: [],
    writableScopes,
    loop: undefined,
  });

  const withEnvironment = (scope: Scope, environment: Environment): Scope => ({
    ...scope,
    environment,
  });

  const getInnerScope = (scope: Scope, environment: Environment, node: FunctionNode): Scope => ({
    environment,
    names: scope.names,
    lets: scope.lets,
    writableScopes:
      scope.writableScopes === undefined ? undefined : [...scope.writableScopes, node],
    loop:
      scope.loop === undefined
        ? undefined
        : { ...scope.loop, iterationScopes: [...scope.loop.iterationScopes, node] },
  });

  const bindValue = (symbol: ts.Symbol, value: Value, scope: Scope) => {
    if (value.isSimple === true) return value;
    const known = scope.lets.find(
      (binding) => binding.parameter === undefined && binding.value === value.text,
    );
    const name = known === undefined ? scope.names.getFresh(symbol.name) : known.name;
    if (known === undefined) scope.lets.push({ name, value: value.text });
    const bound = {
      ...simple(name),
      alias: value.alias,
      isFresh: value.isFresh,
      known: value.known,
    };
    scope.environment.values.set(symbol, bound);
    return bound;
  };

  const bindTemporary = (value: Value, base: string, scope: Scope) => {
    if (value.isSimple === true) return value;
    const name = scope.names.getFresh(base);
    scope.lets.push({ name, value: value.text });
    return { ...simple(name), alias: value.alias, isFresh: value.isFresh, known: value.known };
  };

  const recordRead = (symbol: ts.Symbol, node: ts.Node, scope: Scope) => {
    for (let loop = scope.loop; loop !== undefined; loop = loop.parent) {
      if (!loop.iterationScopes.some((container) => isDeclaredWithin(symbol, container))) {
        if (!loop.reads.has(symbol)) loop.reads.set(symbol, node);
      }
    }
  };

  const checkBoolean = (node: ts.Expression) => {
    if (!isBooleanType(getType(node))) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove ${describe(node)} as a condition: it isn't a boolean, so compare it explicitly`,
        node,
      );
    }
  };

  const requireBooleanValue = (node: ts.Expression, scope: Scope) => {
    checkBoolean(node);
    return translateExpression(node, scope);
  };

  const requireBoolean = (node: ts.Expression, scope: Scope): Value => {
    checkBoolean(node);
    const inner = skipOuter(node);
    if (ts.isBinaryExpression(inner)) return translateBinary(inner, scope, true);
    return ts.isPrefixUnaryExpression(inner) && inner.operator === Kind.ExclamationToken
      ? getNot(requireBoolean(inner.operand, scope))
      : translateExpression(inner, scope);
  };

  const requireNumber = (node: ts.Expression, scope: Scope) => {
    if (!isNumberType(getType(node))) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove ${describe(node)} as a number: it has the type ${checker.typeToString(getType(node))}`,
        node,
      );
    }
    return translateExpression(node, scope);
  };

  const getSum = (left: Value, right: Value, node: ts.Node) =>
    typeof left.constant === "bigint" && typeof right.constant === "bigint"
      ? getFolded(getBinary(PLUS, left, right), [left, right], left.constant + right.constant, node)
      : right.constant === 0n
        ? left
        : getBinary(PLUS, left, right);

  const getDifference = (left: Value, right: Value, node: ts.Node) =>
    typeof left.constant === "bigint" && typeof right.constant === "bigint"
      ? getFolded(
          getBinary(MINUS, left, right),
          [left, right],
          left.constant - right.constant,
          node,
        )
      : right.constant === 0n
        ? left
        : getBinary(MINUS, left, right);

  const getIndex = (node: ts.Expression, scope: Scope): Value => {
    if (ts.isNumericLiteral(node)) return simple(String(Number(node.text) + 1));
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === Kind.MinusToken &&
      ts.isNumericLiteral(node.right) &&
      node.right.text === "1"
    ) {
      return requireNumber(node.left, scope);
    }
    return getSum(requireNumber(node, scope), ONE, node);
  };

  const getParameterSymbols = (node: FunctionNode) =>
    node.parameters.map((parameter) => {
      if (!ts.isIdentifier(parameter.name) || parameter.dotDotDotToken !== undefined) {
        throw new TlaTypeScriptError(
          `tla-ts can't prove ${getFunctionName(node)}: give each parameter a name, and no rest`,
          parameter,
        );
      }
      return getPresent(getSymbol(parameter.name));
    });

  const getParameters = (node: FunctionNode, names: Names) =>
    node.parameters.map((parameter): [ts.Symbol, Parameter] => {
      if (
        !ts.isIdentifier(parameter.name) ||
        parameter.initializer !== undefined ||
        parameter.dotDotDotToken !== undefined ||
        parameter.questionToken !== undefined
      ) {
        throw new TlaTypeScriptError(
          `tla-ts can't prove ${getFunctionName(node)}: give each parameter a name and no default`,
          parameter,
        );
      }
      if (parameter.type === undefined) {
        throw new TlaTypeScriptError(
          `tla-ts can't prove ${getFunctionName(node)}: give its parameter ${parameter.name.text} a type`,
          parameter,
        );
      }
      const symbol = getPresent(getSymbol(parameter.name));
      return [
        symbol,
        {
          name: names.getFresh(symbol.name),
          domain: getDomain(checker, getType(parameter.name), parameter.type),
        },
      ];
    });

  const getSignature = (name: string, parameters: readonly [ts.Symbol, Parameter][]) =>
    parameters.length === 0
      ? name
      : `${name}(${parameters.map((parameter) => parameter[1].name).join(", ")})`;

  const createFunctionScope = (
    parameters: readonly [ts.Symbol, Parameter][],
    names: Names,
    writableScopes: readonly ts.Node[] | undefined,
    known: Value["known"],
  ) =>
    createScope(
      new Map([
        ...stateValues,
        ...parameters.map((parameter): [ts.Symbol, Value] => [
          parameter[0],
          { ...simple(parameter[1].name), known },
        ]),
      ]),
      names,
      writableScopes,
    );

  const isHigherOrder = (proofFunction: ProofFunction) =>
    proofFunction.node.parameters.some((parameter) => isFunctionType(getType(parameter))) ||
    isFunctionType(
      checker.getSignatureFromDeclaration(proofFunction.node)?.getReturnType() ??
        checker.getAnyType(),
    );

  const isOperator = (proofFunction: ProofFunction) =>
    !proofFunction.isWriting &&
    proofFunction.node.typeParameters === undefined &&
    !isHigherOrder(proofFunction);

  const defineConstant = (constant: ProofConstant) => {
    const known = compiled.get(constant.symbol);
    if (known !== undefined) return known.name;
    if (compiling.has(constant.symbol)) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove ${constant.name}: it reads itself`,
        constant.node,
      );
    }
    if (constant.node.initializer === undefined) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove ${constant.name} without a value`,
        constant.node,
      );
    }
    compiling.add(constant.symbol);
    const value = translateExpression(
      constant.node.initializer,
      createScope(new Map(), createFunctionNames(), [constant.node]),
    );
    compiling.delete(constant.symbol);
    compiled.set(constant.symbol, { name: constant.name, parameters: [] });
    constantValues.set(constant.symbol, value);
    definitions.push({ name: constant.name, text: `${constant.name} == ${value.text}` });
    return constant.name;
  };

  const defineOperator = (proofFunction: ProofFunction, target = definitions): Operator => {
    const known = compiled.get(proofFunction.symbol);
    if (known !== undefined) return known;
    if (compiling.has(proofFunction.symbol)) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove ${proofFunction.name}: it calls itself`,
        proofFunction.node,
      );
    }
    compiling.add(proofFunction.symbol);
    const names = createFunctionNames();
    const parameters = getParameters(proofFunction.node, names);
    const scope = createFunctionScope(parameters, names, [proofFunction.node], undefined);
    inlining.push(proofFunction.node);
    const value = translateBody(proofFunction.node, scope, 2);
    const body = formatLets(scope.lets, value.text, 2);
    inlining.pop();
    compiling.delete(proofFunction.symbol);
    const operator = {
      name: proofFunction.name,
      parameters: parameters.map((parameter) => parameter[1]),
      isTyped: value.known === "typed",
    };
    compiled.set(proofFunction.symbol, operator);
    target.push({
      name: proofFunction.name,
      text: joinDefinition(getSignature(proofFunction.name, parameters), body),
    });
    return operator;
  };

  const requireReadable = (symbol: ts.Symbol, node: ts.Identifier, scope: Scope) => {
    if (scope.environment.carried.has(symbol) || scope.loop?.outerCarried.has(symbol) === true) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove a read of ${node.text} in a loop over a collection of unknown size that changes it: each iteration would read what the one before wrote, so write the loop with a literal bound`,
        node,
      );
    }
  };

  const translateReference = (node: ts.Identifier, use: ts.Node, scope: Scope): Value => {
    const symbol = getSymbol(node);
    if (symbol === undefined) throw new TlaTypeScriptError(`tla-ts can't prove ${node.text}`, node);
    requireReadable(symbol, node, scope);
    const bound = scope.environment.values.get(symbol);
    if (bound?.stale !== undefined) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove a read of ${node.text} after a write to ${bound.stale}, which may have changed the object it holds: read the state again`,
        node,
      );
    }
    if (bound !== undefined) {
      recordRead(symbol, node, scope);
      const read = bound.isFresh === true && isEscaping(use) ? { ...bound, isFresh: false } : bound;
      if (read !== bound) scope.environment.values.set(symbol, read);
      return bindValue(symbol, read, scope);
    }
    const constant = module.constants.get(symbol);
    if (constant !== undefined) {
      const name = defineConstant(constant);
      return {
        ...simple(name),
        constant: constantValues.get(symbol)?.constant,
        known: constantValues.get(symbol)?.known,
      };
    }
    if (scope.environment.functions.has(symbol) || module.functions.has(symbol)) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove a function as a value: call ${node.text} instead`,
        node,
      );
    }
    if (variableSymbols.has(symbol)) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove a constant that reads the state variable ${node.text}`,
        node,
      );
    }
    if (isModuleSymbol(symbol)) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove the module ${node.text} as a value: read or call what it exports`,
        node,
      );
    }
    const original = checker.getSymbolAtLocation(node);
    const file = (symbol.valueDeclaration ?? symbol.declarations?.[0])?.getSourceFile();
    if (
      file?.isDeclarationFile === true &&
      (use !== node || (original !== undefined && (original.flags & ts.SymbolFlags.Alias) !== 0))
    ) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove ${node.text}, which ${file.fileName} declares: it proves the program's own TypeScript modules`,
        node,
      );
    }
    throw new TlaTypeScriptError(`tla-ts can't prove ${node.text}`, node);
  };

  const translateIdentifier = (node: ts.Identifier, scope: Scope): Value =>
    translateReference(node, node, scope);

  const requireCallable = (node: FunctionNode) => {
    if (node.asteriskToken !== undefined || hasModifier(node, Kind.AsyncKeyword)) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove ${getFunctionName(node)}: it proves functions that are neither async nor generators`,
        node,
      );
    }
  };

  const createClosure = (node: FunctionNode, scope: Scope): Closure => {
    requireCallable(node);
    return {
      node,
      values: new Map(scope.environment.values),
      functions: new Map(scope.environment.functions),
    };
  };

  const getModuleFunction = (node: ts.Expression) => {
    const inner = skipOuter(node);
    const name = ts.isIdentifier(inner) ? inner : getNamespaceMember(inner);
    const symbol = name === undefined ? undefined : getSymbol(name);
    return symbol === undefined ? undefined : module.functions.get(symbol);
  };

  const getCallable = (node: ts.Expression, scope: Scope): Callable | undefined => {
    const inner = skipOuter(node);
    if (ts.isArrowFunction(inner) || ts.isFunctionExpression(inner)) {
      return { kind: "closure", closure: createClosure(inner, scope) };
    }
    if (ts.isIdentifier(inner)) {
      const symbol = getSymbol(inner);
      const closure = symbol === undefined ? undefined : scope.environment.functions.get(symbol);
      if (closure !== undefined) return { kind: "closure", closure };
    }
    const proofFunction = getModuleFunction(inner);
    if (proofFunction !== undefined) return { kind: "function", proofFunction };
    if (ts.isCallExpression(inner) && isFunctionType(getType(inner))) {
      return { kind: "closure", closure: getReturnedClosure(inner, scope) };
    }
    return undefined;
  };

  const getCallableNode = (callable: Callable) =>
    callable.kind === "function" ? callable.proofFunction.node : callable.closure.node;

  const getCallableName = (callable: Callable) =>
    callable.kind === "function"
      ? callable.proofFunction.name
      : getFunctionName(callable.closure.node);

  const getClosure = (node: ts.Expression, scope: Scope): Closure => {
    const callable = getCallable(node, scope);
    if (callable === undefined) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove ${describe(node)} as a function: pass a function by its name, or write it in place`,
        node,
      );
    }
    return callable.kind === "closure"
      ? callable.closure
      : { node: callable.proofFunction.node, values: new Map(), functions: new Map() };
  };

  const enterClosure = (callable: Callable, scope: Scope) => {
    const values = new Map(scope.environment.values);
    const functions = new Map(scope.environment.functions);
    if (callable.kind === "closure") {
      for (const [symbol, value] of callable.closure.values) {
        if (!module.written.has(symbol) && !scope.environment.carried.has(symbol)) {
          values.set(symbol, value);
        }
      }
      for (const [symbol, closure] of callable.closure.functions) functions.set(symbol, closure);
    }
    return { values, functions };
  };

  const bindArguments = (
    callable: Callable,
    args: readonly Argument[],
    scope: Scope,
    node: ts.Node,
  ): Environment => {
    const callee = getCallableNode(callable);
    const symbols = getParameterSymbols(callee);
    const given = args.map((argument): Bound => {
      if (argument.kind === "value") return { kind: "value", value: argument.value };
      if (ts.isSpreadElement(argument.node)) {
        throw new TlaTypeScriptError("tla-ts can't prove a spread argument", argument.node);
      }
      if (isFunctionType(getType(argument.node))) {
        return { kind: "closure", closure: getClosure(argument.node, scope) };
      }
      const value = translateExpression(argument.node, scope);
      return { kind: "value", value: { ...value, alias: getReadShape(argument.node, scope) } };
    });
    const entered = enterClosure(callable, scope);
    const environment: Environment = {
      ...createEnvironment(entered.values),
      functions: entered.functions,
      carried: new Map(scope.environment.carried),
    };
    for (const [index, symbol] of symbols.entries()) {
      const parameter = callee.parameters[index];
      const argument = given.at(index);
      if (argument === undefined && parameter.initializer === undefined) {
        throw new TlaTypeScriptError(
          `tla-ts can't prove a call of ${getCallableName(callable)} without its parameter ${symbol.name}, which would be undefined`,
          node,
        );
      }
      const bound =
        argument ??
        getDefault(getPresent(parameter.initializer), getInnerScope(scope, environment, callee));
      if (bound.kind === "closure") environment.functions.set(symbol, bound.closure);
      else environment.values.set(symbol, bound.value);
    }
    return environment;
  };

  const getDefault = (initializer: ts.Expression, scope: Scope): Bound =>
    isFunctionType(getType(initializer))
      ? { kind: "closure", closure: getClosure(initializer, scope) }
      : { kind: "value", value: translateExpression(initializer, scope) };

  const getBodyTree = (callable: Callable, scope: Scope, node: ts.Node): Tree => {
    const callee = getCallableNode(callable);
    const body = callee.body;
    if (body === undefined) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove ${getCallableName(callable)} without a body`,
        callee,
      );
    }
    if (inlining.includes(callee)) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove ${getCallableName(callable)}: it calls itself`,
        node,
      );
    }
    inlining.push(callee);
    const tree = ts.isBlock(body)
      ? runStatements(body.statements, 0, scope)
      : runReturn(body, scope, callee);
    inlining.pop();
    return tree;
  };

  const getReturnedClosure = (node: ts.CallExpression, scope: Scope): Closure => {
    const callable = getCallable(node.expression, scope);
    if (callable === undefined) {
      throw new TlaTypeScriptError(`tla-ts can't prove the call ${describe(node)}`, node);
    }
    const callee = getCallableNode(callable);
    const environment = bindArguments(callable, getArguments(node), scope, node);
    const leaves = getLeaves(
      getBodyTree(
        callable,
        { ...getInnerScope(scope, environment, callee), writableScopes: [callee] },
        node,
      ),
    );
    const closure = leaves[0]?.environment.returnedClosure;
    if (
      closure === undefined ||
      leaves.some((inner) => inner.environment.returnedClosure !== closure)
    ) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove ${describe(node)}, which returns a function that it chooses as it runs: return one function`,
        node,
      );
    }
    return closure;
  };

  const getArguments = (node: ts.CallExpression): Argument[] =>
    node.arguments.map((argument) => ({ kind: "node", node: argument }));

  const inlineExpression = (
    callable: Callable,
    args: readonly Argument[],
    scope: Scope,
    node: ts.Node,
  ): Value => {
    const callee = getCallableNode(callable);
    const environment = bindArguments(callable, args, scope, node);
    const inner = { ...getInnerScope(scope, environment, callee), writableScopes: [callee] };
    const tree = getBodyTree(callable, inner, node);
    return getReturnedValue(tree, callee, undefined);
  };

  const getReturnedValue = (tree: Tree, node: FunctionNode, column: number | undefined): Value => {
    const getReturned = (environment: Environment) => {
      if (environment.returned === undefined) {
        throw new TlaTypeScriptError(
          `tla-ts can't prove ${getFunctionName(node)}: it returns no value on some path`,
          node,
        );
      }
      return environment.returned;
    };
    if (tree.kind === "leaf") return getReturned(tree.environment);
    return {
      text: formatTree(tree, column, (environment, innerColumn) => [
        innerColumn === undefined
          ? getReturned(environment).text
          : formatValue(getReturned(environment), innerColumn),
      ]),
      precedence: CONDITIONAL,
    };
  };

  const readsChangedState = (proofFunction: ProofFunction, scope: Scope) =>
    [...proofFunction.reads].some(
      (symbol) =>
        scope.environment.values.get(symbol)?.text !== stateValues.get(symbol)?.text ||
        scope.environment.carried.has(symbol) ||
        scope.loop?.outerCarried.has(symbol) === true,
    );

  const getCallValue = (
    callable: Callable,
    args: readonly Argument[],
    scope: Scope,
    node: ts.Node,
  ) => {
    if (callable.kind === "function") {
      const proofFunction = callable.proofFunction;
      if (proofFunction.isWriting) {
        throw new TlaTypeScriptError(
          `tla-ts can't prove a call of ${proofFunction.name} inside an expression: it changes the state, so call it as a statement`,
          node,
        );
      }
      if (isOperator(proofFunction) && !readsChangedState(proofFunction, scope)) {
        if (args.length !== proofFunction.node.parameters.length) {
          throw new TlaTypeScriptError(
            `tla-ts can't prove a call of ${proofFunction.name} with ${countArguments(args.length)}: it takes ${proofFunction.node.parameters.length}`,
            node,
          );
        }
        const operator = defineOperator(proofFunction);
        for (const symbol of proofFunction.reads) recordRead(symbol, node, scope);
        const values = args.map((argument) =>
          argument.kind === "value" ? argument.value : translateArgument(argument.node, scope),
        );
        const value =
          values.length === 0 ? simple(operator.name) : getApplication(operator.name, values);
        return operator.isTyped === true ? getTyped(value) : value;
      }
    }
    return inlineExpression(callable, args, scope, node);
  };

  const translateArgument = (node: ts.Expression, scope: Scope) => {
    if (ts.isSpreadElement(node)) {
      throw new TlaTypeScriptError("tla-ts can't prove a spread argument", node);
    }
    return translateExpression(node, scope);
  };

  const translateArguments = (args: ts.NodeArray<ts.Expression>, scope: Scope) =>
    args.map((argument) => translateArgument(argument, scope));

  const getCallback = (node: ts.Expression, scope: Scope): Callable => {
    const callable = getCallable(node, scope);
    const callee = callable === undefined ? undefined : getCallableNode(callable);
    if (
      callable === undefined ||
      callee === undefined ||
      callee.parameters.length > 2 ||
      callee.parameters.some(
        (parameter) =>
          !ts.isIdentifier(parameter.name) ||
          parameter.initializer !== undefined ||
          parameter.dotDotDotToken !== undefined,
      )
    ) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove the callback ${describe(node)}: write an arrow function of an element and an index`,
        node,
      );
    }
    return callable;
  };

  const translateCallback = (
    callable: Callable,
    scope: Scope,
    args: readonly Value[],
    node: ts.Node,
  ) => {
    const callee = getCallableNode(callable);
    const given = args
      .slice(0, callee.parameters.length)
      .map((value): Argument => ({ kind: "value", value }));
    if (callable.kind === "function" && isOperator(callable.proofFunction)) {
      return getCallValue(callable, given, scope, node);
    }
    const inner: Scope = { ...scope, lets: [] };
    const body = getCallValue(callable, given, inner, node);
    return inner.lets.length === 0
      ? body
      : { text: formatLets(inner.lets, body.text, undefined), precedence: CONDITIONAL };
  };

  const requireTest = (callable: Callable, node: ts.Expression) => {
    const returnType = checker
      .getSignatureFromDeclaration(getCallableNode(callable))
      ?.getReturnType();
    if (returnType === undefined || !isBooleanType(returnType)) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove ${describe(node)} as a test: it doesn't return a boolean`,
        node,
      );
    }
  };

  const getElement = (array: Value, index: string): Value => ({
    ...simple(`${wrap(array, ATOM)}[${index}]`),
    known: array.known,
  });

  const translateIteration = (
    receiver: Value,
    callbackNode: ts.Expression,
    scope: Scope,
    isTest: boolean,
    build: (index: string, body: Value) => Value,
  ): Value => {
    const index = scope.names.getFresh("i");
    const element = getElement(receiver, index);
    const position = getTyped({ ...getBinary(MINUS, simple(index), ONE), isSimple: true });
    const callable = getCallback(callbackNode, scope);
    if (isTest) requireTest(callable, callbackNode);
    return build(index, translateCallback(callable, scope, [element, position], callbackNode));
  };

  const getQuotient = (operator: "FloorDiv" | "Remainder", dividend: Value, divisor: Value) => {
    const quotient = getApplication(operator, [dividend, divisor]);
    return typeof divisor.constant === "bigint" && divisor.constant !== 0n
      ? getArithmetic(quotient, [dividend, divisor])
      : quotient;
  };

  const translateMathCall = (node: ts.CallExpression, method: string, scope: Scope): Value => {
    const args = node.arguments;
    if (method === "floor" && args.length === 1) {
      const quotient = args[0];
      if (ts.isBinaryExpression(quotient) && quotient.operatorToken.kind === Kind.SlashToken) {
        const dividend = requireNumber(quotient.left, scope);
        const divisor = requireNumber(quotient.right, scope);
        return getFolded(
          getQuotient("FloorDiv", dividend, divisor),
          [dividend, divisor],
          typeof dividend.constant === "bigint" &&
            typeof divisor.constant === "bigint" &&
            divisor.constant !== 0n
            ? getFloorQuotient(dividend.constant, divisor.constant)
            : undefined,
          node,
        );
      }
      throw new TlaTypeScriptError(
        "tla-ts can't prove Math.floor except of a quotient: write Math.floor(a / b)",
        node,
      );
    }
    if ((method === "max" || method === "min") && args.length === 2) {
      const values = args.map((argument) => requireNumber(argument, scope));
      const left = values[0].constant;
      const right = values[1].constant;
      return getFolded(
        values.every((value) => value.known === "typed")
          ? getTyped(getApplication(method === "max" ? "Max" : "Min", values))
          : getApplication(method === "max" ? "MaxNumber" : "MinNumber", values),
        values,
        typeof left === "bigint" && typeof right === "bigint"
          ? (method === "max") === left >= right
            ? left
            : right
          : undefined,
        node,
      );
    }
    if (method === "abs" && args.length === 1) {
      const value = requireNumber(args[0], scope);
      return getFolded(
        getArithmetic(getApplication("Abs", [value]), [value]),
        [value],
        typeof value.constant === "bigint"
          ? value.constant < 0n
            ? -value.constant
            : value.constant
          : undefined,
        node,
      );
    }
    throw new TlaTypeScriptError(
      `tla-ts can't prove Math.${method} with ${countArguments(args.length)}: it proves Math.floor(a / b), Math.max(a, b), Math.min(a, b) and Math.abs(a)`,
      node,
    );
  };

  const getStaticLength = (node: ts.Expression): number | undefined => {
    const inner = skipOuter(node);
    if (ts.isArrayLiteralExpression(inner)) {
      return inner.elements.some(
        (element) => ts.isSpreadElement(element) || ts.isOmittedExpression(element),
      )
        ? undefined
        : inner.elements.length;
    }
    const type = getType(inner);
    if (checker.isTupleType(type) && isTypeReference(type)) {
      const target = type.target;
      if ("hasRestElement" in target && target.hasRestElement === false) {
        return checker.getTypeArguments(type).length;
      }
    }
    if (!ts.isIdentifier(inner)) return undefined;
    const symbol = getSymbol(inner);
    const declaration = symbol?.valueDeclaration;
    return symbol !== undefined &&
      !module.written.has(symbol) &&
      declaration !== undefined &&
      ts.isVariableDeclaration(declaration) &&
      (declaration.parent.flags & ts.NodeFlags.Const) !== 0 &&
      declaration.initializer !== undefined
      ? getStaticLength(declaration.initializer)
      : undefined;
  };

  const translateReduce = (
    node: ts.CallExpression,
    receiverNode: ts.Expression,
    receiver: Value,
    scope: Scope,
  ): Value => {
    const length = getStaticLength(receiverNode);
    if (length === undefined || length > UNROLL_LIMIT || node.arguments.length !== 2) {
      throw new TlaTypeScriptError(
        "tla-ts can't prove reduce of an array of unknown length with a start: TLAPS has no fold over a sequence, so test the elements with every or some, or reduce an array whose length is fixed",
        node,
      );
    }
    const callable = getCallable(node.arguments[0], scope);
    if (callable === undefined) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove the callback ${describe(node.arguments[0])}: write an arrow function of an accumulator and an element`,
        node.arguments[0],
      );
    }
    const array = bindTemporary(receiver, "array", scope);
    let accumulated = translateExpression(node.arguments[1], scope);
    for (let position = 0; position < length; position++) {
      const element = simple(`${wrap(array, ATOM)}[${position + 1}]`);
      const index = getConstant(BigInt(position), node);
      const args = [accumulated, element, index]
        .slice(0, getCallableNode(callable).parameters.length)
        .map((value): Argument => ({ kind: "value", value }));
      accumulated = bindTemporary(getCallValue(callable, args, scope, node), "accumulated", scope);
    }
    return accumulated;
  };

  const getSliceBound = (
    index: Value,
    length: Value,
    getFromStart: (index: Value) => Value,
    node: ts.Node,
  ): Value => {
    if (index.constant === 0n) return ZERO;
    const fromEnd = () => getApplication("Max", [getSum(length, index, node), ZERO]);
    if (typeof index.constant === "bigint")
      return index.constant < 0n ? fromEnd() : getFromStart(index);
    return getConditional(getBinary(LESS, index, ZERO), fromEnd(), getFromStart(index));
  };

  const translateArrayCall = (
    node: ts.CallExpression,
    receiverNode: ts.Expression,
    receiver: Value,
    method: string,
    scope: Scope,
  ): Value | undefined => {
    const args = node.arguments;
    const domain = `DOMAIN ${wrap(receiver, ATOM)}`;
    if (method === "includes" && args.length === 1) {
      const sought = args[0];
      if (!isPrimitiveType(getType(sought))) {
        throw new TlaTypeScriptError(
          "tla-ts can't prove includes of an object, which JavaScript compares by identity: use some",
          sought,
        );
      }
      const index = scope.names.getFresh("i");
      const element = atom(`${wrap(receiver, ATOM)}[${index}]`);
      return {
        text: `\\E ${index} \\in ${domain} : ${getBinary(EQUAL, element, translateExpression(sought, scope)).text}`,
        precedence: CONDITIONAL,
      };
    }
    if ((method === "every" || method === "some") && args.length === 1) {
      return translateIteration(receiver, args[0], scope, true, (index, body) => ({
        text: `${method === "every" ? "\\A" : "\\E"} ${index} \\in ${domain} : ${body.text}`,
        precedence: CONDITIONAL,
      }));
    }
    if (method === "map" && args.length === 1) {
      return {
        ...translateIteration(receiver, args[0], scope, false, (index, body) =>
          atom(`[${index} \\in ${domain} |-> ${body.text}]`),
        ),
        isFresh: true,
      };
    }
    if (method === "reduce") return translateReduce(node, receiverNode, receiver, scope);
    if (method === "filter") {
      throw new TlaTypeScriptError(
        "tla-ts can't prove filter, whose test TLAPS can't prime: count or test the elements with every or some",
        node,
      );
    }
    if (method === "slice" && args.length <= 2) {
      const length = getLength(receiver);
      const start =
        args[0] === undefined
          ? ONE
          : getSum(
              getSliceBound(requireNumber(args[0], scope), length, (index) => index, args[0]),
              ONE,
              args[0],
            );
      const end =
        args[1] === undefined
          ? length
          : getSliceBound(
              requireNumber(args[1], scope),
              length,
              (index) => getApplication("Min", [index, length]),
              args[1],
            );
      return { ...getApplication("SubSeq", [receiver, start, end]), isFresh: true };
    }
    if (method === "concat" && args.length === 1 && isArray(args[0])) {
      return {
        ...getBinary(CONCATENATION, receiver, translateExpression(args[0], scope)),
        isFresh: true,
      };
    }
    if (method === "at" && args.length === 1) {
      const position = args[0];
      const offset =
        ts.isPrefixUnaryExpression(position) &&
        position.operator === Kind.MinusToken &&
        ts.isNumericLiteral(position.operand)
          ? -Number(position.operand.text)
          : ts.isNumericLiteral(position)
            ? Number(position.text)
            : undefined;
      if (offset === undefined) {
        throw new TlaTypeScriptError("tla-ts can't prove at except of a literal index", node);
      }
      const index =
        offset >= 0
          ? simple(String(offset + 1))
          : offset === -1
            ? getLength(receiver)
            : getBinary(MINUS, getLength(receiver), simple(String(-offset - 1)));
      return getRead(receiver, atom(`${wrap(receiver, ATOM)}[${index.text}]`));
    }
    return undefined;
  };

  const requirePrimitiveMember = (node: ts.Expression, method: string) => {
    if (!isPrimitiveType(getType(node))) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove ${method} of an object, which a Set compares by identity: keep numbers, strings or booleans in it`,
        node,
      );
    }
  };

  const translateMethodCall = (node: ts.CallExpression, scope: Scope): Value => {
    const callee = node.expression;
    if (ts.isIdentifier(callee)) translateIdentifier(callee, scope);
    if (!ts.isPropertyAccessExpression(callee) || callee.questionDotToken !== undefined) {
      throw new TlaTypeScriptError(`tla-ts can't prove the call ${describe(node)}`, node);
    }
    const method = callee.name.text;
    const receiverNode = callee.expression;
    if (isGlobal(receiverNode, "Math")) return translateMathCall(node, method, scope);
    if (MUTATORS.has(method)) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove ${describe(node)} inside an expression: call it as a statement, or assign its result to a const`,
        node,
      );
    }
    if (method === "forEach") {
      throw new TlaTypeScriptError(
        `tla-ts can't prove ${describe(node)} inside an expression: call it as a statement`,
        node,
      );
    }
    const receiver = translateExpression(receiverNode, scope);
    const array = isArray(receiverNode)
      ? translateArrayCall(node, receiverNode, receiver, method, scope)
      : undefined;
    if (array !== undefined) return array;
    if (
      isSetType(checker, getType(receiverNode)) &&
      method === "has" &&
      node.arguments.length === 1
    ) {
      requirePrimitiveMember(node.arguments[0], "has");
      return getBinary(MEMBER, translateExpression(node.arguments[0], scope), receiver);
    }
    throw new TlaTypeScriptError(
      `tla-ts can't prove the method ${method} of ${describe(receiverNode)}`,
      node,
    );
  };

  const translateCall = (node: ts.CallExpression, scope: Scope): Value => {
    if (node.questionDotToken !== undefined) {
      throw new TlaTypeScriptError("tla-ts can't prove an optional call", node);
    }
    const callable = getCallable(node.expression, scope);
    if (callable === undefined) {
      const value = translateMethodCall(node, scope);
      return isBooleanType(getType(node)) ? getTyped(value) : value;
    }
    if (isFunctionType(getType(node))) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove the function that ${describe(node)} returns as a value: call it, or keep it in a const`,
        node,
      );
    }
    return getCallValue(callable, getArguments(node), scope, node);
  };

  const translateArrayLiteral = (node: ts.ArrayLiteralExpression, scope: Scope): Value => {
    const segments: Segment[] = [];
    for (const element of node.elements) {
      if (ts.isSpreadElement(element)) {
        if (!isArray(element.expression)) {
          throw new TlaTypeScriptError(
            "tla-ts can't prove a spread of a value that isn't an array",
            element,
          );
        }
        segments.push({ kind: "spread", value: translateExpression(element.expression, scope) });
        continue;
      }
      if (ts.isOmittedExpression(element)) {
        throw new TlaTypeScriptError("tla-ts can't prove an array with a hole", element);
      }
      const last = segments.at(-1);
      const value = translateExpression(element, scope);
      if (last?.kind === "elements") last.values.push(value);
      else segments.push({ kind: "elements", values: [value] });
    }
    const first = segments[0];
    const second = segments[1];
    if (first === undefined) return { ...simple("<<>>"), isFresh: true };
    if (
      segments.length === 2 &&
      first.kind === "spread" &&
      second.kind === "elements" &&
      second.values.length === 1
    ) {
      return { ...getApplication("Append", [first.value, second.values[0]]), isFresh: true };
    }
    return {
      ...segments
        .map((segment) => (segment.kind === "spread" ? segment.value : getTuple(segment.values)))
        .reduce((left, right) => getBinary(CONCATENATION, left, right)),
      isFresh: true,
    };
  };

  const translateObjectLiteral = (node: ts.ObjectLiteralExpression, scope: Scope): Value => {
    const fields = node.properties.flatMap((property) => {
      if (ts.isSpreadAssignment(property)) return [];
      const name = property.name;
      if (
        name === undefined ||
        !ts.isIdentifier(name) ||
        !(ts.isPropertyAssignment(property) || ts.isShorthandPropertyAssignment(property))
      ) {
        throw new TlaTypeScriptError(
          `tla-ts can't prove the property ${describe(property)}: write it as name: value`,
          property,
        );
      }
      const value = ts.isPropertyAssignment(property)
        ? translateExpression(property.initializer, scope)
        : translateIdentifier(property.name, scope);
      return [{ name: name.text, value }];
    });
    const spread = node.properties[0];
    if (spread !== undefined && ts.isSpreadAssignment(spread)) {
      if (node.properties.slice(1).some(ts.isSpreadAssignment) || fields.length === 0) {
        throw new TlaTypeScriptError(
          "tla-ts can't prove an object spread except of one object followed by the fields that change",
          node,
        );
      }
      const base = translateExpression(spread.expression, scope);
      return {
        ...atom(
          `[${wrap(base, ATOM)} EXCEPT ${fields.map((field) => `!.${field.name} = ${field.value.text}`).join(", ")}]`,
        ),
        isFresh: true,
      };
    }
    if (node.properties.some(ts.isSpreadAssignment)) {
      throw new TlaTypeScriptError(
        "tla-ts can't prove an object spread except of one object followed by the fields that change",
        node,
      );
    }
    if (fields.length === 0) {
      throw new TlaTypeScriptError("tla-ts can't prove an empty object: give it a field", node);
    }
    return {
      ...atom(`[${fields.map((field) => `${field.name} |-> ${field.value.text}`).join(", ")}]`),
      isFresh: true,
    };
  };

  const translatePropertyAccess = (node: ts.PropertyAccessExpression, scope: Scope): Value => {
    if (node.questionDotToken !== undefined) {
      throw new TlaTypeScriptError("tla-ts can't prove an optional property access", node);
    }
    const namespaceMember = getNamespaceMember(node);
    if (namespaceMember !== undefined) return translateReference(namespaceMember, node, scope);
    const member = checker.getSymbolAtLocation(node.name);
    if (member !== undefined && member.flags & ts.SymbolFlags.EnumMember) {
      const type = getType(node);
      if (type.isNumberLiteral() || type.isStringLiteral()) {
        return getConstant(typeof type.value === "number" ? BigInt(type.value) : type.value, node);
      }
      throw new TlaTypeScriptError(
        `tla-ts can't prove ${describe(node)}, an enum member whose value TypeScript doesn't know`,
        node,
      );
    }
    const object = node.expression;
    const field = node.name.text;
    const objectType = getType(object);
    if (field === "length" && (isArray(object) || isStringType(objectType))) {
      const length = isArray(object) ? getStaticLength(object) : undefined;
      const value = getLength(translateExpression(object, scope));
      return length === undefined ? value : { ...value, constant: BigInt(length) };
    }
    if (field === "size" && isSetType(checker, objectType)) {
      return getTyped(atom(`Cardinality(${translateExpression(object, scope).text})`));
    }
    if (isRecordMap(object)) {
      const record = translateExpression(object, scope);
      return getRead(record, atom(`${wrap(record, ATOM)}[${formatProofString(field, node)}]`));
    }
    if (objectType.flags & ts.TypeFlags.Union && !isPrimitiveType(objectType)) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove the property ${field} of ${describe(object)}, whose type is the union ${checker.typeToString(objectType)}`,
        node,
      );
    }
    if (
      (objectType.flags & ts.TypeFlags.Object) === 0 ||
      objectType.getProperty(field) === undefined
    ) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove the property ${field} of ${describe(object)}`,
        node,
      );
    }
    const record = translateExpression(object, scope);
    return { ...atom(`${wrap(record, ATOM)}.${field}`), known: record.known };
  };

  const translateExpression = (node: ts.Expression, scope: Scope): Value => {
    if (
      ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isNonNullExpression(node) ||
      ts.isSatisfiesExpression(node) ||
      ts.isTypeAssertionExpression(node)
    ) {
      return translateExpression(node.expression, scope);
    }
    if (ts.isNumericLiteral(node)) {
      const value = Number(node.text);
      if (!Number.isInteger(value)) {
        throw new TlaTypeScriptError(
          `tla-ts can't prove the number ${node.text}: it proves integers`,
          node,
        );
      }
      return getConstant(BigInt(value), node);
    }
    if (ts.isBigIntLiteral(node)) return getConstant(BigInt(node.text.slice(0, -1)), node);
    if (node.kind === Kind.TrueKeyword) return TRUE;
    if (node.kind === Kind.FalseKeyword) return FALSE;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      return getConstant(node.text, node);
    }
    if (ts.isIdentifier(node)) return translateIdentifier(node, scope);
    if (ts.isPrefixUnaryExpression(node)) {
      if (node.operator === Kind.ExclamationToken) {
        return getNegation(requireBoolean(node.operand, scope));
      }
      if (node.operator === Kind.MinusToken) {
        const operand = requireNumber(node.operand, scope);
        return getFolded(
          getArithmetic({ text: `-${wrap(operand, PREFIX_MINUS + 1)}`, precedence: PREFIX_MINUS }, [
            operand,
          ]),
          [operand],
          typeof operand.constant === "bigint" ? -operand.constant : undefined,
          node,
        );
      }
      if (node.operator === Kind.PlusToken) {
        const operand = requireNumber(node.operand, scope);
        return operand.known === "typed" ? operand : getBinary(PLUS, operand, ZERO);
      }
    }
    if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove ${describe(node)} inside an expression: write it as a statement`,
        node,
      );
    }
    if (ts.isConditionalExpression(node)) {
      const condition = requireBoolean(node.condition, scope);
      if (condition.constant === true) return translateExpression(node.whenTrue, scope);
      if (condition.constant === false) return translateExpression(node.whenFalse, scope);
      return getConditional(
        condition,
        translateExpression(node.whenTrue, scope),
        translateExpression(node.whenFalse, scope),
      );
    }
    if (ts.isBinaryExpression(node)) return translateBinary(node, scope, false);
    if (ts.isPropertyAccessExpression(node)) return translatePropertyAccess(node, scope);
    if (ts.isElementAccessExpression(node)) {
      if (node.questionDotToken !== undefined) {
        throw new TlaTypeScriptError("tla-ts can't prove an optional element access", node);
      }
      const container = translateExpression(node.expression, scope);
      const object = wrap(container, ATOM);
      if (isArray(node.expression)) {
        return getRead(
          container,
          atom(`${object}[${getIndex(node.argumentExpression, scope).text}]`),
        );
      }
      if (isRecordMap(node.expression)) {
        return getRead(
          container,
          atom(`${object}[${translateExpression(node.argumentExpression, scope).text}]`),
        );
      }
      throw new TlaTypeScriptError(
        `tla-ts can't prove an index into ${describe(node.expression)}, which is neither an array nor a Record`,
        node,
      );
    }
    if (ts.isCallExpression(node)) return translateCall(node, scope);
    if (ts.isNewExpression(node)) {
      if (!isGlobal(node.expression, "Set")) {
        throw new TlaTypeScriptError(
          `tla-ts can't prove ${describe(node)}: it proves new Set`,
          node,
        );
      }
      const source = node.arguments?.[0];
      if (source === undefined) return { ...simple("{}"), isFresh: true };
      if (!ts.isArrayLiteralExpression(source) || source.elements.some(ts.isSpreadElement)) {
        throw new TlaTypeScriptError("tla-ts can't prove new Set except of an array literal", node);
      }
      return {
        ...atom(
          `{${source.elements.map((element) => translateExpression(element, scope).text).join(", ")}}`,
        ),
        isFresh: true,
      };
    }
    if (ts.isArrayLiteralExpression(node)) return translateArrayLiteral(node, scope);
    if (ts.isObjectLiteralExpression(node)) return translateObjectLiteral(node, scope);
    if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
      throw new TlaTypeScriptError(
        "tla-ts can't prove a function as a value except to call it, to pass it to a function, or to keep it in a const",
        node,
      );
    }
    throw new TlaTypeScriptError(`tla-ts can't prove ${describe(node)}`, node);
  };

  const requireExponent = (node: ts.Expression, scope: Scope) => {
    if (!ts.isNumericLiteral(node)) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove ${describe(node.parent)}: write the exponent as a literal, since a negative one gives a fraction`,
        node,
      );
    }
    return requireNumber(node, scope);
  };

  const foldArithmetic = (operator: ts.SyntaxKind, left: bigint, right: bigint) => {
    if (operator === Kind.PlusToken) return left + right;
    if (operator === Kind.MinusToken) return left - right;
    if (operator === Kind.AsteriskToken) return left * right;
    if (operator === Kind.AsteriskAsteriskToken) return left ** right;
    return right === 0n ? undefined : left % right;
  };

  const translateArithmetic = (
    operator: ts.SyntaxKind,
    left: Value,
    right: Value,
    node: ts.Node,
  ): Value =>
    (operator === Kind.PlusToken || operator === Kind.MinusToken) &&
    left.known === "typed" &&
    isLiteral(right) &&
    right.constant === 0n
      ? left
      : getFolded(
          operator === Kind.PercentToken
            ? getQuotient("Remainder", left, right)
            : getArithmetic(getBinary(getPresent(ARITHMETIC.get(operator)), left, right), [
                left,
                right,
              ]),
          [left, right],
          typeof left.constant === "bigint" && typeof right.constant === "bigint"
            ? foldArithmetic(operator, left.constant, right.constant)
            : undefined,
          node,
        );

  const foldRelation = (operator: BinaryOperator, left: bigint, right: bigint) =>
    operator === LESS
      ? left < right
      : operator === AT_MOST
        ? left <= right
        : operator === MORE
          ? left > right
          : left >= right;

  const translateBinary = (
    node: ts.BinaryExpression,
    scope: Scope,
    isCondition: boolean,
  ): Value => {
    const kind = node.operatorToken.kind;
    if (kind === Kind.EqualsToken || COMPOUND.has(kind)) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove the assignment ${describe(node)} inside an expression: write it as a statement`,
        node,
      );
    }
    if (kind === Kind.PlusToken && isStringType(getType(node.left))) {
      if (!isStringType(getType(node.right))) {
        throw new TlaTypeScriptError(
          `tla-ts can't prove ${describe(node)}: + proves two numbers or two strings`,
          node,
        );
      }
      const left = translateExpression(node.left, scope);
      const right = translateExpression(node.right, scope);
      return getFolded(
        getBinary(CONCATENATION, left, right),
        [left, right],
        typeof left.constant === "string" && typeof right.constant === "string"
          ? left.constant + right.constant
          : undefined,
        node,
      );
    }
    if (ARITHMETIC.has(kind) || kind === Kind.PercentToken) {
      return translateArithmetic(
        kind,
        requireNumber(node.left, scope),
        kind === Kind.AsteriskAsteriskToken
          ? requireExponent(node.right, scope)
          : requireNumber(node.right, scope),
        node,
      );
    }
    const relation = RELATIONS.get(kind);
    if (relation !== undefined) {
      const left = requireNumber(node.left, scope);
      const right = requireNumber(node.right, scope);
      return getFolded(
        getTyped(getBinary(relation, left, right)),
        [left, right],
        typeof left.constant === "bigint" && typeof right.constant === "bigint"
          ? foldRelation(relation, left.constant, right.constant)
          : undefined,
        node,
      );
    }
    if (kind === Kind.SlashToken) {
      throw new TlaTypeScriptError(
        "tla-ts can't prove / of numbers, which may not be an integer: write Math.floor(a / b)",
        node,
      );
    }
    if (kind === Kind.EqualsEqualsEqualsToken || kind === Kind.ExclamationEqualsEqualsToken) {
      if (!isPrimitiveType(getType(node.left)) || !isPrimitiveType(getType(node.right))) {
        throw new TlaTypeScriptError(
          `tla-ts can't prove ${describe(node)}, which JavaScript compares by identity: compare the fields or elements`,
          node,
        );
      }
      const isEqual = kind === Kind.EqualsEqualsEqualsToken;
      const left = translateExpression(node.left, scope);
      const right = translateExpression(node.right, scope);
      const equal = getEqual(left, right, isNumberType(getType(node.left)));
      return getFolded(
        getTyped(
          isEqual
            ? equal
            : equal.operator === EQUAL.token
              ? getBinary(UNEQUAL, left, right)
              : getNot(equal),
        ),
        [left, right],
        left.constant !== undefined && right.constant !== undefined
          ? (left.constant === right.constant) === isEqual
          : undefined,
        node,
      );
    }
    if (kind === Kind.EqualsEqualsToken || kind === Kind.ExclamationEqualsToken) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove ${describe(node)}, which coerces its operands: write ${kind === Kind.EqualsEqualsToken ? "===" : "!=="}`,
        node,
      );
    }
    if (kind === Kind.AmpersandAmpersandToken || kind === Kind.BarBarToken) {
      const isAnd = kind === Kind.AmpersandAmpersandToken;
      const translate = isCondition ? requireBoolean : requireBooleanValue;
      const left = translate(node.left, scope);
      if (left.constant === !isAnd) return left;
      const right = translate(node.right, scope);
      if (left.constant === isAnd) return right;
      const isLeftTyped = left.known === "typed";
      if (!isCondition && !(right.known === "typed" && (isLeftTyped || !isAnd))) {
        return isAnd
          ? getConditional(left, right, isLeftTyped ? FALSE : left)
          : getConditional(left, TRUE, right);
      }
      const value = getTyped(getBinary(isAnd ? CONJUNCTION : DISJUNCTION, left, right));
      return right.constant === !isAnd ? { ...value, constant: !isAnd } : value;
    }
    if (kind === Kind.InKeyword && isRecordMap(node.right)) {
      return getTyped(
        getBinary(MEMBER, translateExpression(node.left, scope), {
          text: `DOMAIN ${wrap(translateExpression(node.right, scope), ATOM)}`,
          precedence: PREFIX_DOMAIN,
        }),
      );
    }
    throw new TlaTypeScriptError(
      `tla-ts can't prove the operator ${node.operatorToken.getText()}`,
      node,
    );
  };

  const isCarried = (symbol: ts.Symbol, scope: Scope) =>
    scope.environment.carried.has(symbol) ||
    (scope.loop !== undefined &&
      !scope.loop.iterationScopes.some((container) => isDeclaredWithin(symbol, container)));

  const requireWritable = (symbol: ts.Symbol, node: ts.Identifier, scope: Scope) => {
    const writableScopes = scope.writableScopes;
    if (
      writableScopes !== undefined &&
      !writableScopes.some((container) => isDeclaredWithin(symbol, container))
    ) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove a write to ${node.text} inside a function that runs in an expression or as a callback of every, some or map: such a function may change only its own locals, so call it as a statement`,
        node,
      );
    }
  };

  const getTarget = (node: ts.Expression, scope: Scope): Target => {
    if (
      ts.isParenthesizedExpression(node) ||
      ts.isNonNullExpression(node) ||
      ts.isAsExpression(node)
    ) {
      return getTarget(node.expression, scope);
    }
    if (ts.isIdentifier(node)) {
      const original = checker.getSymbolAtLocation(node);
      const symbol = getSymbol(node);
      const isImport = original !== undefined && (original.flags & ts.SymbolFlags.Alias) !== 0;
      if (symbol !== undefined) requireWritable(symbol, node, scope);
      if (symbol !== undefined && isCarried(symbol, scope)) {
        return { kind: "carried", symbol, isImport };
      }
      const root = symbol === undefined ? undefined : scope.environment.values.get(symbol);
      if (symbol === undefined || root === undefined) {
        throw new TlaTypeScriptError(
          `tla-ts can't prove a write to ${node.text}, which is neither a state variable nor a local`,
          node,
        );
      }
      const variable = variableSymbols.get(symbol);
      return {
        kind: "value",
        symbol,
        root: bindValue(symbol, root, scope),
        keys: [],
        shape: variable?.name,
        isFresh: variable === undefined && root.isFresh === true,
        isImport,
      };
    }
    if (
      (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) &&
      node.questionDotToken === undefined
    ) {
      const base = getTarget(node.expression, scope);
      if (base.kind === "carried") {
        throw new TlaTypeScriptError(
          `tla-ts can't prove a write into ${describe(node)} in a loop over a collection of unknown size: assign the whole value, or write the loop with a literal bound`,
          node,
        );
      }
      if (base.shape === undefined && !(base.isFresh && base.keys.length === 0)) {
        throw new TlaTypeScriptError(
          `tla-ts can't prove a write into ${describe(node.expression)}, which may hold an object the state holds: write to the state variable`,
          node,
        );
      }
      if (ts.isPropertyAccessExpression(node)) {
        const key: PathKey = isRecordMap(node.expression)
          ? { kind: "index", value: simple(formatProofString(node.name.text, node)) }
          : { kind: "field", name: node.name.text };
        return {
          ...base,
          keys: [...base.keys, key],
          shape: base.shape === undefined ? undefined : getShape(base.shape, [key]),
        };
      }
      if (!isArray(node.expression) && !isRecordMap(node.expression)) {
        throw new TlaTypeScriptError(
          `tla-ts can't prove a write into ${describe(node.expression)}, which is neither an array nor a Record`,
          node,
        );
      }
      const key: PathKey = isArray(node.expression)
        ? {
            kind: "element",
            value: getIndex(node.argumentExpression, scope),
            index: requireNumber(node.argumentExpression, scope),
            isLoose: hasLooseCheck(node.argumentExpression, ts.isNumericLiteral),
          }
        : { kind: "index", value: translateExpression(node.argumentExpression, scope) };
      return {
        ...base,
        keys: [...base.keys, key],
        shape: base.shape === undefined ? undefined : `${base.shape}[]`,
      };
    }
    throw new TlaTypeScriptError(`tla-ts can't prove a write to ${describe(node)}`, node);
  };

  const requireAssignable = (target: Target, node: ts.Node) => {
    if (target.isImport && (target.kind === "carried" || target.keys.length === 0)) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove a write to the import ${target.symbol.name}: JavaScript's imports are read-only, so call a function of its module that writes it`,
        node,
      );
    }
  };

  const getCurrent = (target: Target & { kind: "value" }) =>
    atom(`${wrap(target.root, ATOM)}${formatKeys(target.keys)}`);

  const updateTarget = (
    target: Target & { kind: "value" },
    environment: Environment,
    change: (old: Value) => Value,
    isInPlace = target.keys.length > 0,
  ): Environment => {
    const root = environment.values.get(target.symbol) ?? target.root;
    const value =
      target.keys.length === 0
        ? change(root)
        : atom(
            `[${wrap(root, ATOM)} EXCEPT !${formatKeys(target.keys)} = ${change(simple("@")).text}]`,
          );
    const values = new Map(environment.values).set(
      target.symbol,
      target.isFresh && target.keys.length > 0 ? { ...value, isFresh: true } : value,
    );
    const written = target.shape;
    if (isInPlace && written !== undefined) {
      for (const [symbol, held] of values) {
        if (held.alias !== undefined && isUnder(held.alias, written)) {
          values.set(symbol, { ...held, stale: written });
        }
      }
    }
    return { ...environment, values };
  };

  const getClaimedLength = (target: Target & { kind: "value" }) =>
    target.keys
      .slice(0, -1)
      .reduce(
        (lengths: Lengths | undefined, key) =>
          key.kind === "field"
            ? lengths?.fields?.get(key.name)
            : key.kind === "element"
              ? lengths?.elements
              : undefined,
        module.lengths.get(target.symbol),
      )?.length;

  const writeTarget = (
    target: Target & { kind: "value" },
    environment: Environment,
    change: (old: Value) => Value,
  ): Environment => {
    const key = target.keys.at(-1);
    if (key === undefined || key.kind === "field") return updateTarget(target, environment, change);
    const length = getClaimedLength(target);
    const index = Number(key.value.text);
    if (length !== undefined && Number.isInteger(index) && index >= 1 && index <= length) {
      return updateTarget(target, environment, change);
    }
    const getWriter = (container: Value) => {
      if (key.kind === "index") return "WriteKey";
      const isGapless = index <= 1 || key.value.text === `${getLength(container).text} + 1`;
      return isGapless || !module.isSkippingGaps ? "WriteElement" : "WriteDense";
    };
    const grown = updateTarget(
      { ...target, keys: target.keys.slice(0, -1) },
      environment,
      (container) => ({
        ...getApplication(getWriter(container), [
          container,
          key.value,
          change(atom(`${wrap(container, ATOM)}[${key.value.text}]`)),
        ]),
        isFresh: target.isFresh,
      }),
      true,
    );
    if (length === undefined || key.kind === "index") return grown;
    const bounded = {
      // Z3 often runs out of time unless the condition has the form of the program's own check, < or <=.
      isInside: key.isLoose
        ? getBinary(AT_MOST, key.index, getNumber(BigInt(length - 1)))
        : getBinary(LESS, key.index, getNumber(BigInt(length))),
      kept: getPresent(updateTarget(target, environment, change).values.get(target.symbol)),
    };
    const values = new Map(grown.values).set(target.symbol, {
      ...getConditional(
        getBinary(AT_MOST, key.value, getNumber(BigInt(length))),
        bounded.kept,
        getPresent(grown.values.get(target.symbol)),
      ),
      isFresh: target.isFresh,
      bounded,
    });
    return { ...grown, values };
  };

  const recordDelta = (
    symbol: ts.Symbol,
    delta: Delta,
    environment: Environment,
    scope: Scope,
    node: ts.Node,
    isMutation: boolean,
  ): Environment => {
    const existing = environment.carried.get(symbol);
    const outer = scope.loop?.outerCarried.get(symbol);
    const initial =
      existing?.initial ?? (outer === undefined ? environment.values.get(symbol) : undefined);
    if (existing === undefined && outer === undefined && initial === undefined) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove a write to ${symbol.name}, which is neither a state variable nor a local`,
        node,
      );
    }
    if (
      isMutation &&
      !variableSymbols.has(symbol) &&
      initial?.isFresh !== true &&
      outer === undefined
    ) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove ${describe(node)}, which may change an object the state holds: call it on the state variable`,
        node,
      );
    }
    const carried = existing ?? {
      name: symbol.name,
      initial,
      delta,
      node,
    };
    const values = new Map(environment.values);
    values.delete(symbol);
    return {
      ...environment,
      values,
      carried: new Map(environment.carried).set(symbol, {
        ...carried,
        delta: existing === undefined ? delta : getSequenced(existing, delta),
      }),
    };
  };

  const translateMutation = (node: ts.CallExpression, scope: Scope): Mutation | undefined => {
    const callee = node.expression;
    if (
      !ts.isPropertyAccessExpression(callee) ||
      callee.questionDotToken !== undefined ||
      !MUTATORS.has(callee.name.text)
    ) {
      return undefined;
    }
    const method = callee.name.text;
    const receiver = callee.expression;
    const target = getTarget(receiver, scope);
    const args = translateArguments(node.arguments, scope);
    const isSet = isSetType(checker, getType(receiver));
    if (isSet && (method === "add" || method === "delete")) {
      requirePrimitiveMember(node.arguments[0], method);
    }
    if (target.kind === "carried") {
      const record = (delta: Delta) => ({
        environment: recordDelta(target.symbol, delta, scope.environment, scope, node, true),
        value: undefined,
      });
      if (isArray(receiver) && method === "push" && args.length >= 1) {
        return record({ kind: "push", elements: args });
      }
      if (isSet && (method === "add" || method === "delete") && args.length === 1) {
        return record({
          kind: "members",
          operation: method,
          members: [{ condition: TRUE, value: args[0] }],
        });
      }
      if (isSet && method === "clear" && args.length === 0) {
        return record({ kind: "assign", when: TRUE, value: EMPTY_SET });
      }
      throw new TlaTypeScriptError(
        `tla-ts can't prove ${describe(node)} in a loop over a collection of unknown size: the result depends on the order of the iterations, so write the loop with a literal bound`,
        node,
      );
    }
    if (target.shape === undefined && !(target.isFresh && target.keys.length === 0)) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove ${describe(node)}, which may change an object the state holds: call ${method} on the state variable`,
        node,
      );
    }
    const current = getCurrent(target);
    const update = (change: (old: Value) => Value) =>
      updateTarget(target, scope.environment, change, true);
    const updateRoot = (change: (old: Value) => Value) =>
      target.keys.length === 0
        ? updateTarget(
            target,
            scope.environment,
            (old) => ({ ...change(old), isFresh: target.isFresh }),
            true,
          )
        : update(change);
    if (isArray(receiver)) {
      const grown = getBinary(PLUS, getLength(current), simple(String(args.length)));
      if (method === "push" && args.length >= 1) {
        return {
          environment: updateRoot((old) =>
            args.length === 1
              ? getApplication("Append", [old, args[0]])
              : getBinary(CONCATENATION, old, getTuple(args)),
          ),
          value: grown,
        };
      }
      if (method === "unshift" && args.length >= 1) {
        return {
          environment: updateRoot((old) => getBinary(CONCATENATION, getTuple(args), old)),
          value: grown,
        };
      }
      if (method === "pop" && args.length === 0) {
        return {
          environment: updateRoot((old) =>
            getApplication("SubSeq", [
              old,
              simple("1"),
              getBinary(MINUS, getLength(old), simple("1")),
            ]),
          ),
          value: atom(`${current.text}[Len(${current.text})]`),
        };
      }
      if (method === "shift" && args.length === 0) {
        return {
          environment: updateRoot((old) => getApplication("Tail", [old])),
          value: getApplication("Head", [current]),
        };
      }
    }
    if (isSet) {
      if (method === "add" && args.length === 1) {
        const add = (old: Value) => getBinary(UNION, old, atom(`{${args[0].text}}`));
        return { environment: updateRoot(add), value: add(current) };
      }
      if (method === "delete" && args.length === 1) {
        return {
          environment: updateRoot((old) => getBinary(DIFFERENCE, old, atom(`{${args[0].text}}`))),
          value: getBinary(MEMBER, args[0], current),
        };
      }
      if (method === "clear" && args.length === 0) {
        return { environment: updateRoot(() => simple("{}")), value: simple("{}") };
      }
    }
    throw new TlaTypeScriptError(
      `tla-ts can't prove the method ${method} of ${describe(receiver)}`,
      node,
    );
  };

  const isNewValue = (node: ts.Expression | undefined): boolean => {
    if (node === undefined) return false;
    const inner = skipOuter(node);
    if (isPrimitiveType(getType(inner))) return true;
    if (ts.isArrayLiteralExpression(inner)) {
      return inner.elements.every((element) => !ts.isSpreadElement(element) && isNewValue(element));
    }
    return (
      ts.isObjectLiteralExpression(inner) &&
      inner.properties.every((property) =>
        ts.isPropertyAssignment(property)
          ? isNewValue(property.initializer)
          : ts.isShorthandPropertyAssignment(property) && isPrimitiveType(getType(property.name)),
      )
    );
  };

  const getReadShape = (node: ts.Expression, scope: Scope): string | undefined => {
    const inner = skipOuter(node);
    if (isPrimitiveType(getType(inner))) return undefined;
    if (ts.isIdentifier(inner)) {
      const symbol = getSymbol(inner);
      const held = symbol === undefined ? undefined : scope.environment.values.get(symbol);
      return held?.alias ?? (symbol === undefined ? undefined : variableSymbols.get(symbol)?.name);
    }
    if (ts.isPropertyAccessExpression(inner) && inner.questionDotToken === undefined) {
      return extendShape(getReadShape(inner.expression, scope), `.${inner.name.text}`);
    }
    if (ts.isElementAccessExpression(inner) && inner.questionDotToken === undefined) {
      return extendShape(getReadShape(inner.expression, scope), "[]");
    }
    if (ts.isConditionalExpression(inner)) {
      const whenTrue = getReadShape(inner.whenTrue, scope);
      const whenFalse = getReadShape(inner.whenFalse, scope);
      return whenTrue === undefined || whenTrue === whenFalse
        ? whenFalse
        : whenFalse === undefined
          ? whenTrue
          : ANY_SHAPE;
    }
    if (ts.isArrayLiteralExpression(inner)) {
      return getHeldShape(
        inner.elements.map((element) =>
          ts.isSpreadElement(element)
            ? extendShape(getReadShape(element.expression, scope), "[]")
            : getReadShape(element, scope),
        ),
      );
    }
    if (ts.isObjectLiteralExpression(inner)) {
      return getHeldShape(
        inner.properties.map((property) =>
          ts.isSpreadAssignment(property)
            ? getHeldShape([getReadShape(property.expression, scope)])
            : ts.isPropertyAssignment(property)
              ? getReadShape(property.initializer, scope)
              : ts.isShorthandPropertyAssignment(property)
                ? getReadShape(property.name, scope)
                : ANY_SHAPE,
        ),
      );
    }
    if (ts.isNewExpression(inner)) return undefined;
    if (ts.isCallExpression(inner) && ts.isPropertyAccessExpression(inner.expression)) {
      const method = inner.expression.name.text;
      const base = getReadShape(inner.expression.expression, scope);
      if (method === "pop" || method === "shift" || method === "at") return extendShape(base, "[]");
      if (method === "slice" || method === "concat") {
        return getHeldShape([
          extendShape(base, "[]"),
          ...inner.arguments.map((argument) => extendShape(getReadShape(argument, scope), "[]")),
        ]);
      }
    }
    const callable = ts.isCallExpression(inner) ? getCallable(inner.expression, scope) : undefined;
    return callable !== undefined &&
      getReturnedExpressions(getCallableNode(callable)).every(isNewValue)
      ? undefined
      : ANY_SHAPE;
  };

  const runValue = (
    node: ts.Expression,
    scope: Scope,
    rest: (environment: Environment, value: Value) => Tree,
  ): Tree => {
    const inner = skipOuter(node);
    if (ts.isCallExpression(inner) && inner.questionDotToken === undefined) {
      const callable = getCallable(inner.expression, scope);
      if (callable !== undefined && isInlined(callable)) {
        return inlineCall(inner, callable, scope, (environment, returned) => {
          if (returned === undefined) {
            throw new TlaTypeScriptError(
              `tla-ts can't prove ${describe(inner)} as a value: ${getCallableName(callable)} returns no value on some path`,
              inner,
            );
          }
          return rest(environment, returned);
        });
      }
      const mutation = callable === undefined ? translateMutation(inner, scope) : undefined;
      if (mutation !== undefined) {
        if (mutation.value === undefined) {
          throw new TlaTypeScriptError(
            `tla-ts can't prove the value of ${describe(inner)} in a loop over a collection of unknown size: call it as a statement`,
            inner,
          );
        }
        return rest(mutation.environment, mutation.value);
      }
    }
    return rest(scope.environment, translateExpression(node, scope));
  };

  const runFunctionValue = (
    node: ts.Expression,
    scope: Scope,
    rest: (environment: Environment, closure: Closure) => Tree,
  ): Tree => {
    const inner = skipOuter(node);
    if (ts.isCallExpression(inner)) {
      const callable = getCallable(inner.expression, scope);
      if (callable !== undefined) {
        return inlineCall(inner, callable, scope, (environment, _returned, closure) => {
          if (closure === undefined) {
            throw new TlaTypeScriptError(
              `tla-ts can't prove ${describe(inner)}, which returns a function that it chooses as it runs: return one function`,
              inner,
            );
          }
          return rest(environment, closure);
        });
      }
    }
    return rest(scope.environment, getClosure(inner, scope));
  };

  const isInlined = (callable: Callable) =>
    callable.kind === "closure" || !isOperator(callable.proofFunction);

  const requireEscapable = (
    closure: Closure,
    node: ts.Node,
    returning: FunctionNode,
    scope: Scope,
  ) => {
    if (scope.loop !== undefined && isWithin(scope.loop.iterationScopes[0], returning)) {
      throw new TlaTypeScriptError(
        "tla-ts can't prove a function returned from inside a loop over a collection of unknown size: return it after the loop",
        node,
      );
    }
    const visit = (inner: ts.Node): void => {
      if (ts.isIdentifier(inner)) {
        const symbol = getSymbol(inner);
        if (
          symbol !== undefined &&
          module.written.has(symbol) &&
          isDeclaredWithin(symbol, returning) &&
          !isDeclaredWithin(symbol, closure.node)
        ) {
          throw new TlaTypeScriptError(
            `tla-ts can't prove ${getFunctionName(returning)}, which returns a function that reads ${inner.text} after ${getFunctionName(returning)} returns, while ${inner.text} may change: pass ${inner.text} to the function instead`,
            inner,
          );
        }
      }
      ts.forEachChild(inner, visit);
    };
    visit(closure.node);
  };

  const runReturn = (
    expression: ts.Expression | undefined,
    scope: Scope,
    returning: FunctionNode,
  ): Tree => {
    const done = (environment: Environment, returned: Value | undefined, closure?: Closure) =>
      leaf({ ...environment, returned, returnedClosure: closure }, { kind: "return" });
    if (expression === undefined) return done(scope.environment, undefined);
    if (isFunctionType(getType(expression))) {
      return runFunctionValue(expression, scope, (environment, closure) => {
        requireEscapable(closure, expression, returning, scope);
        return done(environment, undefined, closure);
      });
    }
    const inner = skipOuter(expression);
    if (returning.body === expression && isEffect(inner)) {
      return runEffect(inner, scope, (environment) => done(environment, undefined));
    }
    const callable =
      ts.isCallExpression(inner) && inner.questionDotToken === undefined
        ? getCallable(inner.expression, scope)
        : undefined;
    if (ts.isCallExpression(inner) && callable !== undefined && isInlined(callable)) {
      return inlineCall(inner, callable, scope, (environment, returned) =>
        done(environment, returned),
      );
    }
    return runValue(expression, scope, (environment, value) => done(environment, value));
  };

  const isEffect = (node: ts.Expression) =>
    ts.isBinaryExpression(node)
      ? node.operatorToken.kind === Kind.EqualsToken || COMPOUND.has(node.operatorToken.kind)
      : (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
        (node.operator === Kind.PlusPlusToken || node.operator === Kind.MinusMinusToken);

  const hoistFunctions = (statements: readonly ts.Statement[], scope: Scope): Scope => {
    const declarations = statements.filter(ts.isFunctionDeclaration);
    if (declarations.length === 0) return scope;
    const values = new Map(scope.environment.values);
    const functions = new Map(scope.environment.functions);
    for (const declaration of declarations) {
      requireCallable(declaration);
      if (declaration.name === undefined || declaration.body === undefined) {
        throw new TlaTypeScriptError(
          "tla-ts can't prove a function without a name and a body",
          declaration,
        );
      }
      functions.set(getPresent(getSymbol(declaration.name)), {
        node: declaration,
        values,
        functions,
      });
    }
    return withEnvironment(scope, { ...scope.environment, functions });
  };

  const runStatements = (
    statements: readonly ts.Statement[],
    index: number,
    given: Scope,
  ): Tree => {
    const scope = index === 0 ? hoistFunctions(statements, given) : given;
    if (index === statements.length) return leaf(scope.environment, undefined);
    const statement = statements[index];
    const rest = (environment: Environment) =>
      runStatements(statements, index + 1, withEnvironment(scope, environment));
    return runStatement(statement, scope, rest, []);
  };

  const runStatement = (
    statement: ts.Statement,
    scope: Scope,
    rest: (environment: Environment) => Tree,
    labels: readonly string[],
  ): Tree => {
    if (ts.isEmptyStatement(statement) || ts.isFunctionDeclaration(statement)) {
      return rest(scope.environment);
    }
    if (ts.isReturnStatement(statement)) {
      return runReturn(
        statement.expression,
        scope,
        getPresent(
          ts.findAncestor(
            statement,
            (node): node is FunctionNode =>
              ts.isFunctionDeclaration(node) ||
              ts.isArrowFunction(node) ||
              ts.isFunctionExpression(node),
          ),
        ),
      );
    }
    if (ts.isBreakStatement(statement) || ts.isContinueStatement(statement)) {
      return leaf(scope.environment, {
        kind: ts.isBreakStatement(statement) ? "break" : "continue",
        label: statement.label?.text,
      });
    }
    if (ts.isBlock(statement)) return runThen(runStatements(statement.statements, 0, scope), rest);
    if (ts.isLabeledStatement(statement)) {
      const inner = [...labels, statement.label.text];
      if (
        ts.isLabeledStatement(statement.statement) ||
        ts.isIterationStatement(statement.statement, false)
      ) {
        return runStatement(statement.statement, scope, rest, inner);
      }
      const tree = runStatement(
        statement.statement,
        scope,
        (environment) => leaf(environment, undefined),
        [],
      );
      return runAfter(
        mapLeaves(tree, (labeled) =>
          labeled.exit?.kind === "break" && labeled.exit.label === statement.label.text
            ? leaf(labeled.environment, undefined)
            : labeled,
        ),
        rest,
      );
    }
    if (ts.isIfStatement(statement)) {
      const condition = requireBoolean(statement.expression, scope);
      if (condition.constant === true) {
        return runThen(runStatements([statement.thenStatement], 0, scope), rest);
      }
      if (condition.constant === false) {
        return statement.elseStatement === undefined
          ? rest(scope.environment)
          : runThen(runStatements([statement.elseStatement], 0, scope), rest);
      }
      const whenTrue = runStatements([statement.thenStatement], 0, scope);
      const whenFalse =
        statement.elseStatement === undefined
          ? leaf(scope.environment, undefined)
          : runStatements([statement.elseStatement], 0, scope);
      return runThen({ kind: "branch", condition, whenTrue, whenFalse }, rest);
    }
    if (ts.isSwitchStatement(statement)) return runThen(runSwitch(statement, scope), rest);
    if (ts.isVariableStatement(statement)) {
      return runDeclarations(statement.declarationList, 0, scope, rest);
    }
    if (ts.isExpressionStatement(statement)) return runEffect(statement.expression, scope, rest);
    if (ts.isThrowStatement(statement)) {
      throw new TlaTypeScriptError(
        "tla-ts can't prove a function that throws: return early to leave the state as it is, or make the condition an invariant",
        statement,
      );
    }
    if (ts.isIterationStatement(statement, false)) {
      return runAfter(runLoop(statement, scope, labels), rest);
    }
    throw new TlaTypeScriptError(
      `tla-ts can't prove the statement ${describe(statement)}`,
      statement,
    );
  };

  const runDeclarations = (
    list: ts.VariableDeclarationList,
    index: number,
    scope: Scope,
    rest: (environment: Environment) => Tree,
  ): Tree => {
    if ((list.flags & (ts.NodeFlags.Const | ts.NodeFlags.Let)) === 0) {
      throw new TlaTypeScriptError(
        "tla-ts can't prove a var inside a function: declare it with let or const",
        list,
      );
    }
    if (index === list.declarations.length) return rest(scope.environment);
    const declaration = list.declarations[index];
    if (!ts.isIdentifier(declaration.name)) {
      throw new TlaTypeScriptError(
        "tla-ts can't prove a destructuring declaration: name each value",
        declaration,
      );
    }
    const initializer = declaration.initializer;
    if (initializer === undefined) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove ${declaration.name.text} without a value: give it one where it's declared`,
        declaration,
      );
    }
    const symbol = getPresent(getSymbol(declaration.name));
    const next = (environment: Environment) =>
      runDeclarations(list, index + 1, withEnvironment(scope, environment), rest);
    if (isFunctionType(getType(declaration.name))) {
      if ((list.flags & ts.NodeFlags.Const) === 0) {
        throw new TlaTypeScriptError(
          `tla-ts can't prove the function in the let ${declaration.name.text}: keep a function in a const`,
          declaration,
        );
      }
      return runFunctionValue(initializer, scope, (environment, closure) =>
        next(withFunction(environment, symbol, closure)),
      );
    }
    const alias = getReadShape(initializer, scope);
    return runValue(initializer, scope, (environment, value) =>
      next(withValue(environment, symbol, alias === undefined ? value : { ...value, alias })),
    );
  };

  const getClauseBody = (clause: ts.CaseOrDefaultClause, isLast: boolean) => {
    const only = clause.statements[0];
    const statements =
      clause.statements.length === 1 && ts.isBlock(only) ? only.statements : clause.statements;
    const last = statements.at(-1);
    const isBroken = last !== undefined && ts.isBreakStatement(last) && last.label === undefined;
    if (
      !isBroken &&
      !isLast &&
      (last === undefined ||
        !(ts.isReturnStatement(last) || ts.isContinueStatement(last) || ts.isBreakStatement(last)))
    ) {
      throw new TlaTypeScriptError(
        "tla-ts can't prove a case that falls through: end it with break or return",
        clause,
      );
    }
    return isBroken ? statements.slice(0, -1) : statements;
  };

  const runSwitch = (statement: ts.SwitchStatement, scope: Scope): Tree => {
    if (!isPrimitiveType(getType(statement.expression))) {
      throw new TlaTypeScriptError(
        "tla-ts can't prove a switch on a value that isn't a number, a string or a boolean",
        statement.expression,
      );
    }
    const switched = translateExpression(statement.expression, scope);
    const clauses = statement.caseBlock.clauses;
    const arms: { condition: Value; body: readonly ts.Statement[] }[] = [];
    let fallback: readonly ts.Statement[] | undefined;
    let pending: Value[] = [];
    for (const [position, clause] of clauses.entries()) {
      if (ts.isCaseClause(clause)) {
        const matched = translateExpression(clause.expression, scope);
        pending.push(
          getFolded(
            getEqual(switched, matched, isNumberType(getType(statement.expression))),
            [switched, matched],
            switched.constant !== undefined && matched.constant !== undefined
              ? switched.constant === matched.constant
              : undefined,
            clause.expression,
          ),
        );
      }
      if (clause.statements.length === 0 && position < clauses.length - 1) continue;
      const body = getClauseBody(clause, position === clauses.length - 1);
      if (ts.isCaseClause(clause)) {
        arms.push({ condition: pending.reduce(getOr), body });
      } else if (pending.length > 0) {
        throw new TlaTypeScriptError(
          "tla-ts can't prove a case that falls through to default",
          clause,
        );
      } else {
        fallback = body;
      }
      pending = [];
    }
    const runArm = (body: readonly ts.Statement[]) =>
      mapLeaves(runStatements(body, 0, scope), (inner) =>
        inner.exit?.kind === "break" && inner.exit.label === undefined
          ? leaf(inner.environment, undefined)
          : inner,
      );
    const build = (position: number): Tree => {
      const arm = arms[position];
      if (arm === undefined) {
        return fallback === undefined ? leaf(scope.environment, undefined) : runArm(fallback);
      }
      if (arm.condition.constant === true) return runArm(arm.body);
      if (arm.condition.constant === false) return build(position + 1);
      return {
        kind: "branch",
        condition: arm.condition,
        whenTrue: runArm(arm.body),
        whenFalse: build(position + 1),
      };
    };
    return build(0);
  };

  const inlineCall = (
    node: ts.CallExpression,
    callable: Callable,
    scope: Scope,
    rest: (
      environment: Environment,
      returned: Value | undefined,
      closure: Closure | undefined,
    ) => Tree,
  ): Tree => {
    const callee = getCallableNode(callable);
    const environment = bindArguments(callable, getArguments(node), scope, node);
    const tree = getBodyTree(callable, getInnerScope(scope, environment, callee), node);
    const resume = (inner: Environment) =>
      rest(
        {
          ...inner,
          functions: scope.environment.functions,
          returned: scope.environment.returned,
          returnedClosure: scope.environment.returnedClosure,
        },
        inner.returned,
        inner.returnedClosure,
      );
    return hasExit(tree)
      ? mapLeaves(tree, (inner) => resume(inner.environment))
      : resume(mergeTree(tree));
  };

  const assignTarget = (
    target: Target,
    environment: Environment,
    value: Value,
    scope: Scope,
    node: ts.Node,
  ) =>
    target.kind === "carried"
      ? recordDelta(
          target.symbol,
          { kind: "assign", when: TRUE, value },
          environment,
          scope,
          node,
          false,
        )
      : writeTarget(target, environment, () => value);

  const countTarget = (
    target: Target,
    operator: ts.SyntaxKind,
    operand: Value,
    scope: Scope,
    node: ts.Node,
  ) => {
    if (target.kind === "value") {
      return writeTarget(target, scope.environment, (old) =>
        translateArithmetic(operator, old, operand, node),
      );
    }
    if (operator !== Kind.PlusToken && operator !== Kind.MinusToken) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove ${describe(node)} in a loop over a collection of unknown size: it proves += and -=, so write the loop with a literal bound`,
        node,
      );
    }
    const amount =
      operator === Kind.PlusToken
        ? operand
        : getFolded(
            { text: `-${wrap(operand, PREFIX_MINUS + 1)}`, precedence: PREFIX_MINUS },
            [operand],
            typeof operand.constant === "bigint" ? -operand.constant : undefined,
            node,
          );
    return recordDelta(
      target.symbol,
      { kind: "members", operation: "count", members: [{ condition: TRUE, value: amount }] },
      scope.environment,
      scope,
      node,
      false,
    );
  };

  const runEffect = (
    node: ts.Expression,
    scope: Scope,
    rest: (environment: Environment) => Tree,
  ): Tree => {
    if (ts.isParenthesizedExpression(node)) return runEffect(node.expression, scope, rest);
    if (ts.isBinaryExpression(node)) {
      const kind = node.operatorToken.kind;
      const compound = COMPOUND.get(kind);
      if (kind === Kind.EqualsToken) {
        const target = getTarget(node.left, scope);
        requireAssignable(target, node);
        if (isFunctionType(getType(node.left))) {
          throw new TlaTypeScriptError(
            `tla-ts can't prove the assignment of a function to ${describe(node.left)}: keep a function in a const`,
            node,
          );
        }
        return runValue(node.right, scope, (environment, value) =>
          rest(assignTarget(target, environment, value, scope, node)),
        );
      }
      if (compound !== undefined) {
        const target = getTarget(node.left, scope);
        requireAssignable(target, node);
        if (compound === Kind.PlusToken && isStringType(getType(node.left))) {
          const operand = translateExpression(node.right, scope);
          if (!isStringType(getType(node.right))) {
            throw new TlaTypeScriptError(
              `tla-ts can't prove ${describe(node)}: += proves two numbers or two strings`,
              node,
            );
          }
          if (target.kind === "carried") {
            throw new TlaTypeScriptError(
              `tla-ts can't prove ${describe(node)} in a loop over a collection of unknown size: TLAPS can't join the strings of each iteration, so write the loop with a literal bound`,
              node,
            );
          }
          return rest(
            writeTarget(target, scope.environment, (old) => getBinary(CONCATENATION, old, operand)),
          );
        }
        if (!isNumberType(getType(node.left))) {
          throw new TlaTypeScriptError(
            `tla-ts can't prove ${describe(node)} of a value that isn't a number`,
            node,
          );
        }
        const operand =
          compound === Kind.AsteriskAsteriskToken
            ? requireExponent(node.right, scope)
            : requireNumber(node.right, scope);
        return rest(countTarget(target, compound, operand, scope, node));
      }
    }
    if (
      (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
      (node.operator === Kind.PlusPlusToken || node.operator === Kind.MinusMinusToken)
    ) {
      const target = getTarget(node.operand, scope);
      requireAssignable(target, node);
      return rest(
        countTarget(
          target,
          node.operator === Kind.PlusPlusToken ? Kind.PlusToken : Kind.MinusToken,
          ONE,
          scope,
          node,
        ),
      );
    }
    if (ts.isCallExpression(node) && node.questionDotToken === undefined) {
      const callable = getCallable(node.expression, scope);
      if (callable?.kind === "function" && isOperator(callable.proofFunction)) {
        throw new TlaTypeScriptError(
          `tla-ts can't prove a call of ${callable.proofFunction.name} as a statement: it changes nothing`,
          node,
        );
      }
      if (callable !== undefined) {
        return inlineCall(node, callable, scope, (environment) => rest(environment));
      }
      const callee = node.expression;
      if (ts.isPropertyAccessExpression(callee) && callee.name.text === "forEach") {
        return runAfter(runForEach(node, callee, scope), rest);
      }
      const mutation = translateMutation(node, scope);
      if (mutation !== undefined) return rest(mutation.environment);
    }
    throw new TlaTypeScriptError(
      `tla-ts can't prove the statement ${describe(node)}: it changes nothing`,
      node,
    );
  };

  const continueIteration = (
    body: Tree,
    labels: readonly string[],
    next: (environment: Environment) => Tree,
  ): Tree => {
    const isProceeding = (inner: Leaf) =>
      inner.exit === undefined ||
      (inner.exit.kind === "continue" && isOwnLabel(inner.exit.label, labels));
    const proceeding = mergePicked(body, isProceeding);
    const stopped = prune(body, (inner) => !isProceeding(inner));
    const left =
      stopped === undefined
        ? undefined
        : mapLeaves(stopped, (inner) =>
            inner.exit?.kind === "break" && isOwnLabel(inner.exit.label, labels)
              ? leaf(inner.environment, undefined)
              : inner,
          );
    if (proceeding === undefined) return getPresent(left);
    if (left === undefined) return next(proceeding);
    return {
      kind: "branch",
      condition: getCondition(body, isProceeding),
      whenTrue: next(proceeding),
      whenFalse: left,
    };
  };

  const getLoopSymbol = (initializer: ts.ForInitializer) => {
    if (
      !ts.isVariableDeclarationList(initializer) ||
      (initializer.flags & (ts.NodeFlags.Const | ts.NodeFlags.Let)) === 0 ||
      initializer.declarations.length !== 1 ||
      !ts.isIdentifier(initializer.declarations[0].name)
    ) {
      throw new TlaTypeScriptError(
        "tla-ts can't prove a loop that doesn't declare its one variable: write for (const x of xs)",
        initializer,
      );
    }
    return getPresent(getSymbol(initializer.declarations[0].name));
  };

  const getRootSymbol = (node: ts.Expression): ts.Symbol | undefined => {
    const inner = skipOuter(node);
    if (ts.isIdentifier(inner)) return getSymbol(inner);
    return ts.isPropertyAccessExpression(inner) || ts.isElementAccessExpression(inner)
      ? getRootSymbol(inner.expression)
      : undefined;
  };

  const getDependencies = (node: ts.Node) => {
    const found = new Set<ts.Symbol>();
    const visit = (inner: ts.Node) => {
      if (ts.isIdentifier(inner)) {
        const symbol = getSymbol(inner);
        if (symbol !== undefined) {
          found.add(symbol);
          for (const read of module.functions.get(symbol)?.reads ?? []) found.add(read);
        }
      }
      ts.forEachChild(inner, visit);
    };
    visit(node);
    return [...found];
  };

  const unroll = (
    scope: Scope,
    labels: readonly string[],
    condition: ts.Expression | undefined,
    body: ts.Statement,
    isTestedFirst: boolean,
    advance: (scope: Scope, next: (environment: Environment) => Tree) => Tree,
  ): Tree => {
    const run = (environment: Environment, iterations: number): Tree => {
      const iterationScope = withEnvironment(scope, environment);
      const tree = runStatements([body], 0, iterationScope);
      return continueIteration(tree, labels, (proceeding) =>
        advance(withEnvironment(scope, proceeding), (advanced) =>
          checkCondition(advanced, iterations + 1),
        ),
      );
    };
    const checkCondition = (environment: Environment, iterations: number): Tree => {
      const tested =
        condition === undefined
          ? TRUE
          : requireBoolean(condition, withEnvironment(scope, environment));
      if (tested.constant === false) return leaf(environment, undefined);
      const node = condition ?? body;
      if (iterations === UNROLL_LIMIT) {
        throw new TlaTypeScriptError(
          `tla-ts can't prove a loop that runs more than ${UNROLL_LIMIT} times unless it counts by one to a bound or iterates over an array or a Set: TLAPS has no closed form of what its iterations do`,
          node,
        );
      }
      if (tested.constant !== true) {
        throw new TlaTypeScriptError(
          `tla-ts can't prove a loop whose condition ${describe(node)} depends on what it can't know before the loop runs: count from a start to a bound by one, iterate over an array or a Set, or bound the loop with literals`,
          node,
        );
      }
      return run(environment, iterations);
    };
    return isTestedFirst ? checkCondition(scope.environment, 0) : run(scope.environment, 0);
  };

  const runLoop = (
    statement: ts.IterationStatement,
    scope: Scope,
    labels: readonly string[],
  ): Tree => {
    if (ts.isForOfStatement(statement)) return runForOf(statement, scope, labels);
    if (ts.isForInStatement(statement)) return runForIn(statement, scope, labels);
    if (ts.isForStatement(statement)) return runFor(statement, scope, labels);
    if (ts.isWhileStatement(statement) || ts.isDoStatement(statement)) {
      return unroll(
        scope,
        labels,
        statement.expression,
        statement.statement,
        ts.isWhileStatement(statement),
        (advanceScope, next) => next(advanceScope.environment),
      );
    }
    throw new TlaTypeScriptError(`tla-ts can't prove the loop ${describe(statement)}`, statement);
  };

  const runFor = (statement: ts.ForStatement, scope: Scope, labels: readonly string[]): Tree => {
    const initializer = statement.initializer;
    const start = (rest: (environment: Environment) => Tree) =>
      initializer === undefined
        ? rest(scope.environment)
        : ts.isVariableDeclarationList(initializer)
          ? runDeclarations(initializer, 0, scope, rest)
          : runEffect(initializer, scope, rest);
    return start((environment) => {
      const loopScope = withEnvironment(scope, environment);
      const counting = getCounting(statement, loopScope);
      const low = counting?.low.constant;
      const high = counting?.high.constant;
      if (
        counting !== undefined &&
        !(typeof low === "bigint" && typeof high === "bigint" && high - low < BigInt(UNROLL_LIMIT))
      ) {
        const name = scope.names.getFresh(counting.symbol.name);
        return summarizeLoop(
          {
            node: statement,
            range: {
              kind: "interval",
              low: counting.low,
              high: counting.high,
              isDescending: counting.isDescending,
              size:
                typeof counting.iterations.constant === "bigint"
                  ? getNumber(counting.iterations.constant < 0n ? 0n : counting.iterations.constant)
                  : getApplication("Max", [counting.iterations, ZERO]),
            },
            name,
            dependencies: getDependencies(getPresent(statement.condition)),
            bind: (inner) =>
              withValue(
                inner,
                counting.symbol,
                getArithmetic(simple(name), [counting.low, counting.high]),
              ),
            run: (bodyScope) => runStatements([statement.statement], 0, bodyScope),
          },
          loopScope,
          labels,
        );
      }
      const incrementor = statement.incrementor;
      return unroll(
        loopScope,
        labels,
        statement.condition,
        statement.statement,
        true,
        (advanceScope, next) =>
          incrementor === undefined
            ? next(advanceScope.environment)
            : runEffect(incrementor, advanceScope, next),
      );
    });
  };

  const isNamed = (node: ts.Expression, symbol: ts.Symbol) =>
    ts.isIdentifier(skipOuter(node)) && getSymbol(skipOuter(node)) === symbol;

  const getCounting = (statement: ts.ForStatement, scope: Scope): Counting | undefined => {
    const initializer = statement.initializer;
    const condition = statement.condition;
    const incrementor = statement.incrementor;
    if (
      initializer === undefined ||
      !ts.isVariableDeclarationList(initializer) ||
      initializer.declarations.length !== 1 ||
      !ts.isIdentifier(initializer.declarations[0].name) ||
      condition === undefined ||
      incrementor === undefined ||
      !ts.isBinaryExpression(condition)
    ) {
      return undefined;
    }
    const symbol = getPresent(getSymbol(initializer.declarations[0].name));
    const start = scope.environment.values.get(symbol);
    if (start === undefined || !isNumberType(getType(initializer.declarations[0].name)))
      return undefined;
    const kind = condition.operatorToken.kind;
    const isLeft = isNamed(condition.left, symbol);
    const isRight = isNamed(condition.right, symbol);
    if (isLeft === isRight) return undefined;
    const isLess = isLeft
      ? kind === Kind.LessThanToken || kind === Kind.LessThanEqualsToken
      : kind === Kind.GreaterThanToken || kind === Kind.GreaterThanEqualsToken;
    const isMore = isLeft
      ? kind === Kind.GreaterThanToken || kind === Kind.GreaterThanEqualsToken
      : kind === Kind.LessThanToken || kind === Kind.LessThanEqualsToken;
    if (!isLess && !isMore) return undefined;
    const isStrict = kind === Kind.LessThanToken || kind === Kind.GreaterThanToken;
    const step =
      ts.isPostfixUnaryExpression(incrementor) || ts.isPrefixUnaryExpression(incrementor)
        ? isNamed(incrementor.operand, symbol)
          ? incrementor.operator === Kind.PlusPlusToken
            ? 1
            : incrementor.operator === Kind.MinusMinusToken
              ? -1
              : 0
          : 0
        : ts.isBinaryExpression(incrementor) &&
            isNamed(incrementor.left, symbol) &&
            ts.isNumericLiteral(incrementor.right) &&
            incrementor.right.text === "1"
          ? incrementor.operatorToken.kind === Kind.PlusEqualsToken
            ? 1
            : incrementor.operatorToken.kind === Kind.MinusEqualsToken
              ? -1
              : 0
          : 0;
    if (step !== (isLess ? 1 : -1)) return undefined;
    let isWritten = false;
    const visit = (node: ts.Node) => {
      if (
        (ts.isBinaryExpression(node) &&
          (node.operatorToken.kind === Kind.EqualsToken || COMPOUND.has(node.operatorToken.kind)) &&
          isNamed(node.left, symbol)) ||
        ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
          (node.operator === Kind.PlusPlusToken || node.operator === Kind.MinusMinusToken) &&
          isNamed(node.operand, symbol))
      ) {
        isWritten = true;
      }
      ts.forEachChild(node, visit);
    };
    visit(statement.statement);
    if (isWritten) return undefined;
    const boundNode = isLeft ? condition.right : condition.left;
    const bound = requireNumber(boundNode, scope);
    const edge = isStrict
      ? isLess
        ? getDifference(bound, ONE, boundNode)
        : getSum(bound, ONE, boundNode)
      : bound;
    const span = isLess
      ? getDifference(isStrict ? bound : getSum(bound, ONE, boundNode), start, boundNode)
      : getDifference(start, isStrict ? bound : getDifference(bound, ONE, boundNode), boundNode);
    return isLess
      ? { symbol, low: start, high: edge, isDescending: false, iterations: span }
      : { symbol, low: edge, high: start, isDescending: true, iterations: span };
  };

  const runForOf = (
    statement: ts.ForOfStatement,
    scope: Scope,
    labels: readonly string[],
  ): Tree => {
    if (statement.awaitModifier !== undefined) {
      throw new TlaTypeScriptError("tla-ts can't prove for await", statement);
    }
    const symbol = getLoopSymbol(statement.initializer);
    const expression = statement.expression;
    const literal = skipOuter(expression);
    if (ts.isArrayLiteralExpression(literal) && getStaticLength(literal) !== undefined) {
      return unrollElements(
        literal.elements.map((element) => translateExpression(element, scope)),
        symbol,
        expression,
        scope,
        labels,
        (bodyScope) => runStatements([statement.statement], 0, bodyScope),
      );
    }
    const length = isArray(expression) ? getStaticLength(expression) : undefined;
    const collection = bindTemporary(translateExpression(expression, scope), "items", scope);
    const shape = isPrimitiveType(getType(getPresent(symbol.valueDeclaration)))
      ? undefined
      : getReadShape(expression, scope);
    const getAliased = (index: string) => ({
      ...getElement(collection, index),
      alias: extendShape(shape, "[]"),
    });
    const run = (bodyScope: Scope) => runStatements([statement.statement], 0, bodyScope);
    if (length !== undefined && length <= UNROLL_LIMIT) {
      return unrollElements(
        Array.from({ length }, (_value, position) => getAliased(String(position + 1))),
        symbol,
        expression,
        scope,
        labels,
        run,
      );
    }
    if (isArray(expression)) {
      const name = scope.names.getFresh("i");
      return summarizeLoop(
        {
          node: statement,
          range: { kind: "sequence", sequence: collection },
          name,
          dependencies: getDependencies(expression),
          bind: (environment) => withValue(environment, symbol, getAliased(name)),
          run,
        },
        scope,
        labels,
      );
    }
    if (isSetType(checker, getType(expression))) {
      const name = scope.names.getFresh(symbol.name);
      return summarizeLoop(
        {
          node: statement,
          range: { kind: "set", set: collection },
          name,
          dependencies: getDependencies(expression),
          bind: (environment) => withValue(environment, symbol, simple(name)),
          run,
        },
        scope,
        labels,
      );
    }
    throw new TlaTypeScriptError(
      `tla-ts can't prove a loop over ${describe(expression)}, which is neither an array nor a Set`,
      expression,
    );
  };

  const runForIn = (
    statement: ts.ForInStatement,
    scope: Scope,
    labels: readonly string[],
  ): Tree => {
    const symbol = getLoopSymbol(statement.initializer);
    const expression = statement.expression;
    if (!isRecordMap(expression)) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove a loop over the keys of ${describe(expression)}, which isn't a Record`,
        expression,
      );
    }
    const record = bindTemporary(translateExpression(expression, scope), "record", scope);
    const name = scope.names.getFresh(symbol.name);
    return summarizeLoop(
      {
        node: statement,
        range: { kind: "record", record },
        name,
        dependencies: getDependencies(expression),
        bind: (environment) => withValue(environment, symbol, simple(name)),
        run: (bodyScope) => runStatements([statement.statement], 0, bodyScope),
      },
      scope,
      labels,
    );
  };

  const unrollElements = (
    elements: readonly Value[],
    symbol: ts.Symbol | undefined,
    expression: ts.Expression,
    scope: Scope,
    labels: readonly string[],
    run: (scope: Scope, position: number) => Tree,
  ): Tree => {
    const root = getRootSymbol(expression);
    const before = root === undefined ? undefined : scope.environment.values.get(root)?.text;
    const step = (environment: Environment, position: number): Tree => {
      if (
        root !== undefined &&
        (environment.carried.has(root) || environment.values.get(root)?.text !== before)
      ) {
        throw new TlaTypeScriptError(
          `tla-ts can't prove a loop over ${describe(expression)} that changes ${root.name}, which JavaScript reads again on each iteration`,
          expression,
        );
      }
      if (position === elements.length) return leaf(environment, undefined);
      const bound =
        symbol === undefined ? environment : withValue(environment, symbol, elements[position]);
      const body = run(withEnvironment(scope, bound), position);
      return continueIteration(body, labels, (next) => step(next, position + 1));
    };
    return step(scope.environment, 0);
  };

  const runCallbackBody = (
    callable: Callable,
    args: readonly Value[],
    scope: Scope,
    node: ts.Node,
  ): Tree => {
    const callee = getCallableNode(callable);
    const environment = bindArguments(
      callable,
      args.slice(0, callee.parameters.length).map((value): Argument => ({ kind: "value", value })),
      scope,
      node,
    );
    const tree = getBodyTree(callable, getInnerScope(scope, environment, callee), node);
    return mapLeaves(tree, (inner) =>
      leaf(
        {
          ...inner.environment,
          functions: scope.environment.functions,
          returned: scope.environment.returned,
          returnedClosure: scope.environment.returnedClosure,
        },
        undefined,
      ),
    );
  };

  const runForEach = (
    node: ts.CallExpression,
    callee: ts.PropertyAccessExpression,
    scope: Scope,
  ): Tree => {
    const receiverNode = callee.expression;
    const isSet = isSetType(checker, getType(receiverNode));
    if ((!isArray(receiverNode) && !isSet) || node.arguments.length !== 1) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove the method forEach of ${describe(receiverNode)}`,
        node,
      );
    }
    const callable = getCallback(node.arguments[0], scope);
    const collection = bindTemporary(translateExpression(receiverNode, scope), "items", scope);
    const length = isArray(receiverNode) ? getStaticLength(receiverNode) : undefined;
    if (length !== undefined && length <= UNROLL_LIMIT) {
      return unrollElements(
        Array.from({ length }, (_value, position) => getElement(collection, String(position + 1))),
        undefined,
        receiverNode,
        scope,
        [],
        (bodyScope, position) =>
          runCallbackBody(
            callable,
            [getElement(collection, String(position + 1)), getConstant(BigInt(position), node)],
            bodyScope,
            node,
          ),
      );
    }
    const name = scope.names.getFresh(isSet ? "x" : "i");
    const args = isSet
      ? [simple(name), simple(name)]
      : [
          getElement(collection, name),
          getTyped({ ...getBinary(MINUS, simple(name), ONE), isSimple: true }),
        ];
    return summarizeLoop(
      {
        node,
        range: isSet
          ? { kind: "set", set: collection }
          : { kind: "sequence", sequence: collection },
        name,
        dependencies: getDependencies(receiverNode),
        bind: (environment) => environment,
        run: (bodyScope) => runCallbackBody(callable, args, bodyScope, node),
      },
      scope,
      [],
    );
  };

  const getPosition = (range: LoopRange, position: string, node: ts.Node) => {
    if (range.kind !== "interval") return simple(position);
    const offset = getDifference(simple(position), ONE, node);
    return range.isDescending
      ? getDifference(range.high, offset, node)
      : range.low.constant === 0n
        ? offset
        : getSum(range.low, offset, node);
  };

  const getRangeSize = (range: LoopRange) =>
    range.kind === "sequence"
      ? getLength(range.sequence)
      : range.kind === "interval"
        ? range.size
        : undefined;

  const summarizeLoop = (iteration: Iteration, scope: Scope, labels: readonly string[]): Tree => {
    const name = iteration.name;
    const range = iteration.range;
    const loop: Loop = {
      iterationScopes: [iteration.node],
      reads: new Map(),
      outerCarried: new Map([...(scope.loop?.outerCarried ?? []), ...scope.environment.carried]),
      parent: scope.loop,
    };
    const lets: Binding[] = [];
    const base = { ...copyEnvironment(scope.environment), carried: new Map<ts.Symbol, Carried>() };
    const tree = iteration.run({
      environment: iteration.bind(base),
      names: scope.names,
      lets,
      writableScopes: scope.writableScopes,
      loop,
    });
    const isProceeding = (inner: Leaf) =>
      inner.exit === undefined ||
      (inner.exit.kind === "continue" && isOwnLabel(inner.exit.label, labels));
    const proceeding = mergePicked(tree, isProceeding);
    const stops = getLeaves(tree).filter((inner) => !isProceeding(inner));
    const changed = new Map<ts.Symbol, Carried>();
    for (const environment of [proceeding, ...stops.map((inner) => inner.environment)]) {
      for (const [symbol, carried] of environment?.carried ?? []) {
        if (!changed.has(symbol)) changed.set(symbol, carried);
      }
    }
    for (const [symbol, carried] of changed) {
      const read = loop.reads.get(symbol);
      if (read !== undefined) {
        throw new TlaTypeScriptError(
          `tla-ts can't prove a read of ${symbol.name} in a loop over a collection of unknown size that changes it: each iteration would read what the one before wrote, so write the loop with a literal bound`,
          read,
        );
      }
      if (iteration.dependencies.includes(symbol)) {
        throw new TlaTypeScriptError(
          `tla-ts can't prove a loop that changes ${symbol.name}, which decides how many times it runs`,
          carried.node,
        );
      }
    }
    const isOrdered = range.kind === "sequence" || range.kind === "interval";
    const domain = getRangeDomain(range);
    const stopping = closeValue(
      getCondition(tree, (inner) => !isProceeding(inner)),
      lets,
    );
    const outcomes = new Map<string, { leaf: Leaf; condition: Value }>();
    for (const stop of stops) {
      const environment = stop.environment;
      if (environment.returnedClosure !== undefined) {
        throw new TlaTypeScriptError(
          "tla-ts can't prove a function returned from inside a loop over a collection of unknown size: return it after the loop",
          iteration.node,
        );
      }
      const returned =
        environment.returned === undefined ? undefined : closeValue(environment.returned, lets);
      const deltas = [...environment.carried].map((entry): [ts.Symbol, Delta] => [
        entry[0],
        closeDelta(entry[1].delta, lets),
      ]);
      const key = JSON.stringify({
        exit: stop.exit,
        returned: returned?.text,
        deltas: deltas.map((entry) => [entry[0].name, entry[1]]),
      });
      if (
        (returned !== undefined && mentions(returned.text, name)) ||
        deltas.some((entry) => isDependent(entry[1], name))
      ) {
        throw new TlaTypeScriptError(
          "tla-ts can't prove a loop over a collection of unknown size that stops with what depends on the element it stops at: TLAPS can't find the first such element, so test the elements with every or some, or write the loop with a literal bound",
          iteration.node,
        );
      }
      const condition = closeValue(
        getCondition(tree, (inner) => inner === stop),
        lets,
      );
      const known = outcomes.get(key);
      outcomes.set(key, {
        leaf: {
          kind: "leaf",
          exit: stop.exit,
          environment: {
            ...environment,
            returned,
            carried: new Map(
              deltas.map((entry) => [
                entry[0],
                { ...getPresent(environment.carried.get(entry[0])), delta: entry[1] },
              ]),
            ),
          },
        },
        condition: known === undefined ? condition : getOr(known.condition, condition),
      });
    }
    const hasStops = stopping.constant !== false && outcomes.size > 0;
    const hasEffects = proceeding !== undefined && proceeding.carried.size > 0;
    if (hasStops && !isOrdered && (hasEffects || outcomes.size > 1)) {
      throw new TlaTypeScriptError(
        "tla-ts can't prove a loop over a set or a record that stops early and changes what it reaches before it stops: which elements come first depends on an order TLA+ leaves out",
        iteration.node,
      );
    }
    const position = scope.names.getFresh("j");
    const before = range.kind === "interval" && range.isDescending ? AT_LEAST : AT_MOST;
    let processed = domain;
    let stoppedName: string | undefined;
    if (hasStops && (hasEffects || outcomes.size > 1)) {
      stoppedName = scope.names.getFresh("stops");
      scope.lets.push({ name: stoppedName, parameter: name, value: stopping.text });
      processed = atom(
        `{${name} \\in ${domain.text} : \\A ${position} \\in ${domain.text} : ${getBinary(before, simple(position), simple(name)).text} => ~${stoppedName}(${position})}`,
      );
    }
    const summary = {
      name,
      domain: processed,
      isWhole: !hasStops,
      size: getRangeSize(range),
      getSequence: (element: Value) => {
        if (range.kind === "sequence")
          return atom(`[${name} \\in ${domain.text} |-> ${element.text}]`);
        if (range.kind !== "interval") return undefined;
        const index = getPosition(range, position, iteration.node);
        return atom(
          `[${position} \\in 1..${wrap(range.size, ATOM)} |-> ${mentions(element.text, name) ? `LET ${name} == ${index.text} IN ${element.text}` : element.text}]`,
        );
      },
    };
    const apply = (
      environment: Environment,
      symbol: ts.Symbol,
      carried: Carried,
      effect: LoopEffect,
    ): Environment => {
      if (carried.initial === undefined || isCarried(symbol, scope)) {
        return recordDelta(
          symbol,
          getEffectDelta(carried, effect),
          environment,
          scope,
          carried.node,
          effect.kind === "set",
        );
      }
      return withValue(environment, symbol, {
        ...applyEffect(environment.values.get(symbol) ?? carried.initial, effect),
        isFresh: carried.initial.isFresh,
      });
    };
    let after = copyEnvironment(scope.environment);
    for (const [symbol, carried] of proceeding?.carried ?? []) {
      after = apply(
        after,
        symbol,
        carried,
        getLoopEffect({ ...carried, delta: closeDelta(carried.delta, lets) }, summary),
      );
    }
    const normal = leaf(after, undefined);
    const first = (condition: Value) =>
      outcomes.size === 1
        ? getQuantified("\\E", name, domain, stopping)
        : atom(
            `\\E ${name} \\in ${domain.text} : ${wrap(condition, 4)} /\\ \\A ${position} \\in ${domain.text} : ${getBinary(before === AT_MOST ? LESS : MORE, simple(position), simple(name)).text} => ~${getPresent(stoppedName)}(${position})`,
          );
    const branches = [...outcomes.values()].map((outcome) => {
      let environment = after;
      for (const [symbol, carried] of outcome.leaf.environment.carried) {
        environment = apply(environment, symbol, carried, getOnceEffect(carried.delta));
      }
      const exit = outcome.leaf.exit;
      const isOwn = exit?.kind === "break" && isOwnLabel(exit.label, labels);
      return {
        condition: first(outcome.condition),
        tree: leaf(
          { ...environment, returned: outcome.leaf.environment.returned },
          isOwn ? undefined : exit,
        ),
      };
    });
    return branches.reduceRight<Tree>(
      (whenFalse, branch) => ({
        kind: "branch",
        condition: branch.condition,
        whenTrue: branch.tree,
        whenFalse,
      }),
      normal,
    );
  };

  const translateBody = (node: FunctionNode, scope: Scope, column: number | undefined): Value => {
    const body = node.body;
    if (body === undefined) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove ${getFunctionName(node)} without a body`,
        node,
      );
    }
    if (!ts.isBlock(body)) return translateExpression(body, scope);
    const tree = runStatements(body.statements, 0, scope);
    const value = getReturnedValue(tree, node, column);
    return tree.kind === "leaf" ? value : { ...value, precedence: CONDITIONAL };
  };

  const getVariableDomain = (variable: StateVariable) =>
    getDomain(
      checker,
      variable.type,
      variable.node.type ?? variable.node,
      module.lengths.get(variable.symbol),
    );

  const getInit = (variable: StateVariable) => {
    const initializer = variable.node.initializer;
    if (initializer === undefined) return `${variable.name} \\in ${getVariableDomain(variable)}`;
    const value = translateExpression(
      initializer,
      createScope(new Map(stateValues), createFunctionNames(), [variable.node]),
    );
    return `${variable.name} = ${formatEquated(value)}`;
  };

  const formatBoundedWrite = (prefix: string, write: BoundedWrite) =>
    `(${write.isInside.text} => ${prefix}${formatEquated(write.kept)})`;

  const formatStep = (environment: Environment, column: number | undefined) => {
    const changed = module.variables.filter(
      (variable) => getPresent(environment.values.get(variable.symbol)).text !== variable.name,
    );
    if (changed.length === 0) return ["UNCHANGED vars"];
    const unchanged = module.variables.filter((variable) => !changed.includes(variable));
    const names = unchanged.map((variable) => variable.name);
    const bullet = (changed.length === 1 && unchanged.length === 0 ? 0 : 3) + (column ?? 0);
    return [
      ...changed.map((variable) => {
        const prefix = `${variable.name}' = `;
        const value = getPresent(environment.values.get(variable.symbol));
        if (value.bounded !== undefined) return formatBoundedWrite(prefix, value.bounded);
        return `${prefix}${column === undefined || value.precedence !== CONDITIONAL ? formatEquated(value) : formatValue(value, bullet + prefix.length)}`;
      }),
      ...(unchanged.length === 0
        ? []
        : [`UNCHANGED ${names.length === 1 ? names[0] : `<<${names.join(", ")}>>`}`]),
    ];
  };

  const getAction = (proofFunction: ProofFunction): Action => {
    const body = proofFunction.node.body;
    if (body === undefined || !ts.isBlock(body)) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove ${proofFunction.name}: an action that changes the state needs a block body`,
        proofFunction.node,
      );
    }
    const names = createFunctionNames();
    const parameters = getParameters(proofFunction.node, names);
    const scope = createFunctionScope(parameters, names, undefined, "typed");
    inlining.push(proofFunction.node);
    const tree = runStatements(body.statements, 0, scope);
    inlining.pop();
    return {
      name: proofFunction.name,
      parameters: parameters.map((parameter) => parameter[1]),
      text: joinDefinition(
        getSignature(proofFunction.name, parameters),
        formatLets(scope.lets, formatTree(tree, 2, formatStep), 2),
      ),
    };
  };

  return {
    definitions,
    isOperator,
    defineConstant,
    defineOperator,
    getVariableDomain,
    getInit,
    getAction,
  };
};
