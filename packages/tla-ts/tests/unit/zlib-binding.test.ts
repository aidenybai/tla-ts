import zlib from "node:zlib";
import { describe, expect, it } from "vite-plus/test";
import { ZLIB_BINDING } from "../../src/typescript/spec/zlib-binding";

interface NativeZlib {
  init: (
    windowBits: number,
    level: number,
    memLevel: number,
    strategy: number,
    result: Uint32Array,
    callback: () => void,
    dictionary: Uint8Array | undefined,
    isGarbageRejected: boolean,
  ) => void;
  writeSync: (
    flush: number,
    input: Uint8Array,
    inputStart: number,
    inputLength: number,
    output: Uint8Array,
    outputStart: number,
    outputLength: number,
  ) => void;
}

interface Binding {
  Zlib: new (mode: number) => NativeZlib;
  crc32: (data: Uint8Array, value: number) => number;
  crc32c: (data: Uint8Array, value: number) => number;
}

const HOST = new Map<string, unknown>([
  ["MathImul", Math.imul],
  ["DataViewPrototypeGetByteLength", (view: DataView) => view.byteLength],
  ["TypedArrayPrototypeGetByteLength", (view: Uint8Array) => view.byteLength],
  ["TypedArrayPrototypeGetLength", (view: Uint8Array) => view.length],
  ["TypedArrayPrototypeGetSymbolToStringTag", (view: Uint8Array) => view[Symbol.toStringTag]],
  [
    "TypedArrayPrototypeCopyWithin",
    (view: Uint8Array, target: number, start: number, end: number) =>
      view.copyWithin(target, start, end),
  ],
  [
    "TypedArrayPrototypeFill",
    (view: Uint8Array, value: number, start: number, end: number) => view.fill(value, start, end),
  ],
  [
    "TypedArrayPrototypeSet",
    (view: Uint8Array, source: Uint8Array, start: number) => view.set(source, start),
  ],
  [
    "TypedArrayPrototypeSlice",
    (view: Uint8Array, start: number, end: number) => view.slice(start, end),
  ],
  [
    "TypedArrayPrototypeSubarray",
    (view: Uint8Array, start: number, end: number) => view.subarray(start, end),
  ],
  ["libViewGet", Reflect.get],
  ["getFrame", () => undefined],
  ["OS_CODE", zlib.gzipSync("")[9]],
]);
const binding: Binding = new Function(
  ...HOST.keys(),
  `${ZLIB_BINDING}\nreturn { Zlib, crc32, crc32c };`,
)(...HOST.values());

const DEFLATE = 1;
const INFLATE = 2;
const LEVELS = Array.from({ length: 11 }, (_value, index) => index - 1);
const WINDOW_BITS = Array.from({ length: 8 }, (_value, index) => index + 8);
const MEMORY_LEVELS = Array.from({ length: 9 }, (_value, index) => index + 1);
const NOISE = Buffer.from(
  Array.from({ length: 700 }, (_value, index) => (index * index * 31) >> 5),
);
const INPUT = Buffer.concat([
  NOISE,
  Buffer.alloc(600, 7),
  Buffer.from("the quick brown fox jumps over the lazy dog. ".repeat(12)),
  NOISE.subarray(100, 500),
]);
const FAR_INPUT = Buffer.concat([
  NOISE,
  Buffer.alloc(33_000, 1),
  NOISE,
  Buffer.alloc(40_000, "ab"),
]);

const DEFAULTS = { level: 6, memLevel: 8, strategy: 0, windowBits: 15 };

const run = (
  mode: number,
  input: Uint8Array,
  options: typeof DEFAULTS,
  size: number,
) => {
  const handle = new binding.Zlib(mode);
  const result = new Uint32Array(2);
  handle.init(
    options.windowBits,
    options.level,
    options.memLevel,
    options.strategy,
    result,
    () => {},
    undefined,
    false,
  );
  const chunks: Uint8Array[] = [];
  let left = input.length;
  do {
    const output = new Uint8Array(size);
    const start = input.length - left;
    handle.writeSync(zlib.constants.Z_FINISH, input, start, left, output, 0, size);
    chunks.push(output.subarray(0, size - result[0]));
    left = result[1];
  } while (result[0] === 0);
  return Buffer.concat(chunks);
};

describe.each([0, 1, 2, 3, 4])("deflates with strategy %i", (strategy) => {
  it.each(LEVELS)("as Node does at level %i with every window and memory level", (level) => {
    for (const windowBits of WINDOW_BITS)
      for (const memLevel of MEMORY_LEVELS) {
        const options = { level, memLevel, strategy, windowBits };
        const packed = run(DEFLATE, INPUT, options, 16_384);
        const label = JSON.stringify(options);
        expect(packed.toString("base64"), label).toBe(
          zlib.deflateSync(INPUT, options).toString("base64"),
        );
        expect(run(INFLATE, packed, DEFAULTS, 500).equals(INPUT), label).toBe(true);
      }
  });
});

it.each(LEVELS)("deflates more than a window as Node does at level %i", (level) => {
  const options = { ...DEFAULTS, level };
  const packed = run(DEFLATE, FAR_INPUT, options, 16_384);
  expect(packed.equals(zlib.deflateSync(FAR_INPUT, options))).toBe(true);
  expect(run(INFLATE, packed, options, 70_000).equals(FAR_INPUT)).toBe(true);
});

it("agrees with Node's checksums from every start value", () => {
  for (const value of [0, 1, 0x7fffffff, 0x80000000, 0xffffffff]) {
    expect(binding.crc32(INPUT, value)).toBe(zlib.crc32(INPUT, value));
    expect(binding.crc32c(INPUT, value)).toBe(Reflect.get(zlib, "crc32c")(INPUT, value));
  }
});
