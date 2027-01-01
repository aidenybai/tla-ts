import ts from "@typescript/typescript6";
import { isSetType } from "./proof-domains";
import { getReturnedExpressions, MUTATORS, skipOuter } from "./proof-translate";
import type { FunctionNode } from "./proof-tree";

const Kind = ts.SyntaxKind;

const ELEMENT = "[]";

const PICKING_METHODS: ReadonlySet<string> = new Set(["filter", "slice", "toReversed", "toSorted"]);

const LOGICAL_OPERATORS: ReadonlySet<ts.SyntaxKind> = new Set([
  Kind.QuestionQuestionToken,
  Kind.BarBarToken,
  Kind.AmpersandAmpersandToken,
]);

interface SharingOptions {
  checker: ts.TypeChecker;
  files: readonly ts.SourceFile[];
  stateSymbols: ReadonlySet<ts.Symbol>;
  getSymbol: (node: ts.Node) => ts.Symbol | undefined;
}

interface Unit {
  owner: ts.Symbol | undefined;
  nodes: readonly ts.Node[];
}

interface Write {
  kind: "assignment" | "mutation";
  target: ts.Expression;
  values: readonly ts.Expression[];
}

type Access = ts.PropertyAccessExpression | ts.ElementAccessExpression;

type Held = readonly string[] | undefined;

const isAccess = (node: ts.Node): node is Access =>
  ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node);

const isFunctionNode = (node: ts.Node): node is FunctionNode =>
  ts.isFunctionDeclaration(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node);

const isUnderPath = (path: string, place: string) =>
  path.startsWith(place) && /^[.[]/.test(path.slice(place.length));

const isOverlapping = (left: string, right: string) =>
  left === right || isUnderPath(left, right) || isUnderPath(right, left);

const joinBranches = (branches: readonly Held[]): Held => {
  const known = branches.filter((branch) => branch !== undefined);
  return known.length < branches.length ? undefined : [...new Set(known.flat())];
};

const joinParts = (parts: readonly Held[]): Held => {
  const joined: string[] = [];
  for (const part of parts) {
    if (part === undefined) return undefined;
    for (const path of part) {
      if (joined.some((other) => isOverlapping(path, other))) return undefined;
    }
    joined.push(...part);
  }
  return joined;
};

const getRoot = (node: ts.Expression): ts.Identifier | undefined => {
  let current = node;
  for (;;) {
    const inner = skipOuter(current);
    if (ts.isIdentifier(inner)) return inner;
    if (!isAccess(inner)) return undefined;
    current = inner.expression;
  }
};

const getWrite = (node: ts.Node): Write | undefined => {
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind >= Kind.FirstAssignment &&
    node.operatorToken.kind <= Kind.LastAssignment
  ) {
    return { kind: "assignment", target: node.left, values: [node.right] };
  }
  if (
    (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
    (node.operator === Kind.PlusPlusToken || node.operator === Kind.MinusMinusToken)
  ) {
    return { kind: "assignment", target: node.operand, values: [] };
  }
  if (ts.isForOfStatement(node) && !ts.isVariableDeclarationList(node.initializer)) {
    return { kind: "assignment", target: node.initializer, values: [node.expression] };
  }
  return ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    MUTATORS.has(node.expression.name.text)
    ? { kind: "mutation", target: node.expression.expression, values: node.arguments }
    : undefined;
};

const isRepeated = (node: ts.Node, declaration: ts.Node): boolean => {
  let current = node;
  for (;;) {
    const parent = current.parent;
    if (
      !(
        parent !== declaration.parent &&
        !(current.pos <= declaration.pos && current.end >= declaration.end)
      )
    )
      return false;
    if (ts.isIterationStatement(current, false) || ts.isFunctionLike(current)) return true;
    current = parent;
  }
};

const isDeclaredBy = (symbol: ts.Symbol, node: ts.Identifier) => {
  const declaration = symbol.valueDeclaration;
  return declaration !== undefined && "name" in declaration && declaration.name === node;
};

/** Finds a value that may put an object into two parts of the state, or a part of the state and a constant, where a write in place through one changes both. */
export const findSharedValue = (options: SharingOptions): ts.Expression | undefined => {
  const checker = options.checker;
  const getSymbol = options.getSymbol;
  const paths = new Map([...options.stateSymbols].map((symbol, index) => [symbol, String(index)]));
  const mutatedTypes = new Map<ts.Symbol, ts.Type[]>();
  const writes: Write[] = [];
  const localWrites = new Map<ts.Symbol, Write[]>();
  const references = new Map<ts.Symbol, ts.Identifier[]>();
  const units: Unit[] = [];
  let mutated: readonly ts.Type[] = [];
  let holding = new Map<ts.Type, boolean>();
  const resolving = new Set<ts.Symbol>();

  const mayHoldMutated = (type: ts.Type): boolean => {
    const known = holding.get(type);
    if (known !== undefined) return known;
    const seen = new Set<ts.Type>();
    const visit = (inner: ts.Type): boolean => {
      if (seen.has(inner)) return false;
      seen.add(inner);
      if (inner.isUnionOrIntersection()) return inner.types.some(visit);
      if (
        (inner.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.TypeParameter)) !==
        0
      )
        return true;
      if ((inner.flags & ts.TypeFlags.Object) === 0 || inner.getCallSignatures().length > 0) {
        return false;
      }
      if (
        mutated.some(
          (other) =>
            checker.isTypeAssignableTo(inner, other) || checker.isTypeAssignableTo(other, inner),
        )
      ) {
        return true;
      }
      if (isSetType(checker, inner)) return false;
      const element = inner.getNumberIndexType();
      if (element !== undefined) return visit(element);
      const value = inner.getStringIndexType();
      return (
        (value !== undefined && visit(value)) ||
        inner.getProperties().some((property) => visit(checker.getTypeOfSymbol(property)))
      );
    };
    const isHolding = visit(type);
    holding.set(type, isHolding);
    return isHolding;
  };

  const getPath = (node: ts.Expression): string | undefined => {
    const inner = skipOuter(node);
    if (ts.isIdentifier(inner)) {
      const symbol = getSymbol(inner);
      return symbol === undefined ? undefined : paths.get(symbol);
    }
    if (!isAccess(inner)) return undefined;
    const base = getPath(inner.expression);
    if (base === undefined) return undefined;
    return ts.isPropertyAccessExpression(inner) &&
      checker.getTypeAtLocation(inner.expression).getProperty(inner.name.text) !== undefined
      ? `${base}.${inner.name.text}`
      : `${base}${ELEMENT}`;
  };

  const isFlow = (reference: ts.Identifier) => {
    let use: ts.Node = reference;
    while (
      (isAccess(use.parent) && use.parent.expression === use) ||
      (ts.isExpression(use.parent) && skipOuter(use.parent) !== use.parent)
    ) {
      use = use.parent;
    }
    const isCallee = ts.isCallExpression(use.parent) && use.parent.expression === use;
    const write = getWrite(use.parent);
    if (write?.target === use || (isCallee && write !== undefined)) {
      return isCallee && mayHoldMutated(checker.getTypeAtLocation(use.parent));
    }
    return mayHoldMutated(checker.getTypeAtLocation(isCallee ? use.parent : use));
  };

  const isGivenOnce = (symbol: ts.Symbol, declaration: ts.Node) => {
    const uses = references.get(symbol) ?? [];
    const flows = uses.filter(isFlow);
    return (
      flows.length === 0 ||
      (flows.length === 1 && uses.at(-1) === flows[0] && !isRepeated(flows[0], declaration))
    );
  };

  const getFunctionSymbol = (node: ts.Node) => {
    const name = ts.isFunctionDeclaration(node)
      ? node.name
      : isFunctionNode(node) && ts.isVariableDeclaration(node.parent)
        ? node.parent.name
        : undefined;
    return name !== undefined && ts.isIdentifier(name) ? getSymbol(name) : undefined;
  };

  const getParameterArguments = (parameter: ts.ParameterDeclaration) => {
    const symbol = getFunctionSymbol(parameter.parent);
    if (symbol === undefined || parameter.dotDotDotToken !== undefined) return undefined;
    const index = parameter.parent.parameters.indexOf(parameter);
    const values = parameter.initializer === undefined ? [] : [parameter.initializer];
    for (const reference of references.get(symbol) ?? []) {
      const call = reference.parent;
      if (ts.isExportSpecifier(call) || ts.isExportAssignment(call)) continue;
      if (
        !ts.isCallExpression(call) ||
        call.expression !== reference ||
        call.arguments.some(ts.isSpreadElement)
      ) {
        return undefined;
      }
      if (index < call.arguments.length) values.push(call.arguments[index]);
    }
    return values;
  };

  const getLocalValues = (declaration: ts.Declaration | undefined) => {
    if (declaration === undefined) return undefined;
    if (ts.isParameter(declaration)) return getParameterArguments(declaration);
    return ts.isVariableDeclaration(declaration) &&
      ts.isIdentifier(declaration.name) &&
      ts.isVariableStatement(declaration.parent.parent) &&
      !ts.isSourceFile(declaration.parent.parent.parent)
      ? declaration.initializer === undefined
        ? []
        : [declaration.initializer]
      : undefined;
  };

  const isNew = (nodes: readonly ts.Expression[]) =>
    nodes.every((node) => getHeld(node)?.length === 0);

  const getIdentifierHeld = (node: ts.Identifier): Held => {
    const symbol = getSymbol(node);
    if (symbol === undefined) return undefined;
    const path = paths.get(symbol);
    if (path !== undefined) return [path];
    const declaration = symbol.valueDeclaration;
    const values = getLocalValues(declaration);
    if (
      declaration === undefined ||
      values === undefined ||
      resolving.has(symbol) ||
      !isGivenOnce(symbol, declaration)
    ) {
      return undefined;
    }
    resolving.add(symbol);
    const isOwned = isNew([
      ...values,
      ...(localWrites.get(symbol) ?? []).flatMap((write) => write.values),
    ]);
    resolving.delete(symbol);
    return isOwned ? [] : undefined;
  };

  const getElementsHeld = (node: ts.Expression): Held => {
    const type = checker.getTypeAtLocation(node);
    const element = type.getNumberIndexType();
    if (isSetType(checker, type) || (element !== undefined && !mayHoldMutated(element))) return [];
    const path = getPath(node);
    return path === undefined ? getHeld(node) : [`${path}${ELEMENT}`];
  };

  const getSpreadHeld = (node: ts.Expression, replaced: ReadonlySet<string>): Held => {
    const type = checker.getTypeAtLocation(node);
    const path = getPath(node);
    const value = type.getStringIndexType();
    const kept = type
      .getProperties()
      .filter(
        (property) =>
          !replaced.has(property.name) && mayHoldMutated(checker.getTypeOfSymbol(property)),
      )
      .map((property) => `${path}.${property.name}`);
    if (value !== undefined && mayHoldMutated(value)) kept.push(`${path}${ELEMENT}`);
    return kept.length === 0 || path !== undefined ? kept : getHeld(node);
  };

  const getObjectHeld = (node: ts.ObjectLiteralExpression): Held =>
    joinParts(
      node.properties.map((property, index) => {
        if (ts.isPropertyAssignment(property)) return getHeld(property.initializer);
        if (ts.isShorthandPropertyAssignment(property)) {
          return mayHoldMutated(checker.getTypeAtLocation(property.name))
            ? getIdentifierHeld(property.name)
            : [];
        }
        if (!ts.isSpreadAssignment(property)) return undefined;
        const replaced = node.properties
          .slice(index + 1)
          .flatMap((later) =>
            later.name !== undefined && ts.isIdentifier(later.name) ? [later.name.text] : [],
          );
        return getSpreadHeld(property.expression, new Set(replaced));
      }),
    );

  const getMapHeld = (receiver: ts.Expression, callback: ts.Expression | undefined): Held => {
    const elements = getElementsHeld(receiver);
    if (callback === undefined || !isFunctionNode(callback) || elements === undefined) {
      return undefined;
    }
    const name = callback.parameters[0]?.name;
    const symbol = name !== undefined && ts.isIdentifier(name) ? getSymbol(name) : undefined;
    const element = elements.length === 1 ? elements[0] : ELEMENT;
    if (symbol !== undefined) paths.set(symbol, element);
    const held = joinBranches(
      getReturnedExpressions(callback).map((node) => (node === undefined ? [] : getHeld(node))),
    );
    if (symbol !== undefined) paths.delete(symbol);
    if (held === undefined) return undefined;
    return held.some((path) => path !== element && !isUnderPath(path, element))
      ? undefined
      : elements.length === 0
        ? []
        : held;
  };

  const getCallHeld = (node: ts.CallExpression): Held => {
    const callee = node.expression;
    if (ts.isPropertyAccessExpression(callee)) {
      const receiver = callee.expression;
      const method = callee.name.text;
      if (method === "pop" || method === "shift") {
        return getPath(receiver) === undefined ? getHeld(receiver) : [];
      }
      if (method === "map") return getMapHeld(receiver, node.arguments[0]);
      if (method === "at" || method === "find" || PICKING_METHODS.has(method)) {
        return getElementsHeld(receiver);
      }
      return method === "concat"
        ? joinParts([receiver, ...node.arguments].map(getElementsHeld))
        : undefined;
    }
    const symbol = ts.isIdentifier(callee) ? getSymbol(callee) : undefined;
    const declaration = symbol?.valueDeclaration;
    const callable =
      declaration !== undefined && ts.isVariableDeclaration(declaration)
        ? declaration.initializer
        : declaration;
    if (
      symbol === undefined ||
      callable === undefined ||
      !isFunctionNode(callable) ||
      resolving.has(symbol)
    ) {
      return undefined;
    }
    resolving.add(symbol);
    const isOwned = isNew(getReturnedExpressions(callable).filter((value) => value !== undefined));
    resolving.delete(symbol);
    return isOwned ? [] : undefined;
  };

  const getHeld = (node: ts.Expression): Held => {
    if (ts.isSpreadElement(node)) return getElementsHeld(node.expression);
    const inner = skipOuter(node);
    if (!mayHoldMutated(checker.getTypeAtLocation(inner))) return [];
    if (ts.isIdentifier(inner)) return getIdentifierHeld(inner);
    if (ts.isArrayLiteralExpression(inner)) return joinParts(inner.elements.map(getHeld));
    if (ts.isObjectLiteralExpression(inner)) return getObjectHeld(inner);
    if (ts.isNewExpression(inner)) return joinParts((inner.arguments ?? []).map(getElementsHeld));
    if (ts.isCallExpression(inner)) return getCallHeld(inner);
    if (ts.isConditionalExpression(inner)) {
      return joinBranches([getHeld(inner.whenTrue), getHeld(inner.whenFalse)]);
    }
    if (ts.isBinaryExpression(inner) && LOGICAL_OPERATORS.has(inner.operatorToken.kind)) {
      return joinBranches([getHeld(inner.left), getHeld(inner.right)]);
    }
    const path = getPath(inner);
    return path === undefined ? undefined : [path];
  };

  const addWrite = (write: Write) => {
    const root = getRoot(write.target);
    const symbol = root === undefined ? undefined : getSymbol(root);
    if (symbol === undefined) {
      if (!isAccess(skipOuter(write.target))) writes.push(write);
      return;
    }
    if (!options.stateSymbols.has(symbol)) {
      localWrites.set(symbol, [...(localWrites.get(symbol) ?? []), write]);
      return;
    }
    writes.push(write);
    const target = skipOuter(write.target);
    const container =
      write.kind === "mutation" ? target : isAccess(target) ? target.expression : undefined;
    if (container === undefined) return;
    mutatedTypes.set(symbol, [
      ...(mutatedTypes.get(symbol) ?? []),
      checker.getTypeAtLocation(container),
    ]);
  };

  const addUnits = (node: ts.Node, owner: ts.Symbol | undefined) => {
    if (isFunctionNode(node)) {
      const symbol = getFunctionSymbol(node) ?? owner;
      units.push({ owner: symbol, nodes: node.parameters });
      if (node.body !== undefined && !ts.isBlock(node.body)) {
        units.push({ owner: symbol, nodes: [node.body] });
      } else if (node.body !== undefined) {
        ts.forEachChild(node.body, (child) => addUnits(child, symbol));
      }
      return;
    }
    if (ts.isVariableDeclaration(node)) {
      if (node.initializer !== undefined && isFunctionNode(node.initializer)) {
        addUnits(node.initializer, owner);
      } else {
        units.push({ owner: undefined, nodes: [node] });
      }
      return;
    }
    if (ts.isForOfStatement(node)) {
      units.push({ owner: undefined, nodes: [node.initializer, node.expression] });
      addUnits(node.statement, owner);
      return;
    }
    if (ts.isReturnStatement(node)) {
      units.push({ owner, nodes: [node] });
      return;
    }
    if (ts.isExpression(node)) {
      units.push({ owner: undefined, nodes: [node] });
      return;
    }
    ts.forEachChild(node, (child) => addUnits(child, owner));
  };

  const getUnitSymbols = (unit: Unit) => {
    const symbols = new Set<ts.Symbol>();
    if (unit.owner !== undefined) symbols.add(unit.owner);
    const visit = (node: ts.Node) => {
      const write = getWrite(node);
      const root = write === undefined ? undefined : getRoot(write.target);
      const written = root === undefined ? undefined : getSymbol(root);
      if (written !== undefined) symbols.add(written);
      if (ts.isIdentifier(node)) {
        const symbol = getSymbol(node);
        if (symbol !== undefined && (isDeclaredBy(symbol, node) || isLinking(symbol, node))) {
          symbols.add(symbol);
        }
      }
      ts.forEachChild(node, visit);
    };
    for (const node of unit.nodes) visit(node);
    return symbols;
  };

  const isLinking = (symbol: ts.Symbol, node: ts.Identifier) =>
    references.get(symbol)?.includes(node) === true &&
    (checker.getTypeOfSymbol(symbol).getCallSignatures().length > 0 || isFlow(node));

  const getLinked = (root: ts.Symbol) => {
    const linked = new Set([root]);
    const rest = new Set(units.map(getUnitSymbols));
    for (const symbol of linked) {
      for (const symbols of rest) {
        if (!symbols.has(symbol)) continue;
        for (const other of symbols) linked.add(other);
        rest.delete(symbols);
      }
    }
    return linked;
  };

  const visit = (node: ts.Node) => {
    const write = getWrite(node);
    if (write !== undefined) addWrite(write);
    if (ts.isVariableDeclaration(node) && node.initializer !== undefined) {
      const symbol = getSymbol(node.name);
      if (symbol !== undefined && ts.isIdentifier(node.name) && options.stateSymbols.has(symbol)) {
        writes.push({ kind: "assignment", target: node.name, values: [node.initializer] });
      }
    }
    if (ts.isIdentifier(node)) {
      const symbol = getSymbol(node);
      if (symbol !== undefined && symbol.valueDeclaration !== undefined) {
        if (!isDeclaredBy(symbol, node)) {
          references.set(symbol, [...(references.get(symbol) ?? []), node]);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  for (const file of options.files) {
    visit(file);
    addUnits(file, undefined);
  }

  const isSafe = (write: Write, value: ts.Expression) => {
    const held = getHeld(value);
    if (held === undefined || held.length === 0) return held !== undefined;
    const place = getPath(write.target);
    return (
      write.kind === "assignment" &&
      place !== undefined &&
      !place.includes(ELEMENT) &&
      held.every((path) => isUnderPath(path, place))
    );
  };

  for (const [root, types] of mutatedTypes) {
    mutated = types;
    holding = new Map();
    const linked = getLinked(root);
    for (const write of writes) {
      const target = getRoot(write.target);
      const symbol = target === undefined ? undefined : getSymbol(target);
      if (symbol !== undefined && !linked.has(symbol)) continue;
      const shared = write.values.find((value) => !isSafe(write, value));
      if (shared !== undefined) return shared;
    }
  }
  return undefined;
};
