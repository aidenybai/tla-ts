import ts from "@typescript/typescript6";
import { skipCasts } from "../context";
import { isPropertyName } from "./read-state";
import type { Primitive } from "./values";

const LIST_READS = new Set(["at", "includes", "indexOf", "join", "slice", "toString"]);

const SUBSCRIBING = new Set(["subscribe", "unsubscribe"]);

const RUNNING = new Set(["runStores", "traceSync"]);

const CHANNEL_MAKERS = new Set(["channel", "tracingChannel"]);

/** A variable that only gains values, by its declaration, with what it holds at first. */
export interface WrittenOnly {
  name: string;
  /** The first value, or nothing for an empty list. */
  first: { value: Primitive } | undefined;
}

const getConstant = (node: ts.Identifier) => {
  const found: ts.VariableDeclaration[] = [];
  const visit = (inner: ts.Node) => {
    if (
      ts.isVariableDeclaration(inner) &&
      ts.isIdentifier(inner.name) &&
      inner.name.text === node.text
    ) {
      found.push(inner);
    }
    ts.forEachChild(inner, visit);
  };
  visit(node.getSourceFile());
  return found.length === 1 && (ts.getCombinedNodeFlags(found[0]) & ts.NodeFlags.Const) !== 0
    ? found[0].initializer && skipCasts(found[0].initializer)
    : undefined;
};

const isDiagnostics = (text: string) => /^(node:)?diagnostics_channel$/.test(text);

const isImported = (node: ts.Identifier) =>
  node.getSourceFile().statements.some((statement) => {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      !isDiagnostics(statement.moduleSpecifier.text)
    ) {
      return false;
    }
    const clause = statement.importClause;
    const named = clause?.namedBindings;
    return (
      clause?.name?.text === node.text ||
      (named !== undefined &&
        (ts.isNamespaceImport(named)
          ? named.name.text === node.text
          : named.elements.some((element) => element.name.text === node.text)))
    );
  });

const isDiagnosticsModule = (node: ts.Expression): boolean => {
  const visited = new Set<ts.Node>();
  let current = node;
  while (ts.isIdentifier(current)) {
    const value = getConstant(current);
    if (value === undefined) return isImported(current);
    if (visited.has(value)) return false;
    visited.add(value);
    current = value;
  }
  return (
    ts.isCallExpression(current) &&
    ts.isPropertyAccessExpression(current.expression) &&
    current.expression.name.text === "getBuiltinModule" &&
    current.expression.expression.getText() === "process" &&
    current.arguments.length === 1 &&
    ts.isStringLiteralLike(current.arguments[0]) &&
    isDiagnostics(current.arguments[0].text)
  );
};

const isChannel = (node: ts.Expression): boolean => {
  const value = ts.isIdentifier(node) ? getConstant(node) : node;
  if (value === undefined || !ts.isCallExpression(value)) return false;
  const maker = value.expression;
  return ts.isPropertyAccessExpression(maker)
    ? CHANNEL_MAKERS.has(maker.name.text) && isDiagnosticsModule(skipCasts(maker.expression))
    : ts.isIdentifier(maker) && CHANNEL_MAKERS.has(maker.text) && isImported(maker);
};

const isGivenTo = (node: ts.Node, methods: ReadonlySet<string>) => {
  const call = node.parent;
  return (
    ts.isCallExpression(call) &&
    call.arguments.some((argument) => argument === node) &&
    ts.isPropertyAccessExpression(call.expression) &&
    methods.has(call.expression.name.text) &&
    isChannel(skipCasts(call.expression.expression))
  );
};

const isSubscribed = (node: ts.Node) => isGivenTo(node, SUBSCRIBING);

const findRunning = (node: ts.Node): ts.SignatureDeclaration | undefined => {
  let running = ts.findAncestor(node.parent, ts.isFunctionLike);
  while (running !== undefined && isGivenTo(running, RUNNING)) {
    running = ts.findAncestor(running.parent, ts.isFunctionLike);
  }
  return running;
};

const listUses = (scope: ts.Node, name: string) => {
  const uses: ts.Identifier[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) && node.text === name && !isPropertyName(node)) uses.push(node);
    ts.forEachChild(node, visit);
  };
  visit(scope);
  return uses;
};

const isOnlySubscribed = (declaration: ts.VariableDeclaration, scope: ts.Node) =>
  ts.isIdentifier(declaration.name) &&
  listUses(scope, declaration.name.text).every((use) => {
    const member = use.parent;
    return (
      use === declaration.name ||
      isSubscribed(use) ||
      (ts.isPropertyAccessExpression(member) &&
        (isSubscribed(member) ||
          (ts.isBinaryExpression(member.parent) &&
            member.parent.left === member &&
            member.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
            ts.isFunctionLike(member.parent.right) &&
            ts.isExpressionStatement(member.parent.parent))))
    );
  });

const isSubscriber = (node: ts.Node, scope: ts.Node): boolean => {
  let current = node;
  for (;;) {
    const parent = current.parent;
    if (isSubscribed(current)) return true;
    if (ts.isVariableDeclaration(parent)) return isOnlySubscribed(parent, scope);
    if (ts.isPropertyAssignment(parent)) {
      current = parent.parent;
      continue;
    }
    if (ts.isObjectLiteralExpression(parent)) {
      current = parent;
      continue;
    }
    if (!ts.isBinaryExpression(parent) || !ts.isPropertyAccessExpression(parent.left)) return false;
    const owner = parent.left.expression;
    const declared = ts.isIdentifier(owner) ? listUses(scope, owner.text)[0].parent : undefined;
    return (
      declared !== undefined &&
      ts.isVariableDeclaration(declared) &&
      isOnlySubscribed(declared, scope)
    );
  }
};

const getFirst = (node: ts.Expression | undefined): WrittenOnly["first"] | "other" => {
  if (node === undefined) return "other";
  if (ts.isArrayLiteralExpression(node) && node.elements.length === 0) return undefined;
  if (ts.isNumericLiteral(node)) return { value: Number(node.text) };
  if (ts.isStringLiteralLike(node)) return { value: node.text };
  if (node.kind === ts.SyntaxKind.TrueKeyword) return { value: true };
  return node.kind === ts.SyntaxKind.FalseKeyword ? { value: false } : "other";
};

const isIgnored = (node: ts.Node) =>
  ts.isExpressionStatement(node.parent) ||
  (ts.isArrowFunction(node.parent) && node.parent.body === node);

/** Whether this use of a list adds to it and ignores its new length. */
export const isPushed = (use: ts.Identifier) => {
  const member = use.parent;
  return (
    ts.isPropertyAccessExpression(member) &&
    member.name.text === "push" &&
    ts.isCallExpression(member.parent) &&
    member.parent.expression === member &&
    isIgnored(member.parent)
  );
};

const isCounted = (use: ts.Identifier) => {
  const parent = use.parent;
  return (
    isIgnored(parent) &&
    ((ts.isBinaryExpression(parent) &&
      parent.left === use &&
      (parent.operatorToken.kind === ts.SyntaxKind.EqualsToken ||
        (parent.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken &&
          (ts.isNumericLiteral(parent.right) || ts.isStringLiteralLike(parent.right))))) ||
      ts.isPostfixUnaryExpression(parent) ||
      (ts.isPrefixUnaryExpression(parent) &&
        (parent.operator === ts.SyntaxKind.PlusPlusToken ||
          parent.operator === ts.SyntaxKind.MinusMinusToken)))
  );
};

const isPrinted = (node: ts.Node): boolean => {
  let parent = node.parent;
  while (ts.isArrayLiteralExpression(parent)) parent = parent.parent;
  return ts.isCallExpression(parent) && parent.expression.getText() === "JSON.stringify";
};

const isListRead = (use: ts.Identifier) => {
  const member = use.parent;
  if (isPrinted(use)) return true;
  if (!ts.isPropertyAccessExpression(member) || member.expression !== use) return false;
  const isCalled = ts.isCallExpression(member.parent) && member.parent.expression === member;
  return isCalled
    ? member.name.text === "push" || LIST_READS.has(member.name.text)
    : member.name.text === "length" && !ts.isBinaryExpression(member.parent);
};

/** Whether a function can pause, so that it goes on after the call that starts it. */
export const isSuspending = (node: ts.SignatureDeclaration) =>
  (ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Async) !== 0 ||
  ("asteriskToken" in node && node.asteriskToken !== undefined);

export const listWrittenOnly = (subscriber: ts.Node): WrittenOnly[] => {
  const written: WrittenOnly[] = [];
  const visitScope = (scope: ts.SignatureDeclaration, declaration: ts.VariableDeclaration) => {
    const name = declaration.name;
    if (!ts.isIdentifier(name) || isSuspending(scope)) return;
    const first = getFirst(declaration.initializer && skipCasts(declaration.initializer));
    if (first === "other") return;
    const isList = first === undefined;
    const isWrittenOnly = listUses(scope, name.text).every((use) => {
      if (use === name) return true;
      let outer = findRunning(use);
      if (outer === scope) return !isList || isListRead(use);
      if (!(isList ? isPushed(use) : isCounted(use))) return false;
      while (outer !== undefined && outer !== scope) {
        if (!isSubscriber(outer, scope)) return false;
        outer = findRunning(outer);
      }
      return outer === scope;
    });
    if (isWrittenOnly) written.push({ name: name.text, first });
  };
  const visit = (scope: ts.SignatureDeclaration, node: ts.Node) => {
    if (ts.isFunctionLike(node)) return;
    if (ts.isVariableDeclaration(node)) visitScope(scope, node);
    ts.forEachChild(node, (child) => visit(scope, child));
  };
  let scope = ts.findAncestor(subscriber.parent, ts.isFunctionLike);
  while (scope !== undefined) {
    const maker = scope;
    ts.forEachChild(maker, (child) => visit(maker, child));
    scope = ts.findAncestor(maker.parent, ts.isFunctionLike);
  }
  return written;
};
