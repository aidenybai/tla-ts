import {
  isNegatedRelation,
  isRelation,
  type Expr,
  type Expressions,
  type NegatedRelationExpr,
  type NotExpr,
  type RelationExpr,
} from "./expr";
import type { Proof } from "./proof";
import type { Definition } from "./parse";

interface LemmaRecord {
  isPresent: boolean;
  proofs: Suspect[];
}

interface Suspect {
  proof: Proof;
  cursor: number;
  records: LemmaRecord[];
}

const pushIndexed = <Value>(table: (Value[] | undefined)[], key: number, value: Value) => {
  const values = table[key];
  if (values === undefined) table[key] = [value];
  else values.push(value);
};

const popIndexed = <Value>(table: (Value[] | undefined)[], key: number) => {
  const values = table[key];
  if (values === undefined) return;
  values.pop();
  if (values.length === 0) table[key] = undefined;
};

const getLatestFirstIndexed = <Value>(table: (Value[] | undefined)[], key: number) => {
  const values = table[key];
  if (values === undefined) return [];
  const count = values.length;
  // eslint-disable-next-line unicorn/no-new-array
  const reversed = new Array<Value>(count);
  for (let index = 0; index < count; index++) reversed[index] = values[count - 1 - index];
  return reversed;
};

const removeIndexed = <Value>(table: (Value[] | undefined)[], key: number, value: Value) => {
  const values = table[key];
  if (values === undefined) return false;
  if (values.length === 1) table[key] = undefined;
  else if (values[values.length - 1] === value) values.pop();
  return true;
};

const pushValue = <Key, Value>(table: Map<Key, Value[]>, key: Key, value: Value) => {
  const values = table.get(key);
  if (values === undefined) table.set(key, [value]);
  else values.push(value);
};

type Head = string | Expr;

export const getHead = (expression: Expr): Head | undefined => {
  switch (expression.kind) {
    case "app":
    case "var":
      return expression.symbol;
    case "meta":
    case "tau":
      return expression;
    case "true":
      return "$true";
    case "false":
      return "$false";
    case "all":
      return "A.";
    case "ex":
      return "E.";
    default:
      return undefined;
  }
};

// Removing from a one-element list drops the key whatever the element, as Zenon does.
const removeElement = <Key, Value>(table: Map<Key, Value[]>, key: Key, value: Value) => {
  const values = table.get(key);
  if (values === undefined) return false;
  if (values.length === 1) table.delete(key);
  else if (values[values.length - 1] === value) values.pop();
  return true;
};

const RELATION_KEY_STRIDE = 134217728;

export const createIndex = (exprs: Expressions) => {
  const trueHeadId = exprs.getSymbolId("$true");
  const falseHeadId = exprs.getSymbolId("$false");
  const allHeadId = exprs.getSymbolId("A.");
  const exHeadId = exprs.getSymbolId("E.");
  const tauHeadId = exprs.getSymbolId("t.");
  const metaHeadId = exprs.getSymbolId("");
  const eqSymbolId = exprs.getSymbolId("=");
  const stringSymbolId = exprs.getSymbolId("$string");

  const getExprHeadSymbolId = (expression: Expr): number => {
    switch (expression.kind) {
      case "app":
      case "var":
        return expression.symbolId;
      case "tau":
        return tauHeadId;
      case "meta":
        return metaHeadId;
      case "true":
        return trueHeadId;
      case "false":
        return falseHeadId;
      case "all":
        return allHeadId;
      case "ex":
        return exHeadId;
      default:
        return -1;
    }
  };

  const getHeadId = (head: Head) =>
    typeof head === "string" ? exprs.getSymbolId(head) * 2 : head.id * 2 + 1;

  const getExprHeadId = (expression: Expr): number => {
    switch (expression.kind) {
      case "app":
      case "var":
        return expression.symbolId * 2;
      case "meta":
      case "tau":
        return expression.id * 2 + 1;
      case "true":
        return trueHeadId * 2;
      case "false":
        return falseHeadId * 2;
      case "all":
        return allHeadId * 2;
      case "ex":
        return exHeadId * 2;
      default:
        return -1;
    }
  };

  const getRelationKey = (relationId: number, headId: number) =>
    relationId * RELATION_KEY_STRIDE + headId;

  let formulaCounts = new Int32Array(2048);
  let formulaTopGoalness = new Int32Array(2048);
  const ensureFormulaCapacity = (id: number) => {
    if (id < formulaCounts.length) return;
    let nextSize = formulaCounts.length * 2;
    while (nextSize <= id) nextSize *= 2;
    const nextCounts = new Int32Array(nextSize);
    nextCounts.set(formulaCounts);
    formulaCounts = nextCounts;
    const nextTop = new Int32Array(nextSize);
    nextTop.set(formulaTopGoalness);
    formulaTopGoalness = nextTop;
  };
  const formulaGoalnessStacks: (number[] | undefined)[] = [];
  const positive: (Expr[] | undefined)[] = [];
  const negative: (NotExpr[] | undefined)[] = [];
  const transLeft = new Map<number, RelationExpr[]>();
  const transRight = new Map<number, RelationExpr[]>();
  const negTransLeft = new Map<number, NegatedRelationExpr[]>();
  const negTransRight = new Map<number, NegatedRelationExpr[]>();
  const allNegTransLeft = new Map<number, NegatedRelationExpr[]>();
  const allNegTransRight = new Map<number, NegatedRelationExpr[]>();
  const equalLeftRight: (Expr[] | undefined)[] = [];
  const equalRightLeft: (Expr[] | undefined)[] = [];
  const unequalLeftRight: (Expr[] | undefined)[] = [];
  const unequalRightLeft: (Expr[] | undefined)[] = [];
  const stringEqualities: [Expr, string][] = [];
  const reversedStringEqualities: [Expr, string][] = [];
  const definitions: (Definition | undefined)[] = [];
  const lemmas: (LemmaRecord | undefined)[] = [];
  const newFormulas: Expr[] = [];
  const suspects: Suspect[][] = [];
  let formulaCount = 0;
  let topFormulaCount = 0;

  const isMember = (formula: Expr) => {
    const id = formula.id;
    return id < formulaCounts.length && formulaCounts[id] > 0;
  };

  const getGoalness = (formula: Expr) => {
    const id = formula.id;
    return id < formulaCounts.length && formulaCounts[id] > 0 ? formulaTopGoalness[id] : 0;
  };

  const getLatestWithGoalnessFromList = <Formula extends Expr>(
    values: Formula[] | undefined,
  ): [Formula, number][] => {
    if (values === undefined) return [];
    const count = values.length;
    const counts = formulaCounts;
    const top = formulaTopGoalness;
    const capacity = counts.length;
    // eslint-disable-next-line unicorn/no-new-array
    const result = new Array<[Formula, number]>(count);
    for (let index = 0; index < count; index++) {
      const formula = values[count - 1 - index];
      const id = formula.id;
      result[index] = [formula, id < capacity && counts[id] > 0 ? top[id] : 0];
    }
    return result;
  };

  const actOnHead = (
    formula: Expr,
    action: <Formula extends Expr>(
      table: (Formula[] | undefined)[],
      key: number,
      value: Formula,
    ) => void,
  ) => {
    if (formula.kind === "not") {
      const headId = getExprHeadSymbolId(formula.args[0]);
      if (headId !== -1) action(negative, headId, formula);
      return;
    }
    const headId = getExprHeadSymbolId(formula);
    if (headId !== -1) action(positive, headId, formula);
  };

  const add = (formula: Expr, goalness: number) => {
    const id = formula.id;
    ensureFormulaCapacity(id);
    const count = formulaCounts[id];
    if (count === 0) {
      formulaCounts[id] = 1;
      formulaTopGoalness[id] = goalness;
    } else {
      const stack = formulaGoalnessStacks[id];
      if (stack === undefined) formulaGoalnessStacks[id] = [formulaTopGoalness[id]];
      else stack.push(formulaTopGoalness[id]);
      formulaCounts[id] = count + 1;
      formulaTopGoalness[id] = goalness;
    }
    if (formula.kind === "app" && formula.symbolId === eqSymbolId && formula.args.length === 2) {
      const left = formula.args[0];
      const right = formula.args[1];
      pushIndexed(equalLeftRight, left.id, right);
      pushIndexed(equalRightLeft, right.id, left);
      if (
        right.kind === "app" &&
        right.symbolId === stringSymbolId &&
        right.args.length === 1 &&
        right.args[0].kind === "var"
      ) {
        stringEqualities.unshift([left, right.args[0].symbol]);
      } else if (
        left.kind === "app" &&
        left.symbolId === stringSymbolId &&
        left.args.length === 1 &&
        left.args[0].kind === "var"
      ) {
        reversedStringEqualities.unshift([right, left.args[0].symbol]);
      }
    } else if (
      formula.kind === "not" &&
      formula.args[0].kind === "app" &&
      formula.args[0].symbolId === eqSymbolId &&
      formula.args[0].args.length === 2
    ) {
      pushIndexed(unequalLeftRight, formula.args[0].args[0].id, formula.args[0].args[1]);
      pushIndexed(unequalRightLeft, formula.args[0].args[1].id, formula.args[0].args[0]);
    }
    formulaCount++;
    if (formulaCount > topFormulaCount) topFormulaCount = formulaCount;
    actOnHead(formula, pushIndexed);
    const lemma = lemmas[id];
    if (lemma !== undefined) {
      lemma.isPresent = true;
      if (lemma.proofs.length > 0) newFormulas.push(formula);
    }
  };

  const removeTrans = (formula: Expr) => {
    if ((transLeft.size === 0 && transRight.size === 0) || !isRelation(formula)) return;
    const leftHead = getExprHeadId(formula.args[0]);
    if (leftHead !== -1)
      removeElement(transLeft, getRelationKey(formula.symbolId, leftHead), formula);
    const rightHead = getExprHeadId(formula.args[1]);
    if (rightHead !== -1)
      removeElement(transRight, getRelationKey(formula.symbolId, rightHead), formula);
  };

  const removeNegTrans = (formula: Expr) => {
    if ((negTransLeft.size === 0 && negTransRight.size === 0) || !isNegatedRelation(formula)) {
      return;
    }
    const relation = formula.args[0];
    const leftHead = getExprHeadId(relation.args[0]);
    if (
      leftHead !== -1 &&
      removeElement(negTransLeft, getRelationKey(relation.symbolId, leftHead), formula)
    )
      removeElement(allNegTransLeft, leftHead, formula);
    const rightHead = getExprHeadId(relation.args[1]);
    if (
      rightHead !== -1 &&
      removeElement(negTransRight, getRelationKey(relation.symbolId, rightHead), formula)
    )
      removeElement(allNegTransRight, rightHead, formula);
  };

  const remove = (formula: Expr) => {
    formulaCount--;
    if (formula.kind === "app") {
      if (formula.args.length === 2) {
        if (transLeft.size > 0 || transRight.size > 0) removeTrans(formula);
        if (formula.symbolId === eqSymbolId) {
          const left = formula.args[0];
          const right = formula.args[1];
          popIndexed(equalLeftRight, left.id);
          popIndexed(equalRightLeft, right.id);
          if (
            right.kind === "app" &&
            right.symbolId === stringSymbolId &&
            right.args.length === 1 &&
            right.args[0].kind === "var"
          ) {
            stringEqualities.shift();
          } else if (
            left.kind === "app" &&
            left.symbolId === stringSymbolId &&
            left.args.length === 1 &&
            left.args[0].kind === "var"
          ) {
            reversedStringEqualities.shift();
          }
        }
      }
      removeIndexed(positive, formula.symbolId, formula);
    } else if (formula.kind === "not") {
      const inner = formula.args[0];
      if (inner.kind === "app" && inner.args.length === 2) {
        if (negTransLeft.size > 0 || negTransRight.size > 0) removeNegTrans(formula);
        if (inner.symbolId === eqSymbolId) {
          popIndexed(unequalLeftRight, inner.args[0].id);
          popIndexed(unequalRightLeft, inner.args[1].id);
        }
      }
      const headId = getExprHeadSymbolId(inner);
      if (headId !== -1) removeIndexed(negative, headId, formula);
    } else {
      const headId = getExprHeadSymbolId(formula);
      if (headId !== -1) removeIndexed(positive, headId, formula);
    }
    const id = formula.id;
    const count = id < formulaCounts.length ? formulaCounts[id] : 0;
    if (count > 0) {
      const nextCount = count - 1;
      formulaCounts[id] = nextCount;
      if (nextCount > 0) {
        const stack = formulaGoalnessStacks[id];
        if (stack !== undefined) {
          formulaTopGoalness[id] = stack.pop() ?? 0;
          if (stack.length === 0) formulaGoalnessStacks[id] = undefined;
        }
      }
    }
    const lemma = lemmas[id];
    if (lemma !== undefined) lemma.isPresent = false;
  };

  const addTrans = (formula: RelationExpr) => {
    const leftHead = getExprHeadId(formula.args[0]);
    if (leftHead === -1) return false;
    pushValue(transLeft, getRelationKey(formula.symbolId, leftHead), formula);
    const rightHead = getExprHeadId(formula.args[1]);
    if (rightHead === -1) return false;
    pushValue(transRight, getRelationKey(formula.symbolId, rightHead), formula);
    return true;
  };

  const addNegTrans = (formula: NegatedRelationExpr) => {
    const relation = formula.args[0];
    const leftHead = getExprHeadId(relation.args[0]);
    if (leftHead !== -1) {
      pushValue(negTransLeft, getRelationKey(relation.symbolId, leftHead), formula);
      pushValue(allNegTransLeft, leftHead, formula);
    }
    const rightHead = getExprHeadId(relation.args[1]);
    if (rightHead !== -1) {
      pushValue(negTransRight, getRelationKey(relation.symbolId, rightHead), formula);
      pushValue(allNegTransRight, rightHead, formula);
    }
  };

  const addLemma = (proof: Proof) => {
    const records = proof.conclusions.map((formula) => {
      const existing = lemmas[formula.id];
      if (existing !== undefined) return existing;
      const record = { isPresent: (formulaCounts[formula.id] ?? 0) > 0, proofs: [] };
      lemmas[formula.id] = record;
      return record;
    });
    suspects.push([{ proof, cursor: 0, records }]);
  };

  const searchLemma = (): Proof | undefined => {
    for (let position = newFormulas.length - 1; position >= 0; position--) {
      const record = lemmas[newFormulas[position].id];
      if (record !== undefined && record.isPresent) {
        if (record.proofs.length > 0) {
          suspects.push(record.proofs);
          record.proofs = [];
        }
      }
    }
    newFormulas.length = 0;
    while (suspects.length > 0) {
      const group = suspects[suspects.length - 1];
      if (group.length === 0) {
        suspects.pop();
        continue;
      }
      const suspect = group[group.length - 1];
      const count = suspect.records.length;
      let missing = -1;
      for (let index = suspect.cursor; index < count; index++) {
        if (!suspect.records[index].isPresent) {
          missing = index;
          break;
        }
      }
      if (missing === -1) {
        for (let index = 0; index < suspect.cursor; index++) {
          if (!suspect.records[index].isPresent) {
            missing = index;
            break;
          }
        }
      }
      if (missing === -1) return suspect.proof;
      group.pop();
      if (group.length === 0) suspects.pop();
      suspect.records[missing].proofs.push(suspect);
      suspect.cursor = missing + 1;
    }
    return undefined;
  };

  return {
    add,
    remove,
    isMember,
    getGoalness,
    findPositive: (symbol: string) =>
      getLatestWithGoalnessFromList(positive[exprs.getSymbolId(symbol)]),
    findNegative: (symbol: string) =>
      getLatestWithGoalnessFromList(negative[exprs.getSymbolId(symbol)]),
    getPositive: (symbol: string) => positive[exprs.getSymbolId(symbol)],
    getNegative: (symbol: string) => negative[exprs.getSymbolId(symbol)],
    getPositiveById: (symbolId: number) => positive[symbolId],
    getNegativeById: (symbolId: number) => negative[symbolId],
    getHeadIdOfExpr: getExprHeadId,
    findEqualRight: (term: Expr) => getLatestFirstIndexed(equalLeftRight, term.id),
    findEqualLeft: (term: Expr) => getLatestFirstIndexed(equalRightLeft, term.id),
    getEqualRightRaw: (term: Expr) => equalLeftRight[term.id],
    getEqualLeftRaw: (term: Expr) => equalRightLeft[term.id],
    findDisequalities: (term: Expr) => [
      ...getLatestFirstIndexed(unequalLeftRight, term.id).map((other) =>
        exprs.enot(exprs.eapp2("=", term, other)),
      ),
      ...getLatestFirstIndexed(unequalRightLeft, term.id).map((other) =>
        exprs.enot(exprs.eapp2("=", other, term)),
      ),
    ],
    getStringEqualities: () => stringEqualities,
    getReversedStringEqualities: () => reversedStringEqualities,
    addTrans,
    addNegTrans,
    findTransLeft: (relation: string, head: Head) =>
      getLatestWithGoalnessFromList(
        transLeft.get(getRelationKey(exprs.getSymbolId(relation), getHeadId(head))),
      ),
    findTransRight: (relation: string, head: Head) =>
      getLatestWithGoalnessFromList(
        transRight.get(getRelationKey(exprs.getSymbolId(relation), getHeadId(head))),
      ),
    findNegTransLeft: (relation: string, head: Head) =>
      getLatestWithGoalnessFromList(
        negTransLeft.get(getRelationKey(exprs.getSymbolId(relation), getHeadId(head))),
      ),
    findNegTransRight: (relation: string, head: Head) =>
      getLatestWithGoalnessFromList(
        negTransRight.get(getRelationKey(exprs.getSymbolId(relation), getHeadId(head))),
      ),
    findAllNegTransLeft: (head: Head) =>
      getLatestWithGoalnessFromList(allNegTransLeft.get(getHeadId(head))),
    findAllNegTransRight: (head: Head) =>
      getLatestWithGoalnessFromList(allNegTransRight.get(getHeadId(head))),
    getTransLeftRaw: (relation: string, head: Head) =>
      transLeft.get(getRelationKey(exprs.getSymbolId(relation), getHeadId(head))),
    getTransRightRaw: (relation: string, head: Head) =>
      transRight.get(getRelationKey(exprs.getSymbolId(relation), getHeadId(head))),
    getNegTransLeftRaw: (relation: string, head: Head) =>
      negTransLeft.get(getRelationKey(exprs.getSymbolId(relation), getHeadId(head))),
    getNegTransRightRaw: (relation: string, head: Head) =>
      negTransRight.get(getRelationKey(exprs.getSymbolId(relation), getHeadId(head))),
    getAllNegTransLeftRaw: (head: Head) => allNegTransLeft.get(getHeadId(head)),
    getAllNegTransRightRaw: (head: Head) => allNegTransRight.get(getHeadId(head)),
    getTransLeftById: (relationId: number, headId: number) =>
      transLeft.get(getRelationKey(relationId, headId)),
    getTransRightById: (relationId: number, headId: number) =>
      transRight.get(getRelationKey(relationId, headId)),
    getNegTransLeftById: (relationId: number, headId: number) =>
      negTransLeft.get(getRelationKey(relationId, headId)),
    getNegTransRightById: (relationId: number, headId: number) =>
      negTransRight.get(getRelationKey(relationId, headId)),
    getAllNegTransLeftById: (headId: number) => allNegTransLeft.get(headId),
    getAllNegTransRightById: (headId: number) => allNegTransRight.get(headId),
    addLemma,
    searchLemma,
    addDefinition: (definition: Definition) => {
      definitions[exprs.getSymbolId(definition.symbol)] = definition;
    },
    getDefinition: (symbol: string) => definitions[exprs.getSymbolId(symbol)],
    getTopFormulaCount: () => topFormulaCount,
  };
};

export type Index = ReturnType<typeof createIndex>;
