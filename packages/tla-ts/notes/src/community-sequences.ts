import {
  createModuleArgumentError,
  defineContextOperator,
  defineHigherOrderOperator,
  defineLazyOperator,
  defineOperator,
  getJavaClassName,
  getOperator,
  getSetArgumentElements,
  getThunk,
  getValue,
  overrideWithJava,
} from "./builtins";
import {
  createBoundEnumerator,
  createChargedEnumerator,
  getChargedElements,
  type Coverage,
} from "./coverage";
import {
  TlaEvaluationError,
  TlaModuleError,
  TlaNullPointerError,
  TlaArrayLimitError,
} from "./errors";
import type { Builtin } from "./evaluate";
import type { EvaluateReplaced } from "./json";
import { createPermutationSet } from "./permutation-set";
import { prettyPrint } from "./pretty-print";
import {
  applyFunction,
  applyFunctionWith,
  compareValues,
  createEnumeratedSet,
  createNormalizedSet,
  createSortedFunction,
  createTuple,
  formatValue,
  getDomainInterval,
  getDomainLikeTlc,
  getFunctionClass,
  getSequenceElements,
  getSortedFiniteElements,
  getStreamedElements,
  getValueNode,
  getWrittenPairs,
  isEqualLikeTlc,
  isFunctionValue,
  isSetValue,
  isTlcEnumerable,
  MAXIMUM_ARRAY_LENGTH,
  rankString,
  forEachChargedElement,
  shareSubsetBase,
  someStreamedElement,
  toFunctionRecord,
  toSetEnumLikeTlc,
  type OperatorValue,
  type Value,
} from "./values";

const IS_NOT_NORMALIZED = false;

const VALUE = "tlc2.value.impl.Value";
const OPERATOR = "tlc2.value.impl.OpValue";

const getSignature = (method: string, parameters: string[], result = VALUE) =>
  `public static ${result} tlc2.overrides.${method}(${parameters.join(",")})`;

const createArgumentError = (name: string, expected: string, value: Value) =>
  new TlaModuleError(
    `The argument of ${name} should be a ${expected}, but instead it is:\n${prettyPrint(formatValue(value))}`,
  );

const createDomainError = (position: string, name: string, sequence: Value, value: Value) =>
  new TlaModuleError(
    `The ${position} argument of ${name} must be in the domain of its first argument:\n${prettyPrint(formatValue(sequence))}\n, but instead it is\n${prettyPrint(formatValue(value))}`,
  );

const getNormalizedElements = (value: Value) =>
  isTlcEnumerable(value) ? getSortedFiniteElements(toSetEnumLikeTlc(value)) : undefined;

const getSequence = (args: Value[], index: number, position: string, name: string) => {
  const value = getValue(args, index, name);
  const elements = getSequenceElements(value);
  if (elements === undefined) throw createModuleArgumentError(position, name, "sequence", value);
  return elements;
};

const getOnlySequence = (value: Value, name: string) => {
  const elements = getSequenceElements(value);
  if (elements === undefined) throw createArgumentError(name, "sequence", value);
  return elements;
};

const MAXIMUM_INSERTION_SORT_LENGTH = 32;

// Java's Arrays.sort compares a short array's elements in another order than V8's sort, which decides the pair a failed comparison names.
const sortLikeJava = <Element>(
  elements: Element[],
  compare: (left: Element, right: Element) => number,
) => {
  if (elements.length >= MAXIMUM_INSERTION_SORT_LENGTH) return elements.sort(compare);
  if (elements.length < 2) return elements;
  let sortedLength = 2;
  const isDescending = compare(elements[1], elements[0]) < 0;
  while (
    sortedLength < elements.length &&
    compare(elements[sortedLength], elements[sortedLength - 1]) < 0 === isDescending
  ) {
    sortedLength++;
  }
  const sorted = elements.slice(0, sortedLength);
  if (isDescending) sorted.reverse();
  for (let index = sortedLength; index < elements.length; index++) {
    let low = 0;
    let high = index;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (compare(elements[index], sorted[middle]) < 0) high = middle;
      else low = middle + 1;
    }
    sorted.splice(low, 0, elements[index]);
  }
  return sorted;
};

const areDistinct = (values: Value[]) => {
  for (let left = 0; left < values.length; left++) {
    for (let right = left + 1; right < values.length; right++) {
      if (isEqualLikeTlc(values[left], values[right])) return false;
    }
  }
  return true;
};

const isInjective = (value: Value) => {
  if (
    typeof value === "object" &&
    value.kind === "Function" &&
    (getFunctionClass(value) === "tuple" || getDomainInterval(value.domain)?.low === 1)
  ) {
    return areDistinct(value.range);
  }
  const elements = getSequenceElements(value);
  if (elements !== undefined) {
    const sorted = sortLikeJava([...elements], compareValues);
    for (let index = 1; index < sorted.length; index++) {
      if (isEqualLikeTlc(sorted[index - 1], sorted[index])) return false;
    }
    return true;
  }
  if (typeof value === "object" && value.kind === "RecordSet") return areDistinct(value.sets);
  if (isFunctionValue(value)) return areDistinct(toFunctionRecord(value).range);
  throw createArgumentError("IsInjective", "function", value);
};

const invertFunction = (value: Value) => {
  if (!isFunctionValue(value)) throw createArgumentError("AntiFunction", "functions", value);
  const record = toFunctionRecord(value);
  const order = sortLikeJava(
    record.range.map((_value, index) => index),
    (left, right) => compareValues(record.range[left], record.range[right]),
  );
  const domain: Value[] = [];
  const range: Value[] = [];
  for (const index of order) {
    const result = record.range[index];
    if (domain.length > 0 && isEqualLikeTlc(result, domain[domain.length - 1])) continue;
    domain.push(result);
    range.push(record.domain[index]);
  }
  return createSortedFunction(domain, range);
};

const foldOnSet = (
  operator: OperatorValue,
  base: Value,
  set: Value,
  getOperand: (element: Value) => Value,
  coverage: Coverage | undefined,
) => {
  let result = base;
  const visit = (element: Value) => {
    result = operator.call([getOperand(element), result]);
    return false;
  };
  if (coverage === undefined) {
    someStreamedElement(set, visit);
    return result;
  }
  if (forEachChargedElement(coverage, set, visit)) return result;
  const drawn = shareSubsetBase(set, coverage);
  const elements = getChargedElements(coverage, drawn, () => getStreamedElements(drawn));
  const draws = createChargedEnumerator(coverage, drawn, elements, IS_NOT_NORMALIZED);
  for (const element of elements) {
    draws.next();
    visit(element);
  }
  draws.next();
  return result;
};

const applyIndex = (value: Value, index: Value, coverage: Coverage | undefined) =>
  coverage
    ? applyFunctionWith(value, index, undefined, coverage.isMember, undefined)
    : applyFunction(value, index);

const foldFunction = (args: Value[], name: string, coverage: Coverage | undefined) => {
  const value = getValue(args, 2, name);
  if (!isFunctionValue(value)) {
    throw createModuleArgumentError("third", "FoldFunction", "function", value);
  }
  return foldOnSet(
    getOperator(args, 0, name),
    getValue(args, 1, name),
    getDomainLikeTlc(value),
    (index) => applyIndex(value, index, coverage),
    coverage,
  );
};

export const FUNCTIONS_OPERATORS: Builtin[] = [
  overrideWithJava(
    defineOperator("IsInjective", 1, (args) => isInjective(getValue(args, 0, "IsInjective"))),
    getSignature("Functions.IsInjective", [VALUE], "tlc2.value.impl.BoolValue"),
  ),
  overrideWithJava(
    defineOperator("AntiFunction", 1, (args) => invertFunction(getValue(args, 0, "AntiFunction"))),
    getSignature("Functions.antiFunction", [VALUE]),
  ),
  overrideWithJava(
    defineHigherOrderOperator("FoldFunction", 3, (args, context) =>
      foldFunction(args, "FoldFunction", context?.environment.coverage),
    ),
    getSignature("Functions.foldFunction", [OPERATOR, VALUE, VALUE]),
  ),
  overrideWithJava(
    defineHigherOrderOperator("FoldFunctionOnSet", 4, (args, context) => {
      const value = getValue(args, 2, "FoldFunctionOnSet");
      if (!isFunctionValue(value)) {
        throw createModuleArgumentError("third", "FoldFunctionOnSet", "function", value);
      }
      const indices = getValue(args, 3, "FoldFunctionOnSet");
      if (!isTlcEnumerable(indices)) {
        throw createModuleArgumentError("fourth", "FoldFunctionOnSet", "set", indices);
      }
      const coverage = context?.environment.coverage;
      return foldOnSet(
        getOperator(args, 0, "FoldFunctionOnSet"),
        getValue(args, 1, "FoldFunctionOnSet"),
        indices,
        (index) => applyIndex(value, index, coverage),
        coverage,
      );
    }),
    getSignature("Functions.foldFunctionOnSet", [OPERATOR, VALUE, VALUE, VALUE]),
  ),
];

const getSetElements = (set: Value) => getSortedFiniteElements(toSetEnumLikeTlc(set));

const countAccepted = (test: OperatorValue, set: Value, coverage: Coverage | undefined) => {
  const elements = coverage
    ? getChargedElements(coverage, set, () => getSetElements(set))
    : getSetElements(set);
  const draws =
    coverage && createBoundEnumerator(coverage, { kind: "Drained", value: set, elements });
  let count = 0;
  for (const element of elements) {
    draws?.next();
    if (isAccepted(test, element, "second", "Quantify", "boolean-valued operator")) count++;
  }
  draws?.next();
  return count;
};

export const FINITE_SETS_OPERATORS: Builtin[] = [
  overrideWithJava(
    defineHigherOrderOperator("FoldSet", 3, (args, context) => {
      const set = getValue(args, 2, "FoldSet");
      if (!isTlcEnumerable(set)) {
        throw new TlaEvaluationError(
          `Cannot cast tlc2.value.impl.${getJavaClassName(set)} to tlc2.value.impl.Enumerable`,
        );
      }
      return foldOnSet(
        getOperator(args, 0, "FoldSet"),
        getValue(args, 1, "FoldSet"),
        set,
        (element) => element,
        context?.environment.coverage,
      );
    }),
    getSignature("FiniteSetsExt.foldSet", [OPERATOR, VALUE, "tlc2.value.impl.Enumerable"]),
  ),
  overrideWithJava(
    defineHigherOrderOperator("Quantify", 2, (args, context) => {
      const set = getValue(args, 0, "Quantify");
      if (!isTlcEnumerable(set)) {
        throw createModuleArgumentError("first", "Quantify", "set", set);
      }
      return countAccepted(getOperator(args, 1, "Quantify"), set, context?.environment.coverage);
    }),
    getSignature("FiniteSetsExt.quantify", [VALUE, OPERATOR]),
  ),
  overrideWithJava(
    defineContextOperator("kSubset", 2, (args, context) => {
      const size = getValue(args, 0, "kSubset");
      if (typeof size !== "number") {
        throw createModuleArgumentError("first", "kSubset", "natural number", size);
      }
      const base = getValue(args, 1, "kSubset");
      if (!isSetValue(base)) throw createModuleArgumentError("second", "kSubset", "set", base);
      const coverage = context?.environment.coverage;
      return {
        kind: "KSubset",
        base,
        size,
        cost: coverage && {
          node: getValueNode(coverage, base),
          charges: coverage,
          isConverted: false,
        },
      };
    }),
    getSignature("FiniteSetsExt.kSubset", [VALUE, VALUE]),
  ),
];

const createMultiplicityError = (element: Value, multiplicity: Value) => {
  const count = prettyPrint(formatValue(multiplicity));
  return new TlaModuleError(
    `Applying FoldBag to the following value,\nwhich is not an element of Nat:\n${count} (in: ${prettyPrint(formatValue(element))}:>${count})`,
  );
};

export const BAGS_OPERATORS: Builtin[] = [
  overrideWithJava(
    defineHigherOrderOperator("FoldBag", 3, (args) => {
      const operator = getOperator(args, 0, "FoldBag");
      let result = getValue(args, 1, "FoldBag");
      const bag = getValue(args, 2, "FoldBag");
      if (!isFunctionValue(bag)) throw createModuleArgumentError("third", "FoldBag", "bag", bag);
      for (const [element, count] of getWrittenPairs(toFunctionRecord(bag))) {
        if (typeof count !== "number" || count <= 0) throw createMultiplicityError(element, count);
        for (let copy = 0; copy < count; copy++) result = operator.call([result, element]);
      }
      return result;
    }),
    getSignature("BagsExt.foldBag", [OPERATOR, VALUE, VALUE]),
  ),
];

const isAccepted = (
  test: OperatorValue,
  element: Value,
  position: string,
  name: string,
  expected: string,
) => {
  const result = test.call([element]);
  if (typeof result !== "boolean") throw createModuleArgumentError(position, name, expected, test);
  return result;
};

const getSubSequenceBounds = (args: Value[], name: string) => {
  const elements = getSequence(args, 0, "first", name);
  const first = getValue(args, 1, name);
  if (typeof first !== "number") throw createModuleArgumentError("second", name, "natural", first);
  const last = getValue(args, 2, name);
  if (typeof last !== "number") throw createModuleArgumentError("third", name, "natural", last);
  if (first <= last) {
    if (first < 1 || first > elements.length) {
      throw createDomainError("second", name, getValue(args, 0, name), first);
    }
    if (last < 1 || last > elements.length) {
      throw createDomainError("third", name, getValue(args, 0, name), last);
    }
  }
  return { elements, first, last };
};

const getCommonLength = (prefix: ArrayLike<Value>, other: ArrayLike<Value>, length: number) => {
  let index = 0;
  while (index < length && isEqualLikeTlc(prefix[index], other[index])) index++;
  return index;
};

const getPrefixUnits = (value: Value, isString: boolean) =>
  !isString ? getSequenceElements(value) : typeof value === "string" ? value : undefined;

const getLongestCommonPrefix = (value: Value): Value => {
  const elements = getNormalizedElements(value);
  if (elements === undefined || elements.length === 0) {
    throw createArgumentError("LongestCommonPrefix", "non-empty set", value);
  }
  const first = elements[0];
  const prefix = getPrefixUnits(first, typeof first === "string");
  if (prefix === undefined) throw createArgumentError("LongestCommonPrefix", "sequence", value);
  let length = prefix.length;
  for (let index = 1; index < elements.length; index++) {
    const other = getPrefixUnits(elements[index], typeof first === "string");
    if (other === undefined) throw createArgumentError("LongestCommonPrefix", "sequence", value);
    if (length === 0) continue;
    // Deviation from TLC: it orders strings by when it first saw them, so longestCommonPrefix reads past the end of a string shorter than the first one.
    length = getCommonLength(prefix, other, Math.min(length, other.length));
    if (length === 0) break;
  }
  return typeof prefix === "string"
    ? rankString(prefix.slice(0, length))
    : createTuple(prefix.slice(0, length));
};

const isPrefix = (left: Value, right: Value) => {
  if (typeof left === "string" && typeof right === "string") return right.startsWith(left);
  const prefix = getSequenceElements(left);
  const elements = getSequenceElements(right);
  if (prefix === undefined || elements === undefined) {
    throw new TlaNullPointerError(
      `Cannot invoke "tlc2.value.impl.TupleValue.size()" because "<local${prefix === undefined ? 2 : 3}>" is null`,
    );
  }
  return (
    prefix.length <= elements.length &&
    getCommonLength(prefix, elements, prefix.length) === prefix.length
  );
};

const getSubsequences = (value: Value) => {
  const elements = getOnlySequence(value, "AllSubSeqs");
  const count = 2 ** elements.length;
  if (count > MAXIMUM_ARRAY_LENGTH) throw new TlaArrayLimitError(count, MAXIMUM_ARRAY_LENGTH);
  const subsequences: Value[] = [];
  for (let mask = 0; mask < count; mask++) {
    subsequences.push(
      createTuple(elements.filter((_element, index) => (mask & (1 << index)) !== 0)),
    );
  }
  return createEnumeratedSet(subsequences);
};

const defineReplacement = (
  name: string,
  method: string,
  evaluateReplaced: EvaluateReplaced,
  replace: (replacement: string, search: string, text: string) => string,
): Builtin =>
  overrideWithJava(
    {
      ...defineLazyOperator(name, 3, (args, context) => {
        const replacement = getThunk(args, 0, name)();
        const search = getThunk(args, 1, name)();
        const text = getThunk(args, 2, name)();
        return typeof replacement === "string" &&
          typeof search === "string" &&
          typeof text === "string"
          ? rankString(replace(replacement, search, text))
          : evaluateReplaced(name, args, context);
      }),
      isStateLevel: false,
    },
    getSignature(`SequencesExt.${method}`, [
      "tlc2.tool.impl.Tool",
      "tla2sany.semantic.ExprOrOpArgNode[]",
      "tlc2.util.Context",
      "tlc2.tool.TLCState",
      "tlc2.tool.TLCState",
      "int",
      "tlc2.tool.coverage.CostModel",
    ]),
  );

export const createSequencesOperators = (evaluateReplaced: EvaluateReplaced): Builtin[] => [
  overrideWithJava(
    defineOperator("SetToSeq", 1, (args) => {
      const elements = getNormalizedElements(getValue(args, 0, "SetToSeq"));
      if (elements === undefined) {
        throw new TlaNullPointerError(
          'Cannot invoke "tlc2.value.impl.Value.normalize()" because the return value of "tlc2.value.impl.Value.toSetEnum()" is null',
        );
      }
      return createTuple(elements.slice());
    }),
    getSignature("SequencesExt.SetToSeq", [VALUE]),
  ),
  overrideWithJava(
    defineOperator("SetToSeqs", 1, (args) =>
      createPermutationSet(
        getSetArgumentElements(getValue(args, 0, "SetToSeqs"), "SetToSeqs", "a finite set"),
        (_domain, range) => createTuple(range),
      ),
    ),
    getSignature("SequencesExt.SetToSeqs", [VALUE]),
  ),
  overrideWithJava(
    defineOperator("Contains", 2, (args) => {
      const elements = getOnlySequence(getValue(args, 0, "Contains"), "Contains");
      const searched = getValue(args, 1, "Contains");
      return elements.some((element) => isEqualLikeTlc(element, searched));
    }),
    getSignature("SequencesExt.Contains", [VALUE, VALUE]),
  ),
  overrideWithJava(
    defineOperator("LongestCommonPrefix", 1, (args) =>
      getLongestCommonPrefix(getValue(args, 0, "LongestCommonPrefix")),
    ),
    getSignature("SequencesExt.longestCommonPrefix", [VALUE]),
  ),
  overrideWithJava(
    defineHigherOrderOperator("FoldSeq", 3, (args, context) =>
      foldFunction(args, "FoldSeq", context?.environment.coverage),
    ),
    getSignature("SequencesExt.foldSeq", [OPERATOR, VALUE, VALUE]),
  ),
  overrideWithJava(
    defineHigherOrderOperator("FoldLeft", 3, (args) => {
      const operator = getOperator(args, 0, "FoldLeft");
      let result = getValue(args, 1, "FoldLeft");
      for (const element of getSequence(args, 2, "third", "FoldLeft")) {
        result = operator.call([result, element]);
      }
      return result;
    }),
    getSignature("SequencesExt.foldLeft", [OPERATOR, VALUE, VALUE]),
  ),
  overrideWithJava(
    defineHigherOrderOperator("FoldRight", 3, (args) => {
      const operator = getOperator(args, 0, "FoldRight");
      const elements = getSequence(args, 1, "second", "FoldRight");
      let result = getValue(args, 2, "FoldRight");
      for (let index = elements.length - 1; index >= 0; index--) {
        result = operator.call([elements[index], result]);
      }
      return result;
    }),
    getSignature("SequencesExt.foldRight", [OPERATOR, VALUE, VALUE]),
  ),
  overrideWithJava(
    defineHigherOrderOperator("FoldLeftDomain", 3, (args) => {
      const operator = getOperator(args, 0, "FoldLeftDomain");
      let result = getValue(args, 1, "FoldLeftDomain");
      const length = getSequence(args, 2, "third", "FoldLeftDomain").length;
      for (let index = 1; index <= length; index++) result = operator.call([result, index]);
      return result;
    }),
    getSignature("SequencesExt.foldLeftDomain", [OPERATOR, VALUE, VALUE]),
  ),
  overrideWithJava(
    defineHigherOrderOperator("FoldRightDomain", 3, (args) => {
      const operator = getOperator(args, 0, "FoldRightDomain");
      const length = getSequence(args, 1, "second", "FoldRightDomain").length;
      let result = getValue(args, 2, "FoldRightDomain");
      for (let index = length; index > 0; index--) result = operator.call([index, result]);
      return result;
    }),
    getSignature("SequencesExt.foldRightDomain", [OPERATOR, VALUE, VALUE]),
  ),
  defineReplacement(
    "ReplaceFirstSubSeq",
    "replaceFirstSubSeq",
    evaluateReplaced,
    (replacement, search, text) => text.replace(search, () => replacement),
  ),
  defineReplacement(
    "ReplaceAllSubSeqs",
    "replaceAllSubSeq",
    evaluateReplaced,
    (replacement, search, text) =>
      search === "" && text !== ""
        ? text.replace(/[^]/g, (unit) => replacement + unit)
        : text.replaceAll(search, () => replacement),
  ),
  overrideWithJava(
    defineOperator("IsPrefix", 2, (args) =>
      isPrefix(getValue(args, 0, "IsPrefix"), getValue(args, 1, "IsPrefix")),
    ),
    getSignature("SequencesExt.isPrefix", [VALUE, VALUE]),
  ),
  overrideWithJava(
    defineHigherOrderOperator("SelectInSeq", 2, (args) => {
      const elements = getSequence(args, 0, "first", "SelectInSeq");
      const test = getOperator(args, 1, "SelectInSeq");
      for (let index = 0; index < elements.length; index++) {
        if (isAccepted(test, elements[index], "third", "SelectInSeq", "boolean-valued operator")) {
          return index + 1;
        }
      }
      return 0;
    }),
    getSignature("SequencesExt.selectInSeq", [VALUE, OPERATOR]),
  ),
  overrideWithJava(
    defineHigherOrderOperator("SelectInSubSeq", 4, (args) => {
      const bounds = getSubSequenceBounds(args, "SelectInSubSeq");
      const test = getOperator(args, 3, "SelectInSubSeq");
      for (let index = bounds.first; index <= bounds.last; index++) {
        const element = bounds.elements[index - 1];
        if (isAccepted(test, element, "fourth", "SelectInSubSeq", "boolean-valued operator")) {
          return index;
        }
      }
      return 0;
    }),
    getSignature("SequencesExt.SelectInSubSeq", [VALUE, VALUE, VALUE, OPERATOR]),
  ),
  overrideWithJava(
    defineHigherOrderOperator("SelectLastInSeq", 2, (args) => {
      const elements = getSequence(args, 0, "first", "SelectLastInSeq");
      const test = getOperator(args, 1, "SelectLastInSeq");
      for (let index = elements.length; index > 0; index--) {
        const element = elements[index - 1];
        if (isAccepted(test, element, "third", "SelectLastInSeq", "boolean-valued function")) {
          return index;
        }
      }
      return 0;
    }),
    getSignature("SequencesExt.selectLastInSeq", [VALUE, OPERATOR]),
  ),
  overrideWithJava(
    defineHigherOrderOperator("SelectLastInSubSeq", 4, (args) => {
      const bounds = getSubSequenceBounds(args, "SelectLastInSubSeq");
      const test = getOperator(args, 3, "SelectLastInSubSeq");
      for (let index = bounds.last; index >= bounds.first; index--) {
        const element = bounds.elements[index - 1];
        if (isAccepted(test, element, "fourth", "SelectLastInSubSeq", "boolean-valued function")) {
          return index;
        }
      }
      return 0;
    }),
    getSignature("SequencesExt.SelectLastInSubSeq", [VALUE, VALUE, VALUE, OPERATOR]),
  ),
  overrideWithJava(
    defineOperator("RemoveFirst", 2, (args) => {
      const elements = getSequence(args, 0, "first", "RemoveFirst");
      const removed = getValue(args, 1, "RemoveFirst");
      const position = elements.findIndex((element) => isEqualLikeTlc(element, removed));
      return createTuple(elements.filter((_element, index) => index !== position));
    }),
    getSignature("SequencesExt.removeFirst", [VALUE, VALUE]),
  ),
  overrideWithJava(
    defineHigherOrderOperator("RemoveFirstMatch", 2, (args) => {
      const elements = getSequence(args, 0, "first", "RemoveFirstMatch");
      const test = getOperator(args, 1, "RemoveFirstMatch");
      const position = elements.findIndex((element) =>
        isAccepted(test, element, "second", "RemoveFirstMatch", "boolean-valued function"),
      );
      return createTuple(elements.filter((_element, index) => index !== position));
    }),
    getSignature("SequencesExt.removeFirstMatch", [VALUE, OPERATOR]),
  ),
  overrideWithJava(
    defineOperator("Suffixes", 1, (args) => {
      const elements = getOnlySequence(getValue(args, 0, "Suffixes"), "Suffixes");
      const suffixes: Value[] = [];
      for (let start = elements.length; start >= 0; start--) {
        suffixes.push(createTuple(elements.slice(start)));
      }
      return createNormalizedSet(suffixes);
    }),
    getSignature("SequencesExt.Suffixes", [VALUE]),
  ),
  overrideWithJava(
    defineOperator("AllSubSeqs", 1, (args) => getSubsequences(getValue(args, 0, "AllSubSeqs"))),
    getSignature("SequencesExt.AllSubSeqs", [VALUE]),
  ),
];
