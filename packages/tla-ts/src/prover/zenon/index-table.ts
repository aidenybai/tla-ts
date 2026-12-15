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

interface Suspect {
  proof: Proof;
  cursor: number;
  lemmaIds: Int32Array;
}

const pushIndexed = <Value>(table: (Value[] | undefined)[], key: number, value: Value) => {
  const values = table[key];
  if (values === undefined) table[key] = [value];
  else values.push(value);
};

const popIndexed = <Value>(table: (Value[] | undefined)[], key: number) => {
  const values = table[key];
  if (values !== undefined && values.length > 0) values.pop();
};

const getLatestFirstIndexed = <Value>(table: (Value[] | undefined)[], key: number) => {
  const values = table[key];
  if (values === undefined || values.length === 0) return [];
  const count = values.length;
  // eslint-disable-next-line unicorn/no-new-array
  const reversed = new Array<Value>(count);
  for (let index = 0; index < count; index++) reversed[index] = values[count - 1 - index];
  return reversed;
};

const removeIndexed = <Value>(table: (Value[] | undefined)[], key: number, value: Value) => {
  const values = table[key];
  if (values === undefined || values.length === 0) return false;
  if (values.length === 1) values.length = 0;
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
// Returns 0 if missing/empty, 1 if found without popping, 2 if an element was removed.
const removeElement = <Key, Value>(table: Map<Key, Value[]>, key: Key, value: Value): number => {
  const values = table.get(key);
  if (values === undefined || values.length === 0) return 0;
  if (values.length === 1) {
    values.length = 0;
    return 2;
  }
  if (values[values.length - 1] === value) {
    values.pop();
    return 2;
  }
  return 1;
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
  let formulaLemmaIds = new Int32Array(2048).fill(-1);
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
    const nextLemmaIds = new Int32Array(nextSize).fill(-1);
    nextLemmaIds.set(formulaLemmaIds);
    formulaLemmaIds = nextLemmaIds;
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
  let transCount = 0;
  let negTransCount = 0;
  const equalLeftRight: (Expr[] | undefined)[] = [];
  const equalRightLeft: (Expr[] | undefined)[] = [];
  const unequalLeftRight: (Expr[] | undefined)[] = [];
  const unequalRightLeft: (Expr[] | undefined)[] = [];
  const stringEqualities: [Expr, string][] = [];
  const reversedStringEqualities: [Expr, string][] = [];
  const definitions: (Definition | undefined)[] = [];
  let hasDefinitions = false;
  let lemmaPresent = new Uint8Array(256);
  const lemmaProofs: Suspect[][] = [];
  let lemmaCount = 0;
  const newLemmaIds: number[] = [];
  const suspects: Suspect[] = [];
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
    if (values === undefined || values.length === 0) return [];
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
    if (formula.kind === "app") {
      if (formula.symbolId === eqSymbolId && formula.args.length === 2) {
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
      }
      pushIndexed(positive, formula.symbolId, formula);
    } else if (formula.kind === "not") {
      const inner = formula.args[0];
      if (inner.kind === "app" && inner.symbolId === eqSymbolId && inner.args.length === 2) {
        pushIndexed(unequalLeftRight, inner.args[0].id, inner.args[1]);
        pushIndexed(unequalRightLeft, inner.args[1].id, inner.args[0]);
      }
      const headId = getExprHeadSymbolId(inner);
      if (headId !== -1) pushIndexed(negative, headId, formula);
    } else {
      const headId = getExprHeadSymbolId(formula);
      if (headId !== -1) pushIndexed(positive, headId, formula);
    }
    formulaCount++;
    if (formulaCount > topFormulaCount) topFormulaCount = formulaCount;
    const lemmaId = formulaLemmaIds[id];
    if (lemmaId !== -1) {
      lemmaPresent[lemmaId] = 1;
      if (lemmaProofs[lemmaId].length > 0) newLemmaIds.push(lemmaId);
    }
  };

  const removeTrans = (formula: Expr) => {
    if (transCount === 0 || !isRelation(formula)) return;
    const leftHead = getExprHeadId(formula.args[0]);
    if (leftHead !== -1) {
      if (removeElement(transLeft, getRelationKey(formula.symbolId, leftHead), formula) === 2) {
        transCount--;
      }
    }
    const rightHead = getExprHeadId(formula.args[1]);
    if (rightHead !== -1) {
      if (removeElement(transRight, getRelationKey(formula.symbolId, rightHead), formula) === 2) {
        transCount--;
      }
    }
  };

  const removeNegTrans = (formula: Expr) => {
    if (negTransCount === 0 || !isNegatedRelation(formula)) return;
    const relation = formula.args[0];
    const leftHead = getExprHeadId(relation.args[0]);
    if (leftHead !== -1) {
      const leftStatus = removeElement(
        negTransLeft,
        getRelationKey(relation.symbolId, leftHead),
        formula,
      );
      if (leftStatus !== 0) {
        if (leftStatus === 2) negTransCount--;
        removeElement(allNegTransLeft, leftHead, formula);
      }
    }
    const rightHead = getExprHeadId(relation.args[1]);
    if (rightHead !== -1) {
      const rightStatus = removeElement(
        negTransRight,
        getRelationKey(relation.symbolId, rightHead),
        formula,
      );
      if (rightStatus !== 0) {
        if (rightStatus === 2) negTransCount--;
        removeElement(allNegTransRight, rightHead, formula);
      }
    }
  };

  const remove = (formula: Expr) => {
    formulaCount--;
    if (formula.kind === "app") {
      if (formula.args.length === 2) {
        if (transCount > 0) removeTrans(formula);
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
        if (negTransCount > 0) removeNegTrans(formula);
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
    const lemmaId = id < formulaLemmaIds.length ? formulaLemmaIds[id] : -1;
    if (lemmaId !== -1) lemmaPresent[lemmaId] = 0;
  };

  const addTrans = (formula: RelationExpr) => {
    const leftHead = getExprHeadId(formula.args[0]);
    if (leftHead === -1) return false;
    pushValue(transLeft, getRelationKey(formula.symbolId, leftHead), formula);
    transCount++;
    const rightHead = getExprHeadId(formula.args[1]);
    if (rightHead === -1) return false;
    pushValue(transRight, getRelationKey(formula.symbolId, rightHead), formula);
    transCount++;
    return true;
  };

  const addNegTrans = (formula: NegatedRelationExpr) => {
    const relation = formula.args[0];
    const leftHead = getExprHeadId(relation.args[0]);
    if (leftHead !== -1) {
      pushValue(negTransLeft, getRelationKey(relation.symbolId, leftHead), formula);
      pushValue(allNegTransLeft, leftHead, formula);
      negTransCount++;
    }
    const rightHead = getExprHeadId(relation.args[1]);
    if (rightHead !== -1) {
      pushValue(negTransRight, getRelationKey(relation.symbolId, rightHead), formula);
      pushValue(allNegTransRight, rightHead, formula);
      negTransCount++;
    }
  };

  const addLemma = (proof: Proof) => {
    const conclusions = proof.conclusions;
    const count = conclusions.length;
    const lemmaIds = new Int32Array(count);
    for (let position = 0; position < count; position++) {
      const id = conclusions[position].id;
      ensureFormulaCapacity(id);
      let lemmaId = formulaLemmaIds[id];
      if (lemmaId === -1) {
        lemmaId = lemmaCount++;
        formulaLemmaIds[id] = lemmaId;
        if (lemmaId >= lemmaPresent.length) {
          const grown = new Uint8Array(lemmaPresent.length * 2);
          grown.set(lemmaPresent);
          lemmaPresent = grown;
        }
        lemmaPresent[lemmaId] = formulaCounts[id] > 0 ? 1 : 0;
        lemmaProofs.push([]);
      }
      lemmaIds[position] = lemmaId;
    }
    suspects.push({ proof, cursor: 0, lemmaIds });
  };

  const searchLemma = (): Proof | undefined => {
    const present = lemmaPresent;
    for (let position = newLemmaIds.length - 1; position >= 0; position--) {
      const lemmaId = newLemmaIds[position];
      if (present[lemmaId] !== 0) {
        const proofs = lemmaProofs[lemmaId];
        const length = proofs.length;
        if (length > 0) {
          for (let index = 0; index < length; index++) suspects.push(proofs[index]);
          proofs.length = 0;
        }
      }
    }
    newLemmaIds.length = 0;
    while (suspects.length > 0) {
      const suspect = suspects[suspects.length - 1];
      const ids = suspect.lemmaIds;
      const count = ids.length;
      const cursor = suspect.cursor;
      let missing = -1;
      for (let index = cursor; index < count; index++) {
        if (present[ids[index]] === 0) {
          missing = index;
          break;
        }
      }
      if (missing === -1) {
        for (let index = 0; index < cursor; index++) {
          if (present[ids[index]] === 0) {
            missing = index;
            break;
          }
        }
      }
      if (missing === -1) return suspect.proof;
      suspects.pop();
      lemmaProofs[ids[missing]].push(suspect);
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
        exprs.enot(exprs.eeq(term, other)),
      ),
      ...getLatestFirstIndexed(unequalRightLeft, term.id).map((other) =>
        exprs.enot(exprs.eeq(other, term)),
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
      hasDefinitions = true;
    },
    getDefinition: (symbol: string) =>
      hasDefinitions ? definitions[exprs.getSymbolId(symbol)] : undefined,
    getDefinitionById: (symbolId: number) => (hasDefinitions ? definitions[symbolId] : undefined),
    getTopFormulaCount: () => topFormulaCount,
  };
};

export type Index = ReturnType<typeof createIndex>;
