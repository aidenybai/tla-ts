import { TlapmBugError, TlaProverError } from "../../errors";
import {
  adjoin,
  adjoinAll,
  applyBuiltin,
  getBoundedFresh,
  getBoundFresh,
  getFresh,
  getLocalDefn,
  getParamFresh,
  getScopeAt,
  type Bound,
  type Defn,
  type Expr,
  type Hyp,
  type Level,
  type Param,
  type Scope,
  type Sequent,
} from "../../obligations/expression";
import { getLevelInfo } from "../../obligations/levels";
import { shiftExpr } from "../../obligations/substitution";

interface Declaration {
  name: string;
  kind: Level | "Variable" | "Definition";
  level: number;
}

interface Binder {
  name: string;
  domain: Expr | undefined;
  body: Expr;
}

const RANKS: Partial<Record<Declaration["kind"], number>> = {
  Constant: 0,
  State: 1,
  Action: 2,
  Temporal: 3,
};

// The lists match item by item, and tlapm compares the items before it finds a missing one.
const isPairwise = <Item>(
  left: Item[],
  right: Item[],
  isSameItem: (left: Item, right: Item) => boolean,
) =>
  left.every((item, index) => index < right.length && isSameItem(item, right[index])) &&
  left.length === right.length;

const getSortedFields = (fields: { name: string; value: Expr }[]) =>
  [...new Map(fields.toReversed().map((field) => [field.name, field.value]))].toSorted(
    (first, second) => (first[0] < second[0] ? -1 : 1),
  );

const getDeclaration = (hypScope: Scope): Declaration => {
  const hyp = hypScope.hyp;
  if (hyp.kind === "Fresh")
    return { name: hyp.name, kind: hyp.level, level: RANKS[hyp.level] ?? -1 };
  if (hyp.kind === "Flex") return { name: hyp.name, kind: "Variable", level: 1 };
  if (hyp.kind === "Defn" && hyp.definition.kind === "Operator") {
    const level = getLevelInfo(hypScope.rest, hyp.definition.body).level;
    return { name: hyp.definition.name, kind: "Definition", level };
  }
  throw new TlapmBugError();
};

const bindBounds = (scope: Scope | undefined, bounds: Bound[]) =>
  adjoinAll(scope, bounds.map(getBoundFresh));

const bindParams = (scope: Scope | undefined, params: Param[]) =>
  adjoinAll(scope, params.map(getParamFresh));

const bindDefinitions = (scope: Scope | undefined, definitions: Defn[]) =>
  adjoinAll(scope, definitions.map(getLocalDefn));

const bindFlexible = (scope: Scope | undefined, names: string[]) =>
  adjoinAll(
    scope,
    names.map((name) => ({ kind: "Flex", name })),
  );

const compare = (
  renaming: Map<Scope, Scope>,
  sharedScope: Scope | undefined,
  factScope: Scope | undefined,
  goalScope: Scope | undefined,
  fact: Expr,
  goal: Expr,
  isExact = true,
) => {
  const sharedSize = sharedScope?.size ?? 0;
  const factSize = factScope?.size ?? 0;

  const isSameIndex = (
    leftScope: Scope | undefined,
    rightScope: Scope | undefined,
    leftIndex: number,
    rightIndex: number,
  ) => {
    const binders = (leftScope?.size ?? 0) - factSize;
    // Deviation from tlapm: LevelComparison can prove a false goal if it matches bound variables by name.
    if (isExact && (leftIndex <= binders || rightIndex <= binders)) return leftIndex === rightIndex;
    const source = getScopeAt(leftScope, leftIndex - 1);
    const target = getScopeAt(rightScope, rightIndex - 1);
    if (!source || !target) throw new TlapmBugError();
    if (isExact && source.size <= sharedSize) return source === target;
    const renamed = renaming.get(source);
    if (renamed) return renamed === target;
    const left = getDeclaration(source);
    const right = getDeclaration(target);
    const rightRank = RANKS[right.kind];
    const isInstance =
      left.kind === "Variable"
        ? right.kind === "Variable" && left.name === right.name && target.size > sharedSize
        : left.kind !== "Definition" &&
          ((rightRank !== undefined && rightRank <= left.level) ||
            (right.kind === "Definition" && right.level <= left.level));
    if (isInstance) renaming.set(source, target);
    return isInstance;
  };

  const isSameDefinition = (
    leftScope: Scope | undefined,
    rightScope: Scope | undefined,
    left: Defn,
    right: Defn,
  ): boolean => {
    if (
      (left.kind === "Operator" && right.kind === "Operator") ||
      (left.kind === "Bpragma" && right.kind === "Bpragma")
    ) {
      return isSame(leftScope, rightScope, left.body, right.body);
    }
    if (left.kind !== "Instance" || right.kind !== "Instance") return false;
    const leftArgs = left.instance.args;
    const rightArgs = right.instance.args;
    const bindArgs = (scope: Scope | undefined, args: string[]) =>
      adjoinAll(
        scope,
        args.map((name) => getFresh(name, "Unknown")),
      );
    const getFields = (definition: typeof left.instance) =>
      getSortedFields(
        definition.substitutions.map((entry) => ({ name: entry.name, value: entry.expression })),
      );
    return (
      isPairwise(leftArgs, rightArgs, (leftArg, rightArg) => leftArg === rightArg) &&
      left.instance.module === right.instance.module &&
      isSameFields(
        bindArgs(leftScope, leftArgs),
        bindArgs(rightScope, rightArgs),
        getFields(left.instance),
        getFields(right.instance),
      )
    );
  };

  const isSameFields = (
    leftScope: Scope | undefined,
    rightScope: Scope | undefined,
    left: [string, Expr][],
    right: [string, Expr][],
  ) =>
    isPairwise(
      left,
      right,
      (leftField, rightField) =>
        leftField[0] === rightField[0] &&
        isSame(leftScope, rightScope, leftField[1], rightField[1]),
    );

  const isSameBounds = (
    leftScope: Scope | undefined,
    rightScope: Scope | undefined,
    left: Bound[],
    right: Bound[],
  ) =>
    isPairwise(left, right, (leftBound, rightBound) => {
      if (leftBound.level !== rightBound.level) return false;
      const leftDomain = leftBound.domain;
      const rightDomain = rightBound.domain;
      if (leftDomain.kind === "Domain" && rightDomain.kind === "Domain") {
        return isSame(leftScope, rightScope, leftDomain.expression, rightDomain.expression);
      }
      return leftDomain.kind === rightDomain.kind && leftDomain.kind !== "Domain";
    });

  const isSameHyp = (
    leftScope: Scope | undefined,
    rightScope: Scope | undefined,
    left: Hyp,
    right: Hyp,
  ) => {
    if (left.kind === "Fresh" && right.kind === "Fresh") {
      if (left.level !== right.level || left.shape !== right.shape) return false;
      if (left.domain && right.domain) {
        return isSame(leftScope, rightScope, left.domain, right.domain);
      }
      return !left.domain && !right.domain;
    }
    if (left.kind === "Flex" && right.kind === "Flex") return true;
    if (left.kind === "Defn" && right.kind === "Defn") {
      return (
        isSameDefinition(leftScope, rightScope, left.definition, right.definition) &&
        left.isLocal === right.isLocal
      );
    }
    if (left.kind === "Fact" && right.kind === "Fact") {
      return isSame(leftScope, rightScope, left.expression, right.expression);
    }
    return false;
  };

  const isSameContext = (
    givenLeftScope: Scope | undefined,
    givenRightScope: Scope | undefined,
    givenLeft: Hyp[],
    givenRight: Hyp[],
  ): boolean => {
    let leftScope = givenLeftScope;
    let rightScope = givenRightScope;
    let left = givenLeft;
    let right = givenRight;
    for (;;) {
      if (left.length === 0 || right.length === 0) return left.length === right.length;
      if (!isSameHyp(leftScope, rightScope, left[0], right[0])) return false;
      leftScope = adjoin(leftScope, left[0]);
      rightScope = adjoin(rightScope, right[0]);
      left = left.slice(1);
      right = right.slice(1);
    }
  };

  const isSameBinder = (
    leftScope: Scope | undefined,
    rightScope: Scope | undefined,
    left: Binder,
    right: Binder,
  ) => {
    if (!left.domain || !right.domain) {
      return (
        !left.domain &&
        !right.domain &&
        isSame(
          adjoin(leftScope, getFresh(left.name, "Constant")),
          adjoin(rightScope, getFresh(right.name, "Constant")),
          left.body,
          right.body,
        )
      );
    }
    return (
      isSame(leftScope, rightScope, left.domain, right.domain) &&
      isSame(
        adjoin(leftScope, getBoundedFresh(left.name, left.domain)),
        adjoin(rightScope, getBoundedFresh(right.name, right.domain)),
        left.body,
        right.body,
      )
    );
  };

  const isSame = (
    leftScope: Scope | undefined,
    rightScope: Scope | undefined,
    left: Expr,
    right: Expr,
  ): boolean => {
    if (left.kind === "Parens") return isSame(leftScope, rightScope, left.expression, right);
    if (right.kind === "Parens") return isSame(leftScope, rightScope, left, right.expression);
    const recurse = (leftInner: Expr, rightInner: Expr) =>
      isSame(leftScope, rightScope, leftInner, rightInner);
    const recurseList = (leftInner: Expr[], rightInner: Expr[]) =>
      isPairwise(leftInner, rightInner, recurse);
    switch (left.kind) {
      case "Ix":
        return right.kind === "Ix" && isSameIndex(leftScope, rightScope, left.index, right.index);
      case "Opaque":
        return right.kind === "Opaque" && left.name === right.name;
      case "Internal":
        return right.kind === "Internal" && left.builtin === right.builtin;
      case "Lambda":
        return (
          right.kind === "Lambda" &&
          left.params.length === right.params.length &&
          isSame(
            bindParams(leftScope, left.params),
            bindParams(rightScope, right.params),
            left.body,
            right.body,
          )
        );
      case "Apply":
        return (
          right.kind === "Apply" &&
          recurse(left.operator, right.operator) &&
          recurseList(left.args, right.args)
        );
      case "Sequent":
        return (
          right.kind === "Sequent" &&
          isSameContext(leftScope, rightScope, left.sequent.context, right.sequent.context) &&
          isSame(
            adjoinAll(leftScope, left.sequent.context),
            adjoinAll(rightScope, right.sequent.context),
            left.sequent.active,
            right.sequent.active,
          )
        );
      case "Bang": {
        if (right.kind !== "Bang" || !recurse(left.expression, right.expression)) return false;
        const rightSelectors = right.selectors;
        const isPrefix = left.selectors.every((selector, index) => {
          const other = rightSelectors[index];
          if (!other) return true;
          if (selector.kind === "Number" && other.kind === "Number") {
            return selector.value === other.value;
          }
          if (selector.kind === "Instance" && other.kind === "Instance") {
            return recurseList(selector.args, other.args);
          }
          if (selector.kind === "Label" && other.kind === "Label") {
            return selector.label === other.label && recurseList(selector.args, other.args);
          }
          return selector.kind === other.kind;
        });
        if (isPrefix && left.selectors.length !== rightSelectors.length) {
          throw new TlapmBugError("Invalid_argument");
        }
        return isPrefix;
      }
      case "With":
        return right.kind === "With" && recurse(left.expression, right.expression);
      case "Let":
        return (
          right.kind === "Let" &&
          isPairwise(left.definitions, right.definitions, (leftDefinition, rightDefinition) =>
            isSameDefinition(leftScope, rightScope, leftDefinition, rightDefinition),
          ) &&
          isSame(
            bindDefinitions(leftScope, left.definitions),
            bindDefinitions(rightScope, right.definitions),
            left.body,
            right.body,
          )
        );
      case "If":
        return (
          right.kind === "If" &&
          recurse(left.condition, right.condition) &&
          recurse(left.consequent, right.consequent) &&
          recurse(left.alternative, right.alternative)
        );
      case "List":
        return (
          right.kind === "List" &&
          left.bullet === right.bullet &&
          recurseList(left.items, right.items)
        );
      case "Quant":
        return (
          right.kind === "Quant" &&
          left.quantifier === right.quantifier &&
          isSameBounds(leftScope, rightScope, left.bounds, right.bounds) &&
          isSame(
            bindBounds(leftScope, left.bounds),
            bindBounds(rightScope, right.bounds),
            left.body,
            right.body,
          )
        );
      case "Tquant":
        return (
          right.kind === "Tquant" &&
          left.quantifier === right.quantifier &&
          isPairwise(left.names, right.names, (leftName, rightName) => leftName === rightName) &&
          isSame(
            bindFlexible(leftScope, left.names),
            bindFlexible(rightScope, right.names),
            left.body,
            right.body,
          )
        );
      case "Choose":
      case "SetSt":
        return right.kind === left.kind && isSameBinder(leftScope, rightScope, left, right);
      case "SetOf":
        return (
          right.kind === "SetOf" &&
          isSame(
            bindBounds(leftScope, left.bounds),
            bindBounds(rightScope, right.bounds),
            left.element,
            right.element,
          ) &&
          isSameBounds(leftScope, rightScope, left.bounds, right.bounds)
        );
      case "SetEnum":
        return right.kind === "SetEnum" && recurseList(left.elements, right.elements);
      case "Arrow":
        return (
          right.kind === "Arrow" &&
          recurse(left.domain, right.domain) &&
          recurse(left.range, right.range)
        );
      case "Fcn":
        return (
          right.kind === "Fcn" &&
          isSameBounds(leftScope, rightScope, left.bounds, right.bounds) &&
          isSame(
            bindBounds(leftScope, left.bounds),
            bindBounds(rightScope, right.bounds),
            left.body,
            right.body,
          )
        );
      case "FcnApp":
        return (
          right.kind === "FcnApp" &&
          recurseList([left.function, ...left.args], [right.function, ...right.args])
        );
      case "Tuple":
        return right.kind === "Tuple" && recurseList(left.elements, right.elements);
      case "Product":
        return right.kind === "Product" && recurseList(left.factors, right.factors);
      case "Rect":
      case "Record":
        return (
          right.kind === left.kind &&
          isSameFields(
            leftScope,
            rightScope,
            getSortedFields(left.fields),
            getSortedFields(right.fields),
          )
        );
      case "Except":
        return (
          right.kind === "Except" &&
          recurse(left.function, right.function) &&
          isPairwise(
            left.specs,
            right.specs,
            (leftSpec, rightSpec) =>
              isPairwise(leftSpec.trail, rightSpec.trail, (leftPoint, rightPoint) => {
                if (leftPoint.kind === "Dot") {
                  return rightPoint.kind === "Dot" && leftPoint.field === rightPoint.field;
                }
                return (
                  rightPoint.kind === "Apply" &&
                  recurse(leftPoint.expression, rightPoint.expression)
                );
              }) && recurse(leftSpec.value, rightSpec.value),
          )
        );
      case "Dot":
        return (
          right.kind === "Dot" &&
          recurse(left.expression, right.expression) &&
          left.field === right.field
        );
      case "Sub":
      case "Tsub":
        return (
          right.kind === left.kind &&
          left.modal === right.modal &&
          recurse(left.action, right.action) &&
          recurse(left.subscript, right.subscript)
        );
      case "Fair":
        return (
          right.kind === "Fair" &&
          left.fairness === right.fairness &&
          recurse(left.subscript, right.subscript) &&
          recurse(left.action, right.action)
        );
      // Deviation from tlapm: LevelComparison can prove a false goal if it ignores later CASE arms.
      case "Case":
        return (
          right.kind === "Case" &&
          isPairwise(
            left.arms,
            right.arms,
            (leftArm, rightArm) =>
              recurse(leftArm.condition, rightArm.condition) &&
              recurse(leftArm.body, rightArm.body),
          ) &&
          (left.other && right.other
            ? recurse(left.other, right.other)
            : !left.other && !right.other)
        );
      case "String":
        return right.kind === "String" && left.value === right.value;
      case "Num":
        return (
          right.kind === "Num" && left.integer === right.integer && left.fraction === right.fraction
        );
      case "At":
        return right.kind === "At" && left.isExcept === right.isExcept;
    }
  };

  return isSame(factScope, goalScope, fact, goal);
};

interface ScopedFact {
  scope: Scope | undefined;
  expression: Expr;
}

const getConjuncts = (expression: Expr): Expr[] =>
  expression.kind === "List" && expression.bullet !== "Or"
    ? expression.items.flatMap(getConjuncts)
    : [expression];

const getScopedFacts = (scope: Scope | undefined, end: Scope | undefined) => {
  const facts: ScopedFact[] = [];
  for (let current = scope; current && current !== end; current = current.rest) {
    const hyp = current.hyp;
    if (hyp.kind === "Fact") {
      for (const expression of getConjuncts(hyp.expression))
        facts.push({ scope: current.rest, expression });
    }
    if (hyp.kind === "Fresh" && hyp.domain) {
      facts.push({
        scope: current,
        expression: applyBuiltin(
          "Mem",
          [{ kind: "Ix", index: 1 }, shiftExpr(1, hyp.domain)],
          hyp.domain,
        ),
      });
    }
  }
  return facts;
};

type Renaming = Map<Scope, Scope>;

const listTargets = (choices: Renaming[]) => {
  const targets = new Map<Scope, Set<Scope>>();
  for (const choice of choices) {
    for (const [name, target] of choice) {
      const known = targets.get(name);
      if (known) known.add(target);
      else targets.set(name, new Set([target]));
    }
  }
  return targets;
};

const listCommonTargets = (choicesByPremise: Renaming[][]) => {
  const common = new Map<Scope, Set<Scope>>();
  for (const choices of choicesByPremise) {
    for (const [name, targets] of listTargets(choices))
      common.set(name, common.get(name)?.intersection(targets) ?? targets);
  }
  return common;
};

const dropConflicts = (choicesByPremise: Renaming[][]) => {
  for (let current = choicesByPremise; ;) {
    const common = listCommonTargets(current);
    const kept = current.map((choices) =>
      choices.filter((choice) =>
        choice.entries().every((entry) => common.get(entry[0])?.has(entry[1])),
      ),
    );
    if (kept.every((choices, index) => choices.length === current[index].length)) return kept;
    current = kept;
  }
};

const groupByOpenNames = (choicesByPremise: Renaming[][]) => {
  const common = listCommonTargets(choicesByPremise);
  let groups: { names: Set<Scope>; choicesByPremise: Renaming[][] }[] = [];
  for (const choices of choicesByPremise) {
    const names = new Set(
      [...choices[0].keys()].filter((name) => (common.get(name)?.size ?? 0) > 1),
    );
    if (names.size === 0) continue;
    const joined = groups.filter((group) => !group.names.isDisjointFrom(names));
    groups = groups.filter((group) => group.names.isDisjointFrom(names));
    groups.push({
      names: new Set([...names, ...joined.flatMap((group) => [...group.names])]),
      choicesByPremise: [choices, ...joined.flatMap((group) => group.choicesByPremise)],
    });
  }
  return groups.map((group) => group.choicesByPremise);
};

const isInterchangeable = (choicesByPremise: Renaming[][], left: Scope, right: Scope) => {
  const swapTarget = (target: Scope) =>
    target === left ? right : target === right ? left : target;
  return choicesByPremise.every((choices) => {
    const affected = choices
      .map((choice) => [...choice.values()])
      .filter((targets) => targets.includes(left) || targets.includes(right));
    const known = new Set(affected.map((targets) => targets.map((target) => target.size).join()));
    return affected.every((targets) =>
      known.has(targets.map((target) => swapTarget(target).size).join()),
    );
  });
};

const hasCommonChoice = (choicesByPremise: Renaming[][]): boolean => {
  const kept = dropConflicts(choicesByPremise);
  if (kept.some((choices) => choices.length === 0)) return false;
  return groupByOpenNames(kept).every((group) => {
    const open = [...listCommonTargets(group)].filter((entry) => entry[1].size > 1);
    const [name, targets] = open.reduce((least, entry) =>
      entry[1].size < least[1].size ? entry : least,
    );
    const failed: Scope[] = [];
    for (const target of targets) {
      if (failed.some((other) => isInterchangeable(group, other, target))) continue;
      const settled = group.map((choices) =>
        choices.filter((choice) => (choice.get(name) ?? target) === target),
      );
      if (hasCommonChoice(settled)) return true;
      failed.push(target);
    }
    return false;
  });
};

// Deviation from tlapm: LevelComparison can prove a false goal if it ignores the premises of a cited sequent.
const isDischarged = (
  renaming: Renaming,
  sharedScope: Scope | undefined,
  premises: ScopedFact[],
  facts: ScopedFact[],
) =>
  hasCommonChoice(
    premises.map((premise) =>
      facts.flatMap((fact) => {
        const extended = new Map(renaming);
        return compare(
          extended,
          sharedScope,
          premise.scope,
          fact.scope,
          premise.expression,
          fact.expression,
        )
          ? [extended]
          : [];
      }),
    ),
  );

export const checkLevelChange = (sequent: Sequent): Sequent => {
  const goalScope = adjoinAll(undefined, sequent.context);
  const knownFacts = getScopedFacts(goalScope, undefined);
  let isLikely = false;
  const isProved = sequent.context.some((hyp, index) => {
    if (hyp.kind !== "Fact" || hyp.visibility !== "Visible") return false;
    const factScope = getScopeAt(goalScope, sequent.context.length - index);
    const fact = hyp.expression;
    const [scope, active] =
      fact.kind === "Sequent"
        ? [adjoinAll(factScope, fact.sequent.context), fact.sequent.active]
        : [factScope, fact];
    const renaming = new Map<Scope, Scope>();
    if (
      compare(renaming, factScope, scope, goalScope, active, sequent.active) &&
      isDischarged(renaming, factScope, getScopedFacts(scope, factScope), knownFacts)
    )
      return true;
    isLikely ||= compare(new Map(), factScope, scope, goalScope, active, sequent.active, false);
    return false;
  });
  if (isProved) return { ...sequent, active: { kind: "Internal", builtin: "TRUE" } };
  if (!isLikely) throw new TlaProverError("LevelComparison proof directive did not succeed.\n");
  // Deviation from tlapm: the provers decide a step that LevelComparison would prove without a premise.
  return {
    ...sequent,
    context: sequent.context.map((hyp) =>
      hyp.kind === "Fact" ? { ...hyp, visibility: "Visible" } : hyp,
    ),
  };
};
