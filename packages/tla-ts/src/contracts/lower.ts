import ts from "@typescript/typescript6";
import { TlaTypeScriptError } from "../errors";
import { getPresent } from "../get-present";
import type { Names } from "../typescript/names";
import { isBooleanType, isNumberType, isPrimitiveType } from "../typescript/proof-domains";
import {
  AT_LEAST,
  AT_MOST,
  ATOM,
  atom,
  type BinaryOperator,
  CONDITIONAL,
  EQUAL,
  FALSE,
  formatEquated,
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
  MINUS,
  MORE,
  PLUS,
  PREFIX_MINUS,
  RANGE,
  simple,
  TIMES,
  TRUE,
  type Value,
  wrap,
} from "../typescript/proof-values";
import { getKeySet, isObjectType, isOpaqueType } from "./domains";
import {
  type ContractModule,
  getValueSymbol,
  isAssignment,
  isUpdate,
  type SpecFormula,
  type StateVariable,
  skipWrappers,
} from "./program";

export type Values = ReadonlyMap<ts.Symbol, Value>;

export interface Outcome {
  completion: Value;
  result: Value;
}

export interface CallbackCall {
  args: Value;
  outcome: Value;
  reply: Value;
}

export interface Scope {
  kind: "formula" | "code";
  state: Values;
  next?: Values;
  locals: Values;
  outcome?: Outcome;
  callback?: CallbackCall;
  names: Names;
  onFormula?: (formula: SpecFormula) => void;
  omitted?: "throws" | "calls";
  isErasingGhosts?: boolean;
  evaluated?: ReadonlyMap<ts.Node, Value>;
  onIndex?: (claim: Value, node: ts.Node) => void;
}

const IMPLIES: BinaryOperator = { token: "=>", precedence: 1, associativity: "none" };

const EQUIVALENT: BinaryOperator = { token: "<=>", precedence: 2, associativity: "none" };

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

const PREDECESSOR = /^([A-Za-z_][A-Za-z0-9_]*) - 1$/;

const FIELD_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

export const getEqual = (left: Value, right: Value): Value => {
  if (left.text === right.text) return TRUE;
  if (left.constant !== undefined && right.constant !== undefined) {
    return left.constant === right.constant ? TRUE : FALSE;
  }
  return {
    ...getBinary(EQUAL, left, right),
    text: `${wrap(left, EQUAL.precedence + 1)} = ${formatEquated(right)}`,
  };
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

const describeImpurity = (node: ts.Expression) => {
  if (isAssignment(node) || isUpdate(node) || ts.isDeleteExpression(node)) return "writes a value";
  if (ts.isAwaitExpression(node)) return "awaits a promise";
  if (ts.isNewExpression(node)) return "creates an object with new";
  if (ts.isCallExpression(node)) {
    return `calls ${node.expression.getText()}, which isn't a formula or a contract operator`;
  }
  return `uses ${node.getText()}`;
};

export type Lowering = ReturnType<typeof createLowering>;

export const createLowering = (contractModule: ContractModule) => {
  const checker = contractModule.checker;
  const variables = new Map(
    contractModule.variables.map((variable) => [variable.symbol, variable]),
  );
  const getType = (node: ts.Node) => checker.getTypeAtLocation(node);

  const getOperator = (node: ts.CallExpression) => {
    const symbol = getValueSymbol(checker, node.expression);
    return symbol?.valueDeclaration?.getSourceFile() === contractModule.languageFile
      ? symbol.name
      : undefined;
  };

  const getFormula = (node: ts.Expression) => {
    const symbol = getValueSymbol(checker, node);
    return symbol === undefined ? undefined : contractModule.formulas.get(symbol);
  };

  const getParameterSymbol = (parameter: ts.ParameterDeclaration) => {
    if (
      !ts.isIdentifier(parameter.name) ||
      parameter.questionToken !== undefined ||
      parameter.dotDotDotToken !== undefined ||
      parameter.initializer !== undefined
    ) {
      throw new TlaTypeScriptError(
        "tla-ts needs each parameter as one required name here",
        parameter,
      );
    }
    return getPresent(getValueSymbol(checker, parameter.name));
  };

  const bindParameters = (
    parameters: readonly ts.ParameterDeclaration[],
    args: readonly Value[],
  ): Values =>
    new Map(parameters.map((parameter, index) => [getParameterSymbol(parameter), args[index]]));

  const getLambda = (node: ts.Expression) => {
    if (!ts.isArrowFunction(node) || ts.isBlock(node.body)) {
      throw new TlaTypeScriptError("Write this argument as value => formula", node);
    }
    return { parameters: node.parameters, body: node.body };
  };

  const applyLambda = (node: ts.Expression, args: readonly Value[], scope: Scope) => {
    const lambda = getLambda(node);
    return lower(lambda.body, {
      ...scope,
      locals: new Map([...scope.locals, ...bindParameters(lambda.parameters, args)]),
    });
  };

  const applyFormula = (formula: SpecFormula, args: readonly Value[], scope: Scope) =>
    lower(formula.body, { ...scope, locals: bindParameters(formula.node.parameters, args) });

  const getNextScope = (scope: Scope, node: ts.Node): Scope => {
    if (scope.next === undefined) {
      throw new TlaTypeScriptError("This formula reads one state, so it can't read next(…)", node);
    }
    return { ...scope, state: scope.next, next: undefined, onFormula: undefined };
  };

  const isArrayDomain = (node: ts.Expression) =>
    ts.isCallExpression(node) &&
    getOperator(node) === "domain" &&
    checker.isArrayLikeType(getType(node.arguments[0]));

  const lowerDomain = (node: ts.Expression, scope: Scope): string => {
    if (ts.isArrayLiteralExpression(node)) {
      return `{${node.elements.map((element) => lower(element, scope).text).join(", ")}}`;
    }
    if (ts.isCallExpression(node) && getOperator(node) === "domain") {
      const argument = node.arguments[0];
      return isArrayDomain(node)
        ? getBinary(RANGE, getNumber(1n), getLength(lower(argument, scope))).text
        : getKeySet(checker, getType(argument), argument);
    }
    const symbol = getValueSymbol(checker, node);
    if (
      symbol?.valueDeclaration?.getSourceFile() === contractModule.languageFile &&
      (symbol.name === "Int" || symbol.name === "Nat")
    ) {
      return symbol.name;
    }
    throw new TlaTypeScriptError("Quantify over Int, Nat, domain(…) or an array literal", node);
  };

  const lowerBound = (node: ts.CallExpression, quantifier: string, scope: Scope): Value => {
    const domain = skipWrappers(node.arguments[0]);
    const parameter = getLambda(node.arguments[1]).parameters[0];
    const name = simple(scope.names.getFresh(parameter?.name.getText() ?? "value"));
    const isPosition = isArrayDomain(domain);
    const body = applyLambda(
      node.arguments[1],
      [isPosition ? getBinary(MINUS, name, getNumber(1n)) : name],
      scope,
    );
    if (quantifier !== "CHOOSE" && body.constant === (quantifier === "\\A")) return body;
    const bound: Value = {
      text: `${quantifier} ${name.text} \\in ${lowerDomain(domain, scope)} : ${body.text}`,
      precedence: CONDITIONAL,
    };
    return quantifier === "CHOOSE" && isPosition ? getBinary(MINUS, bound, getNumber(1n)) : bound;
  };

  const getUpdatedGhost = (node: ts.Expression) => {
    const inner = skipWrappers(node);
    if (!ts.isCallExpression(inner) || getOperator(inner) !== "next") return undefined;
    const symbol = getValueSymbol(checker, skipWrappers(inner.arguments[0]));
    const variable = symbol === undefined ? undefined : variables.get(symbol);
    return variable?.isGhost === true ? variable : undefined;
  };

  const lowerThrown = (node: ts.Expression, scope: Scope): Value =>
    getType(node).getConstructSignatures().length > 0
      ? getConstant(getPresent(getValueSymbol(checker, node)).name, node)
      : lower(node, scope);

  const lowerOperator = (operator: string, node: ts.CallExpression, scope: Scope): Value => {
    const args = node.arguments;
    const getOutcome = () => {
      if (scope.outcome === undefined) {
        throw new TlaTypeScriptError(
          `${operator}(…) describes a call, so only a contract takes it`,
          node,
        );
      }
      return scope.outcome;
    };
    switch (operator) {
      case "next":
        return lower(args[0], getNextScope(scope, node));
      case "unchanged": {
        const pairs = args
          .filter((argument) => {
            const symbol = getValueSymbol(checker, argument);
            return !(
              scope.isErasingGhosts &&
              symbol !== undefined &&
              variables.get(symbol)?.isGhost === true
            );
          })
          .map((argument) => ({
            before: lower(argument, scope),
            after: lower(argument, getNextScope(scope, node)),
          }));
        const isPrimed =
          pairs.length > 0 && pairs.every((pair) => pair.after.text === `${pair.before.text}'`);
        return isPrimed
          ? {
              text: `UNCHANGED ${pairs.length === 1 ? pairs[0].before.text : getTuple(pairs.map((pair) => pair.before)).text}`,
              precedence: EQUAL.precedence,
            }
          : pairs.reduce<Value>(
              (joined, pair) => getAnd(joined, getEqual(pair.after, pair.before)),
              TRUE,
            );
      }
      case "forall":
        return lowerBound(node, "\\A", scope);
      case "exists":
        return lowerBound(node, "\\E", scope);
      case "choose":
        return lowerBound(node, "CHOOSE", scope);
      case "implies":
        return getImplication(lower(args[0], scope), lower(args[1], scope));
      case "iff":
        return getBinary(EQUIVALENT, lower(args[0], scope), lower(args[1], scope));
      case "requires":
        return lower(args[0], scope);
      case "returns": {
        const outcome = getOutcome();
        const isReturned = getEqual(outcome.completion, getConstant("return", node));
        if (args.length === 0) return isReturned;
        return getAnd(
          isReturned,
          ts.isArrowFunction(args[0])
            ? applyLambda(args[0], [outcome.result], scope)
            : getEqual(outcome.result, lower(args[0], scope)),
        );
      }
      case "throws": {
        const outcome = getOutcome();
        return scope.omitted === "throws"
          ? FALSE
          : getAnd(
              getEqual(outcome.completion, getConstant("throw", node)),
              getEqual(outcome.result, lowerThrown(args[0], scope)),
            );
      }
      case "calls": {
        if (scope.callback === undefined || scope.omitted === "calls") return FALSE;
        const callback = scope.callback;
        const values = skipWrappers(args[1]);
        const outcomes = skipWrappers(args[2]);
        if (!ts.isArrayLiteralExpression(values) || !ts.isObjectLiteralExpression(outcomes)) {
          throw new TlaTypeScriptError(
            "Write calls(callback, [arguments], { returns, throws }) with literals",
            node,
          );
        }
        const lowerCase = (name: string, kind: string) => {
          const property = outcomes.properties.find(
            (found): found is ts.PropertyAssignment =>
              ts.isPropertyAssignment(found) && found.name.getText() === name,
          );
          if (property === undefined) {
            throw new TlaTypeScriptError(`Write ${name}: value => formula`, outcomes);
          }
          const isEnded = getEqual(callback.outcome, getConstant(kind, node));
          return isEnded.constant === false
            ? FALSE
            : getAnd(isEnded, applyLambda(property.initializer, [callback.reply], scope));
        };
        return getAnd(
          getEqual(
            callback.args,
            getTuple(values.elements.map((element) => lower(element, scope))),
          ),
          getOr(lowerCase("returns", "return"), lowerCase("throws", "throw")),
        );
      }
      default:
        throw new TlaTypeScriptError(`${operator}(…) can't be part of this formula`, node);
    }
  };

  const lowerCall = (node: ts.CallExpression, scope: Scope): Value => {
    const operator = getOperator(node);
    if (operator !== undefined) return lowerOperator(operator, node, scope);
    const formula = getFormula(node.expression);
    if (formula !== undefined) {
      const args = node.arguments.map((argument) => lower(argument, scope));
      if (scope.onFormula === undefined || contractFormulas.has(formula)) {
        return applyFormula(formula, args, scope);
      }
      scope.onFormula(formula);
      return args.length === 0 ? atom(formula.name) : getApplication(formula.name, args);
    }
    throw new TlaTypeScriptError(
      `A formula ${describeImpurity(node)}: tla-ts translates a formula to TLA+ and never runs it`,
      node,
    );
  };

  const contractFormulas = new Set(
    [...contractModule.contracts.values()].map((contract) => contract.formula),
  );

  const lowerIndex = (object: Value, index: ts.Expression, type: ts.Type, scope: Scope) => {
    const value = lower(index, scope);
    if (!checker.isArrayLikeType(type)) {
      getKeySet(checker, type, index);
      return value;
    }
    scope.onIndex?.(
      getAnd(getBinary(AT_LEAST, value, getNumber(0n)), getBinary(LESS, value, getLength(object))),
      index,
    );
    const position = PREDECESSOR.exec(value.text);
    return position === null ? getPlainBinary(PLUS, value, getNumber(1n)) : simple(position[1]);
  };

  const lowerObject = (node: ts.ObjectLiteralExpression, scope: Scope): Value => {
    const [first, ...rest] = node.properties;
    if (first === undefined) throw new TlaTypeScriptError("TLA+ has no empty record", node);
    const getField = (property: ts.ObjectLiteralElementLike) => {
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
      return { name: property.name, value: lower(property.initializer, scope) };
    };
    if (!ts.isSpreadAssignment(first)) {
      return atom(
        `[${node.properties
          .map(getField)
          .map((field) => {
            if (!ts.isIdentifier(field.name) || !FIELD_NAME.test(field.name.text)) {
              throw new TlaTypeScriptError("tla-ts needs a plain field name here", field.name);
            }
            return `${field.name.text} |-> ${field.value.text}`;
          })
          .join(", ")}]`,
      );
    }
    const base = lower(first.expression, scope);
    const keys = new Set(
      getType(first.expression)
        .getProperties()
        .map((property) => property.name),
    );
    const updates = rest.map(getField).map((field) => {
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
          "EXCEPT changes a field the object has: give the key a union type of the object's keys",
          name,
        );
      }
      return `![${lower(name.expression, scope).text}] = ${field.value.text}`;
    });
    return updates.length === 0 ? base : atom(`[${base.text} EXCEPT ${updates.join(", ")}]`);
  };

  const lowerSymbol = (symbol: ts.Symbol, node: ts.Expression, scope: Scope): Value => {
    const local = scope.locals.get(symbol) ?? scope.state.get(symbol);
    if (local !== undefined) return local;
    if (variables.get(symbol)?.isGhost === true) {
      throw new TlaTypeScriptError("Only the specification can read a ghost", node);
    }
    const declaration = symbol.valueDeclaration;
    const file = declaration?.getSourceFile();
    if (
      declaration !== undefined &&
      ts.isVariableDeclaration(declaration) &&
      ts.isSourceFile(declaration.parent.parent.parent) &&
      declaration.initializer !== undefined &&
      (ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) !== 0 &&
      (file === contractModule.subjectFile || file === contractModule.specFile)
    ) {
      return lower(declaration.initializer, { ...scope, locals: new Map() });
    }
    throw new TlaTypeScriptError(
      `tla-ts can't read ${node.getText()} here: it knows the module's exported state, its constants, and the parameters`,
      node,
    );
  };

  const withGuard = (scope: Scope, guard: Value): Scope => {
    const onIndex = scope.onIndex;
    return onIndex === undefined
      ? scope
      : { ...scope, onIndex: (claim, node) => onIndex(getImplication(guard, claim), node) };
  };

  const lowerBinary = (node: ts.BinaryExpression, scope: Scope): Value => {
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
      return isAnd ? getAnd(left, right) : getOr(left, right);
    }
    if (
      kind === ts.SyntaxKind.EqualsEqualsEqualsToken ||
      kind === ts.SyntaxKind.ExclamationEqualsEqualsToken
    ) {
      if (
        scope.isErasingGhosts &&
        (getUpdatedGhost(node.left) ?? getUpdatedGhost(node.right)) !== undefined
      ) {
        return TRUE;
      }
      if (scope.kind === "code" && (isObjectType(leftType) || isObjectType(rightType))) {
        throw new TlaTypeScriptError(
          "JavaScript compares objects by reference, which tla-ts doesn't model: compare their fields",
          node,
        );
      }
      const isEqual = getEqual(lower(node.left, scope), lower(node.right, scope));
      return kind === ts.SyntaxKind.EqualsEqualsEqualsToken ? isEqual : getNot(isEqual);
    }
    const comparison = COMPARISONS.get(kind);
    const operator = comparison ?? ARITHMETIC.get(kind);
    if (operator === undefined || !isNumberType(leftType) || !isNumberType(rightType)) {
      throw new TlaTypeScriptError(
        kind === ts.SyntaxKind.SlashToken || kind === ts.SyntaxKind.PercentToken
          ? "tla-ts proves over integers, which / and % leave or round differently in TLA+"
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

  const lower = (outer: ts.Expression, scope: Scope): Value => {
    const node = skipWrappers(outer);
    const evaluated = scope.evaluated?.get(node);
    if (evaluated !== undefined) return evaluated;
    if (ts.isNumericLiteral(node)) {
      if (!Number.isSafeInteger(Number(node.text))) {
        throw new TlaTypeScriptError("tla-ts proves over integers", node);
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
    if (ts.isPropertyAccessExpression(node)) {
      const symbol = getValueSymbol(checker, node.name);
      if (symbol !== undefined && (scope.state.has(symbol) || isModuleAccess(node))) {
        return lowerSymbol(symbol, node, scope);
      }
      const type = getType(node.expression);
      const object = lower(node.expression, scope);
      if (checker.isArrayLikeType(type) && node.name.text === "length") return getLength(object);
      if (isPrimitiveType(type) || isOpaqueType(type) || checker.isArrayLikeType(type)) {
        throw new TlaTypeScriptError(`tla-ts can't translate ${node.getText()} to TLA+`, node);
      }
      return atom(
        FIELD_NAME.test(node.name.text)
          ? `${wrap(object, ATOM)}.${node.name.text}`
          : `${wrap(object, ATOM)}[${getConstant(node.name.text, node).text}]`,
      );
    }
    if (ts.isElementAccessExpression(node)) {
      const object = lower(node.expression, scope);
      return atom(
        `${wrap(object, ATOM)}[${lowerIndex(object, node.argumentExpression, getType(node.expression), scope).text}]`,
      );
    }
    if (ts.isArrayLiteralExpression(node)) {
      return node.elements.reduce<Value>((joined, element) => {
        if (ts.isSpreadElement(element)) {
          const spread = lower(element.expression, scope);
          return joined.text === "<<>>" ? spread : atom(`(${joined.text} \\o ${spread.text})`);
        }
        return atom(
          joined.text === "<<>>"
            ? `<<${lower(element, scope).text}>>`
            : `Append(${joined.text}, ${lower(element, scope).text})`,
        );
      }, simple("<<>>"));
    }
    if (ts.isObjectLiteralExpression(node)) return lowerObject(node, scope);
    if (ts.isCallExpression(node)) return lowerCall(node, scope);
    throw new TlaTypeScriptError(
      scope.kind === "formula"
        ? `A formula ${describeImpurity(node)}: tla-ts translates a formula to TLA+ and never runs it`
        : `tla-ts can't translate ${node.getText()} to TLA+`,
      node,
    );
  };

  const isModuleAccess = (node: ts.PropertyAccessExpression) => {
    const symbol = getValueSymbol(checker, node.expression);
    return symbol !== undefined && (symbol.flags & ts.SymbolFlags.ValueModule) !== 0;
  };

  const getGhostUpdate = (
    outer: ts.Expression,
    ghost: StateVariable,
    scope: Scope,
  ): Value | undefined => {
    const node = skipWrappers(outer);
    const recur = (child: ts.Expression, childScope = scope) =>
      getGhostUpdate(child, ghost, childScope);
    if (ts.isConditionalExpression(node)) {
      const whenTrue = recur(node.whenTrue);
      const whenFalse = recur(node.whenFalse);
      if (whenTrue === undefined && whenFalse === undefined) return undefined;
      const kept = getPresent(scope.state.get(ghost.symbol));
      return getConditional(lower(node.condition, scope), whenTrue ?? kept, whenFalse ?? kept);
    }
    if (ts.isBinaryExpression(node)) {
      if (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
        return recur(node.left) ?? recur(node.right);
      }
      if (node.operatorToken.kind !== ts.SyntaxKind.EqualsEqualsEqualsToken) return undefined;
      return getUpdatedGhost(node.left) === ghost
        ? lower(node.right, scope)
        : getUpdatedGhost(node.right) === ghost
          ? lower(node.left, scope)
          : undefined;
    }
    if (!ts.isCallExpression(node)) return undefined;
    const formula = getFormula(node.expression);
    if (formula !== undefined) {
      return recur(formula.body, {
        ...scope,
        locals: bindParameters(
          formula.node.parameters,
          node.arguments.map((argument) => lower(argument, scope)),
        ),
      });
    }
    return undefined;
  };

  return {
    lower,
    lowerIndex,
    applyFormula,
    getOperator,
    getFormula,
    getGhostUpdate,
    getParameterSymbol,
    bindParameters,
  };
};
