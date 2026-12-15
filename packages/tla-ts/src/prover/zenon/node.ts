import type { Expr } from "./expr";
import type { Rule } from "./proof";

export type Priority = "prop" | "arity" | "arity_eq" | { instance: Expr };

export interface Node {
  conclusions: Expr[];
  rule: Rule;
  priority: Priority;
  goalness: number;
  branches: Expr[][];
}

interface Cons<Item> {
  head: Item;
  tail: Cons<Item> | undefined;
}

type List<Item> = Cons<Item> | undefined;

const cons = <Item>(head: Item, tail: List<Item>): Cons<Item> => ({ head, tail });

const reverse = <Item>(list: List<Item>) => {
  let result: List<Item> = undefined;
  for (let cell = list; cell !== undefined; cell = cell.tail) result = cons(cell.head, result);
  return result;
};

interface Entry {
  node: Node;
  size: number;
}

interface Tree {
  entry: Entry;
  left: Tree | undefined;
  right: Tree | undefined;
}

interface Heap {
  tree: Tree | undefined;
  path: number;
}

const META_WEIGHT = 5;
const TAU_DIVISOR = 8;

const getInstanceSize = (term: Expr) =>
  term.size + term.metas.length * META_WEIGHT + Math.floor(term.taus / TAU_DIVISOR);

const insertTree = (tree: Tree | undefined, entry: Entry, path: number): Tree => {
  if (tree === undefined) return { entry, left: undefined, right: undefined };
  const isSmaller = entry.size < tree.entry.size;
  const here = isSmaller ? entry : tree.entry;
  const next = isSmaller ? tree.entry : entry;
  const nextPath = Math.floor(path / 2);
  return path % 2 === 0
    ? { entry: here, left: insertTree(tree.left, next, nextPath), right: tree.right }
    : { entry: here, left: tree.left, right: insertTree(tree.right, next, nextPath) };
};

const insertHeap = (heap: Heap, entry: Entry): Heap => ({
  tree: insertTree(heap.tree, entry, heap.path),
  path: heap.path + 1,
});

const removeTree = (tree: Tree): [Entry, Tree | undefined] => {
  if (tree.left === undefined) return [tree.entry, tree.right];
  if (tree.right === undefined) return [tree.entry, tree.left];
  const isLeftFirst = tree.left.entry.size < tree.right.entry.size;
  const first = isLeftFirst ? tree.left : tree.right;
  const second = isLeftFirst ? tree.right : tree.left;
  const removed = removeTree(first);
  return [tree.entry, { entry: removed[0], left: removed[1], right: second }];
};

const removeHeap = (heap: Heap): [Node, Heap] | undefined => {
  if (heap.tree === undefined) return undefined;
  const removed = removeTree(heap.tree);
  return [removed[0].node, { tree: removed[1], path: heap.path }];
};

export interface Queue {
  prop1: List<Node>;
  prop2: List<Node>;
  unary: List<Node>;
  binary: List<Node>;
  nary: List<Node>;
  eqFront: List<Node>;
  eqBack: List<Node>;
  eqBackLast: Node | undefined;
  eqCount: number;
  instState: number;
  instSize: List<[number, Heap]>;
  instFront: List<Node>;
  instBack: List<Node>;
  instBackLast: Node | undefined;
  nodeWords: number;
}

const SMALL_INSTANCES = 16;
const OLD_INSTANCES = 2;
const MAX_INSTANCES = SMALL_INSTANCES + OLD_INSTANCES;
const EQUALITY_COUNT = 10;

export const EMPTY_QUEUE: Queue = {
  prop1: undefined,
  prop2: undefined,
  unary: undefined,
  binary: undefined,
  nary: undefined,
  eqFront: undefined,
  eqBack: undefined,
  eqBackLast: undefined,
  eqCount: EQUALITY_COUNT,
  instState: 0,
  instSize: undefined,
  instFront: undefined,
  instBack: undefined,
  instBackLast: undefined,
  nodeWords: 0,
};

const insertByGoalness = (list: List<[number, Heap]>, entry: Entry): List<[number, Heap]> => {
  const goalness = entry.node.goalness;
  let heap: Heap = { tree: undefined, path: 0 };
  for (let cell = list; cell !== undefined; cell = cell.tail)
    if (cell.head[0] === goalness) {
      heap = cell.head[1];
      break;
    }
  const inserted: [number, Heap] = [goalness, insertHeap(heap, entry)];
  const insert = (rest: List<[number, Heap]>): Cons<[number, Heap]> => {
    if (rest === undefined) return cons(inserted, undefined);
    if (rest.head[0] === goalness) return cons(inserted, rest.tail);
    if (rest.head[0] > goalness) return cons(inserted, rest);
    return cons(rest.head, insert(rest.tail));
  };
  return insert(list);
};

const canInstantiate = (meta: Expr, expression: Expr): boolean => {
  switch (expression.kind) {
    case "var":
    case "true":
    case "false":
      return true;
    case "meta":
      return !expression.args[0].metas.includes(meta);
    case "all":
    case "ex":
    case "tau":
    case "lam":
      return canInstantiate(meta, expression.args[1]);
    default:
      return expression.args.every((inner) => canInstantiate(meta, inner));
  }
};

const getNodeWords = (node: Node) => {
  let words =
    3 +
    6 +
    3 * node.conclusions.length +
    1 +
    node.rule.args.length +
    (typeof node.priority === "object" ? 2 : 0) +
    1 +
    node.branches.length;
  for (const branch of node.branches) words += 3 * branch.length;
  return words;
};

export const insertNode = (previous: Queue, node: Node): Queue => {
  const queue = { ...previous, nodeWords: previous.nodeWords + getNodeWords(node) };
  const priority = node.priority;
  if (priority === "prop")
    return node.branches.length < 2
      ? { ...queue, prop1: cons(node, queue.prop1) }
      : { ...queue, prop2: cons(node, queue.prop2) };
  if (priority === "arity") {
    const count = node.branches.length;
    if (count === 0) return { ...queue, prop1: cons(node, queue.prop1) };
    if (count === 1) return { ...queue, unary: cons(node, queue.unary) };
    if (count === 2) return { ...queue, binary: cons(node, queue.binary) };
    return { ...queue, nary: cons(node, queue.nary) };
  }
  if (priority === "arity_eq")
    return { ...queue, eqBack: cons(node, queue.eqBack), eqBackLast: queue.eqBackLast ?? node };
  const rule = node.rule;
  const quantified =
    rule.name === "all"
      ? rule.args[0]
      : rule.name === "not_ex" && rule.args[0].kind === "not"
        ? rule.args[0].args[0]
        : undefined;
  if (
    (rule.name === "all" || rule.name === "not_ex") &&
    quantified !== undefined &&
    canInstantiate(quantified, rule.args[1])
  )
    return {
      ...queue,
      instBack: cons(node, queue.instBack),
      instBackLast: queue.instBackLast ?? node,
      instSize: insertByGoalness(queue.instSize, { node, size: getInstanceSize(rule.args[1]) }),
    };
  return {
    ...queue,
    instBack: cons(node, queue.instBack),
    instBackLast: queue.instBackLast ?? node,
  };
};

const removeAt = (
  goalness: number,
  list: List<[number, Heap]>,
): [Node, List<[number, Heap]>] | undefined => {
  if (list === undefined) return undefined;
  if (list.head[0] < goalness) {
    const removed = removeAt(goalness, list.tail);
    return removed && [removed[0], cons(list.head, removed[1])];
  }
  const removed = removeHeap(list.head[1]);
  if (removed === undefined) return removeAt(goalness, list.tail);
  return [removed[0], cons([list.head[0], removed[1]], list.tail)];
};

const removeByGoalness = (state: number, list: List<[number, Heap]>) => {
  if (state % 2 === 0) return removeAt(0, list);
  let best = 0;
  let bestSize: number | undefined = undefined;
  for (let cell = list; cell !== undefined; cell = cell.tail) {
    const head = cell.head[1].tree?.entry;
    const isBetter = head !== undefined && (bestSize === undefined || head.size < bestSize);
    if (isBetter) {
      best = cell.head[0];
      bestSize = head.size;
    }
  }
  return removeAt(best, list);
};

const isEmptySizes = (list: List<[number, Heap]>) => {
  for (let cell = list; cell !== undefined; cell = cell.tail)
    if (cell.head[1].tree !== undefined) return false;
  return true;
};

const removeEquality = (queue: Queue): [Node, Queue] | undefined => {
  if (queue.eqFront !== undefined)
    return [queue.eqFront.head, { ...queue, eqFront: queue.eqFront.tail }];
  if (queue.eqBack === undefined) return undefined;
  const front = reverse(queue.eqBack);
  return (
    front && [
      front.head,
      { ...queue, eqFront: front.tail, eqBack: undefined, eqBackLast: undefined },
    ]
  );
};

const removeInstance = (queue: Queue): [Node, Queue] | undefined => {
  if (queue.instState < SMALL_INSTANCES) {
    const removed = removeByGoalness(queue.instState, queue.instSize);
    if (removed !== undefined)
      return [removed[0], { ...queue, instState: queue.instState + 1, instSize: removed[1] }];
    return removeInstance({ ...queue, instState: SMALL_INSTANCES });
  }
  if (queue.instFront !== undefined)
    return [
      queue.instFront.head,
      {
        ...queue,
        instFront: queue.instFront.tail,
        instState: (queue.instState + 1) % MAX_INSTANCES,
      },
    ];
  if (queue.instBack === undefined)
    return isEmptySizes(queue.instSize) ? undefined : removeInstance({ ...queue, instState: 0 });
  return removeInstance({
    ...queue,
    instFront: reverse(queue.instBack),
    instBack: undefined,
    instBackLast: undefined,
  });
};

export const removeNode = (queue: Queue): [Node, Queue] | undefined => {
  if (queue.prop1 !== undefined) return [queue.prop1.head, { ...queue, prop1: queue.prop1.tail }];
  if (queue.prop2 !== undefined) return [queue.prop2.head, { ...queue, prop2: queue.prop2.tail }];
  if (queue.unary !== undefined) return [queue.unary.head, { ...queue, unary: queue.unary.tail }];
  if (queue.binary !== undefined)
    return [queue.binary.head, { ...queue, binary: queue.binary.tail }];
  if (queue.nary !== undefined) return [queue.nary.head, { ...queue, nary: queue.nary.tail }];
  if (queue.eqCount > 0) {
    const counted = { ...queue, eqCount: queue.eqCount - 1 };
    return removeEquality(counted) ?? removeInstance(counted);
  }
  const reset = { ...queue, eqCount: EQUALITY_COUNT };
  return removeInstance(reset) ?? removeEquality(reset);
};

export const getQueueHead = (queue: Queue) =>
  queue.prop1?.head ??
  queue.prop2?.head ??
  queue.unary?.head ??
  queue.binary?.head ??
  queue.nary?.head ??
  queue.eqFront?.head ??
  queue.eqBackLast ??
  queue.instFront?.head ??
  queue.instBackLast;

export const makeNode = (
  conclusions: Expr[],
  rule: Rule,
  priority: Priority,
  goalness: number,
  branches: Expr[][],
): Node => ({ conclusions, rule, priority, goalness, branches });

export const insertAll = (queue: Queue, nodes: Node[]) => nodes.reduce(insertNode, queue);
