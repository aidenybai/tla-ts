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

/** The lemma that a tuple of left elements before one of right elements is a tuple of them all. */
export const getConcatenation = (left: number, right: number) => {
  const names = getNames(left + right);
  const tuples = [writeTuple(names.slice(0, left)), writeTuple(names.slice(left))];
  return createTupleLemma(`JsConcat${left}_${right}`, names, tuples, tuples.join(" \\o "), names);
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
