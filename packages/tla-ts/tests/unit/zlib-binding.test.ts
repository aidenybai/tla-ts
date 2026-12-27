import { once } from "node:events";
import zlib from "node:zlib";
import { describe, expect, it } from "vite-plus/test";
import { getBrotliDecoderText } from "../../src/typescript/spec/brotli";
import { ZLIB_BINDING } from "../../src/typescript/spec/zlib-binding";

interface NativeStream {
  onerror: (message: string, errno: number, code: string) => void;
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

interface NativeBrotli extends NativeStream {
  init: (
    params: Uint32Array,
    result: Uint32Array,
    callback: () => void,
    dictionary: Uint8Array | undefined,
  ) => void;
}

interface NativeZlib extends NativeStream {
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
  params: (level: number, strategy: number) => void;
}

interface Binding {
  Zlib: new (mode: number) => NativeZlib;
  BrotliDecoder: new (mode: number) => NativeBrotli;
  crc32: (data: Uint8Array, value: number) => number;
  crc32c: (data: Uint8Array, value: number) => number;
}

const HOST = new Map<string, unknown>([
  ["MathImul", Math.imul],
  ["MathClz32", Math.clz32],
  ["MathFloor", Math.floor],
  ["ReflectApply", Reflect.apply],
  ["StringPrototypeCharCodeAt", (text: string, index: number) => text.charCodeAt(index)],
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
  `${ZLIB_BINDING}
const readBrotliDecoder = () => { ${getBrotliDecoderText()} };
return { Zlib, BrotliDecoder: readBrotliDecoder(), crc32, crc32c };`,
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

const run = (mode: number, input: Uint8Array, options: typeof DEFAULTS, size: number) => {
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

it("deflates as Node does after a level of 0 that lasts more than a window", async () => {
  const chunkSize = 1 << 20;
  const options = { ...DEFAULTS, windowBits: 11, memLevel: 9, chunkSize };
  let seed = 1;
  const parts = Array.from({ length: 100 }, () =>
    Buffer.from(
      Array.from({ length: 3400 }, () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed >>> 29;
      }),
    ),
  );
  const stream = zlib.createDeflate(options);
  const wanted: Buffer[] = [];
  stream.on("data", (chunk: Buffer) => wanted.push(chunk));
  const handle = new binding.Zlib(DEFLATE);
  const result = new Uint32Array(2);
  handle.init(11, options.level, 9, 0, result, () => {}, undefined, false);
  const found: Uint8Array[] = [];
  const write = (input: Uint8Array, flush: number) => {
    const output = new Uint8Array(chunkSize);
    handle.writeSync(flush, input, 0, input.length, output, 0, chunkSize);
    found.push(output.subarray(0, chunkSize - result[0]));
  };
  for (const [index, part] of parts.entries()) {
    const level = index % 2 === 0 ? 0 : options.level;
    await new Promise((resolve) => stream.write(part, resolve));
    await new Promise((resolve) => stream.params(level, 0, () => resolve(undefined)));
    write(part, zlib.constants.Z_NO_FLUSH);
    write(new Uint8Array(), zlib.constants.Z_SYNC_FLUSH);
    handle.params(level, 0);
  }
  stream.end();
  await once(stream, "end");
  write(new Uint8Array(), zlib.constants.Z_FINISH);
  expect(Buffer.concat(found).equals(Buffer.concat(wanted))).toBe(true);
});

it("agrees with Node's checksums from every start value", () => {
  for (const value of [0, 1, 0x7fffffff, 0x80000000, 0xffffffff]) {
    expect(binding.crc32(INPUT, value)).toBe(zlib.crc32(INPUT, value));
    expect(binding.crc32c(INPUT, value)).toBe(Reflect.get(zlib, "crc32c")(INPUT, value));
  }
});

const constants = zlib.constants;
const BROTLI_SOURCE = Buffer.concat([
  INPUT,
  Buffer.from("The time of the government, which was one of the first people. "),
  Buffer.from('<a href="http://www.example.com/">Information about this</a> '.repeat(3)),
  FAR_INPUT,
]);
const PREFIX = BROTLI_SOURCE.subarray(300, 1500);

interface DecoderOptions {
  params: Record<number, number>;
  dictionary?: Buffer;
}

const decodeInNode = (input: Uint8Array, options: DecoderOptions) => {
  try {
    return zlib.brotliDecompressSync(input, options).toString("base64");
  } catch (error) {
    const failure = Object(error);
    return `${failure.code} ${failure.errno}`;
  }
};

const decode = (
  input: Uint8Array,
  options: DecoderOptions,
  inputSize: number,
  outputSize: number,
) => {
  const handle = new binding.BrotliDecoder(constants.BROTLI_DECODE);
  const params = new Uint32Array(10).fill(0xffffffff);
  for (const [key, value] of Object.entries(options.params)) params[Number(key)] = value;
  const result = new Uint32Array(2);
  let failure = "";
  handle.onerror = (_message, errno, code) => {
    failure = `${code} ${errno}`;
  };
  handle.init(params, result, () => {}, options.dictionary);
  const chunks: Uint8Array[] = [];
  let start = 0;
  do {
    const size = Math.min(inputSize, input.length - start);
    const isLast = start + size === input.length;
    const output = new Uint8Array(outputSize);
    const flush = isLast ? constants.BROTLI_OPERATION_FINISH : constants.BROTLI_OPERATION_PROCESS;
    handle.writeSync(flush, input, start, size, output, 0, outputSize);
    if (failure !== "") return failure;
    chunks.push(output.subarray(0, outputSize - result[0]));
    start += size - result[1];
  } while (result[0] === 0 || (result[1] === 0 && start < input.length));
  return Buffer.concat(chunks).toString("base64");
};

describe("decodes Brotli", () => {
  const text = BROTLI_SOURCE.toString("base64");
  const MODES = [
    constants.BROTLI_MODE_GENERIC,
    constants.BROTLI_MODE_TEXT,
    constants.BROTLI_MODE_FONT,
  ];
  const QUALITIES = Array.from({ length: 12 }, (_value, index) => index);

  it.each(QUALITIES)("that Node makes at quality %i with every window and mode", (quality) => {
    for (let windowBits = 10; windowBits <= 24; windowBits++) {
      const params = {
        [constants.BROTLI_PARAM_QUALITY]: quality,
        [constants.BROTLI_PARAM_LGWIN]: windowBits,
        [constants.BROTLI_PARAM_MODE]: MODES[windowBits % 3],
        [constants.BROTLI_PARAM_NPOSTFIX]: windowBits % 4,
        [constants.BROTLI_PARAM_NDIRECT]: (windowBits % 16) << (windowBits % 4),
      };
      const packed = zlib.brotliCompressSync(BROTLI_SOURCE, { params });
      expect(decode(packed, { params: {} }, packed.length, 16_384) === text, `${windowBits}`).toBe(
        true,
      );
    }
  });

  it.each([
    [1, 16_384],
    [7, 1000],
    [70_000, 97],
  ])("from chunks of %i bytes to chunks of %i", (inputSize, outputSize) => {
    const packed = zlib.brotliCompressSync(BROTLI_SOURCE);
    expect(decode(packed, { params: {} }, inputSize, outputSize) === text).toBe(true);
  });

  it("with a large window and a ring buffer of a fixed size", () => {
    const packed = zlib.brotliCompressSync(BROTLI_SOURCE, {
      params: { [constants.BROTLI_PARAM_LARGE_WINDOW]: 1, [constants.BROTLI_PARAM_LGWIN]: 26 },
    });
    const params = {
      [constants.BROTLI_DECODER_PARAM_LARGE_WINDOW]: 1,
      [constants.BROTLI_DECODER_PARAM_DISABLE_RING_BUFFER_REALLOCATION]: 1,
    };
    expect(decode(packed, { params }, packed.length, 16_384) === text).toBe(true);
    expect(decode(packed, { params: {} }, packed.length, 16_384)).toBe(
      decodeInNode(packed, { params: {} }),
    );
  });

  it.each([1, 5, 11])("that refers to a dictionary, from quality %i", (quality) => {
    const packing = {
      params: { [constants.BROTLI_PARAM_QUALITY]: quality },
      dictionary: PREFIX,
    };
    const packed = zlib.brotliCompressSync(BROTLI_SOURCE, packing);
    for (const dictionary of [PREFIX, PREFIX.subarray(1), undefined]) {
      const options = { params: {}, dictionary };
      expect(decode(packed, options, packed.length, 16_384) === decodeInNode(packed, options)).toBe(
        true,
      );
    }
  });

  it.each([1, 9, 11])("that is cut or changed as Node does, from quality %i", (quality) => {
    const packed = zlib.brotliCompressSync(BROTLI_SOURCE.subarray(0, 2600), {
      params: { [constants.BROTLI_PARAM_QUALITY]: quality },
    });
    const seen = new Set<string>();
    for (let index = 0; index < 400; index++) {
      const changed = Buffer.from(packed);
      const position = index < 200 ? index >> 2 : (index * 7919) % packed.length;
      changed[position] ^= 1 << ((index * 3) % 8);
      const input = index % 8 === 7 ? packed.subarray(0, position) : changed;
      const wanted = decodeInNode(input, { params: {} });
      expect(decode(input, { params: {} }, input.length, 16_384) === wanted, `${index}`).toBe(true);
      if (wanted.startsWith("ERR_") || wanted.startsWith("Z_")) seen.add(wanted);
    }
    expect(seen.size).toBeGreaterThan(3);
  });
});
