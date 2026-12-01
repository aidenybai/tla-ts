import { checkJavaArity, defineBinary, defineOperator, getJavaInteger, getValue } from "./builtins";
import { createCborOperators } from "./cbor";
import type { Builtin } from "./evaluate";
import type { FileSystem } from "./json";

const INT_VALUE = "tlc2.value.impl.IntValue";

const getBitwiseSignature = (method: string, arity: number) =>
  `public static ${INT_VALUE} tlc2.overrides.Bitwise.${method}(${Array.from({ length: arity }, () => INT_VALUE).join(",")})`;

// TLC's MethodHandle casts all four arguments, from the last to the first.
const defineBitwisePair = (name: string, compute: (left: number, right: number) => number) => {
  const signature = getBitwiseSignature(name, 4);
  return checkJavaArity(
    defineOperator(name, 4, (args) => {
      getJavaInteger(getValue(args, 3, name), signature);
      getJavaInteger(getValue(args, 2, name), signature);
      const right = getJavaInteger(getValue(args, 1, name), signature);
      return compute(getJavaInteger(getValue(args, 0, name), signature), right);
    }),
    signature,
  );
};

export const invertBits = (value: number) => ~value & (0x7fffffff >> (Math.clz32(value) - 1));

export const shiftRight = (value: number, shift: number) => (value >>> shift) | 0;

const NOT_SIGNATURE = getBitwiseSignature("NotR", 1);

const SHIFT_SIGNATURE = getBitwiseSignature("shiftR", 2);

const BITWISE_OPERATORS: Builtin[] = [
  defineBitwisePair("And", (left, right) => left & right),
  defineBitwisePair("Or", (left, right) => left | right),
  defineBitwisePair("Xor", (left, right) => left ^ right),
  checkJavaArity(
    defineOperator("Not", 1, (args) =>
      invertBits(getJavaInteger(getValue(args, 0, "Not"), NOT_SIGNATURE)),
    ),
    NOT_SIGNATURE,
  ),
  checkJavaArity(
    defineBinary("shiftR", (value, position) => {
      const shift = getJavaInteger(position, SHIFT_SIGNATURE);
      return shiftRight(getJavaInteger(value, SHIFT_SIGNATURE), shift);
    }),
    SHIFT_SIGNATURE,
  ),
];

export const getCommunityOverrides = (name: string, files: FileSystem) =>
  name === "Bitwise" ? BITWISE_OPERATORS : name === "CBOR" ? createCborOperators(files) : undefined;
