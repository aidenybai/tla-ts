import { describe, expect, it } from "vite-plus/test";
import { getSequence, print } from "./web-harness";

const HEADER = [0, 0x61, 0x73, 0x6d, 1, 0, 0, 0];
const [I32, I64, F32, F64, V128] = [0x7f, 0x7e, 0x7d, 0x7c, 0x7b];

const getSection = (id: number, content: readonly number[]) => [id, content.length, ...content];

const getModule = (
  params: readonly number[],
  results: readonly number[],
  code: readonly number[],
  options: { hasMemory?: boolean } = {},
) =>
  Uint8Array.from([
    ...HEADER,
    ...getSection(1, [1, 0x60, params.length, ...params, results.length, ...results]),
    ...getSection(3, [1, 0]),
    ...(options.hasMemory ? getSection(5, [1, 0, 1]) : []),
    ...getSection(7, options.hasMemory ? [2, 1, 0x66, 0, 0, 1, 0x6d, 2, 0] : [1, 1, 0x66, 0, 0]),
    ...getSection(10, [1, code.length + 2, 0, ...code, 0x0b]),
  ]);

const getExport = (module: Uint8Array<ArrayBuffer>, name: string) =>
  new WebAssembly.Instance(new WebAssembly.Module(module)).exports[name];

const callModule = (module: Uint8Array<ArrayBuffer>, args: readonly (number | bigint)[]) => {
  const run = getExport(module, "f");
  if (typeof run !== "function") throw new Error("The module exports no function");
  return run(...args);
};

const getLimbs = (value: bigint): bigint[] =>
  value === 0n ? [] : [value & 32_767n, ...getLimbs(value >> 15n)];

const getLiteral = (value: number | bigint) =>
  typeof value === "bigint"
    ? `<<${getLimbs(BigInt.asUintN(64, value)).join(", ")}>>`
    : value === -2_147_483_648
      ? "(0 - 2147483647 - 1)"
      : `(0 - ${-value})`;

const readValue = (text: string) =>
  text.startsWith("<<")
    ? (text.match(/\d+/g) ?? []).reduceRight((total, limb) => (total << 15n) | BigInt(limb), 0n)
    : Number(text);

const toUnsigned = (value: unknown) =>
  typeof value === "bigint" ? BigInt.asUintN(64, value) : value;

const getFloatBits = (value: number) => {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  return view.getBigUint64(0);
};

const getSingleBits = (value: number) => {
  const view = new DataView(new ArrayBuffer(4));
  view.setFloat32(0, value);
  return view.getInt32(0);
};

const INTEGERS = [0, 1, -1, 31, 0x12345678, 2_147_483_647, -2_147_483_648];
const LONGS = [0n, 1n, -1n, 63n, 0x123456789abcdef0n, 2n ** 63n - 1n, -(2n ** 63n)];
const NUMBERS = [0, -0, 1.5, -2.5, 0.1, 1e10, -(2 ** 53), 5e-324, Infinity];
const BIT_TYPES = new Map([
  [F32, { type: I32, to: 0xbe, from: 0xbc }],
  [F64, { type: I64, to: 0xbf, from: 0xbd }],
]);

const VALUES = new Map<number, readonly (number | bigint)[]>([
  [I32, INTEGERS],
  [I64, LONGS],
  [F32, NUMBERS.map(getSingleBits)],
  [F64, NUMBERS.map(getFloatBits)],
]);

// WebAssembly leaves the sign of a NaN open, and x86 and ARM differ in it: https://webassembly.github.io/spec/core/exec/numerics.html#nan-propagation
const NANS = new Map<number, { negative: number | bigint; positive: number | bigint }>([
  [F32, { negative: -0x400000, positive: 0x7fc00000 }],
  [F64, { negative: 0xfff8000000000000n, positive: 0x7ff8000000000000n }],
]);

const getRange = (first: number, last: number) =>
  Array.from({ length: last - first + 1 }, (_value, index) => first + index);

const getOperationModule = (type: number, count: number, opcode: number, result: number) => {
  const bits = BIT_TYPES.get(type);
  const resultBits = BIT_TYPES.get(result);
  return getModule(
    Array.from({ length: count }, () => bits?.type ?? type),
    [resultBits?.type ?? result],
    [
      ...getRange(0, count - 1).flatMap((index) => [
        0x20,
        index,
        ...(bits === undefined ? [] : [bits.to]),
      ]),
      opcode,
      ...(resultBits === undefined ? [] : [resultBits.from]),
    ],
  );
};

const getPairs = (type: number) => {
  const values = VALUES.get(type) ?? [];
  return values.flatMap((first) => values.map((second) => [first, second]));
};

describe.each([
  {
    title: "i32",
    type: I32,
    comparisons: [0x46, 0x4f],
    operations: [0x6a, 0x6c],
    bits: [0x71, 0x78],
  },
  {
    title: "i64",
    type: I64,
    comparisons: [0x51, 0x5a],
    operations: [0x7c, 0x7e],
    bits: [0x83, 0x8a],
  },
  {
    title: "f32",
    type: F32,
    comparisons: [0x5b, 0x60],
    operations: [0x92, 0x94],
    bits: [0x96, 0x98],
  },
  {
    title: "f64",
    type: F64,
    comparisons: [0x61, 0x66],
    operations: [0xa0, 0xa2],
    bits: [0xa4, 0xa6],
  },
])("$title instructions", (kind) => {
  it.each([
    { title: "compare", range: kind.comparisons, result: I32 },
    { title: "calculate", range: kind.operations, result: kind.type },
    { title: "combine", range: kind.bits, result: kind.type },
  ])("$title like V8", async (group) => {
    const cases = getRange(group.range[0], group.range[1]).flatMap((opcode) => {
      const module = getOperationModule(kind.type, 2, opcode, group.result);
      return getPairs(kind.type).map((args) => {
        const value = toUnsigned(callModule(module, args));
        const nan = NANS.get(group.result);
        return {
          opcode,
          args,
          value: nan !== undefined && value === nan.negative ? nan.positive : value,
        };
      });
    });
    const printed = await print(
      cases.map((entry) => `WasmBinary(${entry.opcode}, ${entry.args.map(getLiteral).join(", ")})`),
      { isNative: true },
    );
    expect(printed.map(readValue)).toEqual(cases.map((entry) => entry.value));
  });
});

const VECTOR_START = [0x41, 0, 0x41, 0, 0xfd, 0, 4, 0, 0x41, 16, 0xfd, 0, 4, 0, 0xfd];
const VECTOR_END = [0xfd, 11, 4, 0];

const getVectorModule = (opcode: number) =>
  getModule(
    [],
    [],
    [
      ...VECTOR_START,
      ...(opcode < 128 ? [opcode] : [(opcode & 127) | 128, opcode >> 7]),
      ...VECTOR_END,
    ],
    { hasMemory: true },
  );

const VECTORS = [
  getRange(0, 15),
  getRange(120, 135),
  [0, 0, 128, 63, 0, 0, 0, 192, 255, 255, 255, 127, 0, 0, 0, 128],
  [0, 0, 0, 0, 0, 0, 240, 63, 154, 153, 153, 153, 153, 153, 185, 191],
];

const callVector = (opcode: number, args: readonly (readonly number[])[]) => {
  const instance = new WebAssembly.Instance(new WebAssembly.Module(getVectorModule(opcode)));
  const memory = instance.exports.m;
  const run = instance.exports.f;
  if (!(memory instanceof WebAssembly.Memory) || typeof run !== "function") {
    throw new Error("The module exports no memory");
  }
  const octets = new Uint8Array(memory.buffer);
  octets.set(args.flat());
  run();
  return [...octets.subarray(0, 16)];
};

describe("vector instructions", () => {
  it.each([
    { title: "i8x16.swizzle", opcode: 14 },
    { title: "i8x16.lt_u", opcode: 38 },
    { title: "f32x4.lt", opcode: 67 },
    { title: "v128.andnot", opcode: 79 },
    { title: "i8x16.narrow_i16x8_u", opcode: 102 },
    { title: "i8x16.add_sat_s", opcode: 111 },
    { title: "i16x8.q15mulr_sat_s", opcode: 130 },
    { title: "i32x4.dot_i16x8_s", opcode: 186 },
    { title: "i64x2.extmul_high_i32x4_u", opcode: 223 },
    { title: "f32x4.pmax", opcode: 235 },
    { title: "f64x2.add", opcode: 240 },
  ])("$title works like V8's", async (instruction) => {
    const pairs = VECTORS.flatMap((first) => VECTORS.map((second) => [first, second]));
    const printed = await print(
      pairs.map(
        (pair) =>
          `WasmVectorBinary(${instruction.opcode}, <<${pair[0].join(", ")}>>, <<${pair[1].join(", ")}>>)`,
      ),
      { isNative: true },
    );
    expect(printed.map((text) => (text.match(/\d+/g) ?? []).map(Number))).toEqual(
      pairs.map((pair) => callVector(instruction.opcode, pair)),
    );
  });
});

const MODULES = [
  { title: "an empty module", octets: Uint8Array.from(HEADER) },
  { title: "a wrong version", octets: Uint8Array.from([...HEADER.slice(0, 4), 2, 0, 0, 0]) },
  { title: "a cut section", octets: Uint8Array.from([...HEADER, 1, 5, 1]) },
  { title: "a sum", octets: getModule([I32, I32], [I32], [0x20, 0, 0x20, 1, 0x6a]) },
  { title: "a missing operand", octets: getModule([I32], [I32], [0x20, 0, 0x6a]) },
  { title: "an operand of another type", octets: getModule([I64], [I32], [0x20, 0, 0x45]) },
  { title: "an unknown local", octets: getModule([], [I32], [0x20, 3]) },
  { title: "a value too many", octets: getModule([], [], [0x41, 1]) },
  { title: "a loop", octets: getModule([], [], [0x03, 0x40, 0x0c, 0, 0x0b]) },
  { title: "an unknown label", octets: getModule([], [], [0x0c, 5]) },
  { title: "unreachable code", octets: getModule([], [I32], [0x00, 0x6a]) },
  { title: "a load without a memory", octets: getModule([], [], [0x41, 0, 0x28, 2, 0, 0x1a]) },
  { title: "a load", octets: getModule([], [], [0x41, 0, 0x28, 2, 0, 0x1a], { hasMemory: true }) },
  {
    title: "a load with a wide alignment",
    octets: getModule([], [], [0x41, 0, 0x28, 3, 0, 0x1a], { hasMemory: true }),
  },
  { title: "a vector", octets: getModule([V128], [V128], [0x20, 0, 0xfd, 77]) },
  { title: "a null reference", octets: getModule([], [], [0xd0, 0x70, 0x1a]) },
  { title: "a catch of an unknown tag", octets: getModule([], [], [0x1f, 0x40, 1, 0, 0, 0, 0x0b]) },
];

describe("the validator", () => {
  it.each(MODULES)("judges $title like V8", async (module) => {
    expect(
      await print([`WasmRead(${getSequence(module.octets)}, WasmNoTypes).at # 0`], {
        isNative: true,
      }),
    ).toEqual([WebAssembly.validate(module.octets) ? "TRUE" : "FALSE"]);
  });
});
