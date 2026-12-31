import ts from "@typescript/typescript6";
import { TlaTypeScriptError } from "../errors";
import { getPresent } from "../get-present";
import { EQUAL, getAnd, getBinary, getOr, simple, type Value } from "../typescript/proof-values";
import type { ContractFormulas } from "./contract-formula";
import { getValueDomain } from "./domains";
import type { Claim } from "./execute";
import {
  getImplication,
  getState,
  type Lowering,
  type Scope,
  type Term,
  FINGERPRINTS,
} from "./lower";
import { createWriter } from "./module-writer";
import {
  type Contract,
  type ContractModule,
  getOperatorName,
  type OperatorDefinition,
  skipWrappers,
} from "./program";
import { getValueSymbol } from "./subject";

export interface Section {
  text: string;
  claim?: Claim;
}

export type BoundSource =
  | { kind: "argument"; position: number }
  | { kind: "calls" }
  | { kind: "ok" | "value" | "error" };

export interface Bound {
  name: string;
  domain: string | undefined;
  source: BoundSource;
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

interface SpecificationOptions {
  erasedGhosts?: ReadonlySet<string>;
  isTraced?: boolean;
  /** Compares fingerprints before thrown values. That costs time, so a check does it only after the plain formulas stopped. */
  isComparingKinds?: boolean;
}

export const createSpecification = (
  contractModule: ContractModule,
  formulas: ContractFormulas,
  options: SpecificationOptions = {},
): Specification => {
  const erasedGhosts = options.erasedGhosts;
  const checker = contractModule.checker;
  const variables = contractModule.variables.filter(
    (variable) => erasedGhosts?.has(variable.field) !== true,
  );
  const names: string[] = [];
  const defineAs = (name: string, parameters: readonly string[], body: string) => {
    names.push(name);
    moduleWriter.addSection(
      `${name}${parameters.length === 0 ? "" : `(${parameters.join(", ")})`} ==${body.startsWith("\n") ? "" : "\n  "}${body}`,
    );
  };
  const moduleWriter = createWriter({
    program: contractModule,
    specFile: contractModule.main,
    variables,
    erasedGhosts,
    isComparingKinds: options.isComparingKinds,
    getStepName: (definition) => {
      throw new TlaTypeScriptError(
        "A contract's name stands for its step only in Fairness",
        definition.node,
      );
    },
  });
  const defineAction = (contract: Contract): Action => {
    const subject = contract.subject;
    const callbacks = formulas.get(contract).callbacks;
    if (callbacks.size > 0 && contractModule.liveness.length > 0) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove liveness of a module with a callback: other steps can run while ${subject.name} waits for it`,
        contract.definition.node,
      );
    }
    const scope = moduleWriter.createScope();
    const signature = getPresent(checker.getSignatureFromDeclaration(subject.node));
    let argumentCount = 0;
    const args = subject.node.parameters.map((parameter, index): Bound => ({
      name: scope.names.getFresh(parameter.name.getText()),
      domain: callbacks.has(index)
        ? undefined
        : getValueDomain(checker, checker.getTypeAtLocation(parameter), parameter),
      source: callbacks.has(index)
        ? { kind: "calls" }
        : { kind: "argument", position: (argumentCount += 1) },
    }));
    const outcome: Bound = {
      name: scope.names.getFresh("exitOk"),
      domain: "BOOLEAN",
      source: { kind: "ok" },
    };
    const value: Bound = {
      name: scope.names.getFresh("exitValue"),
      domain: getValueDomain(checker, signature.getReturnType(), subject.node),
      source: { kind: "value" },
    };
    const error: Bound = {
      name: scope.names.getFresh("exitError"),
      domain: undefined,
      source: { kind: "error" },
    };
    const bound = formulas.bindContract(
      contract,
      scope,
      args.map((argument) => simple(argument.name)),
      { pre: moduleWriter.writer.current, post: moduleWriter.writer.next },
      {
        isReturned: simple(outcome.name),
        value: simple(value.name),
        error: simple(error.name),
      },
    );
    const precondition = formulas.lowerPreconditions(contract, bound);
    const promise = formulas.lowerPromise(contract, bound);
    const getConstrained = (symbols: ReadonlySet<ts.Symbol>) =>
      formulas.getContractConstrained(contract, symbols, bound);
    const body =
      erasedGhosts === undefined
        ? getAnd(precondition, promise)
        : (options.isTraced === true ? getAnd : getImplication)(
            precondition,
            args.reduce<Value>(
              (joined, argument, index) => {
                const callback = callbacks.get(index);
                return callback === undefined
                  ? joined
                  : getAnd(
                      joined,
                      getOr(
                        getBinary(EQUAL, simple(argument.name), simple("<<>>")),
                        getConstrained(callback),
                      ),
                    );
              },
              getAnd(
                getOr(simple(outcome.name), getConstrained(formulas.get(contract).exit)),
                promise,
              ),
            ),
          );
    const usedNames = new Set(body.text.split(/\W+/));
    const bounds = [
      ...args.filter(
        (argument) => argument.source.kind === "argument" || usedNames.has(argument.name),
      ),
      ...[outcome, value, error].filter((hidden) => usedNames.has(hidden.name)),
    ];
    const name = contract.definition.name;
    defineAs(
      name,
      bounds.map((hidden) => hidden.name),
      body.text,
    );
    return {
      contract,
      bounds,
      call:
        bounds.length === 0 ? name : `${name}(${bounds.map((hidden) => hidden.name).join(", ")})`,
    };
  };
  if (variables.length > 0) {
    defineAs(
      contractModule.generated.typeOk,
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
  const actions = [...contractModule.contracts.values()].map(defineAction);
  if (erasedGhosts === undefined) {
    for (const definition of [contractModule.init, ...contractModule.invariants]) {
      if (definition !== undefined) moduleWriter.writer.define(definition);
    }
  } else {
    for (const definition of [
      contractModule.init,
      ...(options.isTraced === true ? contractModule.invariants : []),
    ]) {
      if (definition !== undefined && formulas.isReplayable(definition.lambda.body, erasedGhosts)) {
        moduleWriter.writer.define(definition);
      }
    }
  }
  return {
    definitions: [
      ...(moduleWriter.isUsingFingerprints()
        ? [
            `${FINGERPRINTS} == INSTANCE TLCExt`,
            ...(moduleWriter.isUsingReals() ? ["LOCAL INSTANCE Reals"] : []),
          ]
        : []),
      ...moduleWriter.getSections(),
    ].join("\n\n"),
    names: [...names, ...moduleWriter.getDefinedNames()],
    actions,
  };
};

export const lowerPredicate = (
  lowering: Lowering,
  definition: OperatorDefinition,
  state: Term,
  scope: Scope,
) =>
  lowering.lowerBody(definition.lambda.body, {
    ...scope,
    locals: lowering.bindParameters(
      definition.lambda.parameters,
      definition.lambda.parameters.map(() => state),
    ),
    moduleState: state,
  });

export const claimInitialState = (
  contractModule: ContractModule,
  lowering: Lowering,
  formulas: ContractFormulas,
): Claim[] => {
  const init = contractModule.init;
  if (init === undefined) return [];
  const names = contractModule.createLocalNames();
  const state = new Map<ts.Symbol, Term>();
  const fields = new Map<string, Term>();
  for (const variable of contractModule.variables) {
    const source = variable.source;
    if (source === undefined) continue;
    const value = lowering.lower(getPresent(source.initializer), {
      kind: "code",
      state,
      locals: new Map(),
      names,
    });
    state.set(getPresent(getValueSymbol(contractModule.checker, source.name)), value);
    fields.set(variable.field, value);
  }
  const symbols = formulas.getStateSymbols(init);
  for (const variable of contractModule.variables) {
    if (variable.source !== undefined) continue;
    const current = getState(fields, "current");
    const entered = lowering.enterBody(init.lambda.body, {
      kind: "formula",
      locals: lowering.bindParameters(init.lambda.parameters, [current]),
      moduleState: current,
      names,
    });
    const value = formulas.getWitness(
      entered.result,
      variable.field,
      symbols,
      entered.scope,
      undefined,
    );
    if (value === undefined) {
      throw new TlaTypeScriptError(
        `${init.name} doesn't say what ${variable.field} starts at, and no code does: add ${variable.field} === …`,
        init.node,
      );
    }
    fields.set(variable.field, value);
  }
  return [
    {
      owner: "init",
      message: `The module starts in a state that ${init.name} doesn't allow`,
      node: init.node,
      assumptions: [],
      goal: lowerPredicate(lowering, init, getState(fields, "current"), {
        kind: "formula",
        locals: new Map(),
        names,
      }),
    },
  ];
};

export const readTemporal = (
  contractModule: ContractModule,
  lowering: Lowering,
  definition: OperatorDefinition,
) => {
  const body = definition.lambda.body;
  const call = ts.isBlock(body) ? undefined : skipWrappers(body);
  const kind =
    call !== undefined && ts.isCallExpression(call)
      ? getOperatorName(contractModule, call.expression)
      : undefined;
  if (
    call === undefined ||
    !ts.isCallExpression(call) ||
    (kind !== "always" && kind !== "eventually" && kind !== "leadsTo")
  ) {
    throw new TlaTypeScriptError(
      "tla-ts proves a temporal property of a module as TLA.always(…), TLA.eventually(…) or TLA.leadsTo(…, …)",
      body,
    );
  }
  const current = getState(
    new Map(contractModule.variables.map((variable) => [variable.field, simple(variable.name)])),
    "current",
  );
  const scope: Scope = {
    kind: "formula",
    locals: new Map(),
    moduleState: current,
    names: contractModule.createLocalNames(),
  };
  const terms = call.arguments.map((outer) => {
    const node = skipWrappers(outer);
    if (contractModule.checker.getTypeAtLocation(node).getCallSignatures().length === 0) {
      return lowering.lower(node, scope).text;
    }
    const callable = lowering.getCallable(node, scope);
    if (callable.names.length > 1) {
      throw new TlaTypeScriptError(
        "tla-ts proves a temporal property of a module over one state at a time: state the step in the contracts",
        node,
      );
    }
    return callable.apply(callable.names.map(() => current)).text;
  });
  return { kind, terms };
};
