import ts from "@typescript/typescript6";
import { TlaTypeScriptError } from "../errors";
import { getPresent } from "../get-present";
import { getConstant, simple, type Value } from "../typescript/proof-values";
import { getValueDomain } from "./domains";
import type { Claim } from "./execute";
import { getEqual, type Lowering, type Scope } from "./lower";
import {
  type Contract,
  type ContractModule,
  getValueSymbol,
  skipWrappers,
  type SpecFormula,
} from "./program";

export interface Section {
  text: string;
  claim?: Claim;
}

export interface Bound {
  name: string;
  domain: string | undefined;
}

export interface Action {
  contract: Contract;
  bounds: readonly Bound[];
  call: string;
}

export interface Specification {
  definitions: string;
  names: readonly string[];
  actions: readonly Action[];
}

export const joinTerms = (operator: "/\\" | "\\/", terms: readonly string[]) =>
  terms.map((term) => `\n  ${operator} ${term.replaceAll("\n", "\n     ")}`).join("");

export const quantifyBounds = (bounds: readonly Bound[], body: string) => {
  const typed = bounds.filter((bound) => bound.domain !== undefined);
  const open = bounds.filter((bound) => bound.domain === undefined);
  const inner =
    open.length === 0 ? body : `\\E ${open.map((bound) => bound.name).join(", ")} : ${body}`;
  return typed.length === 0
    ? inner
    : `\\E ${typed.map((bound) => `${bound.name} \\in ${bound.domain}`).join(", ")} : ${inner}`;
};

export const assumeBounds = (bounds: readonly Bound[]) =>
  bounds.map(
    (bound) => `NEW ${bound.name}${bound.domain === undefined ? "" : ` \\in ${bound.domain}`}`,
  );

const hasOperator = (lowering: Lowering, formula: SpecFormula, operator: string) => {
  const visit = (node: ts.Node): boolean => {
    if (ts.isCallExpression(node)) {
      if (lowering.getOperator(node) === operator) return true;
      const called = lowering.getFormula(node.expression);
      if (called !== undefined && visit(called.body)) return true;
    }
    return ts.forEachChild(node, visit) ?? false;
  };
  return visit(formula.body);
};

export const createSpecification = (
  contractModule: ContractModule,
  lowering: Lowering,
  isErasingGhosts: boolean,
): Specification => {
  const checker = contractModule.checker;
  const variables = contractModule.variables.filter(
    (variable) => !isErasingGhosts || !variable.isGhost,
  );
  const definitions: string[] = [];
  const names: string[] = [];
  const defined = new Set<SpecFormula>();
  const createScope = (hasNext: boolean): Scope => ({
    kind: "formula",
    state: new Map(variables.map((variable) => [variable.symbol, simple(variable.name)])),
    next: hasNext
      ? new Map(variables.map((variable) => [variable.symbol, simple(`${variable.name}'`)]))
      : undefined,
    locals: new Map(),
    names: contractModule.createLocalNames(),
    onFormula: define,
    isErasingGhosts,
  });
  const defineAs = (name: string, parameters: readonly string[], body: string) => {
    names.push(name);
    definitions.push(
      `${name}${parameters.length === 0 ? "" : `(${parameters.join(", ")})`} ==${body.startsWith("\n") ? "" : "\n  "}${body}`,
    );
  };
  const declareParameters = (formula: SpecFormula, scope: Scope) =>
    formula.node.parameters.map((parameter) => ({
      symbol: lowering.getParameterSymbol(parameter),
      name: scope.names.getFresh(parameter.name.getText()),
      type: checker.getTypeAtLocation(parameter),
      node: parameter,
    }));
  const define = (formula: SpecFormula) => {
    if (defined.has(formula)) return;
    defined.add(formula);
    const scope = createScope(true);
    const parameters = declareParameters(formula, scope);
    const body = lowering.applyFormula(
      formula,
      parameters.map((parameter) => simple(parameter.name)),
      scope,
    );
    defineAs(
      formula.name,
      parameters.map((parameter) => parameter.name),
      body.text,
    );
  };
  const defineAction = (contract: Contract): Action => {
    const formula = contract.formula;
    const subject = contract.subject;
    const scope = createScope(true);
    const parameters = declareParameters(formula, scope);
    const isThrowing = hasOperator(lowering, formula, "throws");
    const isCalling = hasOperator(lowering, formula, "calls");
    if (isCalling && contractModule.liveness.length > 0) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove liveness of a module with a callback: other steps can run while ${subject.name} waits for it`,
        formula.node,
      );
    }
    const signature = getPresent(checker.getSignatureFromDeclaration(subject.node));
    const body = lowering.applyFormula(
      formula,
      parameters.map((parameter) => simple(parameter.name)),
      {
        ...scope,
        outcome: {
          completion: isThrowing ? simple("completion") : getConstant("return", formula.node),
          result: simple("result"),
        },
        callback: isCalling
          ? { args: simple("called"), outcome: simple("outcome"), reply: simple("reply") }
          : undefined,
      },
    );
    const usedNames = new Set(body.text.split(/\W+/));
    const hidden: Bound[] = [
      { name: "completion", domain: '{"return", "throw"}' },
      {
        name: "result",
        domain: isThrowing
          ? undefined
          : getValueDomain(checker, signature.getReturnType(), subject.node),
      },
      { name: "outcome", domain: '{"return", "throw"}' },
      { name: "called", domain: undefined },
      { name: "reply", domain: undefined },
    ].filter((bound) => usedNames.has(bound.name));
    const bounds = [
      ...parameters
        .filter((parameter) => parameter.type.getCallSignatures().length === 0)
        .map((parameter) => ({
          name: parameter.name,
          domain: getValueDomain(checker, parameter.type, parameter.node),
        })),
      ...hidden,
    ];
    defineAs(
      formula.name,
      bounds.map((bound) => bound.name),
      body.text,
    );
    return {
      contract,
      bounds,
      call:
        bounds.length === 0
          ? formula.name
          : `${formula.name}(${bounds.map((bound) => bound.name).join(", ")})`,
    };
  };
  if (variables.length > 0) {
    defineAs(
      "TypeOK",
      [],
      joinTerms(
        "/\\",
        variables.map((variable) => {
          const domain = getValueDomain(checker, variable.type, variable.node);
          if (domain === undefined) {
            throw new TlaTypeScriptError("Give this variable a type", variable.node);
          }
          return `${variable.name} \\in ${domain}`;
        }),
      ),
    );
  }
  if (contractModule.init !== undefined) define(contractModule.init);
  for (const invariant of contractModule.invariants) {
    if (!isErasingGhosts) define(invariant);
  }
  const actions = [...contractModule.contracts.values()].map(defineAction);
  return { definitions: definitions.join("\n\n"), names, actions };
};

export const claimInitialState = (contractModule: ContractModule, lowering: Lowering): Claim[] => {
  const init = contractModule.init;
  if (init === undefined) return [];
  const names = contractModule.createLocalNames();
  const state = new Map<ts.Symbol, Value>();
  for (const variable of contractModule.variables) {
    state.set(
      variable.symbol,
      lowering.lower(variable.initial, {
        kind: variable.isGhost ? "formula" : "code",
        state,
        locals: new Map(),
        names,
      }),
    );
  }
  return [
    {
      owner: "init",
      message: `The module starts in a state that ${init.name} doesn't allow`,
      node: init.node,
      assumptions: [],
      goal: lowering.applyFormula(init, [], {
        kind: "formula",
        state,
        locals: new Map(),
        names,
      }),
    },
  ];
};

export const getInitText = (contractModule: ContractModule, lowering: Lowering) => {
  const names = contractModule.createLocalNames();
  return joinTerms("/\\", [
    "TypeOK",
    getPresent(contractModule.init).name,
    ...contractModule.variables
      .filter((variable) => variable.isGhost)
      .map(
        (variable) =>
          getEqual(
            simple(variable.name),
            lowering.lower(variable.initial, {
              kind: "formula",
              state: new Map(),
              locals: new Map(),
              names,
            }),
          ).text,
      ),
  ]);
};

export const getOpenVariables = (
  contractModule: ContractModule,
  lowering: Lowering,
  formula: SpecFormula,
  isStep: boolean,
) => {
  const collect = (node: ts.Node, isRead: boolean): ReadonlySet<ts.Symbol> => {
    const recur = (child: ts.Node) => collect(child, isRead);
    if (ts.isIdentifier(node)) {
      const symbol = getValueSymbol(contractModule.checker, node);
      return new Set(isRead && symbol !== undefined ? [symbol] : []);
    }
    if (ts.isConditionalExpression(node)) {
      return recur(node.whenTrue).intersection(recur(node.whenFalse));
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.BarBarToken) {
      return recur(node.left).intersection(recur(node.right));
    }
    if (ts.isCallExpression(node)) {
      const operator = lowering.getOperator(node);
      if (operator === "implies" || operator === "requires") return new Set();
      if (operator === "next" || operator === "unchanged") {
        return node.arguments.reduce<ReadonlySet<ts.Symbol>>(
          (joined, argument) => joined.union(collect(argument, true)),
          new Set(),
        );
      }
      const called = lowering.getFormula(node.expression);
      if (called !== undefined) return recur(called.body);
    }
    let joined: ReadonlySet<ts.Symbol> = new Set();
    ts.forEachChild(node, (child) => {
      joined = joined.union(recur(child));
    });
    return joined;
  };
  const decided = collect(formula.body, !isStep);
  return contractModule.variables.filter(
    (variable) => !decided.has(variable.symbol) && (isStep || !variable.isGhost),
  );
};

export const readTemporal = (
  contractModule: ContractModule,
  lowering: Lowering,
  formula: SpecFormula,
) => {
  const call = skipWrappers(formula.body);
  const kind = ts.isCallExpression(call) ? lowering.getOperator(call) : undefined;
  if (
    !ts.isCallExpression(call) ||
    (kind !== "always" && kind !== "eventually" && kind !== "leadsTo")
  ) {
    throw new TlaTypeScriptError(
      "Write a temporal property as always(…), eventually(…) or leadsTo(…, …)",
      formula.body,
    );
  }
  const scope: Scope = {
    kind: "formula",
    state: new Map(
      contractModule.variables.map((variable) => [variable.symbol, simple(variable.name)]),
    ),
    locals: new Map(),
    names: contractModule.createLocalNames(),
  };
  return { kind, terms: call.arguments.map((argument) => lowering.lower(argument, scope).text) };
};

export const isReplayable = (
  contractModule: ContractModule,
  lowering: Lowering,
  formula: SpecFormula,
) => {
  const ghosts = new Set(
    contractModule.variables
      .filter((variable) => variable.isGhost)
      .map((variable) => variable.symbol),
  );
  const isGhost = (node: ts.Node) => {
    const symbol = getValueSymbol(contractModule.checker, node);
    return symbol !== undefined && ghosts.has(symbol);
  };
  const visit = (node: ts.Node): boolean => {
    if (ts.isIdentifier(node)) {
      const symbol = getValueSymbol(contractModule.checker, node);
      return (
        symbol !== undefined &&
        !ghosts.has(symbol) &&
        !(
          symbol.valueDeclaration?.getSourceFile() === contractModule.languageFile &&
          (symbol.name === "Int" || symbol.name === "Nat")
        )
      );
    }
    if (ts.isCallExpression(node)) {
      const operator = lowering.getOperator(node);
      if (operator === "unchanged") {
        return node.arguments.every((argument) => isGhost(argument) || visit(argument));
      }
      const called = lowering.getFormula(node.expression);
      if (called !== undefined && !visit(called.body)) return false;
    }
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken
    ) {
      const isUpdate = (side: ts.Expression) => {
        const inner = skipWrappers(side);
        return (
          ts.isCallExpression(inner) &&
          lowering.getOperator(inner) === "next" &&
          isGhost(skipWrappers(inner.arguments[0]))
        );
      };
      if (isUpdate(node.left) || isUpdate(node.right)) return true;
    }
    return !(ts.forEachChild(node, (child) => !visit(child)) ?? false);
  };
  return visit(formula.body);
};
