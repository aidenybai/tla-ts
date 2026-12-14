import {
  getStringName,
  isApp,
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

const pushValue = <Key, Value>(table: Map<Key, Value[]>, key: Key, value: Value) => {
  const values = table.get(key);
  if (values === undefined) table.set(key, [value]);
  else values.push(value);
};

const popValue = <Key, Value>(table: Map<Key, Value[]>, key: Key) => {
  const values = table.get(key);
  if (values === undefined) return;
  values.pop();
  if (values.length === 0) table.delete(key);
};

const getLatestFirst = <Key, Value>(table: Map<Key, Value[]>, key: Key) => {
  const values = table.get(key);
  if (values === undefined) return [];
  const count = values.length;
  // eslint-disable-next-line unicorn/no-new-array
  const reversed = new Array<Value>(count);
  for (let index = 0; index < count; index++) reversed[index] = values[count - 1 - index];
  return reversed;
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

const getHeadKey = (head: Head) =>
  typeof head === "string" ? head : head.kind === "tau" ? "t." : "";

// Removing from a one-element list drops the key whatever the element, as Zenon does.
const removeElement = <Key, Value>(table: Map<Key, Value[]>, key: Key, value: Value) => {
  const values = table.get(key);
  if (values === undefined) return false;
  if (values.length === 1) table.delete(key);
  else if (values[values.length - 1] === value) values.pop();
  return true;
};

const getHeadId = (head: Head) => (typeof head === "string" ? `s${head}` : `e${head.id}`);

const getRelationKey = (relation: string, head: Head) => `${relation}\u0000${getHeadId(head)}`;

export const createIndex = (exprs: Expressions) => {
  const formulas = new Map<Expr, number[]>();
  const positive = new Map<string, Expr[]>();
  const negative = new Map<string, NotExpr[]>();
  const transLeft = new Map<string, RelationExpr[]>();
  const transRight = new Map<string, RelationExpr[]>();
  const negTransLeft = new Map<string, NegatedRelationExpr[]>();
  const negTransRight = new Map<string, NegatedRelationExpr[]>();
  const allNegTransLeft = new Map<string, NegatedRelationExpr[]>();
  const allNegTransRight = new Map<string, NegatedRelationExpr[]>();
  const equalLeftRight = new Map<Expr, Expr[]>();
  const equalRightLeft = new Map<Expr, Expr[]>();
  const unequalLeftRight = new Map<Expr, Expr[]>();
  const unequalRightLeft = new Map<Expr, Expr[]>();
  const stringEqualities: [Expr, string][] = [];
  const reversedStringEqualities: [Expr, string][] = [];
  const definitions = new Map<string, Definition>();
  const lemmas = new Map<Expr, LemmaRecord>();
  let newFormulas: Expr[] = [];
  let suspects: Suspect[][] = [];
  let formulaCount = 0;
  let topFormulaCount = 0;

  const isMember = (formula: Expr) => formulas.has(formula);

  const getGoalness = (formula: Expr) => {
    const goalnesses = formulas.get(formula);
    return goalnesses === undefined ? 0 : goalnesses[goalnesses.length - 1];
  };

  const withGoalness = <Formula extends Expr>(list: Formula[]): [Formula, number][] => {
    const count = list.length;
    // eslint-disable-next-line unicorn/no-new-array
    const result = new Array<[Formula, number]>(count);
    for (let index = 0; index < count; index++) {
      const formula = list[index];
      result[index] = [formula, getGoalness(formula)];
    }
    return result;
  };

  const actOnHead = (
    formula: Expr,
    action: <Formula extends Expr>(
      table: Map<string, Formula[]>,
      key: string,
      value: Formula,
    ) => void,
  ) => {
    if (formula.kind === "not") {
      const head = getHead(formula.args[0]);
      if (head !== undefined) action(negative, getHeadKey(head), formula);
      return;
    }
    const head = getHead(formula);
    if (head !== undefined) action(positive, getHeadKey(head), formula);
  };

  const getStringEquality = (formula: Expr) => {
    if (!isApp(formula, "=", 2)) return undefined;
    const rightString = getStringName(formula.args[1]);
    if (rightString !== undefined)
      return { isReversed: false, term: formula.args[0], value: rightString };
    const leftString = getStringName(formula.args[0]);
    return leftString === undefined
      ? undefined
      : { isReversed: true, term: formula.args[1], value: leftString };
  };

  const add = (formula: Expr, goalness: number) => {
    pushValue(formulas, formula, goalness);
    if (isApp(formula, "=", 2)) {
      pushValue(equalLeftRight, formula.args[0], formula.args[1]);
      pushValue(equalRightLeft, formula.args[1], formula.args[0]);
    } else if (formula.kind === "not" && isApp(formula.args[0], "=", 2)) {
      pushValue(unequalLeftRight, formula.args[0].args[0], formula.args[0].args[1]);
      pushValue(unequalRightLeft, formula.args[0].args[1], formula.args[0].args[0]);
    }
    const stringEquality = getStringEquality(formula);
    if (stringEquality !== undefined)
      (stringEquality.isReversed ? reversedStringEqualities : stringEqualities).unshift([
        stringEquality.term,
        stringEquality.value,
      ]);
    formulaCount++;
    topFormulaCount = Math.max(topFormulaCount, formulaCount);
    actOnHead(formula, pushValue);
    const lemma = lemmas.get(formula);
    if (lemma !== undefined) lemma.isPresent = true;
    newFormulas.push(formula);
  };

  const removeTrans = (formula: Expr) => {
    if (!isRelation(formula)) return;
    const leftHead = getHead(formula.args[0]);
    if (leftHead !== undefined)
      removeElement(transLeft, getRelationKey(formula.symbol, leftHead), formula);
    const rightHead = getHead(formula.args[1]);
    if (rightHead !== undefined)
      removeElement(transRight, getRelationKey(formula.symbol, rightHead), formula);
  };

  const removeNegTrans = (formula: Expr) => {
    if (!isNegatedRelation(formula)) return;
    const relation = formula.args[0];
    const leftHead = getHead(relation.args[0]);
    if (
      leftHead !== undefined &&
      removeElement(negTransLeft, getRelationKey(relation.symbol, leftHead), formula)
    )
      removeElement(allNegTransLeft, getHeadId(leftHead), formula);
    const rightHead = getHead(relation.args[1]);
    if (
      rightHead !== undefined &&
      removeElement(negTransRight, getRelationKey(relation.symbol, rightHead), formula)
    )
      removeElement(allNegTransRight, getHeadId(rightHead), formula);
  };

  const remove = (formula: Expr) => {
    formulaCount--;
    removeTrans(formula);
    removeNegTrans(formula);
    actOnHead(formula, removeElement);
    const stringEquality = getStringEquality(formula);
    if (stringEquality !== undefined)
      (stringEquality.isReversed ? reversedStringEqualities : stringEqualities).shift();
    if (isApp(formula, "=", 2)) {
      popValue(equalLeftRight, formula.args[0]);
      popValue(equalRightLeft, formula.args[1]);
    } else if (formula.kind === "not" && isApp(formula.args[0], "=", 2)) {
      popValue(unequalLeftRight, formula.args[0].args[0]);
      popValue(unequalRightLeft, formula.args[0].args[1]);
    }
    popValue(formulas, formula);
    const lemma = lemmas.get(formula);
    if (lemma !== undefined) lemma.isPresent = false;
  };

  const addTrans = (formula: RelationExpr) => {
    const leftHead = getHead(formula.args[0]);
    if (leftHead === undefined) return false;
    pushValue(transLeft, getRelationKey(formula.symbol, leftHead), formula);
    const rightHead = getHead(formula.args[1]);
    if (rightHead === undefined) return false;
    pushValue(transRight, getRelationKey(formula.symbol, rightHead), formula);
    return true;
  };

  const addNegTrans = (formula: NegatedRelationExpr) => {
    const relation = formula.args[0];
    const leftHead = getHead(relation.args[0]);
    if (leftHead !== undefined) {
      pushValue(negTransLeft, getRelationKey(relation.symbol, leftHead), formula);
      pushValue(allNegTransLeft, getHeadId(leftHead), formula);
    }
    const rightHead = getHead(relation.args[1]);
    if (rightHead !== undefined) {
      pushValue(negTransRight, getRelationKey(relation.symbol, rightHead), formula);
      pushValue(allNegTransRight, getHeadId(rightHead), formula);
    }
  };

  const addLemma = (proof: Proof) => {
    const records = proof.conclusions.map((formula) => {
      const existing = lemmas.get(formula);
      if (existing !== undefined) return existing;
      const record = { isPresent: formulas.has(formula), proofs: [] };
      lemmas.set(formula, record);
      return record;
    });
    suspects.push([{ proof, cursor: 0, records }]);
  };

  const searchLemma = (): Proof | undefined => {
    for (let position = newFormulas.length - 1; position >= 0; position--) {
      const record = lemmas.get(newFormulas[position]);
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
    findPositive: (symbol: string) => withGoalness(getLatestFirst(positive, symbol)),
    findNegative: (symbol: string) => withGoalness(getLatestFirst(negative, symbol)),
    getPositive: (symbol: string) => positive.get(symbol),
    getNegative: (symbol: string) => negative.get(symbol),
    findEqualRight: (term: Expr) => getLatestFirst(equalLeftRight, term),
    findEqualLeft: (term: Expr) => getLatestFirst(equalRightLeft, term),
    getEqualRightRaw: (term: Expr) => equalLeftRight.get(term),
    getEqualLeftRaw: (term: Expr) => equalRightLeft.get(term),
    findDisequalities: (term: Expr) => [
      ...getLatestFirst(unequalLeftRight, term).map((other) =>
        exprs.enot(exprs.eapp("=", [term, other])),
      ),
      ...getLatestFirst(unequalRightLeft, term).map((other) =>
        exprs.enot(exprs.eapp("=", [other, term])),
      ),
    ],
    getStringEqualities: () => stringEqualities,
    getReversedStringEqualities: () => reversedStringEqualities,
    addTrans,
    addNegTrans,
    findTransLeft: (relation: string, head: Head) =>
      withGoalness(getLatestFirst(transLeft, getRelationKey(relation, head))),
    findTransRight: (relation: string, head: Head) =>
      withGoalness(getLatestFirst(transRight, getRelationKey(relation, head))),
    findNegTransLeft: (relation: string, head: Head) =>
      withGoalness(getLatestFirst(negTransLeft, getRelationKey(relation, head))),
    findNegTransRight: (relation: string, head: Head) =>
      withGoalness(getLatestFirst(negTransRight, getRelationKey(relation, head))),
    findAllNegTransLeft: (head: Head) =>
      withGoalness(getLatestFirst(allNegTransLeft, getHeadId(head))),
    findAllNegTransRight: (head: Head) =>
      withGoalness(getLatestFirst(allNegTransRight, getHeadId(head))),
    addLemma,
    searchLemma,
    addDefinition: (definition: Definition) => definitions.set(definition.symbol, definition),
    getDefinition: (symbol: string) => definitions.get(symbol),
    getTopFormulaCount: () => topFormulaCount,
  };
};

export type Index = ReturnType<typeof createIndex>;
