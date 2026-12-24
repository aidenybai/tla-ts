import { getSequenceElements, type Value } from "../../values";
import { isFunction } from "./proof-terms";

/** A lemma of what an operator gives for tuples of a known length, whatever their elements. */
export interface TupleLemma {
  name: string;
  proof: string;
}

const writeTuple = (elements: readonly string[]) => `<<${elements.join(", ")}>>`;

const createTupleLemma = (
  name: string,
  names: readonly string[],
  tuples: readonly string[],
  computed: string,
  elements: readonly string[],
): TupleLemma => {
  const set = `Seq({${names.join(", ")}})`;
  const quantified = names.join(", ");
  const parts = [
    `jsTuple \\in ${set}`,
    `Len(jsTuple) = ${elements.length}`,
    ...elements.map((element, index) => `jsTuple[${index + 1}] = ${element}`),
  ];
  return {
    name,
    proof: [
      `LEMMA ${name} == \\A ${quantified} : ${computed} = ${writeTuple(elements)}`,
      `  <1> TAKE ${quantified}`,
      `  <1>1. ${tuples.map((tuple) => `${tuple} \\in ${set}`).join(" /\\ ")} OBVIOUS`,
      `  <1> DEFINE jsTuple == ${computed}`,
      `  <1>2. ${parts.join(" /\\ ")} BY <1>1`,
      "  <1> HIDE DEF jsTuple",
      `  <1>3. jsTuple = ${writeTuple(elements)} BY <1>2`,
      "  <1> QED BY <1>3 DEF jsTuple",
    ].join("\n"),
  };
};

const getNames = (size: number) => Array.from({ length: size }, (_value, index) => `x${index + 1}`);

const ELEMENT_LIMIT = 100;

const writeIndexKey = (index: number) =>
  `[type |-> "string", value |-> <<${[...String(index)].map((digit) => digit.charCodeAt(0)).join(", ")}>>]`;

const writeData = (element: string) =>
  `[configurable |-> [type |-> "boolean", value |-> TRUE], enumerable |-> [type |-> "boolean", value |-> TRUE], get |-> Absent, set |-> Absent, value |-> ${element}, writable |-> [type |-> "boolean", value |-> TRUE]]`;

/** The lemma of what JsArrayProps gives for a tuple of size elements, and what it takes of the elements' keys. */
export const findArrayLemma = (size: number) => {
  if (size > ELEMENT_LIMIT) return undefined;
  const name = `JsArrayOf${size}`;
  if (size === 0) {
    const proof = `LEMMA ${name} == \\A n : JsArrayProps(<<>>, n) = [jsKey \\in {-1} |-> n]\n  BY DEF JsArrayProps, JsBuckets`;
    return { name, facts: [], getProof: () => proof };
  }
  const names = getNames(size);
  const keys = names.map((_name, index) => writeIndexKey(index));
  const domain = `{${keys.join(", ")}}`;
  const entry = names
    .slice(0, -1)
    .reduceRight(
      (rest, element, index) => `IF jsKey = ${keys[index]} THEN ${writeData(element)} ELSE ${rest}`,
      writeData(names[size - 1]),
    );
  const bucket = `[jsKey \\in ${domain} |-> ${entry}]`;
  const range = `IntegerMax(0 * 100, 0)..IntegerMin(0 * 100 + 99, Len(jsTuple) - 1)`;
  const read = names.map((_name, index) => `<1>3${index}`);
  const quantified = [...names, "n"].join(", ");
  return {
    name,
    facts: keys.map((key, index) => `JsKey(${index}) = ${key}`),
    getProof: (facts: readonly string[]) =>
      [
        `LEMMA ${name} == \\A ${quantified} : JsArrayProps(${writeTuple(names)}, n) = [jsKey \\in {-1, 0} |-> IF jsKey = -1 THEN n ELSE ${bucket}]`,
        `  <1> TAKE ${quantified}`,
        `  <1> DEFINE jsTuple == ${writeTuple(names)}`,
        `  <1>1. ${[`Len(jsTuple) = ${size}`, ...names.map((element, index) => `jsTuple[${index + 1}] = ${element}`)].join(" /\\ ")} OBVIOUS`,
        "  <1> HIDE DEF jsTuple",
        `  <1>2. JsBuckets(jsTuple) = {0} /\\ {-1} \\cup {0} = {-1, 0} /\\ ${range} = {${names.map((_name, index) => index).join(", ")}}`,
        "    BY <1>1 DEF JsBuckets, IntegerMax, IntegerMin",
        ...keys.flatMap((key, index) => [
          `  ${read[index]}. Str(NumToString(NumFromInt(${index}))) = ${key} /\\ UnitsValue(${key}.value) + 1 = ${index + 1}`,
          `    BY JsIndexKeys, ${facts[index]} DEF JsKey, JsDigits, Str`,
        ]),
        `  <1>4. {Str(NumToString(NumFromInt(jsIndex))) : jsIndex \\in ${range}} = ${domain} BY <1>2, ${read.join(", ")}`,
        `  <1>5. ASSUME NEW jsKey \\in ${domain} PROVE DataDesc(jsTuple[UnitsValue(jsKey.value) + 1], TRUE, TRUE, TRUE) = ${entry}`,
        `    BY <1>1, ${read.join(", ")} DEF DataDesc, Bool, True, False`,
        `  <1>6. JsBucket(jsTuple, 0) = ${bucket} BY Zenon, <1>4, <1>5 DEF JsBucket`,
        "  <1>7. JsArrayProps(jsTuple, n) = [jsKey \\in {-1, 0} |-> IF jsKey = -1 THEN n ELSE JsBucket(jsTuple, 0)]",
        "    <2>1. JsArrayProps(jsTuple, n) = [jsKey \\in {-1} \\cup {0} |-> IF jsKey = -1 THEN n ELSE JsBucket(jsTuple, jsKey)] BY Zenon, <1>2 DEF JsArrayProps",
        "    <2> QED BY <1>2, <2>1",
        "  <1> QED BY Zenon, <1>6, <1>7 DEF jsTuple",
      ].join("\n"),
  };
};

/** The lemma that a tuple of left elements before one of right elements is a tuple of them all. */
export const getConcatenation = (left: number, right: number) => {
  const names = getNames(left + right);
  const tuples = [writeTuple(names.slice(0, left)), writeTuple(names.slice(left))];
  return createTupleLemma(`JsConcat${left}_${right}`, names, tuples, tuples.join(" \\o "), names);
};

/** The lemma that a function on 1..size is the tuple of what it gives. */
export const getBuiltLemma = (size: number): TupleLemma => {
  const name = `JsBuilt${size}`;
  const names = getNames(size);
  const premise = [
    `DOMAIN jsBuilt = 1..${size}`,
    "jsBuilt = [jsKey \\in DOMAIN jsBuilt |-> jsBuilt[jsKey]]",
    ...names.map((element, index) => `jsBuilt[${index + 1}] = ${element}`),
  ].join(" /\\ ");
  const read = names.map((_name, index) => `<1>${index + 2}`);
  return {
    name,
    proof: [
      `LEMMA ${name} == \\A jsBuilt, ${names.join(", ")} : ${premise} => jsBuilt = ${writeTuple(names)}`,
      `  <1> TAKE jsBuilt, ${names.join(", ")}`,
      `  <1> HAVE ${premise}`,
      `  <1> DEFINE jsTuple == ${writeTuple(names)}`,
      `  <1>1. DOMAIN jsTuple = 1..${size} /\\ jsTuple = [jsKey \\in DOMAIN jsTuple |-> jsTuple[jsKey]]`,
      "    BY SMT",
      ...names.flatMap((element, index) => [
        `  ${read[index]}. jsTuple[${index + 1}] = ${element}`,
        "    BY SMT",
      ]),
      "  <1> HIDE DEF jsTuple",
      `  <1>${size + 2}. ASSUME NEW jsKey \\in 1..${size} PROVE jsBuilt[jsKey] = jsTuple[jsKey]`,
      `    <2>1. ${names.map((_name, index) => `jsKey = ${index + 1}`).join(" \\/ ")}`,
      "      BY SMT",
      `    <2> QED BY SMT, <2>1, ${read.join(", ")}`,
      `  <1>${size + 3}. jsBuilt = jsTuple`,
      `    BY SMT, <1>1, <1>${size + 2}`,
      `  <1> QED BY <1>${size + 3} DEF jsTuple`,
    ].join("\n"),
  };
};

/** The lemma of what operator gives for operands, where they are tuples of known lengths. */
export const findTupleLemma = (operator: string | undefined, operands: readonly Value[]) => {
  const sizes = operands.map((operand) =>
    isFunction(operand) ? getSequenceElements(operand)?.length : undefined,
  );
  const first = sizes.at(0);
  const second = sizes.at(1);
  if (first === undefined) return undefined;
  if (operator === "\\o" && second !== undefined && first + second > 0) {
    return getConcatenation(first, second);
  }
  if (operator === "Tail" && first > 0) {
    const names = getNames(first);
    const tuple = writeTuple(names);
    return createTupleLemma(`JsTail${first}`, names, [tuple], `Tail(${tuple})`, names.slice(1));
  }
  if (operator === "DOMAIN" && first > 0) {
    const names = getNames(first);
    const name = `JsDomain${first}`;
    const proof = `LEMMA ${name} == \\A ${names.join(", ")} : DOMAIN ${writeTuple(names)} = 1..${first} OBVIOUS`;
    return { name, proof };
  }
  if (operator !== "Append") return undefined;
  const names = getNames(first + 1);
  const tuple = writeTuple(names.slice(0, first));
  return createTupleLemma(
    `JsAppend${first}`,
    names,
    [tuple],
    `Append(${tuple}, ${names[first]})`,
    names,
  );
};
