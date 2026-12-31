import ts from "@typescript/typescript6";
import { skipCasts } from "../context";
import { isInTarget } from "../same/top-level";
import type { Heap } from "./heap";
import { getWrittenTarget, isObjectWrite, isPropertyName } from "./read-state";
import {
  isFromCaller,
  isOpaque,
  JsObject,
  listParts,
  type Binding,
  type JsValue,
  type Stored,
} from "./values";

export interface RunningCode {
  node: ts.Node;
  receiver: JsValue;
  find: (name: string) => Binding | undefined;
}

/** What code that the prover skips may change. */
export interface Reach {
  items: Set<Binding | JsObject>;
  /** The variables that code outside the skipped block may assign, too. */
  shared: ReadonlySet<Binding | JsObject>;
  /** The variables that functions which the skipped code makes may read later. */
  named: ReadonlySet<Binding>;
  isCallerReached: boolean;
  isReplacingBuiltins: boolean;
}

interface ReachOptions {
  heap: Heap;
  code: RunningCode;
  earlier: Reach | undefined;
  getClass: (value: JsObject) => RunningCode | undefined;
}

interface ObjectWrite {
  code: RunningCode;
  target: ts.Node;
}

interface AssignedValue {
  name: string;
  value: ts.Expression;
}

const SHARED_NAMES = new Set(["Function", "arguments", "eval", "globalThis", "module", "require"]);

export const isDeclared = (node: ts.Identifier) =>
  (ts.isVariableDeclaration(node.parent) ||
    ts.isParameter(node.parent) ||
    ts.isBindingElement(node.parent) ||
    ts.isFunctionDeclaration(node.parent) ||
    ts.isClassDeclaration(node.parent)) &&
  node.parent.name === node;

export const isVar = (node: ts.Identifier) => {
  const list = ts.findAncestor(node, ts.isVariableDeclarationList);
  return list !== undefined && (list.flags & ts.NodeFlags.BlockScoped) === 0;
};

const isDeclaring = (node: ts.Node, name: string): boolean =>
  (ts.isIdentifier(node) && node.text === name && isDeclared(node)) ||
  ts.forEachChild(node, (child) => isDeclaring(child, name) || undefined) === true;

const isReadingFrame = (node: ts.Node) =>
  node.kind === ts.SyntaxKind.SuperKeyword ||
  node.kind === ts.SyntaxKind.ImportKeyword ||
  ts.isMetaProperty(node);

const getKey = (node: ts.Node) => {
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  if (!ts.isElementAccessExpression(node)) return undefined;
  const key = node.argumentExpression;
  return ts.isStringLiteralLike(key) || ts.isNumericLiteral(key) ? key.text : undefined;
};

const isNaming = (node: ts.Node, names: ReadonlySet<string>): boolean =>
  (ts.isIdentifier(node) && names.has(node.text)) ||
  ts.forEachChild(node, (child) => isNaming(child, names) || undefined) === true;

const isSimpleValue = (node: ts.Expression) =>
  ts.isLiteralExpression(node) ||
  ts.isIdentifier(node) ||
  ts.isArrowFunction(node) ||
  node.kind === ts.SyntaxKind.TrueKeyword ||
  node.kind === ts.SyntaxKind.FalseKeyword ||
  node.kind === ts.SyntaxKind.NullKeyword;

/** Lists the values that a skipped block may give to each variable that it only assigns itself, once. */
export const listAssigned = (block: ts.Block) => {
  const values = new Map<string, ts.Expression | undefined>();
  const inner = new Set<string>();
  const add = (name: string, value: ts.Expression | undefined) =>
    values.set(name, values.has(name) ? undefined : value);
  const visit = (node: ts.Node, isOwn: boolean) => {
    if (ts.isIdentifier(node) && isDeclared(node)) inner.add(node.text);
    if (ts.isIdentifier(node) && isInTarget(node)) {
      const parent = node.parent;
      const isPlain =
        isOwn &&
        ts.isBinaryExpression(parent) &&
        parent.operatorToken.kind === ts.SyntaxKind.EqualsToken;
      add(node.text, isPlain ? skipCasts(parent.right) : undefined);
    }
    ts.forEachChild(node, (child) => visit(child, isOwn && !ts.isFunctionLike(node)));
  };
  visit(block, true);
  const assigned: AssignedValue[] = [];
  for (const [name, value] of values) {
    if (
      value !== undefined &&
      !inner.has(name) &&
      isSimpleValue(value) &&
      !isNaming(value, inner)
    ) {
      assigned.push({ name, value });
    }
  }
  return assigned;
};

/** Lists the variables and objects that code can reach, or gives undefined where the prover can't tell. */
export const listReached = (options: ReachOptions): Reach | undefined => {
  const heap = options.heap;
  const items = new Set<Binding | JsObject>();
  const shared = new Set(options.earlier?.items);
  const named = new Set(options.earlier?.named);
  const pending: Stored[] = [];
  const writes: ObjectWrite[] = [];
  let isListed = !heap.isEveryObjectShared();
  let isCallerReached = options.earlier?.isCallerReached === true;
  let isReplacingBuiltins = false;

  const readCode = (code: RunningCode) => {
    const visit = (node: ts.Node) => {
      if (ts.isTypeNode(node)) return;
      if (isReadingFrame(node)) isListed = false;
      if (node.kind === ts.SyntaxKind.ThisKeyword) pending.push(code.receiver);
      if (ts.isIdentifier(node) && !isPropertyName(node)) {
        if (SHARED_NAMES.has(node.text)) isListed = false;
        const binding = code.find(node.text);
        if (binding !== undefined) {
          named.add(binding);
          pending.push(binding.value);
          if (isInTarget(node) || (isDeclared(node) && isVar(node))) {
            items.add(binding);
            if (code !== options.code) shared.add(binding);
          }
        }
      }
      const target = getWrittenTarget(node);
      if (target !== undefined && !ts.isIdentifier(target)) writes.push({ code, target });
      else if (
        isObjectWrite(node) ||
        (ts.isElementAccessExpression(node) && getKey(node) === undefined)
      ) {
        isReplacingBuiltins = true;
      }
      ts.forEachChild(node, visit);
    };
    visit(code.node);
  };

  const isListedObject = (value: JsObject) =>
    value.term === undefined &&
    !value.isCopy &&
    (value.prototype === null ||
      heap.isIntrinsic(value.prototype) ||
      !(heap.isBuiltin(value.prototype) || value.prototype.host !== undefined)) &&
    (value.call === undefined ||
      value.code !== undefined ||
      value.boundTarget !== undefined ||
      value.proxy !== undefined ||
      options.getClass(value) !== undefined);

  const readObject = (value: JsObject) => {
    if (!isListedObject(value)) isListed = false;
    items.add(value);
    isCallerReached ||=
      isFromCaller(value) || value.base !== undefined || value.unknownKeys !== undefined;
    pending.push(...listParts(value), ...(value.listCaptured?.() ?? []));
    for (const binding of value.mapped?.values() ?? []) {
      items.add(binding);
      shared.add(binding);
      pending.push(binding.value);
    }
    const find = value.findBinding;
    const code =
      value.code === undefined || find === undefined
        ? options.getClass(value)
        : { node: value.code, receiver: undefined, find };
    if (code !== undefined) readCode(code);
  };

  const isOwnWrite = (write: ObjectWrite) => {
    const target = ts.isExpression(write.target) ? skipCasts(write.target) : write.target;
    const key = getKey(target);
    if (
      key === undefined ||
      !(ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target))
    ) {
      return false;
    }
    const root = skipCasts(target.expression);
    const binding = ts.isIdentifier(root) ? write.code.find(root.text) : undefined;
    const value = binding && heap.resolve(binding.value);
    return (
      binding !== undefined &&
      !items.has(binding) &&
      !isDeclaring(write.code.node, binding.name) &&
      value instanceof JsObject &&
      !heap.isBuiltin(value) &&
      value.host === undefined &&
      value.proxy === undefined &&
      (!isFromCaller(value) || value.properties.has(key))
    );
  };

  for (const item of shared) {
    if (!(item instanceof JsObject)) items.add(item);
    pending.push(item instanceof JsObject ? item : item.value);
  }
  for (const binding of named) pending.push(binding.value);
  readCode(options.code);
  while (isListed && pending.length > 0) {
    const value = heap.resolve(pending.pop());
    isCallerReached ||= isOpaque(value);
    if (
      value instanceof JsObject &&
      !items.has(value) &&
      !heap.isBuiltin(value) &&
      value.host === undefined
    ) {
      readObject(value);
    }
  }
  if (!isListed || (isCallerReached && heap.isShared())) return undefined;
  isReplacingBuiltins ||= !writes.every(isOwnWrite);
  return { items, shared, named, isCallerReached, isReplacingBuiltins };
};
