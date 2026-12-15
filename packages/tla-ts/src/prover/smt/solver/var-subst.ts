import { SmtInvariantError } from "../../../errors";
import { KIND_APP, KIND_QUANTIFIER, KIND_VAR, type AstManager, type SmtSymbol } from "./ast";
import { RefVector } from "./ref-vector";
import { BetaReducer, VarShifter } from "./rewriter-tpl";

export class VarSubst {
  private reducer: BetaReducer;

  constructor(
    private manager: AstManager,
    private isStdOrder: boolean,
  ) {
    this.reducer = new BetaReducer(manager);
  }

  apply(expr: number, args: number[]) {
    const manager = this.manager;
    const count = args.length;
    if (manager.isGroundApp(expr) || count === 0) {
      manager.incRef(expr);
      return expr;
    }
    if (manager.hasQuantifierFlags[expr]) {
      const replace = new ExprSafeReplace(manager);
      for (let index = 0; index < args.length; index++) {
        const arg = args[index];

        if (arg !== -1)
          replace.insert(
            manager.mkVar(this.isStdOrder ? count - index - 1 : index, manager.sorts[arg]),
            arg,
          );
      }
      const result = replace.apply(expr);
      replace.release();
      return result;
    }
    if (
      manager.kinds[expr] === KIND_APP &&
      manager.everyArg(expr, (arg) => manager.isGroundApp(arg) || manager.kinds[arg] === KIND_VAR)
    ) {
      const result = manager.mkApp(
        manager.decls[expr],
        manager.mapArgs(expr, (arg) => {
          if (manager.isGroundApp(arg)) return arg;
          const index = manager.values[arg];
          const replaced =
            index < count ? (this.isStdOrder ? args[count - index - 1] : args[index]) : -1;
          return replaced === -1 ? arg : replaced;
        }),
        manager.sorts[expr],
      );
      manager.incRef(result);
      return result;
    }
    this.reducer.reset();
    if (this.isStdOrder) this.reducer.setInvBindings(args);
    else this.reducer.setBindings(args);
    return this.reducer.rewrite(expr);
  }

  release() {
    this.reducer.release();
  }
}

interface ReplaceFrame {
  expr: number;
  shift: number;
  start: number;
  next: number;
}

export const replaceFreeVars = (
  manager: AstManager,
  expr: number,
  replace: (variable: number, index: number, shift: number) => number,
) => {
  const cache = new Map<number, number>();
  const numNodes = manager.kinds.length;
  const frames: ReplaceFrame[] = [];
  const results: number[] = [];
  const visit = (current: number, shift: number) => {
    if (manager.freeVarBounds[current] <= shift) {
      results.push(current);
      return;
    }
    const key = shift * numNodes + current;
    const cached = cache.get(key);
    if (cached !== undefined) results.push(cached);
    else if (manager.kinds[current] !== KIND_VAR)
      frames.push({ expr: current, shift, start: results.length, next: 0 });
    else {
      const result = replace(current, manager.values[current] - shift, shift);
      cache.set(key, result);
      results.push(result);
    }
  };
  visit(expr, 0);
  while (frames.length > 0) {
    const frame = frames[frames.length - 1];
    const current = frame.expr;
    const data = manager.kinds[current] === KIND_QUANTIFIER ? manager.getQuantifier(current) : null;
    const quantifierChildren =
      data === null ? [] : [data.body, ...data.patterns, ...data.noPatterns];
    const numChildren = data === null ? manager.getNumArgs(current) : quantifierChildren.length;
    if (frame.next < numChildren) {
      const index = frame.next++;
      if (data === null) visit(manager.getArg(current, index), frame.shift);
      else visit(quantifierChildren[index], frame.shift + data.sorts.length);
      continue;
    }
    const children = results.splice(frame.start);
    const result =
      data === null
        ? manager.mkApp(manager.decls[current], children, manager.sorts[current])
        : children.every((child, index) => child === quantifierChildren[index])
          ? current
          : manager.mkQuantifier({
              ...data,
              body: children[0],
              patterns: children.slice(1, 1 + data.patterns.length),
              noPatterns: children.slice(1 + data.patterns.length),
            });
    frames.pop();
    cache.set(frame.shift * numNodes + current, result);
    results.push(result);
  }
  return results[0];
};

export const getFreeVarSorts = (manager: AstManager, expr: number, count: number) => {
  const sorts: (number | undefined)[] = [];
  for (let index = 0; index < count; index++) sorts.push(undefined);
  if (count === 0 || manager.freeVarBounds[expr] === 0) return sorts;
  const exprs = [expr];
  const deltas = [0];
  let visited: Set<number> | undefined;
  let remaining = count;
  const freeVarBounds = manager.freeVarBounds;
  const kinds = manager.kinds;
  const numNodes = kinds.length;
  for (let current = exprs.pop(); current !== undefined; current = exprs.pop()) {
    const delta = deltas.pop() ?? 0;
    if (freeVarBounds[current] <= delta) continue;
    if (manager.getRefCount(current) > 1) {
      const key = delta * numNodes + current;
      if (visited === undefined) visited = new Set();
      else if (visited.has(key)) continue;
      visited.add(key);
    }
    const kind = kinds[current];
    if (kind === KIND_VAR) {
      const index = manager.values[current] - delta;
      if (index < count && sorts[index] === undefined) {
        sorts[index] = manager.sorts[current];
        if (--remaining === 0) return sorts;
      }
    } else if (kind === KIND_APP) {
      const numArgs = manager.getNumArgs(current);
      for (let index = 0; index < numArgs; index++) {
        exprs.push(manager.getArg(current, index));
        deltas.push(delta);
      }
    } else {
      const data = manager.getQuantifier(current);
      const nextDelta = delta + data.sorts.length;
      exprs.push(data.body);
      deltas.push(nextDelta);
      for (let index = 0; index < data.patterns.length; index++) {
        exprs.push(data.patterns[index]);
        deltas.push(nextDelta);
      }
      for (let index = 0; index < data.noPatterns.length; index++) {
        exprs.push(data.noPatterns[index]);
        deltas.push(nextDelta);
      }
    }
  }
  return sorts;
};

export const collectUsedVars = (manager: AstManager, expr: number, count: number) =>
  getFreeVarSorts(manager, expr, count).map((sort) => sort !== undefined);

export class UnusedVarsEliminator {
  private subst: VarSubst;

  constructor(private manager: AstManager) {
    this.subst = new VarSubst(manager, true);
  }

  apply(expr: number) {
    const manager = this.manager;
    return manager.withoutTemporaries(() => {
      const data =
        manager.kinds[expr] === KIND_QUANTIFIER && !manager.isLambda(expr)
          ? manager.getQuantifier(expr)
          : null;
      const kept = data === null ? expr : manager.isGroundApp(data.body) ? data.body : -1;
      if (kept !== -1 || data === null) {
        manager.incRef(kept);
        return kept;
      }
      const usedSorts: (number | undefined)[] = [];
      for (const term of [data.body, ...data.patterns, ...data.noPatterns])
        for (const [index, sort] of getFreeVarSorts(
          manager,
          term,
          manager.freeVarBounds[term],
        ).entries()) {
          if (sort !== undefined) usedSorts[index] = sort;
        }
      const numDecls = data.sorts.length;
      if (usedSorts.slice(0, numDecls).filter((sort) => sort !== undefined).length === numDecls) {
        manager.incRef(expr);
        return expr;
      }
      const keptSorts: number[] = [];
      const keptNames: SmtSymbol[] = [];
      for (const [index, sort] of data.sorts.entries()) {
        if (usedSorts[numDecls - index - 1] === undefined) continue;
        keptSorts.push(sort);
        keptNames.push(data.names[index]);
      }
      const mapping: number[] = [];
      let numRemoved = 0;
      for (let index = 0; index < Math.max(numDecls, usedSorts.length); index++) {
        const sort = usedSorts[index];
        if (sort === undefined) {
          if (index < numDecls) numRemoved++;
          mapping.push(-1);
          continue;
        }
        const variable = manager.mkVar(index - numRemoved, sort);
        manager.incRef(variable);
        mapping.push(variable);
      }
      mapping.reverse();
      const body = this.subst.apply(data.body, mapping);
      const patterns =
        numRemoved === numDecls
          ? []
          : data.patterns.map((pattern) => this.subst.apply(pattern, mapping));
      const noPatterns =
        numRemoved === numDecls
          ? []
          : data.noPatterns.map((noPattern) => this.subst.apply(noPattern, mapping));
      const result =
        numRemoved === numDecls
          ? body
          : manager.mkQuantifier({
              ...data,
              sorts: keptSorts,
              names: keptNames,
              body,
              patterns,
              noPatterns,
            });
      if (result !== body) {
        manager.incRef(result);
        for (const pattern of [...patterns, ...noPatterns]) manager.decRef(pattern);
        manager.decRef(body);
      }
      for (const variable of mapping) if (variable !== -1) manager.decRef(variable);
      return result;
    });
  }

  release() {
    this.subst.release();
  }
}

export const elimUnusedVars = (manager: AstManager, expr: number) => {
  const eliminator = new UnusedVarsEliminator(manager);
  const result = eliminator.apply(expr);
  eliminator.release();
  manager.releaseLater(result);
  return result;
};

// The sorts of the free variables of the expressions, by index, as Z3's used_vars collects them.

export const getUsedVars = (manager: AstManager, exprs: readonly number[]) => {
  const used: (number | undefined)[] = [];
  for (const expr of exprs)
    for (const [index, sort] of getFreeVarSorts(
      manager,
      expr,
      manager.freeVarBounds[expr],
    ).entries()) {
      if (sort !== undefined && used[index] === undefined) used[index] = sort;
    }
  return Array.from(used);
};

export class ExprSafeReplace {
  readonly sources: RefVector;
  readonly targets: RefVector;
  private refs: RefVector;
  private cache = new Map<number, number>();

  constructor(private manager: AstManager) {
    this.sources = new RefVector(manager);
    this.targets = new RefVector(manager);
    this.refs = new RefVector(manager);
  }

  insert(source: number, target: number) {
    this.sources.push(source);
    this.targets.push(target);
    this.cache.clear();
  }

  apply(expr: number) {
    const manager = this.manager;
    if (this.sources.size === 0) {
      manager.incRef(expr);
      return expr;
    }
    if (this.cache.size === 0)
      for (let index = 0; index < this.sources.items.length; index++) {
        const source = this.sources.items[index];
        if (!this.cache.has(source)) this.cache.set(source, this.targets.items[index]);
      }
    const todo = [expr];
    this.refs.push(expr);
    while (todo.length > 0) {
      const current = todo[todo.length - 1];
      if (this.cache.get(current) !== undefined) todo.pop();
      else if (manager.kinds[current] === KIND_VAR) {
        this.cache.set(current, current);
        todo.pop();
      } else if (manager.kinds[current] === KIND_APP) {
        const args: number[] = [];
        let isDifferent = false;
        let hasAllArgs = true;
        for (let index = 0; index < manager.getNumArgs(current); index++) {
          const arg = manager.getArg(current, index);
          const replaced = hasAllArgs ? this.cache.get(arg) : undefined;
          if (replaced !== undefined) {
            args.push(replaced);
            isDifferent ||= arg !== replaced;
            continue;
          }
          todo.push(arg);
          hasAllArgs = false;
        }
        if (hasAllArgs) {
          const result = isDifferent
            ? manager.mkApp(manager.decls[current], args, manager.sorts[current])
            : current;
          if (isDifferent) this.refs.push(result);
          this.cache.set(current, result);
          todo.pop();
        }
      } else this.applyQuantifier(current, todo);
    }
    const result = this.cache.get(expr);
    if (result === undefined) throw new SmtInvariantError("the replaced expression has no result");
    manager.incRef(result);
    if (this.refs.size > 1 << 20) {
      this.cache.clear();
      this.refs.reset();
    }
    return result;
  }

  private applyQuantifier(quantifier: number, todo: number[]) {
    const manager = this.manager;
    const data = manager.getQuantifier(quantifier);
    const patterns = new RefVector(manager);
    const noPatterns = new RefVector(manager);
    let body = -1;
    const isAllGround =
      this.sources.items.every((source) => manager.isGroundApp(source)) &&
      this.targets.items.every((target) => manager.isGroundApp(target));
    if (isAllGround) {
      let hasAllData = true;
      const cachedBody = this.cache.get(data.body);
      if (cachedBody === undefined) {
        todo.push(data.body);
        hasAllData = false;
      } else {
        body = cachedBody;
        manager.incRef(body);
      }
      for (const pattern of data.patterns) {
        const replaced = hasAllData ? this.cache.get(pattern) : undefined;
        if (replaced !== undefined) {
          patterns.push(replaced);
          continue;
        }
        todo.push(pattern);
        hasAllData = false;
      }
      for (const noPattern of data.noPatterns) {
        const replaced = hasAllData ? this.cache.get(noPattern) : undefined;
        if (replaced !== undefined) {
          noPatterns.push(replaced);
          continue;
        }
        todo.push(noPattern);
        hasAllData = false;
      }
      if (!hasAllData) {
        patterns.reset();
        noPatterns.reset();
        if (body !== -1) manager.decRef(body);
        return;
      }
    } else {
      const replace = new ExprSafeReplace(manager);
      const shifter = new VarShifter(manager);
      const numDecls = data.sorts.length;
      let source = -1;
      let target = -1;
      let pattern = -1;
      for (let index = 0; index < this.sources.items.length; index++) {
        const shiftedSource = shifter.shift(this.sources.items[index], 0, numDecls, 0);
        if (source !== -1) manager.decRef(source);
        source = shiftedSource;
        const shiftedTarget = shifter.shift(this.targets.items[index], 0, numDecls, 0);
        if (target !== -1) manager.decRef(target);
        target = shiftedTarget;
        replace.insert(source, target);
      }
      for (const original of data.patterns) {
        const replaced = replace.apply(original);
        if (pattern !== -1) manager.decRef(pattern);
        pattern = replaced;
        patterns.push(pattern);
      }
      for (const original of data.noPatterns) noPatterns.pushOwned(replace.apply(original));
      const isAllVars = replace.sources.items.every(
        (replaced) => manager.kinds[replaced] === KIND_VAR,
      );
      if (isAllVars) {
        const maxIndex = Math.max(
          0,
          ...replace.sources.items.map((replaced) => manager.values[replaced]),
        );
        const args = Array.from({ length: maxIndex + 1 }, () => -1);
        for (let index = 0; index < replace.sources.items.length; index++)
          args[manager.values[replace.sources.items[index]]] = replace.targets.items[index];
        const subst = new VarSubst(manager, false);
        body = subst.apply(data.body, args);
        subst.release();
      } else body = replace.apply(data.body);
      for (const expr of [pattern, target, source]) if (expr !== -1) manager.decRef(expr);
      shifter.release();
      replace.release();
    }
    const result = manager.mkQuantifier({
      ...data,
      body,
      patterns: patterns.items,
      noPatterns: noPatterns.items,
    });
    this.refs.push(result);
    this.cache.set(quantifier, result);
    todo.pop();
    patterns.reset();
    noPatterns.reset();
    manager.decRef(body);
  }

  reset() {
    this.sources.reset();
    this.targets.reset();
    this.refs.reset();
    this.cache.clear();
  }

  release() {
    this.cache.clear();
    this.refs.reset();
    this.targets.reset();
    this.sources.reset();
  }
}
