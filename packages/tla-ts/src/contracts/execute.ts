import ts from "@typescript/typescript6";
import { TlaTypeScriptError } from "../errors";
import { getPresent } from "../get-present";
import type { Names } from "../typescript/names";
import { isBooleanType, isPrimitiveType } from "../typescript/proof-domains";
import {
  AT_LEAST,
  atom,
  FALSE,
  getAnd,
  getApplication,
  getBinary,
  getConstant,
  getNot,
  getNumber,
  getTuple,
  LESS,
  MINUS,
  PLUS,
  simple,
  TIMES,
  type Value,
} from "../typescript/proof-values";
import { getValueDomain, isObjectType } from "./domains";
import {
  type CallbackCall,
  getEqual,
  getImplication,
  type Lowering,
  type Outcome,
  type Scope,
  type Values,
} from "./lower";
import {
  type Contract,
  type ContractModule,
  getValueSymbol,
  isAssignment,
  isPush,
  isUpdate,
  type ModuleFunction,
  type SpecFormula,
  skipWrappers,
} from "./program";

export interface Claim {
  owner: string;
  message: string;
  node: ts.Node;
  assumptions: readonly string[];
  goal: Value;
  isEnabledness?: boolean;
}

type Completion = { kind: "return" | "throw"; value: Value } | { kind: "break" | "continue" };

interface Path {
  assumptions: readonly string[];
  state: Values;
  locals: Values;
  callback: CallbackCall | undefined;
  completion: Completion | undefined;
}

interface Evaluation {
  path: Path;
  value: Value;
}

export interface ContractProof {
  claims: readonly Claim[];
  dependencies: ReadonlySet<ModuleFunction>;
}

const MAX_PATHS = 256;

const UNDEFINED: Value = { ...simple('"undefined"'), constant: "undefined" };

const COMPOUND_OPERATORS = new Map([
  [ts.SyntaxKind.PlusEqualsToken, PLUS],
  [ts.SyntaxKind.MinusEqualsToken, MINUS],
  [ts.SyntaxKind.AsteriskEqualsToken, TIMES],
]);

const getConjuncts = (outer: ts.Expression): ts.Expression[] => {
  const node = skipWrappers(outer);
  return ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
    ? [...getConjuncts(node.left), ...getConjuncts(node.right)]
    : [node];
};

export const getRequirements = (contract: Contract, lowering: Lowering) =>
  getConjuncts(contract.formula.body).flatMap((node) =>
    ts.isCallExpression(node) && lowering.getOperator(node) === "requires"
      ? [node.arguments[0]]
      : [],
  );

const getLoops = (body: ts.Node) => {
  const loops: ts.IterationStatement[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isIterationStatement(node, false)) loops.push(node);
    if (!ts.isFunctionLike(node)) ts.forEachChild(node, visit);
  };
  visit(body);
  return loops;
};

const complete = (path: Path, completion: Completion | undefined): Path => ({
  ...path,
  completion,
});

export const proveContract = (
  contractModule: ContractModule,
  lowering: Lowering,
  contract: Contract,
  stepName: string,
): ContractProof => {
  const checker = contractModule.checker;
  const subject = contract.subject;
  const formula = contract.formula;
  const names: Names = contractModule.createLocalNames();
  const claims: Claim[] = [];
  const dependencies = new Set<ModuleFunction>();
  const start: Values = new Map(
    contractModule.variables.map((variable) => [variable.symbol, simple(variable.name)]),
  );
  const loops = subject.node.body === undefined ? [] : getLoops(subject.node.body);
  if (loops.length !== contract.loops.length) {
    throw new TlaTypeScriptError(
      `${subject.name} has ${loops.length} loops, and prove() gives it ${contract.loops.length} loop invariants`,
      loops[contract.loops.length] ?? subject.node,
    );
  }
  const loopInvariants = new Map(loops.map((loop, index) => [loop, contract.loops[index]]));

  const addClaim = (
    path: Path,
    message: string,
    node: ts.Node,
    goal: Value,
    isEnabledness = false,
  ) => {
    if (goal.constant === true) return;
    claims.push({
      owner: subject.name,
      message,
      node,
      assumptions: path.assumptions,
      goal,
      isEnabledness,
    });
  };

  const assume = (path: Path, fact: Value): Path =>
    fact.constant === true ? path : { ...path, assumptions: [...path.assumptions, fact.text] };

  const isReachable = (condition: Value) => condition.constant !== false;

  const declareName = (path: Path, base: string, domain: string | undefined) => {
    const value = simple(names.getFresh(base));
    return {
      value,
      path: {
        ...path,
        assumptions: [
          ...path.assumptions,
          `NEW ${value.text}${domain === undefined ? "" : ` \\in ${domain}`}`,
        ],
      },
    };
  };

  const nameValue = (path: Path, base: string, value: Value, domain: string | undefined) => {
    if (value.isSimple) return { path, value };
    const declared = declareName(path, base, domain);
    return { value: declared.value, path: assume(declared.path, getEqual(declared.value, value)) };
  };

  const getScope = (path: Path): Scope => ({
    kind: "code",
    state: path.state,
    locals: path.locals,
    names,
    onIndex: (claim, node) =>
      addClaim(path, `${node.parent.getText()} can read outside the array`, node, claim),
  });

  const getContractScope = (
    before: Values,
    after: Values,
    outcome: Outcome,
    callback: CallbackCall | undefined,
  ): Scope => ({
    kind: "formula",
    state: before,
    next: after,
    locals: new Map(),
    outcome,
    callback,
    names,
  });

  const hasCallback = (moduleFunction: ModuleFunction) =>
    moduleFunction.node.parameters.some(
      (parameter) => checker.getTypeAtLocation(parameter).getCallSignatures().length > 0,
    );

  const getDomainOf = (node: ts.Node) =>
    getValueDomain(checker, checker.getTypeAtLocation(node), node);

  const checkSharing = (outer: ts.Expression): void => {
    const node = skipWrappers(outer);
    if (!contractModule.isMutatingObjects || !isObjectType(checker.getTypeAtLocation(node))) return;
    if (ts.isObjectLiteralExpression(node) || ts.isArrayLiteralExpression(node)) {
      const parts = ts.isArrayLiteralExpression(node)
        ? [...node.elements]
        : node.properties.flatMap((property) =>
            ts.isPropertyAssignment(property) ? [property.initializer] : [],
          );
      for (const part of parts) {
        if (!ts.isSpreadElement(part)) checkSharing(part);
      }
      return;
    }
    throw new TlaTypeScriptError(
      `${node.getText()} shares an object, which this module also changes in place, so tla-ts can't tell which names see a change: copy the object, or build a new one for each change`,
      node,
    );
  };

  const hasEffect = (node: ts.Node): boolean =>
    isAssignment(node) ||
    isUpdate(node) ||
    ts.isCallExpression(node) ||
    ts.isAwaitExpression(node) ||
    ts.isFunctionLike(node) ||
    (ts.forEachChild(node, hasEffect) ?? false);

  const continueEach = (
    evaluations: readonly Evaluation[],
    run: (evaluation: Evaluation) => Evaluation[],
  ) =>
    evaluations.flatMap((evaluation) =>
      evaluation.path.completion === undefined ? run(evaluation) : [evaluation],
    );

  const split = (path: Path, condition: Value) => ({
    whenTrue: isReachable(condition) ? [assume(path, condition)] : [],
    whenFalse: isReachable(getNot(condition)) ? [assume(path, getNot(condition))] : [],
  });

  const evaluateAll = (
    nodes: readonly ts.Expression[],
    path: Path,
  ): { path: Path; values: readonly Value[] }[] =>
    nodes.reduce<{ path: Path; values: readonly Value[] }[]>(
      (results, node) =>
        results.flatMap((result) =>
          result.path.completion === undefined
            ? evaluate(node, result.path).map((evaluation) => ({
                path: evaluation.path,
                values: [...result.values, evaluation.value],
              }))
            : [result],
        ),
      [{ path, values: [] }],
    );

  const getOperands = (node: ts.Expression): ts.Expression[] => {
    if (ts.isPropertyAccessExpression(node)) return [node.expression];
    if (ts.isElementAccessExpression(node)) return [node.expression, node.argumentExpression];
    if (ts.isPrefixUnaryExpression(node)) return [node.operand];
    if (ts.isBinaryExpression(node)) return [node.left, node.right];
    if (ts.isArrayLiteralExpression(node)) {
      return node.elements.map((element) =>
        ts.isSpreadElement(element) ? element.expression : element,
      );
    }
    if (ts.isObjectLiteralExpression(node)) {
      return node.properties.flatMap((property) => {
        if (ts.isSpreadAssignment(property)) return [property.expression];
        if (!ts.isPropertyAssignment(property)) return [];
        return ts.isComputedPropertyName(property.name)
          ? [property.name.expression, property.initializer]
          : [property.initializer];
      });
    }
    throw new TlaTypeScriptError(`tla-ts can't follow ${node.getText()}`, node);
  };

  const evaluate = (outer: ts.Expression, path: Path): Evaluation[] => {
    const node = skipWrappers(outer);
    if (!hasEffect(node)) return [{ path, value: lowering.lower(node, getScope(path)) }];
    if (ts.isCallExpression(node)) return evaluateCall(node, path);
    if (isAssignment(node)) return evaluateAssignment(node, path);
    if (isUpdate(node)) {
      const [old] = evaluate(node.operand, path);
      const step = node.operator === ts.SyntaxKind.PlusPlusToken ? PLUS : MINUS;
      return write(node.operand, getBinary(step, old.value, getNumber(1n)), old.path).map(
        (written) => ({
          path: written.path,
          value: ts.isPostfixUnaryExpression(node) ? old.value : written.value,
        }),
      );
    }
    if (ts.isConditionalExpression(node)) {
      return continueEach(evaluate(node.condition, path), (tested) => {
        const branches = split(tested.path, tested.value);
        return [
          ...branches.whenTrue.flatMap((branch) => evaluate(node.whenTrue, branch)),
          ...branches.whenFalse.flatMap((branch) => evaluate(node.whenFalse, branch)),
        ];
      });
    }
    if (
      ts.isBinaryExpression(node) &&
      (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
        node.operatorToken.kind === ts.SyntaxKind.BarBarToken) &&
      isBooleanType(checker.getTypeAtLocation(node.left))
    ) {
      const isAnd = node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken;
      return continueEach(evaluate(node.left, path), (tested) => {
        const branches = split(tested.path, tested.value);
        const [taken, skipped] = isAnd
          ? [branches.whenTrue, branches.whenFalse]
          : [branches.whenFalse, branches.whenTrue];
        return [
          ...taken.flatMap((branch) => evaluate(node.right, branch)),
          ...skipped.map((branch) => ({ path: branch, value: getConstant(!isAnd, node) })),
        ];
      });
    }
    const operands = getOperands(node);
    return evaluateAll(operands, path).map((result) => {
      if (result.path.completion !== undefined) return { path: result.path, value: UNDEFINED };
      return {
        path: result.path,
        value: lowering.lower(node, {
          ...getScope(result.path),
          evaluated: new Map(
            operands.map((operand, index) => [skipWrappers(operand), result.values[index]]),
          ),
        }),
      };
    });
  };

  const evaluateAssignment = (node: ts.BinaryExpression, path: Path): Evaluation[] => {
    const operatorToken = node.operatorToken.kind;
    if (!ts.isIdentifier(skipWrappers(node.left)) && hasEffect(node.right)) {
      throw new TlaTypeScriptError(
        "Give the assigned value a name first: JavaScript reads the place it goes to before it runs this call",
        node.right,
      );
    }
    if (operatorToken === ts.SyntaxKind.EqualsToken) {
      checkSharing(node.right);
      return continueEach(evaluate(node.right, path), (assigned) =>
        write(node.left, assigned.value, assigned.path),
      );
    }
    const operator = COMPOUND_OPERATORS.get(operatorToken);
    if (operator === undefined) {
      throw new TlaTypeScriptError(`tla-ts can't follow ${node.operatorToken.getText()}`, node);
    }
    return continueEach(evaluate(node.left, path), (old) =>
      continueEach(evaluate(node.right, old.path), (added) =>
        write(node.left, getBinary(operator, old.value, added.value), added.path),
      ),
    );
  };

  const write = (outer: ts.Expression, value: Value, path: Path): Evaluation[] => {
    const target = skipWrappers(outer);
    if (ts.isIdentifier(target)) {
      const symbol = getPresent(getValueSymbol(checker, target));
      const named = nameValue(path, target.text, value, getDomainOf(target));
      if (path.state.has(symbol)) {
        return [
          {
            path: { ...named.path, state: new Map([...path.state, [symbol, named.value]]) },
            value: named.value,
          },
        ];
      }
      if (!path.locals.has(symbol)) {
        throw new TlaTypeScriptError(`tla-ts can't write ${target.text} here`, target);
      }
      return [
        {
          path: { ...named.path, locals: new Map([...path.locals, [symbol, named.value]]) },
          value: named.value,
        },
      ];
    }
    if (!ts.isElementAccessExpression(target) && !ts.isPropertyAccessExpression(target)) {
      throw new TlaTypeScriptError(`tla-ts can't write ${target.getText()}`, target);
    }
    if (ts.isElementAccessExpression(target) && hasEffect(target.argumentExpression)) {
      throw new TlaTypeScriptError(
        "Give this index a name first: it changes the state it indexes",
        target,
      );
    }
    const targetType = checker.getTypeAtLocation(target.expression);
    if (ts.isPropertyAccessExpression(target) && checker.isArrayLikeType(targetType)) {
      throw new TlaTypeScriptError(`tla-ts can't write ${target.getText()}`, target);
    }
    const object = lowering.lower(target.expression, getScope(path));
    const key = ts.isPropertyAccessExpression(target)
      ? getConstant(target.name.text, target)
      : lowering.lowerIndex(object, target.argumentExpression, targetType, getScope(path));
    return write(
      target.expression,
      atom(`[${object.text} EXCEPT ![${key.text}] = ${value.text}]`),
      path,
    ).map((written) => ({ path: written.path, value }));
  };

  const declareState = (path: Path): Path =>
    contractModule.variables.reduce<Path>((current, variable) => {
      const declared = declareName(
        current,
        variable.name,
        getValueDomain(checker, variable.type, variable.node),
      );
      return {
        ...declared.path,
        state: new Map([...current.state, [variable.symbol, declared.value]]),
      };
    }, path);

  const evaluateCallback = (
    node: ts.CallExpression,
    parameter: ts.Expression,
    path: Path,
  ): Evaluation[] => {
    if (path.callback !== undefined) {
      throw new TlaTypeScriptError(
        "tla-ts proves a function that calls its callback once at most",
        node,
      );
    }
    for (const argument of node.arguments) checkSharing(argument);
    return evaluateAll(node.arguments, path).flatMap((called): Evaluation[] => {
      if (called.path.completion !== undefined) return [{ path: called.path, value: UNDEFINED }];
      const args = getTuple(called.values);
      const getInvariant = (invariant: SpecFormula, state: Values) =>
        lowering.applyFormula(invariant, [], {
          kind: "formula",
          state,
          locals: new Map(),
          names,
        });
      for (const invariant of contractModule.invariants) {
        addClaim(
          called.path,
          `${invariant.name} can be false when ${subject.name} calls ${parameter.getText()}, which may call this module again`,
          node,
          getInvariant(invariant, called.path.state),
        );
      }
      const havocked = contractModule.invariants.reduce<Path>((current, invariant) => {
        const fact = getInvariant(invariant, current.state);
        return assume(current, fact);
      }, declareState(called.path));
      const replied = declareName(havocked, "reply", getDomainOf(node));
      const thrown = declareName(havocked, "error", undefined);
      return [
        {
          path: {
            ...replied.path,
            callback: { args, outcome: getConstant("return", node), reply: replied.value },
          },
          value: replied.value,
        },
        {
          path: {
            ...thrown.path,
            callback: { args, outcome: getConstant("throw", node), reply: thrown.value },
            completion: { kind: "throw", value: thrown.value },
          },
          value: UNDEFINED,
        },
      ];
    });
  };

  const evaluateContractedCall = (
    node: ts.CallExpression,
    callee: Contract,
    args: readonly Value[],
    path: Path,
  ): Evaluation[] => {
    dependencies.add(callee.subject);
    const locals = lowering.bindParameters(callee.formula.node.parameters, args);
    for (const requirement of getRequirements(callee, lowering)) {
      addClaim(
        path,
        `This call of ${callee.subject.name} doesn't establish ${requirement.getText()}, which it requires`,
        node,
        lowering.lower(requirement, { kind: "formula", state: path.state, locals, names }),
      );
    }
    const settle = (kind: "return" | "throw"): Evaluation[] => {
      const changed = callee.subject.isWriting ? declareState(path) : path;
      const settled = declareName(
        changed,
        kind === "return" ? `${callee.subject.name}_result` : "error",
        kind === "return" ? getDomainOf(node) : undefined,
      );
      const outcome = { completion: getConstant(kind, node), result: settled.value };
      const scope = {
        ...getContractScope(path.state, changed.state, outcome, undefined),
        locals,
      };
      const promise = lowering.lower(callee.formula.body, scope);
      const undocumented =
        kind === "throw"
          ? lowering.lower(callee.formula.body, { ...scope, omitted: "throws" })
          : FALSE;
      if (!isReachable(promise) || undocumented.constant === true) return [];
      const promised = assume(assume(settled.path, promise), getNot(undocumented));
      return [
        kind === "return"
          ? { path: promised, value: settled.value }
          : {
              path: complete(promised, { kind: "throw", value: settled.value }),
              value: UNDEFINED,
            },
      ];
    };
    return [...settle("return"), ...settle("throw")];
  };

  const running = new Set<ts.Symbol>([subject.symbol]);

  const evaluateCall = (node: ts.CallExpression, path: Path): Evaluation[] => {
    if (isPush(node)) {
      const array = node.expression.expression;
      if (
        !checker.isArrayType(checker.getTypeAtLocation(array)) ||
        node.arguments.length !== 1 ||
        !ts.isExpressionStatement(node.parent)
      ) {
        throw new TlaTypeScriptError("Push one element, in a statement of its own", node);
      }
      checkSharing(node.arguments[0]);
      return continueEach(evaluate(node.arguments[0], path), (added) =>
        write(
          array,
          getApplication("Append", [lowering.lower(array, getScope(added.path)), added.value]),
          added.path,
        ),
      );
    }
    const symbol = getValueSymbol(checker, node.expression);
    if (
      symbol?.valueDeclaration !== undefined &&
      ts.isParameter(symbol.valueDeclaration) &&
      symbol.valueDeclaration.parent === subject.node
    ) {
      return evaluateCallback(node, node.expression, path);
    }
    const callee = symbol === undefined ? undefined : contractModule.functions.get(symbol);
    if (symbol === undefined || callee === undefined) {
      throw new TlaTypeScriptError(
        `tla-ts knows nothing about ${node.expression.getText()}: it proves calls of the module's own functions and of callbacks`,
        node,
      );
    }
    if (running.has(symbol)) {
      throw new TlaTypeScriptError(`tla-ts can't prove ${callee.name}, which calls itself`, node);
    }
    if (node.arguments.length !== callee.node.parameters.length) {
      throw new TlaTypeScriptError(`Pass every argument of ${callee.name}`, node);
    }
    for (const argument of node.arguments) checkSharing(argument);
    if (hasCallback(callee)) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove a call of ${callee.name}, which takes a callback, from inside its own module`,
        node,
      );
    }
    const calleeContract = contractModule.contracts.get(symbol);
    if (calleeContract === undefined && callee.isWriting && callee.isExported) {
      addClaim(
        path,
        `${subject.name} calls ${callee.name}, which changes the state and has no contract: add ${callee.name} to prove()'s actions`,
        node,
        FALSE,
      );
      return [];
    }
    return evaluateAll(node.arguments, path).flatMap((called): Evaluation[] => {
      if (called.path.completion !== undefined) return [{ path: called.path, value: UNDEFINED }];
      if (calleeContract !== undefined) {
        return evaluateContractedCall(node, calleeContract, called.values, called.path);
      }
      if (callee.node.body !== undefined && getLoops(callee.node.body).length > 0) {
        throw new TlaTypeScriptError(
          `${callee.name} has a loop: export it and give it a contract and a loop invariant`,
          node,
        );
      }
      running.add(symbol);
      const results = executeFunction(callee, called.values, called.path).map((ended) => {
        const completion = ended.completion;
        const isReturned = completion?.kind === "return";
        return {
          path: {
            ...ended,
            locals: called.path.locals,
            completion: isReturned ? undefined : completion,
          },
          value: isReturned ? completion.value : UNDEFINED,
        };
      });
      running.delete(symbol);
      return results;
    });
  };

  const executeFunction = (
    moduleFunction: ModuleFunction,
    args: readonly Value[],
    path: Path,
  ): Path[] => {
    const node = moduleFunction.node;
    if (
      node.asteriskToken !== undefined ||
      ts.getModifiers(node)?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword) ===
        true
    ) {
      throw new TlaTypeScriptError(
        "tla-ts proves functions that run to their end in one step",
        node,
      );
    }
    const entered = { ...path, locals: lowering.bindParameters(node.parameters, args) };
    const body = getPresent(node.body);
    if (!ts.isBlock(body)) {
      checkSharing(body);
      return evaluate(body, entered).map((evaluation) =>
        evaluation.path.completion === undefined
          ? complete(evaluation.path, { kind: "return", value: evaluation.value })
          : evaluation.path,
      );
    }
    return executeBlock(body.statements, entered).map((ended) =>
      ended.completion === undefined
        ? complete(ended, { kind: "return", value: UNDEFINED })
        : ended,
    );
  };

  const executeBlock = (statements: readonly ts.Statement[], path: Path): Path[] =>
    statements.reduce<Path[]>(
      (paths, statement) => {
        const continued = paths.flatMap((current) =>
          current.completion === undefined ? execute(statement, current) : [current],
        );
        if (continued.length > MAX_PATHS) {
          throw new TlaTypeScriptError(
            `${subject.name} has more than ${MAX_PATHS} paths: give a part of it its own contract`,
            statement,
          );
        }
        return continued;
      },
      [path],
    );

  const declareLocal = (declaration: ts.VariableDeclaration, path: Path): Path[] => {
    const name = declaration.name;
    const initializer = declaration.initializer;
    if (!ts.isIdentifier(name) || initializer === undefined) {
      throw new TlaTypeScriptError("Give each variable one name and a value", declaration);
    }
    checkSharing(initializer);
    return evaluate(initializer, path).map((evaluation) => {
      if (evaluation.path.completion !== undefined) return evaluation.path;
      const named = nameValue(evaluation.path, name.text, evaluation.value, getDomainOf(name));
      return {
        ...named.path,
        locals: new Map([
          ...evaluation.path.locals,
          [getPresent(getValueSymbol(checker, name)), named.value],
        ]),
      };
    });
  };

  const executeLoop = (node: ts.IterationStatement, path: Path): Path[] => {
    if (!ts.isWhileStatement(node) && !ts.isForStatement(node)) {
      throw new TlaTypeScriptError(
        "tla-ts proves while loops and for loops with an index, which a loop invariant can name",
        node,
      );
    }
    const loop = getPresent(loopInvariants.get(node));
    const call = skipWrappers(loop.body);
    if (!ts.isCallExpression(call) || lowering.getOperator(call) !== "loopInvariant") {
      throw new TlaTypeScriptError("Write this as loopInvariant(invariant, decreases)", loop.body);
    }
    const [invariant, measure] = call.arguments;
    const getLoopScope = (current: Path): Scope => {
      const visible = new Map(Array.from(current.locals, (entry) => [entry[0].name, entry[1]]));
      const args = loop.node.parameters.map((parameter) => {
        const value = visible.get(parameter.name.getText());
        if (value === undefined) {
          throw new TlaTypeScriptError(
            `${subject.name} has no variable ${parameter.name.getText()} at this loop`,
            parameter,
          );
        }
        return value;
      });
      return {
        kind: "formula",
        state: start,
        next: current.state,
        locals: lowering.bindParameters(loop.node.parameters, args),
        names,
      };
    };
    const claimInvariant = (current: Path, when: string) => {
      for (const conjunct of getConjuncts(invariant)) {
        addClaim(
          current,
          `The loop invariant ${conjunct.getText()} ${when}`,
          conjunct,
          lowering.lower(conjunct, getLoopScope(current)),
        );
      }
    };
    const initializer = ts.isForStatement(node) ? node.initializer : undefined;
    const entries =
      initializer === undefined
        ? [path]
        : ts.isVariableDeclarationList(initializer)
          ? initializer.declarations.reduce<Path[]>(
              (paths, declaration) =>
                paths.flatMap((current) => declareLocal(declaration, current)),
              [path],
            )
          : evaluate(initializer, path).map((evaluation) => evaluation.path);
    const condition = ts.isForStatement(node) ? node.condition : node.expression;
    const written = new Set<ts.Symbol>();
    let isChangingState = false;
    const visit = (child: ts.Node) => {
      const target = isAssignment(child)
        ? child.left
        : isUpdate(child)
          ? child.operand
          : isPush(child)
            ? child.expression.expression
            : undefined;
      if (target !== undefined) {
        ts.forEachChild(target, visit);
        let root = skipWrappers(target);
        while (ts.isPropertyAccessExpression(root) || ts.isElementAccessExpression(root)) {
          root = skipWrappers(root.expression);
        }
        written.add(getPresent(getValueSymbol(checker, root)));
      }
      if (ts.isCallExpression(child)) isChangingState = true;
      ts.forEachChild(child, visit);
    };
    visit(node);
    return entries.flatMap((entry) => {
      if (entry.completion !== undefined) return [entry];
      if (entry.callback === undefined && isChangingState) {
        const callsCallback = (child: ts.Node): boolean =>
          (ts.isCallExpression(child) &&
            subject.node.parameters.some(
              (parameter) =>
                getValueSymbol(checker, parameter.name) ===
                getValueSymbol(checker, child.expression),
            )) ||
          (ts.forEachChild(child, callsCallback) ?? false);
        if (callsCallback(node)) {
          throw new TlaTypeScriptError("tla-ts can't prove a callback that a loop calls", node);
        }
      }
      claimInvariant(entry, "can be false when the loop starts");
      const changed = isChangingState || [...written].some((symbol) => entry.state.has(symbol));
      let head = changed ? declareState(entry) : entry;
      for (const [symbol] of entry.locals) {
        if (!written.has(symbol)) continue;
        const declared = declareName(
          head,
          symbol.name,
          getValueDomain(checker, checker.getTypeOfSymbol(symbol), node),
        );
        head = {
          ...declared.path,
          locals: new Map([...head.locals, [symbol, declared.value]]),
        };
      }
      head = assume(head, lowering.lower(invariant, getLoopScope(head)));
      const bound = lowering.lower(measure, getLoopScope(head));
      const tested =
        condition === undefined
          ? [{ path: head, value: getConstant(true, node) }]
          : evaluate(condition, head);
      return tested.flatMap((evaluation): Path[] => {
        if (evaluation.path.completion !== undefined) return [evaluation.path];
        const branches = split(evaluation.path, evaluation.value);
        const ended = branches.whenTrue.flatMap((branch) => execute(node.statement, branch));
        const exits = ended.flatMap((current): Path[] => {
          const kind = current.completion?.kind;
          if (kind === "return" || kind === "throw") return [current];
          return kind === "break" ? [complete(current, undefined)] : [];
        });
        const repeats = ended
          .filter(
            (current) => current.completion === undefined || current.completion.kind === "continue",
          )
          .map((current) => complete(current, undefined))
          .flatMap((current) =>
            ts.isForStatement(node) && node.incrementor !== undefined
              ? evaluate(node.incrementor, current).map((stepped) => stepped.path)
              : [current],
          );
        for (const repeated of repeats) {
          if (repeated.completion !== undefined) {
            exits.push(repeated);
            continue;
          }
          claimInvariant(repeated, "can become false in an iteration");
          addClaim(
            repeated,
            `${measure.getText()} may not decrease towards 0 in an iteration, so the loop may not end`,
            measure,
            getAnd(
              getBinary(AT_LEAST, bound, getNumber(0n)),
              getBinary(LESS, lowering.lower(measure, getLoopScope(repeated)), bound),
            ),
          );
        }
        return [...branches.whenFalse, ...exits];
      });
    });
  };

  const lowerError = (outer: ts.Expression, path: Path): Value => {
    const node = skipWrappers(outer);
    if (!ts.isNewExpression(node)) {
      if (isPrimitiveType(checker.getTypeAtLocation(node))) {
        throw new TlaTypeScriptError("Throw an error: tla-ts names each error by its class", node);
      }
      return lowering.lower(node, getScope(path));
    }
    if (node.arguments?.some(hasEffect)) {
      throw new TlaTypeScriptError("Give this argument a name first: it has an effect", node);
    }
    return getConstant(getPresent(getValueSymbol(checker, node.expression)).name, node);
  };

  const executeTry = (node: ts.TryStatement, path: Path): Path[] => {
    const caught = executeBlock(node.tryBlock.statements, path).flatMap((ended): Path[] => {
      const clause = node.catchClause;
      if (clause === undefined || ended.completion?.kind !== "throw") return [ended];
      const variable = clause.variableDeclaration?.name;
      return executeBlock(clause.block.statements, {
        ...complete(ended, undefined),
        locals:
          variable === undefined
            ? ended.locals
            : new Map([
                ...ended.locals,
                [getPresent(getValueSymbol(checker, variable)), ended.completion.value],
              ]),
      });
    });
    const last = node.finallyBlock;
    return last === undefined
      ? caught
      : caught.flatMap((ended) =>
          executeBlock(last.statements, complete(ended, undefined)).map((finished) =>
            finished.completion === undefined ? complete(finished, ended.completion) : finished,
          ),
        );
  };

  const execute = (node: ts.Statement, path: Path): Path[] => {
    if (ts.isBlock(node)) return executeBlock(node.statements, path);
    if (ts.isEmptyStatement(node)) return [path];
    if (ts.isExpressionStatement(node)) {
      return evaluate(node.expression, path).map((evaluation) => evaluation.path);
    }
    if (ts.isVariableStatement(node)) {
      return node.declarationList.declarations.reduce<Path[]>(
        (paths, declaration) =>
          paths.flatMap((current) =>
            current.completion === undefined ? declareLocal(declaration, current) : [current],
          ),
        [path],
      );
    }
    if (ts.isIfStatement(node)) {
      if (!isBooleanType(checker.getTypeAtLocation(node.expression))) {
        throw new TlaTypeScriptError("tla-ts needs a boolean condition", node.expression);
      }
      return evaluate(node.expression, path).flatMap((tested): Path[] => {
        if (tested.path.completion !== undefined) return [tested.path];
        const branches = split(tested.path, tested.value);
        return [
          ...branches.whenTrue.flatMap((branch) => execute(node.thenStatement, branch)),
          ...branches.whenFalse.flatMap((branch) =>
            node.elseStatement === undefined ? [branch] : execute(node.elseStatement, branch),
          ),
        ];
      });
    }
    if (ts.isReturnStatement(node)) {
      if (node.expression === undefined) {
        return [complete(path, { kind: "return", value: UNDEFINED })];
      }
      checkSharing(node.expression);
      return evaluate(node.expression, path).map((evaluation) =>
        evaluation.path.completion === undefined
          ? complete(evaluation.path, { kind: "return", value: evaluation.value })
          : evaluation.path,
      );
    }
    if (ts.isThrowStatement(node)) {
      return [complete(path, { kind: "throw", value: lowerError(node.expression, path) })];
    }
    if (ts.isTryStatement(node)) return executeTry(node, path);
    if (ts.isIterationStatement(node, false)) return executeLoop(node, path);
    if (ts.isBreakStatement(node) && node.label === undefined) {
      return [complete(path, { kind: "break" })];
    }
    if (ts.isContinueStatement(node) && node.label === undefined) {
      return [complete(path, { kind: "continue" })];
    }
    throw new TlaTypeScriptError(`tla-ts can't follow this statement yet`, node);
  };

  const claimContract = (path: Path, args: readonly Value[]) => {
    const completion = path.completion;
    if (completion?.kind !== "return" && completion?.kind !== "throw") return;
    const outcome = {
      completion: getConstant(completion.kind, formula.body),
      result: completion.value,
    };
    const locals = lowering.bindParameters(formula.node.parameters, args);
    const after = new Map(path.state);
    for (const variable of contractModule.variables) {
      if (!variable.isGhost) continue;
      const kept = getPresent(start.get(variable.symbol));
      const update = lowering.getGhostUpdate(formula.body, variable, {
        ...getContractScope(start, after, outcome, path.callback),
        locals,
      });
      after.set(variable.symbol, update ?? kept);
    }
    const scope = { ...getContractScope(start, after, outcome, path.callback), locals };
    const ending = completion.kind === "throw" ? "throws" : "returns";
    const claimPart = (outer: ts.Expression, guard: Value): void => {
      const node = skipWrappers(outer);
      if (ts.isConditionalExpression(node)) {
        const condition = lowering.lower(node.condition, scope);
        claimPart(node.whenTrue, getAnd(guard, condition));
        claimPart(node.whenFalse, getAnd(guard, getNot(condition)));
        return;
      }
      const conjuncts = getConjuncts(node);
      if (conjuncts.length > 1) {
        for (const conjunct of conjuncts) claimPart(conjunct, guard);
        return;
      }
      if (ts.isCallExpression(node) && lowering.getOperator(node) === "requires") return;
      addClaim(
        path,
        `${subject.name} can break ${node.getText()} when it ${ending}`,
        node,
        getImplication(guard, lowering.lower(node, scope)),
      );
    };
    claimPart(formula.body, getConstant(true, formula.body));
    if (completion.kind === "throw") {
      addClaim(
        path,
        `${subject.name} can throw where its contract has no throws(…)`,
        formula.body,
        getNot(lowering.lower(formula.body, { ...scope, omitted: "throws" })),
      );
    }
    if (path.callback !== undefined) {
      addClaim(
        path,
        `${subject.name} can call its callback where its contract has no calls(…)`,
        formula.body,
        getNot(lowering.lower(formula.body, { ...scope, omitted: "calls" })),
      );
    }
    const isFair = contractModule.fairness.some((fairness) => fairness.contract === contract);
    if (isFair) {
      const isSame = contractModule.variables.reduce<Value>(
        (joined, variable) =>
          getAnd(
            joined,
            getEqual(
              getPresent(after.get(variable.symbol)),
              getPresent(start.get(variable.symbol)),
            ),
          ),
        getConstant(true, formula.body),
      );
      addClaim(
        path,
        `${subject.name} can leave the state as it was where its contract lets it change, so fairness wouldn't make it progress`,
        formula.body,
        getImplication(isSame, getNot(atom(`ENABLED <<${stepName}>>_vars`))),
        true,
      );
    }
  };

  let path: Path = {
    assumptions: contractModule.variables.length === 0 ? [] : ["TypeOK"],
    state: start,
    locals: new Map(),
    callback: undefined,
    completion: undefined,
  };
  const args = subject.node.parameters.map((parameter) => {
    const type = checker.getTypeAtLocation(parameter);
    if (type.getCallSignatures().length > 0) return simple("callback");
    if (contractModule.isMutatingObjects && isObjectType(type)) {
      throw new TlaTypeScriptError(
        "This module changes objects in place, and a caller may pass one of them here: pass a number, a string or a boolean",
        parameter,
      );
    }
    const declared = declareName(
      path,
      parameter.name.getText(),
      getValueDomain(checker, type, parameter),
    );
    path = declared.path;
    return declared.value;
  });
  if (formula.node.parameters.length !== subject.node.parameters.length) {
    throw new TlaTypeScriptError(
      `Give ${formula.name} the parameters of ${subject.name}`,
      formula.node,
    );
  }
  const locals = lowering.bindParameters(formula.node.parameters, args);
  for (const node of getRequirements(contract, lowering)) {
    path = assume(path, lowering.lower(node, { kind: "formula", state: start, locals, names }));
  }
  if (hasCallback(subject)) {
    for (const invariant of contractModule.invariants) path = assume(path, simple(invariant.name));
  }
  for (const ended of executeFunction(subject, args, path)) claimContract(ended, args);
  return { claims, dependencies };
};
