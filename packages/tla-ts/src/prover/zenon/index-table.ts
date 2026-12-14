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
  const formulaCounts: number[] = [];
  const formulaTopGoalness: number[] = [];
  const formulaGoalnessStacks: (number[] | undefined)[] = [];
  const positive = new Map<string, Expr[]>();
  const negative = new Map<string, NotExpr[]>();
  const transLeft = new Map<string, RelationExpr[]>();
  const transRight = new Map<string, RelationExpr[]>();
  const negTransLeft = new Map<string, NegatedRelationExpr[]>();
  const negTransRight = new Map<string, NegatedRelationExpr[]>();
  const allNegTransLeft = new Map<string, NegatedRelationExpr[]>();
  const allNegTransRight = new Map<string, NegatedRelationExpr[]>();
  const equalLeftRight: (Expr[] | undefined)[] = [];
  const equalRightLeft: (Expr[] | undefined)[] = [];
  const unequalLeftRight: (Expr[] | undefined)[] = [];
  const unequalRightLeft: (Expr[] | undefined)[] = [];
  const stringEqualities: [Expr, string][] = [];
  const reversedStringEqualities: [Expr, string][] = [];
  const definitions = new Map<string, Definition>();
  const lemmas = new Map<Expr, LemmaRecord>();
  let newFormulas: Expr[] = [];
  let suspects: Suspect[][] = [];
  let formulaCount = 0;
  let topFormulaCount = 0;

  const isMember = (formula: Expr) => (formulaCounts[formula.id] ?? 0) > 0;

  const getGoalness = (formula: Expr) =>
    (formulaCounts[formula.id] ?? 0) > 0 ? formulaTopGoalness[formula.id] : 0;

  const getLatestWithGoalness = <Formula extends Expr>(
    table: Map<string, Formula[]>,
    key: string,
  ): [Formula, number][] => {
    const values = table.get(key);
    if (values === undefined) return [];
    const count = values.length;
    // eslint-disable-next-line unicorn/no-new-array
    const result = new Array<[Formula, number]>(count);
    for (let index = 0; index < count; index++) {
      const formula = values[count - 1 - index];
      result[index] = [
        formula,
        (formulaCounts[formula.id] ?? 0) > 0 ? formulaTopGoalness[formula.id] : 0,
      ];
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
    const id = formula.id;
    const count = formulaCounts[id] ?? 0;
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
    if (isApp(formula, "=", 2)) {
      pushIndexed(equalLeftRight, formula.args[0].id, formula.args[1]);
      pushIndexed(equalRightLeft, formula.args[1].id, formula.args[0]);
    } else if (formula.kind === "not" && isApp(formula.args[0], "=", 2)) {
      pushIndexed(unequalLeftRight, formula.args[0].args[0].id, formula.args[0].args[1]);
      pushIndexed(unequalRightLeft, formula.args[0].args[1].id, formula.args[0].args[0]);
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
      popIndexed(equalLeftRight, formula.args[0].id);
      popIndexed(equalRightLeft, formula.args[1].id);
    } else if (formula.kind === "not" && isApp(formula.args[0], "=", 2)) {
      popIndexed(unequalLeftRight, formula.args[0].args[0].id);
      popIndexed(unequalRightLeft, formula.args[0].args[1].id);
    }
    const id = formula.id;
    const count = formulaCounts[id] ?? 0;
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
      const record = { isPresent: (formulaCounts[formula.id] ?? 0) > 0, proofs: [] };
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
    findPositive: (symbol: string) => getLatestWithGoalness(positive, symbol),
    findNegative: (symbol: string) => getLatestWithGoalness(negative, symbol),
    getPositive: (symbol: string) => positive.get(symbol),
    getNegative: (symbol: string) => negative.get(symbol),
    findEqualRight: (term: Expr) => getLatestFirstIndexed(equalLeftRight, term.id),
    findEqualLeft: (term: Expr) => getLatestFirstIndexed(equalRightLeft, term.id),
    getEqualRightRaw: (term: Expr) => equalLeftRight[term.id],
    getEqualLeftRaw: (term: Expr) => equalRightLeft[term.id],
    findDisequalities: (term: Expr) => [
      ...getLatestFirstIndexed(unequalLeftRight, term.id).map((other) =>
        exprs.enot(exprs.eapp("=", [term, other])),
      ),
      ...getLatestFirstIndexed(unequalRightLeft, term.id).map((other) =>
        exprs.enot(exprs.eapp("=", [other, term])),
      ),
    ],
    getStringEqualities: () => stringEqualities,
    getReversedStringEqualities: () => reversedStringEqualities,
    addTrans,
    addNegTrans,
    findTransLeft: (relation: string, head: Head) =>
      getLatestWithGoalness(transLeft, getRelationKey(relation, head)),
    findTransRight: (relation: string, head: Head) =>
      getLatestWithGoalness(transRight, getRelationKey(relation, head)),
    findNegTransLeft: (relation: string, head: Head) =>
      getLatestWithGoalness(negTransLeft, getRelationKey(relation, head)),
    findNegTransRight: (relation: string, head: Head) =>
      getLatestWithGoalness(negTransRight, getRelationKey(relation, head)),
    findAllNegTransLeft: (head: Head) =>
      getLatestWithGoalness(allNegTransLeft, getHeadId(head)),
    findAllNegTransRight: (head: Head) =>
      getLatestWithGoalness(allNegTransRight, getHeadId(head)),
    addLemma,
    searchLemma,
    addDefinition: (definition: Definition) => definitions.set(definition.symbol, definition),
    getDefinition: (symbol: string) => definitions.get(symbol),
    getTopFormulaCount: () => topFormulaCount,
  };
};

export type Index = ReturnType<typeof createIndex>;
