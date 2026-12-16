import { boundName } from "./name";
import {
  collectTableValuesDesc,
  emptyFastStringTable,
  lookupFastStringTable,
  updateTable,
  type Table,
} from "./table";
import { headOf, type Term } from "./term";

type NetKey =
  | { readonly kind: "Comb" }
  | { readonly kind: "Var" }
  | { readonly kind: "Atom"; readonly name: string };

const combKey: NetKey = { kind: "Comb" };
const varKey: NetKey = { kind: "Var" };

export type Net<Item> =
  | { readonly kind: "Leaf"; readonly items: readonly Item[] }
  | {
      readonly kind: "Net";
      readonly comb: Net<Item>;
      readonly var: Net<Item>;
      readonly atoms: Table<string, Net<Item>>;
    };

export const emptyNet: Net<never> = { kind: "Leaf", items: [] };

const makeNode = <Item>(): Extract<Net<Item>, { kind: "Net" }> => ({
  kind: "Net",
  comb: emptyNet,
  var: emptyNet,
  atoms: emptyFastStringTable(),
});

export const keyOfTerm = (term: Term): NetKey[] => {
  const keys: NetKey[] = [];
  const rands = (inner: Term) => {
    if (inner.kind === "App") {
      keys.push(combKey);
      rands(inner.fun);
      add(inner.arg);
      return;
    }
    if (inner.kind === "Const" || inner.kind === "Free")
      keys.push({ kind: "Atom", name: inner.name });
    else if (inner.kind === "Bound") keys.push({ kind: "Atom", name: boundName(inner.index) });
  };
  const add = (current: Term) => {
    const head = headOf(current);
    if (head.kind === "Var" || head.kind === "Abs") {
      keys.push(varKey);
      return;
    }
    rands(current);
  };
  add(term);
  return keys;
};

export const insertNet = <Item>(
  isEqual: (left: Item, right: Item) => boolean,
  keys: readonly NetKey[],
  item: Item,
  net: Net<Item>,
): Net<Item> | undefined => {
  const path: Extract<Net<Item>, { kind: "Net" }>[] = [];
  const leaf = keys.reduce((node, key) => {
    const expanded = node.kind === "Net" ? node : makeNode<Item>();
    path.push(expanded);
    return key.kind === "Comb"
      ? expanded.comb
      : key.kind === "Var"
        ? expanded.var
        : (lookupFastStringTable(expanded.atoms, key.name) ?? emptyNet);
  }, net);
  const items = leaf.kind === "Leaf" ? leaf.items : [];
  if (items.some((other) => isEqual(other, item))) return undefined;
  return path.reduceRight<Net<Item>>(
    (child, expanded, position) => {
      const key = keys[position];
      return key.kind === "Comb"
        ? { ...expanded, comb: child }
        : key.kind === "Var"
          ? { ...expanded, var: child }
          : { ...expanded, atoms: updateTable(expanded.atoms, key.name, child) };
    },
    { kind: "Leaf", items: [item, ...items] },
  );
};

export const insertTermNet = <Item>(term: Term, item: Item, net: Net<Item>) =>
  insertNet(() => false, keyOfTerm(term), item, net) ?? net;

const collectSkip = <Item>(net: Net<Item>, out: Net<Item>[], work: Net<Item>[]): void => {
  if (net.kind === "Leaf") return;
  if (net.comb !== emptyNet) {
    const start = work.length;
    collectSkip(net.comb, work, out);
    const end = work.length;
    for (let index = start; index < end; index += 1) collectSkip(work[index], out, work);
    work.length = start;
  }
  collectTableValuesDesc(net.atoms, out);
  if (net.var !== emptyNet) out.push(net.var);
};

const collectRands = <Item>(
  isUnif: boolean,
  term: Term,
  net: Net<Item>,
  out: Net<Item>[],
  work: Net<Item>[],
): void => {
  if (net.kind === "Leaf") return;
  if (term.kind === "App") {
    if (net.comb === emptyNet) return;
    const start = work.length;
    collectRands(isUnif, term.fun, net.comb, work, out);
    const end = work.length;
    for (let index = start; index < end; index += 1) {
      collectMatching(isUnif, term.arg, work[index], out, work);
    }
    work.length = start;
    return;
  }
  if (term.kind === "Const" || term.kind === "Free") {
    const child = lookupFastStringTable(net.atoms, term.name);
    if (child !== undefined) out.push(child);
    return;
  }
  if (term.kind === "Bound") {
    const child = lookupFastStringTable(net.atoms, boundName(term.index));
    if (child !== undefined) out.push(child);
  }
};

const lookupAtom = <Item>(
  net: Extract<Net<Item>, { kind: "Net" }>,
  term: Term,
): Net<Item> | undefined => {
  if (term.kind === "Const" || term.kind === "Free") {
    return lookupFastStringTable(net.atoms, term.name);
  }
  if (term.kind === "Bound") {
    return lookupFastStringTable(net.atoms, boundName(term.index));
  }
  return undefined;
};

const collectMatching = <Item>(
  isUnif: boolean,
  term: Term,
  net: Net<Item>,
  out: Net<Item>[],
  work: Net<Item>[],
): void => {
  if (net.kind === "Leaf") return;
  if (term.kind !== "App") {
    if (term.kind === "Var" || term.kind === "Abs") {
      if (isUnif) collectSkip(net, out, work);
      else if (net.var !== emptyNet) out.push(net.var);
      return;
    }
    const child = lookupAtom(net, term);
    if (child !== undefined) out.push(child);
    if (net.var !== emptyNet) out.push(net.var);
    return;
  }
  const fun1 = term.fun;
  if (fun1.kind !== "App") {
    if (fun1.kind === "Var" || fun1.kind === "Abs") {
      if (isUnif) collectSkip(net, out, work);
      else if (net.var !== emptyNet) out.push(net.var);
      return;
    }
    const c1 = net.comb;
    if (c1 !== emptyNet && c1.kind === "Net") {
      const child = lookupAtom(c1, fun1);
      if (child !== undefined) collectMatching(isUnif, term.arg, child, out, work);
    }
    if (net.var !== emptyNet) out.push(net.var);
    return;
  }
  const fun2 = fun1.fun;
  if (fun2.kind !== "App") {
    if (fun2.kind === "Var" || fun2.kind === "Abs") {
      if (isUnif) collectSkip(net, out, work);
      else if (net.var !== emptyNet) out.push(net.var);
      return;
    }
    const c1 = net.comb;
    if (c1 !== emptyNet && c1.kind === "Net") {
      const c2 = c1.comb;
      if (c2 !== emptyNet && c2.kind === "Net") {
        const child = lookupAtom(c2, fun2);
        if (child !== undefined) {
          const start = work.length;
          collectMatching(isUnif, fun1.arg, child, work, out);
          const end = work.length;
          for (let index = start; index < end; index += 1) {
            collectMatching(isUnif, term.arg, work[index], out, work);
          }
          work.length = start;
        }
      }
    }
    if (net.var !== emptyNet) out.push(net.var);
    return;
  }
  const head = headOf(fun2);
  if (head.kind === "Var" || head.kind === "Abs") {
    if (isUnif) collectSkip(net, out, work);
    else if (net.var !== emptyNet) out.push(net.var);
    return;
  }
  collectRands(isUnif, term, net, out, work);
  if (net.var !== emptyNet) out.push(net.var);
};

const scratchMatched: Net<unknown>[] = [];
const scratchWork: Net<unknown>[] = [];

const extractLeafItemsFrom = <Item>(nets: readonly Net<Item>[], start: number): Item[] => {
  const items: Item[] = [];
  for (let index = start; index < nets.length; index += 1) {
    const net = nets[index];
    if (net.kind === "Leaf") {
      const leafItems = net.items;
      for (let itemIndex = 0; itemIndex < leafItems.length; itemIndex += 1) {
        items.push(leafItems[itemIndex]);
      }
    }
  }
  return items;
};

export const matchTermNet = <Item>(net: Net<Item>, term: Term): Item[] => {
  const matched = scratchMatched as Net<Item>[];
  const work = scratchWork as Net<Item>[];
  const matchedBase = matched.length;
  const workBase = work.length;
  collectMatching(false, term, net, matched, work);
  const items = extractLeafItemsFrom(matched, matchedBase);
  matched.length = matchedBase;
  work.length = workBase;
  return items;
};

export const unifyTermNet = <Item>(net: Net<Item>, term: Term): Item[] => {
  const matched = scratchMatched as Net<Item>[];
  const work = scratchWork as Net<Item>[];
  const matchedBase = matched.length;
  const workBase = work.length;
  collectMatching(true, term, net, matched, work);
  const items = extractLeafItemsFrom(matched, matchedBase);
  matched.length = matchedBase;
  work.length = workBase;
  return items;
};
