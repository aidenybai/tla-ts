import { TlaZenonError } from "../../../errors";
import {
  FALSE,
  IN_ID,
  isApp,
  type BinderExpr,
  type Expr,
  type Expressions,
  type FrameStep,
  type PathLambdaHandle,
  TRUE,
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

const SET_HEADS: ReadonlySet<string> = new Set([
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
]);
const DOMAIN_HEADS: ReadonlySet<string> = new Set(["TLA.Fcn", "TLA.except", "TLA.record"]);
const TUPLE_HEADS: ReadonlySet<string> = new Set(["TLA.tuple"]);
const FCN_HEADS: ReadonlySet<string> = new Set([
  "TLA.Fcn",
  "TLA.except",
  "TLA.oneArg",
  "TLA.extend",
  "TLA.record",
]);
const EMPTY_ITEMS: Item[] = [];

const fillPath = (exprs: Expressions, steps: readonly FrameStep[], inner: Expr): Expr => {
  let current = inner;
  for (let index = steps.length - 1; index >= 0; index--) {
    const step = steps[index];
    if (step.kind === "not") current = exprs.enot(current);
    else if (step.args.length === 2) {
      current = exprs.eapp2ById(
        step.symbol,
        step.symbolId,
        step.position === 0 ? current : step.args[0],
        step.position === 1 ? current : step.args[1],
      );
    } else if (step.args.length === 1) {
      current = exprs.eapp1ById(step.symbol, step.symbolId, current);
    } else {
      const args = step.args.slice();
      args[step.position] = current;
      current = exprs.eapp(step.symbol, args);
    }
  }
  return current;
};

const filterGoodHeads = (
  raw: readonly Expr[] | undefined,
  heads: ReadonlySet<string> | undefined,
) => {
  if (raw === undefined || raw.length === 0) return undefined;
  let matches: Expr[] | undefined;
  for (let index = raw.length - 1; index >= 0; index--) {
    const other = raw[index];
    if (
      (other.kind === "app" || other.kind === "var") &&
      (heads === undefined || heads.has(other.symbol))
    ) {
      if (matches === undefined) matches = [other];
      else matches.push(other);
    }
  }
  return matches;
};

const makeBoolCase = (
  exprs: Expressions,
  formula: Expr,
  steps: readonly FrameStep[],
  lambdaHandle: PathLambdaHandle,
  term: Expr,
  make: MakeRewrite,
  getRule: (prefix: [Expr, Expr, Expr, Expr, Expr, Expr]) => Rule,
): Item[] => {
  const trueEquality = equal(exprs, term, TRUE);
  const whenTrue = fillPath(exprs, steps, TRUE);
  const falseEquality = equal(exprs, term, FALSE);
  const whenFalse = fillPath(exprs, steps, FALSE);
  return make(
    getRule([
      formula,
      trueEquality,
      whenTrue,
      falseEquality,
      whenFalse,
      exprs.materializeLambda(lambdaHandle),
    ]),
    [],
    [
      [trueEquality, whenTrue],
      [falseEquality, whenFalse],
    ],
  );
};

const STEP_STACK: FrameStep[] = [];

const makeHoleRewrites = (
  exprs: Expressions,
  index: Index,
  steps: FrameStep[],
  trieNode: number,
  make: MakeRewrite,
  symbol: string,
  symbolId: number,
  termArgs: readonly Expr[],
  heads: ReadonlySet<string> | undefined,
  subterm: Expr,
  position: number,
): Item[] => {
  const innerIndex = exprs.reserveVar();
  steps.push({ kind: "app", symbol, symbolId, args: termArgs, position });
  const childTrie = exprs.stepPathApp(trieNode, symbolId, termArgs, position, steps, innerIndex);
  const wrappedHandle =
    childTrie >= 0 ? exprs.getPathHandle(childTrie) : exprs.registerPathLambda(steps, innerIndex);
  steps.pop();
  const rights = filterGoodHeads(index.getEqualRightRaw(subterm), heads);
  const lefts = filterGoodHeads(index.getEqualLeftRaw(subterm), heads);
  if (rights === undefined && lefts === undefined) return EMPTY_ITEMS;
  const wrapped = exprs.materializeLambda(wrappedHandle);
  const items: Item[] = [];
  if (rights !== undefined) {
    for (let idx = 0; idx < rights.length; idx++) {
      const candidate = rights[idx];
      const generated = make(
        makeRule("congruence_lr", [wrapped, subterm, candidate]),
        [equal(exprs, subterm, candidate)],
        [[exprs.apply(wrapped, candidate)]],
      );
      for (let itemIndex = 0; itemIndex < generated.length; itemIndex++) {
        items.push(generated[itemIndex]);
      }
    }
  }
  if (lefts !== undefined) {
    for (let idx = 0; idx < lefts.length; idx++) {
      const candidate = lefts[idx];
      const generated = make(
        makeRule("congruence_rl", [wrapped, subterm, candidate]),
        [equal(exprs, candidate, subterm)],
        [[exprs.apply(wrapped, candidate)]],
      );
      for (let itemIndex = 0; itemIndex < generated.length; itemIndex++) {
        items.push(generated[itemIndex]);
      }
    }
  }
  return items;
};

const getRewrites = (
  context: TlaContext,
  isInTerm: boolean,
  formula: Expr,
  steps: FrameStep[],
  trieNode: number,
  holeIndex: number,
  term: Expr,
  make: MakeRewrite,
): Item[] => {
  const exprs = context.exprs;
  const index = context.index;
  const lambdaHandle =
    trieNode >= 0 ? exprs.getPathHandle(trieNode) : exprs.registerPathLambda(steps, holeIndex);

  if (isInTerm && index.isMember(term)) {
    const replaced = fillPath(exprs, steps, TRUE);
    return make(
      makeRule("trueistrue", [
        formula,
        term,
        replaced,
        exprs.materializeLambda(lambdaHandle),
        term,
      ]),
      [term],
      [[replaced]],
    );
  }
  switch (term.kind) {
    case "var": {
      if (isInTerm) {
        const definition = index.getDefinitionById(term.symbolId);
        if (definition !== undefined) {
          if (definition.params.length !== 0) return EMPTY_ITEMS;
          const unfolded = fillPath(exprs, steps, definition.body);
          return make(
            { name: "definition", definition, args: [formula, unfolded] },
            [],
            [[unfolded]],
          );
        }
      }
      return EMPTY_ITEMS;
    }
    case "app": {
      if (term.symbol === "$notequiv" && term.args.length === 2) return EMPTY_ITEMS;
      if (isInTerm) {
        const definition = index.getDefinitionById(term.symbolId);
        if (definition !== undefined) {
          if (definition.params.length !== term.args.length) return EMPTY_ITEMS;
          const body = exprs.substituteSecondOrder(
            definition.params.map((param, position) => [param, term.args[position]]),
            definition.body,
          );
          if (body === undefined) throw new TlaZenonError("Zenon: higher-order definition");
          const unfolded = fillPath(exprs, steps, body);
          return make(
            { name: "definition", definition, args: [formula, unfolded] },
            [],
            [[unfolded]],
          );
        }
      }
      switch (term.symbol) {
        case "TLA.fapply": {
          if (term.args.length !== 2) return EMPTY_ITEMS;
          const fcn = term.args[0];
          const argument = term.args[1];
          if (isApp(fcn, "TLA.Fcn", 2) && fcn.args[1].kind === "lam") {
            const body = fcn.args[1];
            const outside = exprs.enot(member(exprs, argument, fcn.args[0]));
            const applied = fillPath(
              exprs,
              steps,
              exprs.substituteOne(body.args[0], argument, body.args[1]),
            );
            return make(
              makeRule("fapplyfcn", [
                formula,
                outside,
                applied,
                exprs.materializeLambda(lambdaHandle),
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
            const changed = fillPath(exprs, steps, value);
            const pointInequality = exprs.enot(equal(exprs, point, argument));
            const unchanged = fillPath(exprs, steps, fapply(exprs, base, argument));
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
                exprs.materializeLambda(lambdaHandle),
                base,
                point,
                value,
                argument,
              ]),
              [],
              [
                [inDomain, pointEquality, changed],
                [inDomain, pointInequality, unchanged],
                [outside],
              ],
            );
          }
          if (isApp(fcn, "TLA.tuple") && isInOneTo(argument, fcn.args.length)) {
            const component = fcn.args[(getNaturalConstant(argument) ?? 0) - 1];
            const replaced = fillPath(exprs, steps, component);
            return make(
              makeRule("tuple_access", [
                formula,
                replaced,
                exprs.materializeLambda(lambdaHandle),
                term,
                component,
              ]),
              [],
              [[replaced]],
            );
          }
          if (isApp(fcn, "TLA.record")) {
            const field = getPairs(fcn.args).find((pair) => pair[0] === argument);
            if (field === undefined) return EMPTY_ITEMS;
            const replaced = fillPath(exprs, steps, field[1]);
            return make(
              makeRule("record_access", [
                formula,
                replaced,
                exprs.materializeLambda(lambdaHandle),
                term,
                field[1],
              ]),
              [],
              [[replaced]],
            );
          }
          return EMPTY_ITEMS;
        }
        case "TLA.DOMAIN": {
          if (term.args.length !== 1) return EMPTY_ITEMS;
          const fcn = term.args[0];
          if (isApp(fcn, "TLA.Fcn", 2)) {
            const replaced = fillPath(exprs, steps, fcn.args[0]);
            return make(
              makeRule("domain_fcn", [
                formula,
                replaced,
                exprs.materializeLambda(lambdaHandle),
                fcn.args[0],
                fcn.args[1],
              ]),
              [],
              [[replaced]],
            );
          }
          if (isApp(fcn, "TLA.except", 3)) {
            const replaced = fillPath(exprs, steps, domain(exprs, fcn.args[0]));
            return make(
              makeRule("domain_except", [
                formula,
                replaced,
                exprs.materializeLambda(lambdaHandle),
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
            const replaced = fillPath(exprs, steps, labels);
            return make(
              makeRule("record_domain", [
                formula,
                replaced,
                exprs.materializeLambda(lambdaHandle),
                term,
                labels,
              ]),
              [],
              [[replaced]],
            );
          }
          return makeHoleRewrites(
            exprs,
            index,
            steps,
            trieNode,
            make,
            "TLA.DOMAIN",
            term.symbolId,
            term.args,
            DOMAIN_HEADS,
            fcn,
            0,
          );
        }
        case "=": {
          if (isInTerm && term.args.length === 2) {
            return makeBoolCase(exprs, formula, steps, lambdaHandle, term, make, (prefix) =>
              makeRule("boolcase_equal", [...prefix, term.args[0], term.args[1]]),
            );
          }
          return EMPTY_ITEMS;
        }
        case "TLA.cond": {
          if (term.args.length !== 3) return EMPTY_ITEMS;
          const condition = term.args[0];
          const whenTrue = term.args[1];
          const whenFalse = term.args[2];
          if (condition.kind === "true") {
            const replaced = fillPath(exprs, steps, whenTrue);
            return make(
              makeRule("iftrue", [
                formula,
                replaced,
                exprs.materializeLambda(lambdaHandle),
                whenTrue,
                whenFalse,
              ]),
              [],
              [[replaced]],
            );
          }
          if (condition.kind === "false") {
            const replaced = fillPath(exprs, steps, whenFalse);
            return make(
              makeRule("iffalse", [
                formula,
                replaced,
                exprs.materializeLambda(lambdaHandle),
                whenTrue,
                whenFalse,
              ]),
              [],
              [[replaced]],
            );
          }
          const thenBranch = fillPath(exprs, steps, whenTrue);
          const negated = exprs.enot(condition);
          const elseBranch = fillPath(exprs, steps, whenFalse);
          return make(
            makeRule("ifthenelse", [
              formula,
              condition,
              thenBranch,
              negated,
              elseBranch,
              exprs.materializeLambda(lambdaHandle),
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
        case "TLA.CASE": {
          const fill = (inner: Expr) => fillPath(exprs, steps, inner);
          const branches = getCaseBranches(exprs, fill, term.args, TRUE);
          return make(
            makeRule("case", [formula, exprs.materializeLambda(lambdaHandle), ...branches.flat()]),
            [formula],
            branches,
          );
        }
        case "TLA.Len": {
          if (term.args.length !== 1) return EMPTY_ITEMS;
          const sequence = term.args[0];
          if (isApp(sequence, "TLA.tuple")) {
            const length = makeNatural(exprs, sequence.args.length);
            const replaced = fillPath(exprs, steps, length);
            return make(
              makeRule("tuple_len", [
                formula,
                replaced,
                exprs.materializeLambda(lambdaHandle),
                term,
                length,
              ]),
              [],
              [[replaced]],
            );
          }
          return makeHoleRewrites(
            exprs,
            index,
            steps,
            trieNode,
            make,
            "TLA.Len",
            term.symbolId,
            term.args,
            TUPLE_HEADS,
            sequence,
            0,
          );
        }
        case "TLA.isASeq":
          return term.args.length === 1
            ? makeHoleRewrites(
                exprs,
                index,
                steps,
                trieNode,
                make,
                "TLA.isASeq",
                term.symbolId,
                term.args,
                TUPLE_HEADS,
                term.args[0],
                0,
              )
            : EMPTY_ITEMS;
        case "TLA.in": {
          if (term.args.length !== 2) return EMPTY_ITEMS;
          const set = term.args[1];
          return makeHoleRewrites(
            exprs,
            index,
            steps,
            trieNode,
            make,
            "TLA.in",
            IN_ID,
            term.args,
            set.kind === "var" ? undefined : SET_HEADS,
            set,
            1,
          );
        }
        case "TLA.isAFcn":
          return term.args.length === 1
            ? makeHoleRewrites(
                exprs,
                index,
                steps,
                trieNode,
                make,
                "TLA.isAFcn",
                term.symbolId,
                term.args,
                FCN_HEADS,
                term.args[0],
                0,
              )
            : EMPTY_ITEMS;
        default:
          return EMPTY_ITEMS;
      }
    }
    case "not":
      return isInTerm
        ? makeBoolCase(exprs, formula, steps, lambdaHandle, term, make, (prefix) =>
            makeRule("boolcase_not", [...prefix, term.args[0]]),
          )
        : EMPTY_ITEMS;
    case "and":
      return isInTerm
        ? makeBoolCase(exprs, formula, steps, lambdaHandle, term, make, (prefix) =>
            makeRule("boolcase_and", [...prefix, ...term.args]),
          )
        : EMPTY_ITEMS;
    case "or":
      return isInTerm
        ? makeBoolCase(exprs, formula, steps, lambdaHandle, term, make, (prefix) =>
            makeRule("boolcase_or", [...prefix, ...term.args]),
          )
        : EMPTY_ITEMS;
    case "imply":
      return isInTerm
        ? makeBoolCase(exprs, formula, steps, lambdaHandle, term, make, (prefix) =>
            makeRule("boolcase_imply", [...prefix, ...term.args]),
          )
        : EMPTY_ITEMS;
    case "equiv":
      return isInTerm
        ? makeBoolCase(exprs, formula, steps, lambdaHandle, term, make, (prefix) =>
            makeRule("boolcase_equiv", [...prefix, ...term.args]),
          )
        : EMPTY_ITEMS;
    case "all":
    case "ex":
      if (isInTerm) {
        const predicate = exprs.elam(term.args[0], term.symbol, term.args[1]);
        return makeBoolCase(exprs, formula, steps, lambdaHandle, term, make, (prefix) =>
          makeRule(term.kind === "all" ? "boolcase_all" : "boolcase_ex", [...prefix, predicate]),
        );
      }
      return EMPTY_ITEMS;
    case "tau":
      if (!hasExistential(exprs, index, term)) {
        const exists = exprs.eex(term.args[0], term.symbol, term.args[1]);
        return make(makeRule("cut", [exists]), [], [[exists], [exprs.enot(exists)]]);
      }
      return EMPTY_ITEMS;
    default:
      return EMPTY_ITEMS;
  }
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

const NOT_STEP: FrameStep = { kind: "not" };

const findRewrites = (
  context: TlaContext,
  isInTerm: boolean,
  formula: Expr,
  steps: FrameStep[],
  trieNode: number,
  holeIndex: number,
  term: Expr,
  make: MakeRewrite,
): Item[] => {
  const local = getRewrites(context, isInTerm, formula, steps, trieNode, holeIndex, term, make);
  if (local.length > 0) return local;
  if (term.kind === "app") {
    if (term.symbol === "$notequiv" && term.args.length === 2) return EMPTY_ITEMS;
    const exprs = context.exprs;
    const args = term.args;
    const length = args.length;
    for (let position = 0; position < length; position++) {
      steps.push({ kind: "app", symbol: term.symbol, symbolId: term.symbolId, args, position });
      const childTrie = exprs.stepPathApp(
        trieNode,
        term.symbolId,
        args,
        position,
        steps,
        holeIndex,
      );
      const found = findRewrites(
        context,
        true,
        formula,
        steps,
        childTrie,
        holeIndex,
        args[position],
        make,
      );
      steps.pop();
      if (found.length > 0) return found;
    }
    return EMPTY_ITEMS;
  }
  if (term.kind === "not") {
    steps.push(NOT_STEP);
    const childTrie = context.exprs.stepPathNot(trieNode, steps, holeIndex);
    const found = findRewrites(
      context,
      false,
      formula,
      steps,
      childTrie,
      holeIndex,
      term.args[0],
      make,
    );
    steps.pop();
    return found;
  }
  return EMPTY_ITEMS;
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
  const rootTrie = exprs.getRootPathTrie(holeIndex);
  STEP_STACK.length = 0;
  return findRewrites(context, false, formula, STEP_STACK, rootTrie, holeIndex, formula, make);
};
