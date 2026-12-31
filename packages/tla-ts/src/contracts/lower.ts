import ts from "@typescript/typescript6";
import { TlaTypeScriptError } from "../errors";
import { getPresent } from "../get-present";
import { isFieldName, type Names } from "../typescript/names";
import { isBooleanType, isNumberType, isPrimitiveType } from "../typescript/proof-domains";
import {
  AT_LEAST,
  AT_MOST,
  ATOM,
  atom,
  type BinaryOperator,
  type Binding,
  CONCATENATION,
  CONDITIONAL,
  DIFFERENCE,
  EQUAL,
  FALSE,
  formatLets,
  getAnd,
  getApplication,
  getBinary,
  getChoice,
  getConditional,
  getConstant,
  getLength,
  getNot,
  getNumber,
  getOr,
  getTuple,
  LESS,
  MEMBER,
  MINUS,
  MORE,
  PLUS,
  PREFIX_DOMAIN,
  PREFIX_MINUS,
  RANGE,
  simple,
  TIMES,
  TRUE,
  UNION,
  type Value,
  wrap,
} from "../typescript/proof-values";
import { getKeySet, isHoldingUnknown } from "./domains";
import {
  type Definition,
  getOperatorName,
  isTemporal,
  type OperatorDefinition,
  skipWrappers,
  type SpecFile,
  type SpecProgram,
} from "./program";
import { getValueSymbol, isAssignment, isUpdate } from "./subject";

type Moment = "current" | "next";

export interface Term extends Value {
  fields?: ReadonlyMap<string, Term>;
  parts?: ReadonlyMap<string, Term>;
  elements?: readonly Term[];
  apply?: (args: readonly Term[]) => Term;
  moment?: Moment;
  reads?: Moment;
  isStale?: boolean;
  mapping?: { variable: string; domain: string; body: string };
}

export type Terms = ReadonlyMap<ts.Symbol, Term>;

export interface Instance {
  specFile: SpecFile;
  name: string;
  constants: ReadonlyMap<string, Term>;
  variables: ReadonlyMap<string, Term>;
  bound: readonly string[];
}

export interface Writer {
  specFile: SpecFile;
  current: Term;
  next: Term;
  subscript: string;
  define: (definition: Definition) => string;
  defineInstance: (instance: Instance) => string;
  useReals: () => void;
  useFingerprints: () => void;
}

export interface Scope {
  kind: "formula" | "code";
  locals: Terms;
  names: Names;
  moduleState?: Term;
  state?: Terms;
  writer?: Writer;
  erasedGhosts?: ReadonlySet<string>;
  isComparingKinds?: boolean;
  prefix?: { length: string; end: Term };
  evaluated?: ReadonlyMap<ts.Node, Term>;
  onIndex?: (claim: Term, node: ts.Node) => void;
}

interface Callable {
  names: readonly string[];
  apply: (args: readonly Term[]) => Term;
  parameters: readonly ts.ParameterDeclaration[];
}

const IMPLIES: BinaryOperator = { token: "=>", precedence: 1, associativity: "none" };

const INFIX_OPERATORS = new Map<string, BinaryOperator>([
  ["union", UNION],
  ["intersection", { token: "\\cap", precedence: 8, associativity: "both" }],
  ["difference", DIFFERENCE],
  ["isIn", MEMBER],
  ["isSubset", { token: "\\subseteq", precedence: 5, associativity: "none" }],
  ["range", RANGE],
]);

const GUARDED_OPERATORS = new Map([
  ["div", "\\div"],
  ["mod", "%"],
  ["divide", "/"],
]);

const PREFIX_OPERATORS = new Map([
  ["SUBSET", 8],
  ["UNION", 8],
  ["DOMAIN", PREFIX_DOMAIN],
]);

const ARITHMETIC = new Map<ts.SyntaxKind, BinaryOperator>([
  [ts.SyntaxKind.PlusToken, PLUS],
  [ts.SyntaxKind.MinusToken, MINUS],
  [ts.SyntaxKind.AsteriskToken, TIMES],
]);

const COMPARISONS = new Map<ts.SyntaxKind, BinaryOperator>([
  [ts.SyntaxKind.LessThanToken, LESS],
  [ts.SyntaxKind.LessThanEqualsToken, AT_MOST],
  [ts.SyntaxKind.GreaterThanToken, MORE],
  [ts.SyntaxKind.GreaterThanEqualsToken, AT_LEAST],
]);

export const FINGERPRINTS = "TlaTsFingerprints";

const STANDARD_ERRORS = [
  "AggregateError",
  "Error",
  "EvalError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "TypeError",
  "URIError",
];

const PREDECESSOR = /^([A-Za-z_][A-Za-z0-9_]*) - 1$/;

const PRIMED_NAME = /^\w+'$/;

const ONE = getNumber(1n);

const getGuarded = (token: string, left: Value, right: Value, precedence: number): Term => ({
  text: `${wrap(left, ATOM)} ${token} ${wrap(right, ATOM)}`,
  precedence,
});

const getPrefix = (token: string, operand: Value, precedence: number): Term => ({
  text: `${token} ${wrap(operand, ATOM)}`,
  precedence,
});

const getUnchanged = (terms: readonly Term[]): Term => ({
  text: `UNCHANGED ${terms.length === 1 ? terms[0].text : getTuple(terms).text}`,
  precedence: EQUAL.precedence,
});

const isPrimeOf = (left: Term, right: Term) => left.text === `${right.text}'`;

const getPlainEqual = (left: Term, right: Term): Term => {
  if (left.text === right.text) return TRUE;
  if (left.constant !== undefined && right.constant !== undefined) {
    return left.constant === right.constant ? TRUE : FALSE;
  }
  if (isPrimeOf(left, right)) return getUnchanged([right]);
  if (isPrimeOf(right, left)) return getUnchanged([left]);
  // TLC reads an assignment to the next state only from the left side.
  if (PRIMED_NAME.test(right.text) && !PRIMED_NAME.test(left.text)) {
    return getPlainEqual(right, left);
  }
  return getBinary(EQUAL, left, right);
};

const getParts = (term: Term) =>
  term.fields ??
  (term.elements === undefined
    ? undefined
    : new Map(term.elements.map((element, index) => [String(index), element])));

export const getEqual = (left: Term, right: Term): Term => {
  const leftParts = getParts(left);
  const rightParts = getParts(right);
  if (leftParts === undefined || rightParts === undefined || leftParts.size === 0) {
    return getPlainEqual(left, right);
  }
  const pairs = Array.from(leftParts).flatMap((entry): [Term, Term][] => {
    const other = rightParts.get(entry[0]);
    return other === undefined ? [] : [[entry[1], other]];
  });
  if (pairs.length < Math.max(leftParts.size, rightParts.size)) return FALSE;
  const kept = pairs.filter((pair) => isPrimeOf(pair[0], pair[1]));
  const changed = pairs
    .filter((pair) => !kept.includes(pair))
    .reduce<Term>((joined, pair) => getAnd(joined, getEqual(pair[0], pair[1])), TRUE);
  return kept.length === 0 ? changed : getAnd(changed, getUnchanged(kept.map((pair) => pair[1])));
};

const getFingerprint = (value: Term) => atom(`${FINGERPRINTS}!TLCFP(${value.text})`);

// TLC raises an error when it compares a number with a string, and a function can throw either. Their fingerprints differ.
const getMixedEqual = (left: Term, right: Term): Term => {
  const isEqual = getEqual(left, right);
  return isEqual.constant === undefined
    ? getAnd(getBinary(EQUAL, getFingerprint(left), getFingerprint(right)), isEqual)
    : isEqual;
};

export const getImplication = (premise: Value, conclusion: Value): Value => {
  if (premise.constant === true || conclusion.constant === true) return conclusion;
  if (premise.constant === false) return TRUE;
  return getBinary(IMPLIES, premise, conclusion);
};

const getPlainBinary = (operator: BinaryOperator, left: Value, right: Value) =>
  typeof left.constant === "bigint" && typeof right.constant === "bigint"
    ? operator === PLUS
      ? getNumber(left.constant + right.constant)
      : operator === MINUS
        ? getNumber(left.constant - right.constant)
        : getNumber(left.constant * right.constant)
    : getBinary(operator, left, right);

const getPosition = (index: Term): Term => {
  const position = PREDECESSOR.exec(index.text);
  return position === null ? getPlainBinary(PLUS, index, ONE) : simple(position[1]);
};

export const getRecord = (fields: ReadonlyMap<string, Term>): Term => ({
  ...atom(`[${Array.from(fields, (field) => `${field[0]} |-> ${field[1].text}`).join(", ")}]`),
  fields,
});

export const getState = (fields: ReadonlyMap<string, Term>, moment?: Moment): Term => ({
  ...getRecord(fields),
  moment,
});

export const getKnownTuple = (elements: readonly Term[]): Term => ({
  ...getTuple(elements),
  elements,
});

const describeImpurity = (node: ts.Expression) => {
  if (isAssignment(node) || isUpdate(node) || ts.isDeleteExpression(node)) return "writes a value";
  if (ts.isAwaitExpression(node)) return "awaits a promise";
  if (ts.isNewExpression(node)) return "creates an object with new";
  if (ts.isCallExpression(node)) {
    return `calls ${node.expression.getText()}, which isn't a formula or a TLA operator`;
  }
  return `uses ${node.getText()}`;
};

const formatSubscript = (text: string) => (/^(\w+$|<<)/.test(text) ? text : `(${text})`);

export type Lowering = ReturnType<typeof createLowering>;

export const createLowering = (program: SpecProgram) => {
  const checker = program.checker;
  const getType = (node: ts.Node) => checker.getTypeAtLocation(node);
  const running = new Set<Definition>();

  const enterDefinition = (definition: Definition, node: ts.Node) => {
    if (running.has(definition)) {
      throw new TlaTypeScriptError(
        `tla-ts can't expand ${definition.name}, which calls itself`,
        node,
      );
    }
    running.add(definition);
  };

  const getDefinition = (symbol: ts.Symbol | undefined) => {
    const declaration = symbol?.valueDeclaration;
    const specFile =
      declaration === undefined ? undefined : program.specFiles.get(declaration.getSourceFile());
    const definition = symbol === undefined ? undefined : specFile?.definitions.get(symbol);
    return specFile === undefined || definition === undefined
      ? undefined
      : { definition, specFile };
  };

  const isModuleAccess = (node: ts.PropertyAccessExpression) => {
    const symbol = getValueSymbol(checker, node.expression);
    return symbol !== undefined && (symbol.flags & ts.SymbolFlags.ValueModule) !== 0;
  };

  const isModuleVariable = (node: ts.PropertyAccessExpression) =>
    isModuleAccess(node) && getDefinition(getValueSymbol(checker, node.name)) === undefined;

  const isStateParameter = (parameter: ts.ParameterDeclaration, specFile: SpecFile) =>
    specFile.stateType !== undefined && getType(parameter) === specFile.stateType;

  const readsModule = (definition: OperatorDefinition) => {
    const seen = new Set<Definition>();
    const visit = (node: ts.Node): boolean => {
      if (ts.isPropertyAccessExpression(node) && isModuleVariable(node)) return true;
      if (ts.isIdentifier(node)) {
        const used = getDefinition(getValueSymbol(checker, node))?.definition;
        if (used?.kind === "operator" && !seen.has(used)) {
          seen.add(used);
          if (used.lambda.parameters.length === 0 && visit(used.lambda.body)) return true;
        }
      }
      return ts.forEachChild(node, visit) ?? false;
    };
    return visit(definition.lambda.body);
  };

  const getReads = (outer: ts.Node, scope: Scope): Moment | undefined => {
    let reads: Moment | undefined;
    const add = (moment: Moment | undefined) => {
      if (reads !== "next" && moment !== undefined) reads = moment;
    };
    const visit = (node: ts.Node) => {
      if (ts.isIdentifier(node)) {
        const symbol = getValueSymbol(checker, node);
        const local = symbol === undefined ? undefined : scope.locals.get(symbol);
        add(local?.moment ?? local?.reads);
        const used = getDefinition(symbol)?.definition;
        if (used?.kind === "operator" && used.lambda.parameters.length === 0 && readsModule(used)) {
          add("current");
        }
      }
      if (ts.isPropertyAccessExpression(node) && isModuleVariable(node)) add("current");
      ts.forEachChild(node, visit);
    };
    visit(outer);
    return reads;
  };

  const bindName = (name: ts.BindingName, term: Term): [ts.Symbol, Term][] => {
    if (ts.isIdentifier(name)) return [[getPresent(getValueSymbol(checker, name)), term]];
    const reads = term.moment ?? term.reads;
    return name.elements.flatMap((element, index): [ts.Symbol, Term][] => {
      if (ts.isOmittedExpression(element)) return [];
      if (element.initializer !== undefined || element.dotDotDotToken !== undefined) {
        throw new TlaTypeScriptError("Give each name here one value", element);
      }
      const value = ts.isArrayBindingPattern(name)
        ? (term.elements?.[index] ?? atom(`${wrap(term, ATOM)}[${index + 1}]`))
        : getField(term, (element.propertyName ?? element.name).getText(), element);
      return bindName(element.name, { ...value, reads });
    });
  };

  const checkParameter = (parameter: ts.ParameterDeclaration) => {
    if (
      parameter.questionToken !== undefined ||
      parameter.dotDotDotToken !== undefined ||
      parameter.initializer !== undefined
    ) {
      throw new TlaTypeScriptError("tla-ts needs each parameter as one required value", parameter);
    }
  };

  const bindParameters = (
    parameters: readonly ts.ParameterDeclaration[],
    args: readonly Term[],
  ): Terms =>
    new Map(
      parameters.flatMap((parameter, index) => {
        checkParameter(parameter);
        const argument = args[index];
        if (argument === undefined) {
          throw new TlaTypeScriptError("tla-ts has no value for this parameter", parameter);
        }
        return bindName(parameter.name, argument);
      }),
    );

  const bind = (scope: Scope, locals: Terms): Scope => ({
    ...scope,
    locals: new Map([...scope.locals, ...locals]),
  });

  const lowerBody = (body: ts.ConciseBody, scope: Scope): Term => {
    const entered = enterBody(body, scope);
    const result = lower(entered.result, entered.scope);
    return entered.lets.length === 0
      ? result
      : { text: formatLets(entered.lets, result.text, undefined), precedence: CONDITIONAL };
  };

  const enterBody = (body: ts.ConciseBody, scope: Scope) => {
    const lets: Binding[] = [];
    if (!ts.isBlock(body)) return { result: body, scope, lets };
    let current = scope;
    for (const statement of body.statements) {
      if (ts.isReturnStatement(statement) && statement.expression !== undefined) {
        return { result: statement.expression, scope: current, lets };
      }
      const declarations = ts.isVariableStatement(statement)
        ? statement.declarationList.declarations
        : [];
      if (declarations.length === 0) break;
      for (const declaration of declarations) {
        const initializer = skipWrappers(getPresent(declaration.initializer));
        const outer = current;
        const callable = ts.isArrowFunction(initializer)
          ? getCallable(initializer, outer)
          : undefined;
        const value =
          callable === undefined
            ? lower(initializer, outer)
            : { ...atom("LAMBDA"), apply: callable.apply };
        const isNamed =
          scope.writer !== undefined &&
          ts.isIdentifier(declaration.name) &&
          callable === undefined &&
          value.fields === undefined &&
          value.isSimple !== true;
        const name = isNamed ? scope.names.getFresh(declaration.name.getText()) : undefined;
        if (name !== undefined) lets.push({ name, value: value.text });
        const term: Term = name === undefined ? value : { ...value, ...simple(name) };
        current = bind(
          outer,
          new Map(bindName(declaration.name, { ...term, reads: getReads(initializer, outer) })),
        );
      }
    }
    throw new TlaTypeScriptError(
      "Write a formula as constants and one return: tla-ts translates it to TLA+ and never runs it",
      body,
    );
  };

  const getCallable = (outer: ts.Expression, scope: Scope): Callable => {
    const node = skipWrappers(outer);
    if (ts.isArrowFunction(node)) {
      return {
        names: node.parameters.map((parameter) =>
          ts.isIdentifier(parameter.name) ? parameter.name.text : "value",
        ),
        parameters: node.parameters,
        apply: (args) => lowerBody(node.body, bind(scope, bindParameters(node.parameters, args))),
      };
    }
    const symbol = getValueSymbol(checker, node);
    const local = symbol === undefined ? undefined : scope.locals.get(symbol);
    const apply = local?.apply;
    const signature = getType(node).getCallSignatures().at(0);
    const names = (signature?.getParameters() ?? []).map((parameter) => parameter.name);
    if (apply !== undefined) return { names, parameters: [], apply };
    const found = getDefinition(symbol);
    if (found?.definition.kind === "operator") {
      const definition = found.definition;
      return {
        names,
        parameters: definition.lambda.parameters,
        apply: (args) =>
          applyDefinition(
            definition,
            found.specFile,
            args.slice(0, definition.lambda.parameters.length),
            scope,
            node,
          ),
      };
    }
    throw new TlaTypeScriptError("Pass a formula here, as value => formula", node);
  };

  const formatLambda = (callable: Callable, scope: Scope): Term => {
    const names = callable.names.map((name) => scope.names.getFresh(name));
    return {
      text: `LAMBDA ${names.join(", ")} : ${callable.apply(names.map(simple)).text}`,
      precedence: CONDITIONAL,
      apply: callable.apply,
    };
  };

  const bindVariable = (callable: Callable, scope: Scope, index = 0) => {
    const pattern = callable.parameters.at(index)?.name;
    if (pattern !== undefined && ts.isArrayBindingPattern(pattern)) {
      const names = pattern.elements.map((element) =>
        scope.names.getFresh(
          ts.isBindingElement(element) && ts.isIdentifier(element.name)
            ? element.name.text
            : "value",
        ),
      );
      const term = getKnownTuple(names.map(simple));
      return { text: term.text, term };
    }
    const term = simple(scope.names.getFresh(callable.names[index] ?? "value"));
    return { text: term.text, term };
  };

  const lowerBinder = (token: string, node: ts.CallExpression, scope: Scope): Term => {
    const isBounded = node.arguments.length > 1;
    const callable = getCallable(node.arguments[isBounded ? 1 : 0], scope);
    const variables = Array.from({ length: Math.max(1, callable.names.length) }, (_value, index) =>
      bindVariable(callable, scope, index),
    );
    const domain = isBounded ? ` \\in ${lower(node.arguments[0], scope).text}` : "";
    return {
      text: `${token} ${variables.map((variable) => variable.text).join(", ")}${domain} : ${callable.apply(variables.map((variable) => variable.term)).text}`,
      precedence: CONDITIONAL,
    };
  };

  const getField = (object: Term, name: string, node: ts.Node): Term => {
    const known = (object.fields ?? object.parts)?.get(name);
    if (known !== undefined) return known;
    if (object.moment !== undefined) {
      throw new TlaTypeScriptError(`This state has no variable ${name}`, node);
    }
    return atom(
      isFieldName(name)
        ? `${wrap(object, ATOM)}.${name}`
        : `${wrap(object, ATOM)}[${getConstant(name, node).text}]`,
    );
  };

  const getStaleTerm = (term: Term, isStale: boolean): Term =>
    isStale ? { ...term, isStale } : term;

  const freeze = (scope: Scope, isStale: (term: Term) => boolean): Scope => ({
    ...scope,
    locals: new Map(
      Array.from(scope.locals, (local) => [local[0], getStaleTerm(local[1], isStale(local[1]))]),
    ),
  });

  const requireWriter = (scope: Scope, node: ts.Node) => {
    if (scope.writer === undefined) {
      throw new TlaTypeScriptError(
        "tla-ts can't prove a contract with this operator: use it in an invariant, a property or a specification",
        node,
      );
    }
    return scope.writer;
  };

  const lowerTemporal = (outer: ts.Expression, scope: Scope, writer: Writer) => {
    const node = skipWrappers(outer);
    const inner = freeze(scope, (term) => term.moment !== undefined || term.reads !== undefined);
    const states = [writer.current, writer.next];
    if (ts.isArrowFunction(node)) {
      const count = node.parameters.length;
      return {
        term: lowerBody(node.body, {
          ...bind(inner, bindParameters(node.parameters, states.slice(0, count))),
          moduleState: count > 1 ? undefined : writer.current,
        }),
        isAction: count > 1,
      };
    }
    if (ts.isCallExpression(node) && getOperatorName(program, node.expression) === "cdot") {
      return { term: lowerComposition(node, inner, writer), isAction: true };
    }
    const found = getDefinition(getValueSymbol(checker, node));
    const definition = found?.definition;
    if (
      found !== undefined &&
      (definition?.kind === "operator" || definition?.kind === "contract")
    ) {
      const count = definition.kind === "contract" ? 2 : definition.lambda.parameters.length;
      return {
        term: applyDefinition(
          definition,
          found.specFile,
          states.slice(0, count),
          { ...inner, moduleState: writer.current },
          node,
        ),
        isAction: count > 1,
      };
    }
    return { term: lower(node, { ...inner, moduleState: writer.current }), isAction: false };
  };

  const lowerSubscript = (node: ts.Expression | undefined, scope: Scope, writer: Writer) =>
    node === undefined
      ? writer.subscript
      : formatSubscript(lowerTemporal(node, scope, writer).term.text);

  const lowerComposition = (node: ts.CallExpression, scope: Scope, writer: Writer): Term => {
    const [first, second] = node.arguments.map(
      (argument) => lowerTemporal(argument, scope, writer).term,
    );
    return getGuarded("\\cdot", first, second, 1);
  };

  const lowerTemporalOperator = (
    operator: string,
    node: ts.CallExpression,
    scope: Scope,
  ): Term | undefined => {
    const args = node.arguments;
    switch (operator) {
      case "always":
      case "eventually": {
        const writer = requireWriter(scope, node);
        const operand = lowerTemporal(args[0], scope, writer);
        const token = operator === "always" ? "[]" : "<>";
        if (!operand.isAction) {
          return { text: `${token}${wrap(operand.term, ATOM)}`, precedence: 4 };
        }
        const subscript = lowerSubscript(args.at(1), scope, writer);
        return {
          text:
            operator === "always"
              ? `[][${operand.term.text}]_${subscript}`
              : `<><<${operand.term.text}>>_${subscript}`,
          precedence: 4,
        };
      }
      case "leadsTo": {
        const writer = requireWriter(scope, node);
        const [cause, effect] = args.map((argument) => lowerTemporal(argument, scope, writer).term);
        return getGuarded("~>", cause, effect, 1);
      }
      case "whilePlus":
        return getGuarded("-+->", lower(args[0], scope), lower(args[1], scope), 1);
      case "WF":
      case "SF": {
        const writer = requireWriter(scope, node);
        const action = lowerTemporal(args[0], scope, writer).term;
        return atom(`${operator}_${lowerSubscript(args.at(1), scope, writer)}(${action.text})`);
      }
      case "enabled": {
        const writer = requireWriter(scope, node);
        const inner = freeze(
          scope,
          (term) => term.moment === "next" || (term.moment === undefined && term.reads === "next"),
        );
        const formula = getCallable(args[0], { ...inner, moduleState: undefined });
        return getPrefix("ENABLED", formula.apply([writer.next]), 4);
      }
      case "EE":
      case "AA": {
        const lambda = skipWrappers(args[0]);
        const parameter = ts.isArrowFunction(lambda) ? lambda.parameters.at(0) : undefined;
        if (!ts.isArrowFunction(lambda) || parameter === undefined) {
          throw new TlaTypeScriptError("Write this as (hidden: { x: T }) => formula", args[0]);
        }
        const names = getType(parameter)
          .getProperties()
          .map((property) => ({
            field: property.name,
            name: scope.names.getFresh(property.name),
          }));
        const hidden = getRecord(new Map(names.map((entry) => [entry.field, simple(entry.name)])));
        const body = lowerBody(lambda.body, bind(scope, bindParameters([parameter], [hidden])));
        return {
          text: `\\${operator} ${names.map((entry) => entry.name).join(", ")} : ${body.text}`,
          precedence: CONDITIONAL,
        };
      }
      default:
        return undefined;
    }
  };

  const lowerEquated = (outer: ts.Expression, other: ts.Expression, scope: Scope) => {
    const node = skipWrappers(outer);
    return scope.erasedGhosts !== undefined &&
      ts.isObjectLiteralExpression(node) &&
      getType(other) === program.main.stateType
      ? lowerObject(node, scope, scope.erasedGhosts)
      : lower(node, scope);
  };

  const lowerConstantOperator = (
    operator: string,
    node: ts.CallExpression,
    scope: Scope,
  ): Term | undefined => {
    const args = node.arguments;
    const infix = INFIX_OPERATORS.get(operator);
    if (infix !== undefined) {
      return getBinary(infix, lower(args[0], scope), lower(args[1], scope));
    }
    const guarded = GUARDED_OPERATORS.get(operator);
    if (guarded !== undefined) {
      if (operator === "divide") requireWriter(scope, node).useReals();
      return getGuarded(guarded, lower(args[0], scope), lower(args[1], scope), 6);
    }
    const prefix = PREFIX_OPERATORS.get(operator);
    if (prefix !== undefined) return getPrefix(operator, lower(args[0], scope), prefix);
    switch (operator) {
      case "eq": {
        if (isGhostUpdate(args[0], scope) || isGhostUpdate(args[1], scope)) return TRUE;
        const isMixed =
          scope.isComparingKinds === true &&
          args.some((argument) => isHoldingUnknown(checker, getType(argument)));
        if (isMixed) requireWriter(scope, node).useFingerprints();
        return (isMixed ? getMixedEqual : getEqual)(
          lowerEquated(args[0], args[1], scope),
          lowerEquated(args[1], args[0], scope),
        );
      }
      case "Set":
        return atom(`{${args.map((argument) => lower(argument, scope).text).join(", ")}}`);
      case "Record": {
        const fields = lower(args[0], scope).fields;
        if (fields === undefined) {
          throw new TlaTypeScriptError("Write the record as { name: set }", args[0]);
        }
        return atom(
          `[${Array.from(fields, (field) => `${field[0]} : ${field[1].text}`).join(", ")}]`,
        );
      }
      case "Tuple":
        return {
          text: args.map((argument) => wrap(lower(argument, scope), ATOM)).join(" \\X "),
          precedence: 6,
        };
      case "Seq":
      case "Cardinality":
      case "IsFiniteSet":
        return getApplication(operator, [lower(args[0], scope)]);
      case "Fn":
        return atom(`[${lower(args[0], scope).text} -> ${lower(args[1], scope).text}]`);
      case "domain": {
        const values = lower(args[0], scope);
        return checker.isArrayLikeType(getType(args[0]))
          ? getBinary(RANGE, getNumber(0n), getBinary(MINUS, getLength(values), ONE))
          : getPrefix("DOMAIN", values, PREFIX_DOMAIN);
      }
      case "apply":
        return atom(`${wrap(lower(args[0], scope), ATOM)}[${lower(args[1], scope).text}]`);
      case "except": {
        const key = lower(args[1], scope);
        const position = checker.isArrayLikeType(getType(args[0])) ? getPosition(key) : key;
        return atom(
          `[${lower(args[0], scope).text} EXCEPT ![${position.text}] = ${lower(args[2], scope).text}]`,
        );
      }
      case "SubSeq":
        return getApplication(
          operator,
          args.map((argument) => lower(argument, scope)),
        );
      default:
        return undefined;
    }
  };

  const lowerOperator = (operator: string, node: ts.CallExpression, scope: Scope): Term => {
    const args = node.arguments;
    if (args.some(ts.isSpreadElement)) {
      throw new TlaTypeScriptError("Write each argument out: TLA+ has no spread", node);
    }
    const lowered =
      lowerConstantOperator(operator, node, scope) ?? lowerTemporalOperator(operator, node, scope);
    if (lowered !== undefined) return lowered;
    switch (operator) {
      case "forall":
        return lowerBinder("\\A", node, scope);
      case "exists":
        return lowerBinder("\\E", node, scope);
      case "choose":
        return lowerBinder("CHOOSE", node, scope);
      case "filter": {
        const callable = getCallable(args[1], scope);
        const variable = bindVariable(callable, scope);
        return atom(
          `{${variable.text} \\in ${lower(args[0], scope).text} : ${callable.apply([variable.term]).text}}`,
        );
      }
      case "map": {
        const callable = getCallable(args[1], scope);
        const variable = bindVariable(callable, scope);
        const result = callable.apply([variable.term]);
        // SANY reads {x \in S : y \in T} as a filter.
        const text = result.operator === MEMBER.token ? wrap(result, ATOM) : result.text;
        return atom(`{${text} : ${variable.text} \\in ${lower(args[0], scope).text}}`);
      }
      case "mapsTo": {
        const callable = getCallable(args[1], scope);
        const variable = bindVariable(callable, scope);
        const domain = lower(args[0], scope).text;
        const body = callable.apply([variable.term]).text;
        return {
          ...atom(`[${variable.text} \\in ${domain} |-> ${body}]`),
          mapping: { variable: variable.text, domain, body },
        };
      }
      case "label": {
        const name = skipWrappers(args[0]);
        if (!ts.isStringLiteral(name)) {
          throw new TlaTypeScriptError("Write the label as a string", name);
        }
        return { text: `${name.text}:: ${lower(args[1], scope).text}`, precedence: CONDITIONAL };
      }
      default:
        throw new TlaTypeScriptError(`TLA.${operator} can't be part of a formula`, node);
    }
  };

  const lowerArrayMethod = (
    node: ts.CallExpression,
    callee: ts.PropertyAccessExpression,
    scope: Scope,
  ): Term | undefined => {
    const args = node.arguments;
    const array = lower(callee.expression, scope);
    const length = getLength(array);
    const name = callee.name.text;
    const each = (token: "\\A" | "\\E" | "|->"): Term => {
      const callable = getCallable(args[0], scope);
      const position = simple(scope.names.getFresh("position"));
      const known = array.elements;
      const item = { ...atom(`${wrap(array, ATOM)}[${position.text}]`) };
      const body = callable.apply(
        [item, getBinary(MINUS, position, ONE)].slice(0, Math.max(1, callable.names.length)),
      );
      const end =
        token !== "|->" && scope.prefix?.length === length.text
          ? scope.prefix.end
          : known === undefined
            ? length
            : getNumber(BigInt(known.length));
      const domain = getBinary(RANGE, ONE, end).text;
      return token === "|->"
        ? atom(`[${position.text} \\in ${domain} |-> ${body.text}]`)
        : {
            text: `${token} ${position.text} \\in ${domain} : ${body.text}`,
            precedence: CONDITIONAL,
          };
    };
    switch (name) {
      case "every":
        return each("\\A");
      case "some":
        return each("\\E");
      case "map":
        return each("|->");
      case "filter": {
        const callable = getCallable(args[0], scope);
        if (callable.names.length !== 1) return undefined;
        return atom(`SelectSeq(${array.text}, ${formatLambda(callable, scope).text})`);
      }
      case "includes": {
        if (!isPrimitiveType(getType(args[0]))) {
          throw new TlaTypeScriptError(
            "JavaScript compares objects by reference here: use some((item) => TLA.eq(item, …))",
            node,
          );
        }
        const position = simple(scope.names.getFresh("position"));
        const isFound = getPlainEqual(
          atom(`${wrap(array, ATOM)}[${position.text}]`),
          lower(args[0], scope),
        );
        return {
          text: `\\E ${position.text} \\in ${getBinary(RANGE, ONE, length).text} : ${isFound.text}`,
          precedence: CONDITIONAL,
        };
      }
      case "slice": {
        if (args.length === 0) return array;
        if (args.length > 1 || !ts.isNumericLiteral(args[0])) {
          throw new TlaTypeScriptError(
            "JavaScript counts a negative index from the end and stops at the length: write TLA.SubSeq(values, first, last), which counts from 1",
            node,
          );
        }
        return getApplication("SubSeq", [array, getPosition(lower(args[0], scope)), length]);
      }
      case "with":
        throw new TlaTypeScriptError(
          "JavaScript throws for an index outside the array, and TLA+ leaves the array as it is: write TLA.except(values, index, value)",
          node,
        );
      default:
        return undefined;
    }
  };

  const getBoundNames = (outer: ts.Node, scope: Scope) => {
    const names: string[] = [];
    const visit = (node: ts.Node) => {
      const symbol = ts.isIdentifier(node) ? getValueSymbol(checker, node) : undefined;
      const local = symbol === undefined ? undefined : scope.locals.get(symbol);
      if (local !== undefined && local.moment === undefined && local.constant === undefined) {
        names.push(
          ...Array.from(local.fields?.values() ?? local.elements ?? [local], (term) => term.text),
        );
      }
      ts.forEachChild(node, visit);
    };
    visit(outer);
    return names;
  };

  const lowerInstance = (
    definition: Definition,
    specFile: SpecFile,
    node: ts.CallExpression,
    scope: Scope,
    writer: Writer,
  ): Term => {
    const lambda = definition.kind === "operator" ? definition.lambda : undefined;
    if (lambda === undefined) {
      throw new TlaTypeScriptError("Call a formula of the other module", node);
    }
    const isState = lambda.parameters.map((parameter) => isStateParameter(parameter, specFile));
    const states = node.arguments.filter((_argument, index) => isState[index]);
    const rest = node.arguments.filter((_argument, index) => !isState[index]);
    const moments = states.map((state) => getReads(state, scope));
    const atCurrent: Scope = {
      ...freeze(scope, (term) => term.moment === "current" || term.reads !== undefined),
      locals: new Map(
        Array.from(scope.locals, (local) => [
          local[0],
          local[1].moment === "next"
            ? writer.current
            : getStaleTerm(local[1], local[1].moment === "current" || local[1].reads !== undefined),
        ]),
      ),
    };
    const isPrimed = states.length === 1 && moments[0] === "next";
    const mapping = lower(states[0], isPrimed ? atCurrent : scope);
    const isAligned =
      states.length < 2 ||
      (moments[0] !== "next" && lower(states[1], atCurrent).text === mapping.text);
    if (!isAligned || mapping.fields === undefined) {
      throw new TlaTypeScriptError(
        "Map both states of the other module in the same way, as { variable: expression }",
        node,
      );
    }
    if (
      rest.some(
        (argument) =>
          getReads(argument, scope) !== undefined &&
          (isPrimed || (definition.kind === "operator" && isTemporal(program, definition))),
      )
    ) {
      throw new TlaTypeScriptError(
        "Bind this value with TLA.forall first: TLA+ would read it again in a later state",
        node,
      );
    }
    const callee = skipWrappers(node.expression);
    const root = ts.isPropertyAccessExpression(callee) ? callee.expression : undefined;
    const rootDefinition =
      root === undefined ? undefined : getDefinition(getValueSymbol(checker, root))?.definition;
    const constants =
      rootDefinition?.kind === "instance"
        ? lowerInstanceConstants(rootDefinition, scope)
        : undefined;
    const instance = writer.defineInstance({
      specFile,
      name: root?.getText() ?? specFile.moduleName,
      constants: constants ?? new Map(),
      variables: mapping.fields,
      bound: getBoundNames(states[0], scope),
    });
    const name = `${instance}!${definition.name}`;
    const applied =
      rest.length === 0
        ? atom(name)
        : getApplication(
            name,
            rest.map((argument) => lower(argument, scope)),
          );
    return isPrimed ? atom(`${applied.text}'`) : applied;
  };

  const lowerInstanceConstants = (definition: Definition, scope: Scope) => {
    const call = skipWrappers(getPresent(definition.node.initializer));
    const constants = ts.isCallExpression(call)
      ? lower(call.arguments[1], { ...scope, locals: new Map() }).fields
      : undefined;
    if (constants === undefined) {
      throw new TlaTypeScriptError(
        "Write this as TLA.INSTANCE(Module, { CONSTANT: value })",
        definition.node,
      );
    }
    return constants;
  };

  const applyDefinition = (
    definition: Definition,
    specFile: SpecFile,
    args: readonly Term[],
    scope: Scope,
    node: ts.Node,
  ): Term => {
    if (definition.kind === "contract") {
      const writer = requireWriter(scope, node);
      if (args[0]?.moment !== "current" || args[1]?.moment !== "next") {
        throw new TlaTypeScriptError("Pass a contract the states pre and post", node);
      }
      return atom(writer.define(definition));
    }
    if (definition.kind !== "operator") {
      throw new TlaTypeScriptError(`${definition.name} isn't a formula`, node);
    }
    const parameters = definition.lambda.parameters;
    const states = args.filter((_argument, index) => isStateParameter(parameters[index], specFile));
    const rest = args.filter((_argument, index) => !isStateParameter(parameters[index], specFile));
    const isReadingModule = states.length === 0 && readsModule(definition);
    const moments = isReadingModule
      ? [scope.moduleState?.moment]
      : states.map((state) => state.moment);
    if (isReadingModule && scope.moduleState === undefined) {
      throw new TlaTypeScriptError(
        `${definition.name} reads the module's variables directly, so a formula over two states can't use it: give it a state parameter`,
        node,
      );
    }
    const isReadingLater = rest.some((argument) => argument.reads !== undefined);
    const isTemporalFormula = isTemporal(program, definition);
    if (isTemporalFormula && isReadingLater) {
      throw new TlaTypeScriptError(
        "Bind this value with TLA.forall first: TLA+ would read it again in a later state",
        node,
      );
    }
    const writer = scope.writer;
    const isPrimed = moments.length === 1 && moments[0] === "next" && !isReadingLater;
    const isNamed =
      moments.length === 0 ||
      (moments.length === 1 && (moments[0] === "current" || isPrimed)) ||
      (moments.length === 2 && moments[0] === "current" && moments[1] === "next");
    if (writer?.specFile === specFile && isNamed) {
      const name = writer.define(definition);
      const applied = rest.length === 0 ? atom(name) : getApplication(name, rest);
      return isPrimed ? atom(`${applied.text}'`) : applied;
    }
    if (isTemporalFormula) {
      throw new TlaTypeScriptError(
        `Pass ${definition.name} the state that the formula around it takes`,
        node,
      );
    }
    enterDefinition(definition, node);
    const result = lowerBody(definition.lambda.body, {
      ...scope,
      locals: bindParameters(parameters, args),
      moduleState:
        states.length === 1 ? states[0] : states.length === 0 ? scope.moduleState : undefined,
    });
    running.delete(definition);
    return result;
  };

  const lowerArgument = (argument: ts.Expression, scope: Scope): Term => {
    const reads = getReads(argument, scope);
    return getType(argument).getCallSignatures().length > 0
      ? { ...formatLambda(getCallable(argument, scope), scope), reads }
      : { ...lower(argument, scope), reads };
  };

  const lowerCall = (node: ts.CallExpression, scope: Scope): Term => {
    const callee = skipWrappers(node.expression);
    const operator = getOperatorName(program, callee);
    if (operator !== undefined) return lowerOperator(operator, node, scope);
    if (
      scope.kind === "formula" &&
      ts.isCallExpression(callee) &&
      getOperatorName(program, callee.expression) === "cdot"
    ) {
      const moments = node.arguments.map((argument) => lower(argument, scope).moment);
      if (moments[0] !== "current" || moments[1] !== "next") {
        throw new TlaTypeScriptError("Pass a composition the states pre and post", node);
      }
      return lowerComposition(callee, scope, requireWriter(scope, node));
    }
    const symbol = getValueSymbol(checker, callee);
    const apply =
      symbol !== undefined && scope.locals.has(symbol)
        ? lowerSymbol(symbol, callee, scope).apply
        : undefined;
    if (apply !== undefined) {
      return apply(node.arguments.map((argument) => lowerArgument(argument, scope)));
    }
    const found = getDefinition(symbol);
    if (found?.definition.kind === "constant") {
      return getApplication(
        lowerSymbol(found.definition.symbol, callee, scope).text,
        node.arguments.map((argument) => lower(argument, scope)),
      );
    }
    if (found !== undefined) {
      const writer = scope.writer;
      const parameters =
        found.definition.kind === "operator" ? found.definition.lambda.parameters : [];
      return writer !== undefined &&
        writer.specFile !== found.specFile &&
        parameters.some((parameter) => isStateParameter(parameter, found.specFile))
        ? lowerInstance(found.definition, found.specFile, node, scope, writer)
        : applyDefinition(
            found.definition,
            found.specFile,
            node.arguments.map((argument) => {
              const term = lowerArgument(argument, scope);
              return term.moment === undefined ? term : { ...term, reads: undefined };
            }),
            scope,
            node,
          );
    }
    if (
      scope.kind === "formula" &&
      ts.isPropertyAccessExpression(callee) &&
      checker.isArrayLikeType(getType(callee.expression))
    ) {
      const result = lowerArrayMethod(node, callee, scope);
      if (result !== undefined) return result;
    }
    throw new TlaTypeScriptError(
      `A formula ${describeImpurity(node)}: tla-ts translates a formula to TLA+ and never runs it`,
      node,
    );
  };

  const lowerIndex = (object: Term, index: ts.Expression, type: ts.Type, scope: Scope): Term => {
    const value = lower(index, scope);
    if (!checker.isArrayLikeType(type)) {
      if (scope.kind === "code") getKeySet(checker, type, index);
      return value;
    }
    scope.onIndex?.(
      getAnd(getBinary(AT_LEAST, value, getNumber(0n)), getBinary(LESS, value, getLength(object))),
      index,
    );
    return getPosition(value);
  };

  const lowerObject = (
    node: ts.ObjectLiteralExpression,
    scope: Scope,
    skipped?: ReadonlySet<string>,
  ): Term => {
    const [first, ...rest] = node.properties.filter(
      (property) =>
        property.name === undefined ||
        !ts.isIdentifier(property.name) ||
        skipped?.has(property.name.text) !== true,
    );
    if (first === undefined) throw new TlaTypeScriptError("TLA+ has no empty record", node);
    const getProperty = (property: ts.ObjectLiteralElementLike) => {
      if (ts.isShorthandPropertyAssignment(property)) {
        const symbol = getPresent(checker.getShorthandAssignmentValueSymbol(property));
        return { name: property.name, value: lowerSymbol(symbol, property.name, scope) };
      }
      if (!ts.isPropertyAssignment(property)) {
        throw new TlaTypeScriptError(
          "Write an object as { ...object, [key]: value } or { name: value }",
          property,
        );
      }
      return { name: property.name, value: lowerArgument(property.initializer, scope) };
    };
    const getFieldName = (name: ts.PropertyName) => {
      if (!ts.isIdentifier(name)) {
        throw new TlaTypeScriptError("tla-ts needs a plain field name here", name);
      }
      if (!isFieldName(name.text)) {
        throw new TlaTypeScriptError(`TLA+ can't name a field ${name.text}: rename it`, name);
      }
      return name.text;
    };
    const toEntry = (property: ts.ObjectLiteralElementLike): [string, Term] => {
      const field = getProperty(property);
      return [getFieldName(field.name), field.value];
    };
    if (!ts.isSpreadAssignment(first)) return getRecord(new Map([first, ...rest].map(toEntry)));
    const base = lower(first.expression, scope);
    if (base.fields !== undefined)
      return getRecord(new Map([...base.fields, ...rest.map(toEntry)]));
    const keys = new Set(
      getType(first.expression)
        .getProperties()
        .map((property) => property.name),
    );
    const updates = rest.map(getProperty).map((field) => {
      const name = field.name;
      if (!ts.isComputedPropertyName(name)) {
        if (!keys.has(name.getText())) {
          throw new TlaTypeScriptError(
            "EXCEPT changes a field the object has, so this can't add one",
            name,
          );
        }
        return `![${getConstant(name.getText(), name).text}] = ${field.value.text}`;
      }
      const type = getType(name.expression);
      const options = type.isUnion() ? type.types : [type];
      if (!options.every((option) => option.isStringLiteral() && keys.has(option.value))) {
        throw new TlaTypeScriptError(
          "JavaScript adds a key that the object lacks, and EXCEPT doesn't: use TLA.except(object, key, value), or give the key a union type of the object's keys",
          name,
        );
      }
      return `![${lower(name.expression, scope).text}] = ${field.value.text}`;
    });
    return updates.length === 0 ? base : atom(`[${base.text} EXCEPT ${updates.join(", ")}]`);
  };

  const lowerSymbol = (symbol: ts.Symbol, node: ts.Expression, scope: Scope): Term => {
    const local = scope.locals.get(symbol) ?? scope.state?.get(symbol);
    if (local?.isStale === true) {
      throw new TlaTypeScriptError(
        `TLA+ would read ${node.getText()} again in a later state here: take the state as a parameter, (state) => …, or bind the old value with TLA.forall`,
        node,
      );
    }
    if (local !== undefined) return local;
    const definition = getDefinition(symbol)?.definition;
    if (definition?.kind === "constant") {
      return simple(scope.writer?.define(definition) ?? definition.name);
    }
    const declaration = symbol.valueDeclaration;
    if (definition?.kind === "value") {
      const writer = scope.writer;
      if (writer?.specFile.definitions.has(symbol) === true) {
        return simple(writer.define(definition));
      }
      enterDefinition(definition, node);
      const value = lower(getPresent(definition.node.initializer), {
        ...scope,
        locals: new Map(),
      });
      running.delete(definition);
      return value;
    }
    if (
      definition === undefined &&
      declaration !== undefined &&
      ts.isVariableDeclaration(declaration) &&
      ts.isSourceFile(declaration.parent.parent.parent) &&
      declaration.initializer !== undefined &&
      (ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) !== 0 &&
      program.sourceFiles.includes(declaration.getSourceFile())
    ) {
      return lower(declaration.initializer, { ...scope, locals: new Map() });
    }
    throw new TlaTypeScriptError(
      `tla-ts can't read ${node.getText()} here: it knows the state, the constants, and the parameters`,
      node,
    );
  };

  const withGuard = (scope: Scope, guard: Value): Scope => {
    const onIndex = scope.onIndex;
    return onIndex === undefined
      ? scope
      : { ...scope, onIndex: (claim, node) => onIndex(getImplication(guard, claim), node) };
  };

  const lowerInstanceOf = (node: ts.BinaryExpression, scope: Scope): Term => {
    const type = checker.getDeclaredTypeOfSymbol(getPresent(getValueSymbol(checker, node.right)));
    const isBelow = (derived: ts.Type): boolean =>
      derived.symbol === type.symbol || (derived.getBaseTypes() ?? []).some(isBelow);
    const names = program.sourceFiles.flatMap((file) =>
      file.statements.flatMap((statement) =>
        ts.isClassDeclaration(statement) &&
        statement.name !== undefined &&
        isBelow(getType(statement))
          ? [statement.name.text]
          : [],
      ),
    );
    const standard = STANDARD_ERRORS.filter(
      (name) => name === type.symbol.name || type.symbol.name === "Error",
    );
    const options = [...standard, ...names].map((name) => getConstant(name, node));
    const value = lower(node.left, scope);
    if (options.length === 0) {
      throw new TlaTypeScriptError("tla-ts knows errors by their class: name an error class", node);
    }
    if (value.constant !== undefined) {
      return options.some((option) => option.constant === value.constant) ? TRUE : FALSE;
    }
    if (scope.isComparingKinds === true) {
      requireWriter(scope, node).useFingerprints();
      return options.reduce<Term>(
        (joined, option) => getOr(joined, getMixedEqual(value, option)),
        FALSE,
      );
    }
    return options.length === 1
      ? getPlainEqual(value, options[0])
      : getBinary(MEMBER, value, atom(`{${options.map((option) => option.text).join(", ")}}`));
  };

  const isNegation = (node: ts.Expression) => {
    const inner = skipWrappers(node);
    return ts.isPrefixUnaryExpression(inner) && inner.operator === ts.SyntaxKind.ExclamationToken;
  };

  const isGhostUpdate = (node: ts.Expression, scope: Scope) => {
    const inner = skipWrappers(node);
    if (!ts.isPropertyAccessExpression(inner)) return false;
    const symbol = getValueSymbol(checker, inner.expression);
    const state = symbol === undefined ? undefined : scope.locals.get(symbol);
    return state?.moment !== undefined && scope.erasedGhosts?.has(inner.name.text) === true;
  };

  const lowerBinary = (node: ts.BinaryExpression, scope: Scope): Term => {
    const kind = node.operatorToken.kind;
    const leftType = getType(node.left);
    const rightType = getType(node.right);
    if (kind === ts.SyntaxKind.AmpersandAmpersandToken || kind === ts.SyntaxKind.BarBarToken) {
      if (!isBooleanType(leftType) || !isBooleanType(rightType)) {
        throw new TlaTypeScriptError(
          `tla-ts needs a boolean on both sides of ${node.operatorToken.getText()}`,
          node,
        );
      }
      const left = lower(node.left, scope);
      const isAnd = kind === ts.SyntaxKind.AmpersandAmpersandToken;
      const right = lower(node.right, withGuard(scope, isAnd ? left : getNot(left)));
      if (isAnd) return getAnd(left, right);
      const isChained =
        ts.isBinaryExpression(node.parent) && node.parent.operatorToken.kind === kind;
      return isNegation(node.left) && !isChained
        ? getImplication(getNot(left), right)
        : getOr(left, right);
    }
    if (
      kind === ts.SyntaxKind.EqualsEqualsEqualsToken ||
      kind === ts.SyntaxKind.ExclamationEqualsEqualsToken
    ) {
      if (isGhostUpdate(node.left, scope) || isGhostUpdate(node.right, scope)) return TRUE;
      const isEqual = getPlainEqual(lower(node.left, scope), lower(node.right, scope));
      if (!isPrimitiveType(leftType) || !isPrimitiveType(rightType)) {
        throw new TlaTypeScriptError(
          scope.kind === "code"
            ? "JavaScript compares objects by reference, which tla-ts doesn't model: compare their fields"
            : `JavaScript compares objects by reference, and TLA+ by value: write ${kind === ts.SyntaxKind.EqualsEqualsEqualsToken ? "" : "!"}TLA.eq(${node.left.getText()}, ${node.right.getText()})`,
          node,
        );
      }
      return kind === ts.SyntaxKind.EqualsEqualsEqualsToken ? isEqual : getNot(isEqual);
    }
    if (kind === ts.SyntaxKind.InstanceOfKeyword && scope.kind === "formula") {
      return lowerInstanceOf(node, scope);
    }
    if (
      kind === ts.SyntaxKind.AsteriskAsteriskToken &&
      scope.kind === "formula" &&
      isNumberType(leftType) &&
      isNumberType(rightType)
    ) {
      return getGuarded("^", lower(node.left, scope), lower(node.right, scope), 6);
    }
    const comparison = COMPARISONS.get(kind);
    const operator = comparison ?? ARITHMETIC.get(kind);
    if (operator === undefined || !isNumberType(leftType) || !isNumberType(rightType)) {
      throw new TlaTypeScriptError(
        kind === ts.SyntaxKind.SlashToken || kind === ts.SyntaxKind.PercentToken
          ? `JavaScript rounds / and % differently from TLA+${scope.kind === "code" ? ", so tla-ts can't prove them" : ": write TLA.div, TLA.mod or TLA.divide"}`
          : `tla-ts can't translate ${node.getText()} to TLA+`,
        node,
      );
    }
    const left = lower(node.left, scope);
    const right = lower(node.right, scope);
    return comparison === undefined
      ? getPlainBinary(operator, left, right)
      : getBinary(comparison, left, right);
  };

  const lowerAccess = (node: ts.PropertyAccessExpression, scope: Scope): Term => {
    const operator = getOperatorName(program, node);
    if (operator !== undefined) {
      if (operator === "Real") requireWriter(scope, node).useReals();
      if (!["Nat", "Int", "Real", "BOOLEAN", "STRING"].includes(operator)) {
        throw new TlaTypeScriptError(`Call TLA.${operator}`, node);
      }
      return simple(operator);
    }
    if (isModuleAccess(node)) {
      const symbol = getPresent(getValueSymbol(checker, node.name));
      const variable = scope.moduleState?.fields?.get(symbol.name);
      if (variable !== undefined && getDefinition(symbol) === undefined) return variable;
      const declaration = symbol.valueDeclaration;
      if (
        getDefinition(symbol) === undefined &&
        declaration !== undefined &&
        ts.isVariableDeclaration(declaration) &&
        (ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) === 0
      ) {
        throw new TlaTypeScriptError(
          `Read ${node.name.text} from pre or post: ${node.getText()} doesn't say which state it means`,
          node,
        );
      }
      return lowerSymbol(symbol, node, scope);
    }
    const type = getType(node.expression);
    const object = lower(node.expression, scope);
    if (checker.isArrayLikeType(type) && node.name.text === "length") {
      return object.elements === undefined
        ? getLength(object)
        : getNumber(BigInt(object.elements.length));
    }
    if (isPrimitiveType(type) || checker.isArrayLikeType(type)) {
      throw new TlaTypeScriptError(`tla-ts can't translate ${node.getText()} to TLA+`, node);
    }
    return getField(object, node.name.text, node);
  };

  const lowerArray = (node: ts.ArrayLiteralExpression, scope: Scope): Term => {
    if (!node.elements.some(ts.isSpreadElement)) {
      return getKnownTuple(node.elements.map((element) => lower(element, scope)));
    }
    return node.elements.reduce<Term>((joined, element) => {
      if (ts.isSpreadElement(element)) {
        const spread = lower(element.expression, scope);
        return joined.text === "<<>>"
          ? spread
          : atom(`(${getBinary(CONCATENATION, joined, spread).text})`);
      }
      return joined.text === "<<>>"
        ? getTuple([lower(element, scope)])
        : getApplication("Append", [joined, lower(element, scope)]);
    }, simple("<<>>"));
  };

  const lower = (outer: ts.Expression, scope: Scope): Term => {
    const node = skipWrappers(outer);
    const evaluated = scope.evaluated?.get(node);
    if (evaluated !== undefined) return evaluated;
    if (ts.isNumericLiteral(node)) {
      if (!Number.isSafeInteger(Number(node.text))) {
        throw new TlaTypeScriptError(
          "tla-ts reads a number literal as an integer below 2^53: write TLA.divide(a, b) or a ** b",
          node,
        );
      }
      return getNumber(BigInt(Number(node.text)));
    }
    if (ts.isStringLiteralLike(node)) return getConstant(node.text, node);
    if (node.kind === ts.SyntaxKind.TrueKeyword) return TRUE;
    if (node.kind === ts.SyntaxKind.FalseKeyword) return FALSE;
    if (ts.isIdentifier(node)) {
      return lowerSymbol(getPresent(getValueSymbol(checker, node)), node, scope);
    }
    if (ts.isPrefixUnaryExpression(node)) {
      if (
        node.operator === ts.SyntaxKind.ExclamationToken &&
        isBooleanType(getType(node.operand))
      ) {
        return getNot(lower(node.operand, scope));
      }
      if (node.operator === ts.SyntaxKind.MinusToken && isNumberType(getType(node.operand))) {
        const operand = lower(node.operand, scope);
        return typeof operand.constant === "bigint"
          ? getNumber(-operand.constant)
          : { text: `-${wrap(operand, ATOM)}`, precedence: PREFIX_MINUS };
      }
    }
    if (ts.isBinaryExpression(node) && !isAssignment(node)) return lowerBinary(node, scope);
    if (ts.isConditionalExpression(node)) {
      const condition = lower(node.condition, scope);
      const whenTrue = lower(node.whenTrue, withGuard(scope, condition));
      const whenFalse = lower(node.whenFalse, withGuard(scope, getNot(condition)));
      return isBooleanType(getType(node)) &&
        (typeof whenTrue.constant === "boolean" || typeof whenFalse.constant === "boolean")
        ? getChoice(condition, whenTrue, whenFalse)
        : getConditional(condition, whenTrue, whenFalse);
    }
    if (ts.isOptionalChain(node)) {
      throw new TlaTypeScriptError("Test for undefined first: tla-ts can't follow ?.", node);
    }
    if (ts.isPropertyAccessExpression(node)) return lowerAccess(node, scope);
    if (ts.isElementAccessExpression(node)) {
      const object = lower(node.expression, scope);
      const known = ts.isNumericLiteral(node.argumentExpression)
        ? object.elements?.[Number(node.argumentExpression.text)]
        : undefined;
      return (
        known ??
        atom(
          `${wrap(object, ATOM)}[${lowerIndex(object, node.argumentExpression, getType(node.expression), scope).text}]`,
        )
      );
    }
    if (ts.isArrayLiteralExpression(node)) return lowerArray(node, scope);
    if (ts.isObjectLiteralExpression(node)) return lowerObject(node, scope);
    if (ts.isCallExpression(node)) return lowerCall(node, scope);
    throw new TlaTypeScriptError(
      scope.kind === "formula"
        ? `A formula ${describeImpurity(node)}: tla-ts translates a formula to TLA+ and never runs it`
        : `tla-ts can't translate ${node.getText()} to TLA+`,
      node,
    );
  };

  const getFormulaLambda = (callee: ts.Expression) => {
    const definition = getDefinition(getValueSymbol(checker, callee))?.definition;
    return definition?.kind === "operator" ? definition.lambda : undefined;
  };

  const expand = (node: ts.CallExpression, scope: Scope) => {
    const lambda = getFormulaLambda(node.expression);
    if (lambda === undefined) return undefined;
    const args = node.arguments.map((argument) => lowerArgument(argument, scope));
    return {
      lambda,
      ...enterBody(lambda.body, { ...scope, locals: bindParameters(lambda.parameters, args) }),
    };
  };

  return {
    lower,
    lowerBody,
    enterBody,
    expand,
    getFormulaLambda,
    lowerDefinition: applyDefinition,
    lowerIndex,
    lowerInstanceConstants,
    getCallable,
    getDefinition,
    bindVariable,
    bindParameters,
    bind,
    isStateParameter,
    applyDefinition,
  };
};
