import { TlaZenonError } from "../../../errors";
import {
  FALSE,
  isApp,
  isRelation,
  TRUE,
  type BinderExpr,
  type Expr,
  type Expressions,
  type FrameStep,
} from "../expr";
import type { Index } from "../index-table";
import type { Node } from "../node";
import { makeRule, type Rule } from "../proof";
import {
  domain,
  equal,
  fapply,
  getPairs,
  isVariable,
  makeNatural,
  member,
  type Item,
  type TlaContext,
} from "./terms";

const parseOcamlInteger = (text: string) =>
  /^[-+]?(0[xX][0-9a-fA-F_]+|0[oO][0-7_]+|0[bB][01_]+|0[uU][0-9_]+|[0-9][0-9_]*)$/.test(text)
    ? Number(text.replace(/_/g, "").replace(/^([-+]?)0[uU]/, "$1"))
    : undefined;

const getNaturalConstant = (expression: Expr): number | undefined => {
  let accumulator = 0;
  let current = expression;
  while (isApp(current, "TLA.fapply", 2) && isVariable(current.args[0], "TLA.Succ")) {
    accumulator++;
    current = current.args[1];
  }
  if (current.kind !== "var") return undefined;
  const value = parseOcamlInteger(current.symbol);
  return value === undefined ? undefined : accumulator + value;
};

const isInOneTo = (term: Expr, maximum: number) => {
  const value = getNaturalConstant(term);
  return value !== undefined && value > 0 && value <= maximum;
};

const getCaseBranches = (
  exprs: Expressions,
  fill: (term: Expr) => Expr,
  args: Expr[],
  condition: Expr,
): Expr[][] => {
  if (args.length === 0) return [[condition]];
  if (args.length === 1) return [[condition, fill(args[0])]];
  const rest = getCaseBranches(
    exprs,
    fill,
    args.slice(2),
    exprs.eand(exprs.enot(args[0]), condition),
  );
  return [[args[0], fill(args[1])], ...rest];
};

type MakeRewrite = (rule: Rule, added: Expr[], branches: Expr[][]) => Item[];

const SET_HEADS = [
  "TLA.emptyset",
  "TLA.upair",
  "TLA.addElt",
  "TLA.set",
  "TLA.SUBSET",
  "TLA.UNION",
  "TLA.cup",
  "TLA.cap",
  "TLA.setminus",
  "TLA.subsetOf",
  "TLA.setOfAll",
  "TLA.FuncSet",
  "TLA.Product",
];

const fillPath = (exprs: Expressions, steps: readonly FrameStep[], inner: Expr): Expr => {
  let current = inner;
  for (let index = steps.length - 1; index >= 0; index--) {
    const step = steps[index];
    if (step.kind === "not") current = exprs.enot(current);
    else if (step.args.length === 2) {
      current = exprs.eapp2(
        step.symbol,
        step.position === 0 ? current : step.args[0],
        step.position === 1 ? current : step.args[1],
      );
    } else if (step.args.length === 1) {
      current = exprs.eapp1(step.symbol, current);
    } else {
      const args = step.args.slice();
      args[step.position] = current;
      current = exprs.eapp(step.symbol, args);
    }
  }
  return current;
};

const filterGoodHeads = (raw: readonly Expr[] | undefined, heads: string[]) => {
  if (raw === undefined || raw.length === 0) return undefined;
  let matches: Expr[] | undefined;
  for (let index = raw.length - 1; index >= 0; index--) {
    const other = raw[index];
    if (
      (other.kind === "app" || other.kind === "var") &&
      (heads.length === 0 || heads.includes(other.symbol))
    ) {
      if (matches === undefined) matches = [other];
      else matches.push(other);
    }
  }
  return matches;
};

const getRewrites = (
  context: TlaContext,
  isInTerm: boolean,
  formula: Expr,
  steps: FrameStep[],
  holeIndex: number,
  term: Expr,
  make: MakeRewrite,
): Item[] => {
  const exprs = context.exprs;
  const index = context.index;
  const lambdaHandle = exprs.registerPathLambda(steps, holeIndex);
  const getLambda = () => exprs.materializeLambda(lambdaHandle);
  const fill = (inner: Expr) => fillPath(exprs, steps, inner);
  const makeBoolCase = (getRule: (prefix: [Expr, Expr, Expr, Expr, Expr, Expr]) => Rule) => {
    const trueEquality = equal(exprs, term, TRUE);
    const whenTrue = fill(TRUE);
    const falseEquality = equal(exprs, term, FALSE);
    const whenFalse = fill(FALSE);
    return make(
      getRule([formula, trueEquality, whenTrue, falseEquality, whenFalse, getLambda()]),
      [],
      [
        [trueEquality, whenTrue],
        [falseEquality, whenFalse],
      ],
    );
  };
  const makeHoleRewrites = (symbol: string, heads: string[], subterm: Expr, other?: Expr) => {
    const innerIndex = exprs.reserveVar();
    const symbolId = exprs.getSymbolId(symbol);
    steps.push(
      other === undefined
        ? { kind: "app", symbol, symbolId, args: [subterm], position: 0 }
        : { kind: "app", symbol, symbolId, args: [other, subterm], position: 1 },
    );
    const wrappedHandle = exprs.registerPathLambda(steps, innerIndex);
    steps.pop();
    const rights = filterGoodHeads(index.getEqualRightRaw(subterm), heads);
    const lefts = filterGoodHeads(index.getEqualLeftRaw(subterm), heads);
    if (rights === undefined && lefts === undefined) return [];
    const wrapped = exprs.materializeLambda(wrappedHandle);
    const items: Item[] = [];
    if (rights !== undefined) {
      for (let position = 0; position < rights.length; position++) {
        const candidate = rights[position];
        for (const item of make(
          makeRule("congruence_lr", [wrapped, subterm, candidate]),
          [equal(exprs, subterm, candidate)],
          [[exprs.apply(wrapped, candidate)]],
        )) {
          items.push(item);
        }
      }
    }
    if (lefts !== undefined) {
      for (let position = 0; position < lefts.length; position++) {
        const candidate = lefts[position];
        for (const item of make(
          makeRule("congruence_rl", [wrapped, subterm, candidate]),
          [equal(exprs, candidate, subterm)],
          [[exprs.apply(wrapped, candidate)]],
        )) {
          items.push(item);
        }
      }
    }
    return items;
  };

  if (isInTerm && index.isMember(term)) {
    const replaced = fill(TRUE);
    return make(
      makeRule("trueistrue", [formula, term, replaced, getLambda(), term]),
      [term],
      [[replaced]],
    );
  }
  if (isApp(term, "$notequiv", 2)) return [];
  if (isInTerm && (term.kind === "var" || term.kind === "app")) {
    const definition = index.getDefinition(term.symbol);
    if (definition !== undefined) {
      if (term.kind === "var") {
        if (definition.params.length !== 0) return [];
        const unfolded = fill(definition.body);
        return make(
          { name: "definition", definition, args: [formula, unfolded] },
          [],
          [[unfolded]],
        );
      }
      if (definition.params.length !== term.args.length) return [];
      const body = exprs.substituteSecondOrder(
        definition.params.map((param, position) => [param, term.args[position]]),
        definition.body,
      );
      if (body === undefined) throw new TlaZenonError("Zenon: higher-order definition");
      const unfolded = fill(body);
      return make({ name: "definition", definition, args: [formula, unfolded] }, [], [[unfolded]]);
    }
  }
  if (isApp(term, "TLA.fapply", 2)) {
    const fcn = term.args[0];
    const argument = term.args[1];
    if (isApp(fcn, "TLA.Fcn", 2) && fcn.args[1].kind === "lam") {
      const body = fcn.args[1];
      const outside = exprs.enot(member(exprs, argument, fcn.args[0]));
      const applied = fill(exprs.substitute([[body.args[0], argument]], body.args[1]));
      return make(
        makeRule("fapplyfcn", [
          formula,
          outside,
          applied,
          getLambda(),
          fcn.args[0],
          body,
          argument,
        ]),
        [],
        [[outside], [applied]],
      );
    }
    if (isApp(fcn, "TLA.except", 3)) {
      const base = fcn.args[0];
      const point = fcn.args[1];
      const value = fcn.args[2];
      const inDomain = member(exprs, argument, domain(exprs, base));
      const pointEquality = equal(exprs, point, argument);
      const changed = fill(value);
      const pointInequality = exprs.enot(equal(exprs, point, argument));
      const unchanged = fill(fapply(exprs, base, argument));
      const outside = exprs.enot(inDomain);
      return make(
        makeRule("fapplyexcept", [
          formula,
          inDomain,
          pointEquality,
          changed,
          inDomain,
          pointInequality,
          unchanged,
          outside,
          getLambda(),
          base,
          point,
          value,
          argument,
        ]),
        [],
        [[inDomain, pointEquality, changed], [inDomain, pointInequality, unchanged], [outside]],
      );
    }
    if (isApp(fcn, "TLA.tuple") && isInOneTo(argument, fcn.args.length)) {
      const component = fcn.args[(getNaturalConstant(argument) ?? 0) - 1];
      const replaced = fill(component);
      return make(
        makeRule("tuple_access", [formula, replaced, getLambda(), term, component]),
        [],
        [[replaced]],
      );
    }
    if (isApp(fcn, "TLA.record")) {
      const field = getPairs(fcn.args).find((pair) => pair[0] === argument);
      if (field === undefined) return [];
      const replaced = fill(field[1]);
      return make(
        makeRule("record_access", [formula, replaced, getLambda(), term, field[1]]),
        [],
        [[replaced]],
      );
    }
  }
  if (isApp(term, "TLA.DOMAIN", 1)) {
    const fcn = term.args[0];
    if (isApp(fcn, "TLA.Fcn", 2)) {
      const replaced = fill(fcn.args[0]);
      return make(
        makeRule("domain_fcn", [formula, replaced, getLambda(), fcn.args[0], fcn.args[1]]),
        [],
        [[replaced]],
      );
    }
    if (isApp(fcn, "TLA.except", 3)) {
      const replaced = fill(domain(exprs, fcn.args[0]));
      return make(
        makeRule("domain_except", [
          formula,
          replaced,
          getLambda(),
          fcn.args[0],
          fcn.args[1],
          fcn.args[2],
        ]),
        [],
        [[replaced]],
      );
    }
    if (isApp(fcn, "TLA.record")) {
      const labels = exprs.eapp(
        "TLA.set",
        getPairs(fcn.args).map((pair) => pair[0]),
      );
      const replaced = fill(labels);
      return make(
        makeRule("record_domain", [formula, replaced, getLambda(), term, labels]),
        [],
        [[replaced]],
      );
    }
    return makeHoleRewrites("TLA.DOMAIN", ["TLA.Fcn", "TLA.except", "TLA.record"], fcn);
  }
  if (isInTerm) {
    if (term.kind === "not")
      return makeBoolCase((prefix) => makeRule("boolcase_not", [...prefix, term.args[0]]));
    if (term.kind === "and")
      return makeBoolCase((prefix) => makeRule("boolcase_and", [...prefix, ...term.args]));
    if (term.kind === "or")
      return makeBoolCase((prefix) => makeRule("boolcase_or", [...prefix, ...term.args]));
    if (term.kind === "imply")
      return makeBoolCase((prefix) => makeRule("boolcase_imply", [...prefix, ...term.args]));
    if (term.kind === "equiv")
      return makeBoolCase((prefix) => makeRule("boolcase_equiv", [...prefix, ...term.args]));
    if (isRelation(term) && term.symbol === "=")
      return makeBoolCase((prefix) =>
        makeRule("boolcase_equal", [...prefix, term.args[0], term.args[1]]),
      );
    if (term.kind === "all" || term.kind === "ex") {
      const predicate = exprs.elam(term.args[0], term.symbol, term.args[1]);
      return makeBoolCase((prefix) =>
        makeRule(term.kind === "all" ? "boolcase_all" : "boolcase_ex", [...prefix, predicate]),
      );
    }
  }
  if (isApp(term, "TLA.cond", 3)) {
    const condition = term.args[0];
    const whenTrue = term.args[1];
    const whenFalse = term.args[2];
    if (condition.kind === "true") {
      const replaced = fill(whenTrue);
      return make(
        makeRule("iftrue", [formula, replaced, getLambda(), whenTrue, whenFalse]),
        [],
        [[replaced]],
      );
    }
    if (condition.kind === "false") {
      const replaced = fill(whenFalse);
      return make(
        makeRule("iffalse", [formula, replaced, getLambda(), whenTrue, whenFalse]),
        [],
        [[replaced]],
      );
    }
    const thenBranch = fill(whenTrue);
    const negated = exprs.enot(condition);
    const elseBranch = fill(whenFalse);
    return make(
      makeRule("ifthenelse", [
        formula,
        condition,
        thenBranch,
        negated,
        elseBranch,
        getLambda(),
        condition,
        whenTrue,
        whenFalse,
      ]),
      [],
      [
        [condition, thenBranch],
        [negated, elseBranch],
      ],
    );
  }
  if (isApp(term, "TLA.CASE")) {
    const branches = getCaseBranches(exprs, fill, term.args, TRUE);
    return make(makeRule("case", [formula, getLambda(), ...branches.flat()]), [formula], branches);
  }
  if (term.kind === "tau" && !hasExistential(exprs, index, term)) {
    const exists = exprs.eex(term.args[0], term.symbol, term.args[1]);
    return make(makeRule("cut", [exists]), [], [[exists], [exprs.enot(exists)]]);
  }
  if (isApp(term, "TLA.Len", 1)) {
    const sequence = term.args[0];
    if (isApp(sequence, "TLA.tuple")) {
      const length = makeNatural(exprs, sequence.args.length);
      const replaced = fill(length);
      return make(
        makeRule("tuple_len", [formula, replaced, getLambda(), term, length]),
        [],
        [[replaced]],
      );
    }
    return makeHoleRewrites("TLA.Len", ["TLA.tuple"], sequence);
  }
  if (isApp(term, "TLA.isASeq", 1))
    return makeHoleRewrites("TLA.isASeq", ["TLA.tuple"], term.args[0]);
  if (isApp(term, "TLA.in", 2)) {
    const set = term.args[1];
    return makeHoleRewrites("TLA.in", set.kind === "var" ? [] : SET_HEADS, set, term.args[0]);
  }
  if (isApp(term, "TLA.isAFcn", 1))
    return makeHoleRewrites(
      "TLA.isAFcn",
      ["TLA.Fcn", "TLA.except", "TLA.oneArg", "TLA.extend", "TLA.record"],
      term.args[0],
    );
  return [];
};

const hasExistential = (exprs: Expressions, index: Index, choice: BinderExpr) => {
  const body = choice.args[1];
  if (body.kind === "not")
    return (
      index.isMember(exprs.eex(choice.args[0], choice.symbol, body)) ||
      index.isMember(exprs.enot(exprs.eall(choice.args[0], choice.symbol, body.args[0])))
    );
  return index.isMember(exprs.eex(choice.args[0], choice.symbol, body));
};

const findRewrites = (
  context: TlaContext,
  isInTerm: boolean,
  formula: Expr,
  steps: FrameStep[],
  holeIndex: number,
  term: Expr,
  make: MakeRewrite,
): Item[] => {
  const local = getRewrites(context, isInTerm, formula, steps, holeIndex, term, make);
  if (local.length > 0) return local;
  if (isApp(term, "$notequiv", 2)) return [];
  if (term.kind === "app") {
    for (let position = 0; position < term.args.length; position++) {
      steps.push({
        kind: "app",
        symbol: term.symbol,
        symbolId: term.symbolId,
        args: term.args,
        position,
      });
      const found = findRewrites(
        context,
        true,
        formula,
        steps,
        holeIndex,
        term.args[position],
        make,
      );
      steps.pop();
      if (found.length > 0) return found;
    }
    return [];
  }
  if (term.kind === "not") {
    steps.push({ kind: "not" });
    const found = findRewrites(context, false, formula, steps, holeIndex, term.args[0], make);
    steps.pop();
    return found;
  }
  return [];
};

export const getRewriteNodes = (context: TlaContext, formula: Expr, goalness: number): Item[] => {
  const exprs = context.exprs;
  const make: MakeRewrite = (rule, added, branches) => {
    const node: Node = {
      conclusions: rule.name === "cut" ? added : [formula, ...added],
      rule,
      priority: "arity",
      goalness,
      branches,
    };
    return rule.name === "ifthenelse" ? [node, "stop"] : [node];
  };
  const holeIndex = exprs.reserveVar();
  return findRewrites(context, false, formula, [], holeIndex, formula, make);
};
