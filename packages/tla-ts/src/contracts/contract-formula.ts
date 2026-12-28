import ts from "@typescript/typescript6";
import { TlaTypeScriptError } from "../errors";
import { getPresent } from "../get-present";
import {
  FALSE,
  getAnd,
  getConditional,
  getNot,
  getOr,
  TRUE,
  type Value,
} from "../typescript/proof-values";
import { getKnownTuple, getRecord, type Lowering, type Scope, type Term } from "./lower";
import {
  type Contract,
  type ContractModule,
  getConjuncts,
  getOperatorName,
  type OperatorDefinition,
  skipWrappers,
} from "./program";
import { getValueSymbol } from "./subject";

type Symbols = ReadonlySet<ts.Symbol>;

export interface ContractFormula {
  preconditions: readonly ts.Expression[];
  promises: readonly ts.Expression[];
  body: ts.ConciseBody;
  post: Symbols;
  exit: Symbols;
  callbacks: ReadonlyMap<number, Symbols>;
}

interface Exit {
  isReturned: Value;
  value: Term;
  error: Term;
}

const isOr = (node: ts.Expression): node is ts.BinaryExpression =>
  ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.BarBarToken;

export const getNegated = (outer: ts.Expression) => {
  const node = skipWrappers(outer);
  return ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken
    ? skipWrappers(node.operand)
    : undefined;
};

const getDisjuncts = (outer: ts.Expression): ts.Expression[] => {
  const node = skipWrappers(outer);
  return isOr(node) ? [...getDisjuncts(node.left), ...getDisjuncts(node.right)] : [node];
};

const isAssociatedCall = (checker: ts.TypeChecker, parameter: ts.ParameterDeclaration) =>
  checker.getTypeAtLocation(parameter).getCallSignatures().length > 0;

export const lowerPrecondition = (lowering: Lowering, node: ts.Expression, scope: Scope) => {
  const negated = getNegated(node);
  return negated === undefined
    ? getNot(lowering.lower(node, scope))
    : lowering.lower(negated, scope);
};

export const describePrecondition = (node: ts.Expression) =>
  getNegated(node)?.getText() ?? `!(${node.getText()})`;

export type ContractFormulas = ReturnType<typeof createContractFormulas>;

export const createContractFormulas = (contractModule: ContractModule, lowering: Lowering) => {
  const checker = contractModule.checker;

  const getSymbols = (parameter: ts.ParameterDeclaration | undefined): Symbols => {
    if (parameter === undefined) return new Set();
    if (!ts.isIdentifier(parameter.name)) {
      throw new TlaTypeScriptError("Give this parameter one name", parameter);
    }
    return new Set([getPresent(getValueSymbol(checker, parameter.name))]);
  };

  const mentions = (outer: ts.Node, symbols: Symbols): boolean => {
    const visit = (node: ts.Node): boolean => {
      if (ts.isIdentifier(node)) {
        const symbol = getValueSymbol(checker, node);
        if (symbol === undefined) return false;
        if (symbols.has(symbol)) return true;
        const declaration = symbol.valueDeclaration;
        return (
          declaration !== undefined &&
          node.parent !== declaration &&
          ts.isVariableDeclaration(declaration) &&
          ts.isBlock(declaration.parent.parent.parent) &&
          declaration.getSourceFile() === contractModule.main.file &&
          declaration.initializer !== undefined &&
          visit(declaration.initializer)
        );
      }
      return ts.forEachChild(node, visit) ?? false;
    };
    return visit(outer);
  };

  const read = (contract: Contract): ContractFormula => {
    const [args, _pre, post, exit] = contract.definition.lambda.parameters;
    const subject = contract.subject.node;
    const callbackIndexes = subject.parameters.flatMap((parameter, index) =>
      isAssociatedCall(checker, parameter) ? [index] : [],
    );
    const pattern = args?.name;
    const elements =
      pattern !== undefined && ts.isArrayBindingPattern(pattern) ? pattern.elements : undefined;
    if (elements === undefined && callbackIndexes.length > 0) {
      throw new TlaTypeScriptError(
        `Name the arguments of ${contract.subject.name}, as ([${subject.parameters.map((parameter) => parameter.name.getText()).join(", ")}], pre, post, exit)`,
        contract.definition.lambda,
      );
    }
    const callbacks = new Map(
      callbackIndexes.map((index): [number, Symbols] => {
        const element = elements?.[index];
        return [
          index,
          new Set(
            element !== undefined && ts.isBindingElement(element) && ts.isIdentifier(element.name)
              ? [getPresent(getValueSymbol(checker, element.name))]
              : [],
          ),
        ];
      }),
    );
    const symbols = { post: getSymbols(post), exit: getSymbols(exit) };
    const decided = new Set([
      ...symbols.post,
      ...symbols.exit,
      ...Array.from(callbacks.values(), (callback) => [...callback]).flat(),
    ]);
    const body = contract.definition.lambda.body;
    const result = ts.isBlock(body) ? body.statements.find(ts.isReturnStatement)?.expression : body;
    if (result === undefined) {
      throw new TlaTypeScriptError(
        "Write a formula as constants and one return: tla-ts translates it to TLA+ and never runs it",
        body,
      );
    }
    const disjuncts = getDisjuncts(result);
    const preconditions = disjuncts.filter((node) => !mentions(node, decided));
    const promises = disjuncts.filter((node) => !preconditions.includes(node));
    return {
      preconditions: promises.length === 0 ? [] : preconditions,
      promises: promises.length === 0 ? disjuncts : promises,
      body,
      ...symbols,
      callbacks,
    };
  };

  const formulas = new Map(
    Array.from(contractModule.contracts.values(), (contract) => [contract, read(contract)]),
  );
  const get = (contract: Contract) => getPresent(formulas.get(contract));

  const lowerPreconditions = (contract: Contract, scope: Scope) =>
    get(contract).preconditions.reduce<Value>(
      (joined, node) => getAnd(joined, lowerPrecondition(lowering, node, scope)),
      TRUE,
    );

  const lowerPromise = (contract: Contract, scope: Scope) => {
    const entered = lowering.enterBody(get(contract).body, scope);
    return get(contract).promises.reduce<Value>(
      (joined, node) => getOr(joined, lowering.lower(node, entered.scope)),
      FALSE,
    );
  };

  const getConstrained = (outer: ts.Expression, symbols: Symbols, scope: Scope): Value => {
    const node = skipWrappers(outer);
    if (!mentions(node, symbols)) return FALSE;
    if (ts.isConditionalExpression(node) && !mentions(node.condition, symbols)) {
      const condition = lowering.lower(node.condition, scope);
      return getOr(
        getAnd(condition, getConstrained(node.whenTrue, symbols, scope)),
        getAnd(getNot(condition), getConstrained(node.whenFalse, symbols, scope)),
      );
    }
    const conjuncts = getConjuncts(node);
    if (conjuncts.length > 1) {
      return conjuncts.reduce<Value>(
        (joined, conjunct) => getOr(joined, getConstrained(conjunct, symbols, scope)),
        FALSE,
      );
    }
    if (isOr(node)) {
      const [reading, other] = mentions(node.left, symbols)
        ? [node.right, node.left]
        : [node.left, node.right];
      return mentions(reading, symbols)
        ? TRUE
        : getAnd(getNot(lowering.lower(reading, scope)), getConstrained(other, symbols, scope));
    }
    return TRUE;
  };

  const getContractConstrained = (contract: Contract, symbols: Symbols, scope: Scope) => {
    const formula = get(contract);
    const entered = lowering.enterBody(formula.body, scope);
    return formula.promises.length > 1
      ? formula.promises.some((node) => mentions(node, symbols))
        ? TRUE
        : FALSE
      : getConstrained(formula.promises[0], symbols, entered.scope);
  };

  const getWitness = (
    outer: ts.Expression,
    field: string,
    state: Symbols,
    scope: Scope,
    kept: Term | undefined,
  ): Term | undefined => {
    const node = skipWrappers(outer);
    const recur = (child: ts.Expression) => getWitness(child, field, state, scope, kept);
    const isState = (child: ts.Expression) => {
      const symbol = getValueSymbol(checker, skipWrappers(child));
      return symbol !== undefined && state.has(symbol);
    };
    const choose = (
      condition: ts.Expression,
      whenTrue: Term | undefined,
      whenFalse: Term | undefined,
    ) => {
      const left = whenTrue ?? kept;
      const right = whenFalse ?? kept;
      return (whenTrue === undefined && whenFalse === undefined) ||
        left === undefined ||
        right === undefined
        ? undefined
        : getConditional(lowering.lower(condition, scope), left, right);
    };
    if (ts.isConditionalExpression(node)) {
      return choose(node.condition, recur(node.whenTrue), recur(node.whenFalse));
    }
    if (isOr(node)) return choose(node.left, recur(node.left), recur(node.right));
    const conjuncts = getConjuncts(node);
    if (conjuncts.length > 1) {
      for (const conjunct of conjuncts) {
        const found = recur(conjunct);
        if (found !== undefined) return found;
      }
      return undefined;
    }
    const isEquality =
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken;
    const sides = isEquality
      ? [node.left, node.right]
      : ts.isCallExpression(node) && getOperatorName(contractModule, node.expression) === "eq"
        ? [node.arguments[0], node.arguments[1]]
        : undefined;
    if (sides !== undefined) {
      for (const [side, other] of [sides, sides.toReversed()]) {
        const inner = skipWrappers(side);
        if (
          ts.isPropertyAccessExpression(inner) &&
          inner.name.text === field &&
          isState(inner.expression)
        ) {
          return lowering.lower(other, scope);
        }
        if (isState(inner)) return lowering.lower(other, scope).fields?.get(field);
      }
      return undefined;
    }
    if (!ts.isCallExpression(node)) return undefined;
    const expanded = lowering.expand(node, scope);
    if (expanded === undefined) return undefined;
    const inner = new Set(
      expanded.lambda.parameters.flatMap((parameter, index) =>
        isState(node.arguments[index]) ? [...getSymbols(parameter)] : [],
      ),
    );
    return inner.size === 0
      ? undefined
      : getWitness(expanded.result, field, inner, expanded.scope, kept);
  };

  const getOpenVariables = (nodes: readonly ts.Node[], state: Symbols) => {
    const all = new Set(contractModule.variables.map((variable) => variable.field));
    const collect = (node: ts.Node, symbols: Symbols): ReadonlySet<string> => {
      const recur = (child: ts.Node) => collect(child, symbols);
      if (ts.isPropertyAccessExpression(node)) {
        const symbol = getValueSymbol(checker, skipWrappers(node.expression));
        if (symbol !== undefined && symbols.has(symbol)) return new Set([node.name.text]);
        if (all.has(node.name.text) && symbols === state && isInitialRead(node)) {
          return new Set([node.name.text]);
        }
      }
      if (ts.isIdentifier(node)) {
        const symbol = getValueSymbol(checker, node);
        return symbol !== undefined && symbols.has(symbol) ? all : new Set();
      }
      if (ts.isConditionalExpression(node)) {
        return recur(node.condition).union(
          recur(node.whenTrue).intersection(recur(node.whenFalse)),
        );
      }
      if (ts.isExpression(node) && isOr(node)) {
        return recur(node.left).intersection(recur(node.right));
      }
      if (ts.isCallExpression(node)) {
        const lambda = lowering.getFormulaLambda(node.expression);
        if (lambda !== undefined) {
          const inner = new Set(
            lambda.parameters.flatMap((parameter, index) => {
              const symbol = getValueSymbol(checker, skipWrappers(node.arguments[index]));
              return symbol !== undefined && symbols.has(symbol) ? [...getSymbols(parameter)] : [];
            }),
          );
          return inner.size === 0 ? new Set() : collect(lambda.body, inner);
        }
      }
      let joined: ReadonlySet<string> = new Set();
      ts.forEachChild(node, (child) => {
        joined = joined.union(recur(child));
      });
      return joined;
    };
    const decided = nodes
      .map((node) => collect(node, state))
      .reduce((joined, found) => joined.intersection(found));
    return contractModule.variables.filter((variable) => !decided.has(variable.field));
  };

  const isInitialRead = (node: ts.PropertyAccessExpression) => {
    const symbol = getValueSymbol(checker, node.expression);
    return symbol !== undefined && (symbol.flags & ts.SymbolFlags.ValueModule) !== 0;
  };

  const bindContract = (
    contract: Contract,
    scope: Scope,
    args: readonly Term[],
    states: { pre: Term; post: Term },
    exit: Exit,
  ): Scope => {
    const lambda = contract.definition.lambda;
    const record: Term =
      exit.isReturned.constant === true
        ? getRecord(
            new Map([
              ["ok", TRUE],
              ["value", exit.value],
            ]),
          )
        : exit.isReturned.constant === false
          ? getRecord(
              new Map([
                ["ok", FALSE],
                ["error", exit.error],
              ]),
            )
          : {
              ...getConditional(
                exit.isReturned,
                getRecord(
                  new Map([
                    ["ok", TRUE],
                    ["value", exit.value],
                  ]),
                ),
                getRecord(
                  new Map([
                    ["ok", FALSE],
                    ["error", exit.error],
                  ]),
                ),
              ),
              parts: new Map([
                ["ok", exit.isReturned],
                ["value", exit.value],
                ["error", exit.error],
              ]),
            };
    const terms = [getKnownTuple(args), states.pre, states.post, record];
    const locals = lowering.bindParameters(
      lambda.parameters,
      terms.slice(0, lambda.parameters.length),
    );
    return { ...scope, locals, moduleState: undefined };
  };

  const isReplayable = (outer: ts.ConciseBody, ghosts: ReadonlySet<string>): boolean => {
    const isState = (node: ts.Node) =>
      checker.getTypeAtLocation(node) === contractModule.main.stateType;
    const isGhostAccess = (node: ts.Node) =>
      ts.isPropertyAccessExpression(node) && ghosts.has(node.name.text) && isState(node.expression);
    const visit = (node: ts.Node): boolean => {
      if (isGhostAccess(node)) return false;
      if (ts.isNumericLiteral(node) && Number(node.text) > MOST_TLC_INTEGER) return false;
      if (ts.isPropertyAccessExpression(node)) {
        const operator = getOperatorName(contractModule, node);
        if (operator !== undefined) return !UNBOUNDED_OPERATORS.has(operator);
      }
      if (ts.isCallExpression(node)) {
        const operator = getOperatorName(contractModule, node.expression);
        if (operator === "eq" && ghosts.size > 0 && node.arguments.some(isState)) return false;
        if (
          operator === "isIn" &&
          getOperatorName(contractModule, node.arguments[1]) !== undefined
        ) {
          return visit(node.arguments[0]);
        }
        if (
          (operator === "forall" || operator === "exists" || operator === "choose") &&
          node.arguments.length === 1
        ) {
          return false;
        }
        const lambda = lowering.getFormulaLambda(node.expression);
        if (lambda !== undefined && !visit(lambda.body)) return false;
      }
      return !(ts.forEachChild(node, (child) => !visit(child)) ?? false);
    };
    const visitClaim = (claim: ts.ConciseBody): boolean => {
      if (ts.isBlock(claim)) {
        return claim.statements.every((statement) =>
          ts.isReturnStatement(statement) && statement.expression !== undefined
            ? visitClaim(statement.expression)
            : visit(statement),
        );
      }
      const node = skipWrappers(claim);
      const conjuncts = getConjuncts(node);
      if (conjuncts.length > 1) return conjuncts.every(visitClaim);
      if (isOr(node)) return visitClaim(node.left) && visitClaim(node.right);
      if (ts.isConditionalExpression(node)) {
        return visit(node.condition) && visitClaim(node.whenTrue) && visitClaim(node.whenFalse);
      }
      const sides =
        ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken
          ? [node.left, node.right]
          : ts.isCallExpression(node) && getOperatorName(contractModule, node.expression) === "eq"
            ? node.arguments
            : undefined;
      if (sides !== undefined) {
        if (sides.some((side) => isGhostAccess(skipWrappers(side)))) return true;
        if (sides.some(isState)) {
          return sides
            .map(skipWrappers)
            .every((side) =>
              ts.isObjectLiteralExpression(side)
                ? side.properties.every(
                    (property) =>
                      (property.name !== undefined && ghosts.has(property.name.getText())) ||
                      visit(property),
                  )
                : visit(side),
            );
        }
      }
      const lambda = ts.isCallExpression(node)
        ? lowering.getFormulaLambda(node.expression)
        : undefined;
      return lambda !== undefined && ts.isCallExpression(node)
        ? node.arguments.every(visit) && visitClaim(lambda.body)
        : visit(node);
    };
    return visitClaim(outer);
  };

  return {
    get,
    mentions,
    lowerPreconditions,
    lowerPromise,
    getContractConstrained,
    getWitness,
    getOpenVariables,
    bindContract,
    isReplayable,
    getStateSymbols: (definition: OperatorDefinition) =>
      getSymbols(definition.lambda.parameters.at(0)),
  };
};

const MOST_TLC_INTEGER = 2 ** 31 - 1;

const UNBOUNDED_OPERATORS = new Set([
  "Nat",
  "Int",
  "Real",
  "STRING",
  "Seq",
  "enabled",
  "always",
  "eventually",
  "leadsTo",
  "WF",
  "SF",
  "whilePlus",
  "cdot",
  "EE",
  "AA",
]);
