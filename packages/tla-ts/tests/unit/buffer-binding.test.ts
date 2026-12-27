import { expect, it } from "vite-plus/test";
import {
  BUFFER_BINDING,
  BUFFER_BINDING_PRIMORDIALS,
} from "../../src/typescript/spec/buffer-binding";

interface Bytes {
  bytes: number[];
}

const bytes = (values: number[]): Bytes => ({ bytes: values });

const uncurryThis = Function.prototype.bind.bind(Function.prototype.call);
const getGetter = (owner: object, key: string | symbol) =>
  uncurryThis(Reflect.getOwnPropertyDescriptor(owner, key)?.get ?? (() => undefined));
const typedArrayPrototype = Reflect.getPrototypeOf(Uint8Array.prototype) ?? {};
const PRIMORDIALS = new Map<string, unknown>([
  ["ArrayBufferIsView", ArrayBuffer.isView],
  ["ArrayPrototypePush", uncurryThis(Array.prototype.push)],
  ["ArrayPrototypeSlice", uncurryThis(Array.prototype.slice)],
  ["DataViewPrototypeGetBuffer", getGetter(DataView.prototype, "buffer")],
  ["DataViewPrototypeGetByteLength", getGetter(DataView.prototype, "byteLength")],
  ["DataViewPrototypeGetByteOffset", getGetter(DataView.prototype, "byteOffset")],
  ["MathFloor", Math.floor],
  ["MathMax", Math.max],
  ["MathMin", Math.min],
  ["MathTrunc", Math.trunc],
  ["NumberIsNaN", Number.isNaN],
  ["ObjectDefineProperty", Object.defineProperty],
  ["ReflectApply", Reflect.apply],
  ["ReflectConstruct", Reflect.construct],
  ["StringFromCharCode", String.fromCharCode],
  ["StringPrototypeCharCodeAt", uncurryThis(String.prototype.charCodeAt)],
  ["StringPrototypeToLowerCase", uncurryThis(String.prototype.toLowerCase)],
  ["TypedArrayPrototypeFill", uncurryThis(Uint8Array.prototype.fill)],
  ["TypedArrayPrototypeGetBuffer", getGetter(typedArrayPrototype, "buffer")],
  ["TypedArrayPrototypeGetByteLength", getGetter(typedArrayPrototype, "byteLength")],
  ["TypedArrayPrototypeGetByteOffset", getGetter(typedArrayPrototype, "byteOffset")],
  ["TypedArrayPrototypeGetLength", getGetter(typedArrayPrototype, "length")],
  ["TypedArrayPrototypeGetSymbolToStringTag", getGetter(typedArrayPrototype, Symbol.toStringTag)],
  ["TypedArrayPrototypeSet", uncurryThis(Uint8Array.prototype.set)],
  ["TypedArrayPrototypeSubarray", uncurryThis(Uint8Array.prototype.subarray)],
  ["Uint8Array", Uint8Array],
]);
const getBinding = (minor: number): unknown =>
  new Function(
    "NODE_MINOR",
    "unmodeled",
    ...BUFFER_BINDING_PRIMORDIALS,
    `${BUFFER_BINDING}\nreturn binding;`,
  )(
    minor,
    (name: string) => {
      throw new Error(`stops at ${name}`);
    },
    ...BUFFER_BINDING_PRIMORDIALS.map((name) => PRIMORDIALS.get(name)),
  );
const BINDING = getBinding(15);

const isBytes = (value: unknown): value is Bytes =>
  typeof value === "object" && value !== null && "bytes" in value;

const getOutcome = (binding: unknown, method: string, args: readonly unknown[]) => {
  const values = args.map((argument) =>
    isBytes(argument) ? new Uint8Array(argument.bytes) : argument,
  );
  try {
    const result: unknown = Reflect.apply(Reflect.get(Object(binding), method), binding, values);
    return [
      result instanceof Uint8Array
        ? [...result]
        : result === undefined
          ? "undefined"
          : Number.isNaN(result)
            ? "NaN"
            : result,
      ...values.filter((value) => value instanceof Uint8Array).map((value) => [...value]),
    ];
  } catch (error) {
    return error instanceof Error
      ? [`${error.name} ${String(Reflect.get(error, "code"))} ${error.message}`]
      : [error];
  }
};

const FUZZED_CASES: [string, unknown[], unknown[]][] = [
  [
    "asciiSlice",
    [bytes([0, 239, 143, 143]), 3, 8],
    ["RangeError ERR_OUT_OF_RANGE Index out of range"],
  ],
  [
    "base64Write",
    [bytes([170, 170, 170, 170]), "\u39c0\u6b00\u1e78\uf500\u1d40\uba00\uea40\u9900", Infinity, 2],
    ['RangeError ERR_BUFFER_OUT_OF_BOUNDS "offset" is outside of buffer bounds'],
  ],
  [
    "base64Write",
    [
      bytes([170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170]),
      "===J0Q=-J +Ja-Qa!=!-a!",
      0,
      16,
    ],
    [0, [170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170]],
  ],
  ["byteLengthUtf8", ["\u5440\u1300\u0600\u1600\ua600\ub640\u4540\uec00"], [23]],
  ["compare", [bytes([]), bytes([])], [0, [], []]],
  ["compareOffset", [bytes([]), bytes([]), 0, 0, 0, 0], [0, [], []]],
  [
    "indexOfNumber",
    [bytes([143, 224, 224, 0, 0, 64]), 188, 1, false, 7],
    [-1, [143, 224, 224, 0, 0, 64]],
  ],
  ["indexOfBuffer", [bytes([]), bytes([]), 5, 3, false, 5], [0, [], []]],
  [
    "indexOfString",
    [
      bytes([
        120, 120, 230, 172, 160, 200, 128, 231, 136, 128, 230, 136, 128, 121, 121, 230, 172, 160,
        200, 128, 231, 136, 128, 230, 136, 128, 0, 0, 0, 0,
      ]),
      "\u6b20\u0200\u7200\u6200",
      12,
      0,
      false,
      19,
    ],
    [
      -1,
      [
        120, 120, 230, 172, 160, 200, 128, 231, 136, 128, 230, 136, 128, 121, 121, 230, 172, 160,
        200, 128, 231, 136, 128, 230, 136, 128, 0, 0, 0, 0,
      ],
    ],
  ],
  ["fill", [bytes([]), -1, 6, 0, "ucs2"], [-2, []]],
  ["swap16", [bytes([])], ["undefined", []]],
  ["isAscii", [bytes([])], [true, []]],
  ["isLatin1", ["\ub400"], [false]],
  ["btoa", [""], [""]],
  ["atob", ["Q\f\f\f/Q\f\f=Q"], [-2]],
  ["copy", [bytes([]), bytes([]), 0, 0, 0], [0, [], []]],
  [
    "base64urlSlice",
    [
      bytes([
        0, 191, 64, 224, 64, 224, 0, 143, 143, 0, 224, 191, 239, 191, 0, 64, 0, 224, 239, 239, 224,
        191, 0, 239, 224, 143, 191, 191, 0, 0, 0, 64, 239, 239, 191, 224, 191, 239, 239, 143, 0, 0,
        143, 0, 0, 0, 64, 0,
      ]),
      undefined,
      100,
    ],
    ["RangeError ERR_OUT_OF_RANGE Index out of range"],
  ],
  [
    "hexWrite",
    [bytes([170, 170, 170, 170, 170, 170, 170, 170]), "", undefined, -3],
    ["RangeError ERR_OUT_OF_RANGE Index out of range"],
  ],
  [
    "base64Write",
    [
      bytes([
        170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170,
        170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170,
      ]),
      "!a\u0100J =+=a!--aJ -++  ",
      0,
      32,
    ],
    [
      1,
      [
        104, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170,
        170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170,
      ],
    ],
  ],
  ["byteLengthUtf8", ["\u1100\u3400\uf400\u4f00"], [12]],
  ["compare", [bytes([]), bytes([64, 0, 0, 224])], [-1, [], [64, 0, 0, 224]]],
  ["compareOffset", [bytes([]), bytes([]), 0, 0, 0, 0], [0, [], []]],
  [
    "indexOfNumber",
    [
      bytes([
        143, 0, 0, 143, 239, 0, 191, 0, 0, 239, 239, 0, 224, 192, 239, 128, 0, 191, 0, 0, 0, 224, 0,
        224, 143, 0, 128, 0, 239, 0, 191, 191, 224, 0, 64, 0, 239, 224, 0, 239, 224, 143, 191, 128,
        239, 64, 0, 0,
      ]),
      172,
      -13,
      false,
      13,
    ],
    [
      -1,
      [
        143, 0, 0, 143, 239, 0, 191, 0, 0, 239, 239, 0, 224, 192, 239, 128, 0, 191, 0, 0, 0, 224, 0,
        224, 143, 0, 128, 0, 239, 0, 191, 191, 224, 0, 64, 0, 239, 224, 0, 239, 224, 143, 191, 128,
        239, 64, 0, 0,
      ],
    ],
  ],
  ["indexOfBuffer", [bytes([]), bytes([]), 9, 4, false, 3], [0, [], []]],
  [
    "indexOfString",
    [
      bytes([
        120, 120, 233, 144, 128, 229, 144, 128, 225, 144, 128, 230, 190, 128, 121, 121, 233, 144,
        128, 229, 144, 128, 225, 144, 128, 230, 190, 128, 0, 0,
      ]),
      "\u9400\u5400\u1400\u6f80",
      -12,
      1,
      false,
      19,
    ],
    [
      2,
      [
        120, 120, 233, 144, 128, 229, 144, 128, 225, 144, 128, 230, 190, 128, 121, 121, 233, 144,
        128, 229, 144, 128, 225, 144, 128, 230, 190, 128, 0, 0,
      ],
    ],
  ],
  [
    "fill",
    [bytes([170, 170, 170, 170, 170, 170, 170, 170]), -1, 12, 8, "hex"],
    [-2, [170, 170, 170, 170, 170, 170, 170, 170]],
  ],
  ["swap64", [bytes([])], ["undefined", []]],
  ["stringLengthUtf8", [bytes([0, 0])], [2, [0, 0]]],
  ["isLatin1", ["\u9200\u8200\u8d80\uaa00\u5a00\u8a00\u3a00\u6a40"], [false]],
  ["btoa", ["\ue140\ue800\u6380\ua600"], [-1]],
  ["atob", ["\f0=0=Q"], [-2]],
  [
    "copy",
    [bytes([224, 143, 239, 0, 239, 191, 191, 191]), bytes([0, 191]), 0, 0, 2],
    [2, [224, 143, 239, 0, 239, 191, 191, 191], [224, 143]],
  ],
  ["base64Slice", [bytes([0, 224, 191, 0, 0, 239]), 5, "2"], ["", [0, 224, 191, 0, 0, 239]]],
  [
    "base64Write",
    [bytes([]), "", "2", 2],
    ['RangeError ERR_BUFFER_OUT_OF_BOUNDS "offset" is outside of buffer bounds'],
  ],
  [
    "base64Write",
    [
      bytes([
        170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170,
        170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170,
      ]),
      "+0a+=0+!-0=!a!",
      0,
      32,
    ],
    [
      3,
      [
        251, 70, 190, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170,
        170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170,
      ],
    ],
  ],
  [
    "byteLengthUtf8",
    [
      "\u2f00\u5400\u1400\ud440\u9338\uf340\u8000\u2000\uc000\u6039\u7400\ucf00\u8700\u9a00\uca00\u1580\u0d00\uf540\u1c00\u1c00\ub700\uaf00\ud400\u2f00\u8200\u8d00\u7500\u9d00\u0500\u4040\u1600\ua600\ub600\u4600\uf100\u7800\u7380\u0000\ua000\u4040\udf00\u1700\u0f40\uc600\ud600\u6600\u7640\u3c00",
    ],
    [141],
  ],
  [
    "compare",
    [bytes([239, 64, 192, 143]), bytes([0, 64, 0, 0])],
    [1, [239, 64, 192, 143], [0, 64, 0, 0]],
  ],
  ["compareOffset", [bytes([]), bytes([]), 0, 0, 0, 0], [0, [], []]],
  ["indexOfNumber", [bytes([239, 57, 0, 224]), 84, -1, false, 21], [-1, [239, 57, 0, 224]]],
  ["indexOfBuffer", [bytes([]), bytes([143]), -5, 4, false, -1], [-1, [], [143]]],
  [
    "indexOfString",
    [
      bytes([
        120, 120, 229, 156, 128, 228, 188, 128, 234, 136, 128, 234, 180, 128, 121, 121, 229, 156,
        128, 228, 188, 128, 234, 136, 128, 234, 180, 128, 0, 0,
      ]),
      "\u5700\u4f00\ua200\uad00",
      4,
      0,
      true,
      3,
    ],
    [
      -1,
      [
        120, 120, 229, 156, 128, 228, 188, 128, 234, 136, 128, 234, 180, 128, 121, 121, 229, 156,
        128, 228, 188, 128, 234, 136, 128, 234, 180, 128, 0, 0,
      ],
    ],
  ],
  ["fill", [bytes([]), -1, 6, 4, "ucs2"], [-2, []]],
  ["swap64", [bytes([])], ["undefined", []]],
  ["isUtf8", [bytes([143, 0])], [false, [143, 0]]],
  ["isLatin1", ["\u7e40\u4d00\u3540\u5c00"], [false]],
  ["btoa", [""], [""]],
  ["atob", [""], [""]],
  [
    "copy",
    [bytes([239, 143, 64, 0, 143, 224]), bytes([143, 191, 0, 0]), 1, 1, 3],
    [3, [239, 143, 64, 0, 143, 224], [143, 143, 64, 0]],
  ],
  [
    "ucs2Slice",
    [bytes([64, 143, 239, 240, 0, 143, 0, 56]), 8, 2],
    ["", [64, 143, 239, 240, 0, 143, 0, 56]],
  ],
  [
    "utf8WriteStatic",
    [
      bytes([170, 170, 170, 170, 170, 170, 170, 170]),
      "\uc000\u6040\uff00\u3740\u2e00\u1900\ue140\ue800\uc840\ua700\u1f00\u5700\u4f00\ua278\u1900\ue140",
      8,
      3,
    ],
    [0, [170, 170, 170, 170, 170, 170, 170, 170]],
  ],
  [
    "base64Write",
    [
      bytes([
        170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170,
        170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170,
      ]),
      "a-+0aJa=Q++Q!a aaQ",
      0,
      32,
    ],
    [
      5,
      [
        107, 239, 180, 104, 150, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170,
        170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170,
      ],
    ],
  ],
  ["byteLengthUtf8", ["\u9c00\u9c00\u9c00\u9c00\u9c40\u9b00\u3300\u2600"], [24]],
  ["compare", [bytes([]), bytes([])], [0, [], []]],
  ["compareOffset", [bytes([]), bytes([]), 0, 0, 0, 0], [0, [], []]],
  [
    "indexOfNumber",
    [
      bytes([224, 191, 64, 0, 143, 0, 0, 224, 0, 224, 128, 0, 0, 239, 191, 0, 64, 239, 224, 191]),
      64,
      -1,
      false,
      23,
    ],
    [16, [224, 191, 64, 0, 143, 0, 0, 224, 0, 224, 128, 0, 0, 239, 191, 0, 64, 239, 224, 191]],
  ],
  ["indexOfBuffer", [bytes([]), bytes([]), -9, 1, false, -5], [0, [], []]],
  [
    "indexOfString",
    [
      bytes([
        120, 120, 226, 128, 128, 236, 129, 128, 229, 188, 128, 233, 156, 128, 121, 121, 226, 128,
        128, 236, 129, 128, 229, 188, 128, 233, 156, 128, 0, 0,
      ]),
      "\u2000\uc040\u5f00\u9700",
      -20,
      0,
      false,
      3,
    ],
    [
      -1,
      [
        120, 120, 226, 128, 128, 236, 129, 128, 229, 188, 128, 233, 156, 128, 121, 121, 226, 128,
        128, 236, 129, 128, 229, 188, 128, 233, 156, 128, 0, 0,
      ],
    ],
  ],
  [
    "fill",
    [
      bytes([170, 170, 170, 170]),
      "\ue000\u8000\ubb00\u5300\uab00\u5e80\u6200\u6d00",
      4,
      6,
      "base64url",
    ],
    [-2, [170, 170, 170, 170]],
  ],
  ["swap32", [bytes([])], ["undefined", []]],
  ["stringLengthUtf8", [bytes([])], [0, []]],
  ["isLatin1", ["\u7200\ufd00\u6540\u0080\uf000\u1000\u3000\u5000"], [false]],
  ["btoa", [""], [""]],
  ["atob", ["///0\f/00"], ["\u00ff\u00ff\u00f4\u00ffM"]],
  ["copy", [bytes([]), bytes([0, 0, 239, 0]), 1, 0, 0], [0, [], [0, 0, 239, 0]]],
  [
    "ucs2Slice",
    [
      bytes([
        239, 0, 0, 239, 0, 0, 191, 0, 224, 239, 56, 0, 64, 224, 0, 239, 239, 128, 239, 191, 64, 0,
        0, 239, 239, 0, 239, 143, 0, 143, 191, 239, 64, 143, 224, 0, 0, 64, 0, 239, 239, 0, 224, 64,
      ]),
      undefined,
      undefined,
    ],
    [
      "\u00ef\uef00\u0000\u00bf\uefe08\ue040\uef00\u80ef\ubfef@\uef00\u00ef\u8fef\u8f00\uefbf\u8f40\u00e0\u4000\uef00\u00ef\u40e0",
      [
        239, 0, 0, 239, 0, 0, 191, 0, 224, 239, 56, 0, 64, 224, 0, 239, 239, 128, 239, 191, 64, 0,
        0, 239, 239, 0, 239, 143, 0, 143, 191, 239, 64, 143, 224, 0, 0, 64, 0, 239, 239, 0, 224, 64,
      ],
    ],
  ],
  [
    "utf8WriteStatic",
    [
      bytes([170, 170, 170, 170]),
      "\u8040\u1f00\uf200\ue240\u5100\ud900\u3c80\u70c0\ufa00\uc500\u6d00\u5500\u7d00\ue500\u8d00\u7540\u9c40\u9b00\u3300\u8b00\u3e00\u0e40\u93c0\u5500\ua500\u4d00\u3500\uf800\u5800\ub800\u1840\uae00",
      8,
      "2",
    ],
    ['RangeError ERR_BUFFER_OUT_OF_BOUNDS "offset" is outside of buffer bounds'],
  ],
  [
    "base64Write",
    [
      bytes([
        170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170,
        170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170,
      ]),
      "a-JQ00-+ J - +aaQQJQ=!0=",
      0,
      32,
    ],
    [
      12,
      [
        107, 226, 80, 211, 79, 190, 39, 239, 154, 105, 4, 9, 170, 170, 170, 170, 170, 170, 170, 170,
        170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170,
      ],
    ],
  ],
  [
    "byteLengthUtf8",
    [
      "\udc00\udc00\udc40\udb40\u7200\u6200\u6d00\uf080\u0e40\u5d40\uc400\u0400\udf00\u1700\uaa78\uca00\u7a00\uaa40\u5900\ubc00\ubc00\ubc00\ubc00\ubc00\u5778\u5640\ue540\u8c00\u0c00\u2778\ua600\ub600\u4638\u5e00\u2e00\u7e00\u4e00\uc600\ud600\u6640\u7500\u9d40\u0400\u4400\u8400\uc440\u0300\udb00\u7300\u6600\u7640\uc800\ua800\u8800\u9000\u4b78\u6a38\uf000\u1000\u3000\u5040\u6f00\uc280\u3000",
    ],
    [189],
  ],
  ["compare", [bytes([]), bytes([])], [0, [], []]],
  ["compareOffset", [bytes([]), bytes([]), 0, 0, 0, 0], [0, [], []]],
  ["indexOfNumber", [bytes([191, 0, 0, 0, 0, 0]), 164, -13, false, 13], [-1, [191, 0, 0, 0, 0, 0]]],
  ["indexOfBuffer", [bytes([]), bytes([]), 13, 3, false, 17], [0, [], []]],
  [
    "indexOfString",
    [
      bytes([
        120, 120, 230, 168, 128, 225, 168, 128, 228, 168, 128, 239, 168, 128, 121, 121, 230, 168,
        128, 225, 168, 128, 228, 168, 128, 239, 168, 128, 0, 0,
      ]),
      "\u6a00\u1a00\u4a00\ufa00",
      4,
      0,
      false,
      3,
    ],
    [
      -1,
      [
        120, 120, 230, 168, 128, 225, 168, 128, 228, 168, 128, 239, 168, 128, 121, 121, 230, 168,
        128, 225, 168, 128, 228, 168, 128, 239, 168, 128, 0, 0,
      ],
    ],
  ],
  [
    "fill",
    [bytes([170, 170, 170, 170, 170, 170, 170, 170]), -1, 10, 8, "ascii"],
    [-2, [170, 170, 170, 170, 170, 170, 170, 170]],
  ],
  ["swap16", [bytes([])], ["undefined", []]],
  ["isAscii", [bytes([0, 239, 143, 56])], [false, [0, 239, 143, 56]]],
  ["isLatin1", ["\u9400\uef80\u1200\u0240"], [false]],
  ["btoa", ["\u8800\u6800\u4840\u2700\u9f00\u7280\u6000\u2800"], [-1]],
  ["atob", ["Q0///Q0=\fQ0Q"], [-2]],
  [
    "copy",
    [bytes([143, 0, 0, 0, 0, 224]), bytes([239, 0, 0, 0]), 0, 2, 4],
    [4, [143, 0, 0, 0, 0, 224], [0, 0, 0, 224]],
  ],
  [
    "utf8Slice",
    [bytes([143, 64, 191, 0, 239, 143, 191, 0]), 8, 0],
    ["", [143, 64, 191, 0, 239, 143, 191, 0]],
  ],
  [
    "base64urlWrite",
    [bytes([170, 170, 170, 170]), "", 100, 3],
    ['RangeError ERR_BUFFER_OUT_OF_BOUNDS "offset" is outside of buffer bounds'],
  ],
  [
    "base64Write",
    [
      bytes([170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170]),
      "++",
      0,
      16,
    ],
    [1, [251, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170]],
  ],
  ["byteLengthUtf8", [""], [0]],
  ["compare", [bytes([0, 0, 224, 0]), bytes([143, 0])], [-1, [0, 0, 224, 0], [143, 0]]],
  ["compareOffset", [bytes([]), bytes([]), 0, 0, 0, 0], [0, [], []]],
  ["indexOfNumber", [bytes([239, 191]), 80, -9, false, 19], [-1, [239, 191]]],
  ["indexOfBuffer", [bytes([]), bytes([]), -3, 1, false, -1], [0, [], []]],
  [
    "indexOfString",
    [
      bytes([
        120, 120, 234, 141, 128, 121, 121, 234, 141, 128, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        0, 0, 0, 0, 0, 0,
      ]),
      "\ua340",
      -4,
      0,
      false,
      27,
    ],
    [
      -1,
      [
        120, 120, 234, 141, 128, 121, 121, 234, 141, 128, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        0, 0, 0, 0, 0, 0,
      ],
    ],
  ],
  ["fill", [bytes([]), -1, 2, 8, "latin1"], [-2, []]],
  ["swap32", [bytes([])], ["undefined", []]],
  ["isAscii", [bytes([])], [true, []]],
  [
    "isLatin1",
    [
      "\u2a40\ud900\u3c00\u3c00\ud700\u6a00\u1a00\u4a00\ufa40\u6000\u0000\ua000\u4040\udf00\u1700\uaa80",
    ],
    [false],
  ],
  ["btoa", [""], [""]],
  ["atob", ["0\f"], [-1]],
  ["copy", [bytes([]), bytes([143, 224, 143, 239]), 0, 0, 0], [0, [], [143, 224, 143, 239]]],
  [
    "latin1Slice",
    [bytes([0, 0, 0, 0, 191, 64, 0, 191]), NaN, undefined],
    ["\u0000\u0000\u0000\u0000\u00bf@\u0000\u00bf", [0, 0, 0, 0, 191, 64, 0, 191]],
  ],
  [
    "utf8WriteStatic",
    [
      bytes([170, 170, 170, 170, 170, 170, 170, 170]),
      "\ue700\u5f38\u8600\u9640\u2540\ucc00\u4c00\ucc00",
      2,
      5,
    ],
    [3, [170, 170, 238, 156, 128, 170, 170, 170]],
  ],
  [
    "base64Write",
    [
      bytes([170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170]),
      "-JaQJQJaQ+-!aQQ +JJ ",
      0,
      16,
    ],
    [12, [248, 150, 144, 37, 2, 90, 67, 239, 154, 65, 15, 137, 170, 170, 170, 170]],
  ],
  ["byteLengthUtf8", ["\u8000\u2000\u5b80\u5e00\u2e00\u7e00\u4e00\u9e00"], [24]],
  ["compare", [bytes([0, 191]), bytes([64, 224])], [-1, [0, 191], [64, 224]]],
  ["compareOffset", [bytes([]), bytes([]), 0, 0, 0, 0], [0, [], []]],
  [
    "indexOfNumber",
    [bytes([191, 0, 239, 191, 128, 0]), 184, -3, false, -5],
    [-1, [191, 0, 239, 191, 128, 0]],
  ],
  ["indexOfBuffer", [bytes([]), bytes([]), 9, 3, false, 1], [0, [], []]],
  [
    "indexOfString",
    [
      bytes([
        120, 120, 121, 121, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        0, 0,
      ]),
      "",
      4,
      0,
      false,
      19,
    ],
    [
      4,
      [
        120, 120, 121, 121, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        0, 0,
      ],
    ],
  ],
  [
    "fill",
    [bytes([170, 170, 170, 170, 170, 170, 170, 170]), -1, 2, 6, "ucs2"],
    ["undefined", [170, 170, 255, 255, 255, 255, 170, 170]],
  ],
  ["swap16", [bytes([])], ["undefined", []]],
  [
    "stringLengthUtf8",
    [bytes([224, 0, 0, 0, 0, 191, 224, 0])],
    [8, [224, 0, 0, 0, 0, 191, 224, 0]],
  ],
  [
    "isLatin1",
    [
      "\u1700\uaa00\u5a00\u8a00\ud580\u6800\u4800\uc300\u9b40\u3200\ubd00\u2500\ucd00\ub540\udc00\u0000\udd00\u4500\ued00\u7080\u8e00\ude00\u4979\u3b00\ud300\uc600\ud600\u6640\uab80\u9300\ueb00\u0300",
    ],
    [false],
  ],
  [
    "btoa",
    [
      "\u7340\uca00\u7a00\u4500\ued00\ud540\ufc00\ufc00\ufc00\u9700\u8f00\u4700\ubf00\uf700\u8a78\u4100",
    ],
    [-1],
  ],
  ["atob", ["\fQ=="], [-1]],
  [
    "copy",
    [bytes([0, 0]), bytes([224, 239, 0, 0, 143, 191, 0, 191]), 4, 1, 1],
    [1, [0, 0], [224, 239, 0, 0, 0, 191, 0, 191]],
  ],
  ["hexSlice", [bytes([]), undefined, undefined], ["", []]],
  [
    "ucs2Write",
    [bytes([]), "", "2", -1],
    ['RangeError ERR_BUFFER_OUT_OF_BOUNDS "offset" is outside of buffer bounds'],
  ],
  [
    "base64Write",
    [
      bytes([
        170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170,
        170, 170, 170, 170, 170, 170,
      ]),
      "=a- J ",
      0,
      24,
    ],
    [
      0,
      [
        170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170,
        170, 170, 170, 170, 170, 170,
      ],
    ],
  ],
  ["byteLengthUtf8", ["\ub600\u4600\u5600\ue600"], [12]],
  ["compare", [bytes([0, 143, 143, 0]), bytes([])], [1, [0, 143, 143, 0], []]],
  ["compareOffset", [bytes([]), bytes([]), 0, 0, 0, 0], [0, [], []]],
  ["indexOfNumber", [bytes([0, 239, 239, 0]), 264, -1, false, 7], [-1, [0, 239, 239, 0]]],
  ["indexOfBuffer", [bytes([]), bytes([]), -1, 3, false, 11], [0, [], []]],
  [
    "indexOfString",
    [
      bytes([
        120, 120, 224, 188, 128, 236, 156, 128, 227, 188, 128, 238, 145, 128, 121, 121, 224, 188,
        128, 236, 156, 128, 227, 188, 128, 238, 145, 128, 0, 0,
      ]),
      "\u0f00\uc700\u3f00\ue440",
      -20,
      0,
      false,
      19,
    ],
    [
      -1,
      [
        120, 120, 224, 188, 128, 236, 156, 128, 227, 188, 128, 238, 145, 128, 121, 121, 224, 188,
        128, 236, 156, 128, 227, 188, 128, 238, 145, 128, 0, 0,
      ],
    ],
  ],
  ["fill", [bytes([]), -1, 4, 8, "base64url"], [-2, []]],
  ["swap64", [bytes([])], ["undefined", []]],
  ["isAscii", [bytes([143, 0, 239, 0, 0, 0, 191, 0])], [false, [143, 0, 239, 0, 0, 0, 191, 0]]],
  [
    "isLatin1",
    [
      "\u9700\u2a00\u7500\u3800\u9800\uf839\u9600\u4e00\u9e00\u6e00\ube40\u8d00\u7500\u9d00\u0500\uad00\u9500\ubd00\ub840\u4e00\u9e40\uda00\u0a00\u5580\ue800\uc800\ua800\u8800\u6800\u4800\u5020\u58a0\u6c00\uec00\u6c00\u8700\u9a00\u6500\u0d00\u9000\ub000\ud000\uf000\u1038\u3800\u9800\uf800\u5800",
    ],
    [false],
  ],
  ["btoa", [""], [""]],
  ["atob", ["Q/=/0/=///="], [-2]],
  [
    "copy",
    [bytes([239, 224, 191, 239]), bytes([143, 224, 0, 128, 143, 0, 0, 143]), 4, 0, 4],
    [4, [239, 224, 191, 239], [143, 224, 0, 128, 239, 224, 191, 239]],
  ],
  [
    "latin1Slice",
    [bytes([0, 191, 143, 0, 224, 239, 224, 239]), -Infinity, 8],
    ["RangeError ERR_OUT_OF_RANGE Index out of range"],
  ],
  ["ucs2Write", [bytes([170, 170, 170, 170]), "", 3, 5], [0, [170, 170, 170, 170]]],
  [
    "base64Write",
    [
      bytes([170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170]),
      "",
      0,
      16,
    ],
    [0, [170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170]],
  ],
  ["byteLengthUtf8", [""], [0]],
  ["compare", [bytes([64, 0]), bytes([0, 0, 143, 0])], [1, [64, 0], [0, 0, 143, 0]]],
  ["compareOffset", [bytes([]), bytes([]), 0, 0, 0, 0], [0, [], []]],
  [
    "indexOfNumber",
    [
      bytes([
        0, 0, 0, 0, 224, 239, 224, 64, 0, 0, 224, 191, 0, 0, 0, 239, 0, 0, 224, 0, 191, 0, 224, 0,
        0, 143, 0, 143, 224, 191, 224, 0, 143, 224, 191, 143, 0, 224, 143, 128,
      ]),
      76,
      -1,
      false,
      7,
    ],
    [
      -1,
      [
        0, 0, 0, 0, 224, 239, 224, 64, 0, 0, 224, 191, 0, 0, 0, 239, 0, 0, 224, 0, 191, 0, 224, 0,
        0, 143, 0, 143, 224, 191, 224, 0, 143, 224, 191, 143, 0, 224, 143, 128,
      ],
    ],
  ],
  ["indexOfBuffer", [bytes([]), bytes([]), -13, 3, false, 11], [0, [], []]],
  [
    "indexOfString",
    [
      bytes([
        120, 120, 231, 164, 128, 228, 132, 128, 228, 165, 128, 233, 128, 128, 121, 121, 231, 164,
        128, 228, 132, 128, 228, 165, 128, 233, 128, 128, 0, 0,
      ]),
      "\u7900\u4100\u4940\u9000",
      -12,
      0,
      false,
      19,
    ],
    [
      -1,
      [
        120, 120, 231, 164, 128, 228, 132, 128, 228, 165, 128, 233, 128, 128, 121, 121, 231, 164,
        128, 228, 132, 128, 228, 165, 128, 233, 128, 128, 0, 0,
      ],
    ],
  ],
  ["fill", [bytes([]), "", 2, 10, "ascii"], [-2, []]],
  ["swap64", [bytes([])], ["undefined", []]],
  [
    "isAscii",
    [
      bytes([
        224, 0, 0, 64, 191, 224, 143, 239, 224, 0, 239, 0, 0, 191, 143, 143, 0, 239, 0, 224, 239,
        120, 0, 191, 143, 0, 240, 0, 143, 224, 191, 239,
      ]),
    ],
    [
      false,
      [
        224, 0, 0, 64, 191, 224, 143, 239, 224, 0, 239, 0, 0, 191, 143, 143, 0, 239, 0, 224, 239,
        120, 0, 191, 143, 0, 240, 0, 143, 224, 191, 239,
      ],
    ],
  ],
  ["isLatin1", ["\u0100\u0900\u5100\ud900\ua100\ua940\uf000\u1000"], [false]],
  [
    "btoa",
    [
      "\u5000\u7000\u9000\ub000\ud038\uf800\uf300\u4b00\u6300\u3b40\ud200\uc200\ucd00\u5000\u7000\u9040",
    ],
    [-1],
  ],
  ["atob", ["/==000=00\f"], [-2]],
  [
    "copy",
    [bytes([239, 191]), bytes([128, 239, 191, 0, 0, 143]), 6, 0, 0],
    [0, [239, 191], [128, 239, 191, 0, 0, 143]],
  ],
  [
    "ucs2Slice",
    [bytes([143, 191, 0, 0, 239, 191, 0, 191]), NaN, 1],
    ["", [143, 191, 0, 0, 239, 191, 0, 191]],
  ],
  [
    "ucs2Write",
    [bytes([]), "\u4e00\u9e00\u6e00\ube00", 5, 8],
    ['RangeError ERR_BUFFER_OUT_OF_BOUNDS "offset" is outside of buffer bounds'],
  ],
  [
    "base64Write",
    [bytes([170, 170, 170, 170, 170, 170, 170, 170]), "aJ=+JQ+ Q-0-+!=J", 0, 8],
    [1, [104, 170, 170, 170, 170, 170, 170, 170]],
  ],
  ["byteLengthUtf8", [""], [0]],
  ["compare", [bytes([]), bytes([0, 143, 143, 224])], [-1, [], [0, 143, 143, 224]]],
  ["compareOffset", [bytes([]), bytes([]), 0, 0, 0, 0], [0, [], []]],
  [
    "indexOfNumber",
    [
      bytes([
        0, 0, 143, 224, 224, 0, 0, 191, 192, 191, 239, 143, 0, 143, 0, 0, 0, 0, 143, 224, 0, 128,
        64, 239, 224, 191, 191, 0,
      ]),
      216,
      -3,
      false,
      13,
    ],
    [
      -1,
      [
        0, 0, 143, 224, 224, 0, 0, 191, 192, 191, 239, 143, 0, 143, 0, 0, 0, 0, 143, 224, 0, 128,
        64, 239, 224, 191, 191, 0,
      ],
    ],
  ],
  ["indexOfBuffer", [bytes([]), bytes([]), 11, 4, false, 11], [0, [], []]],
  [
    "indexOfString",
    [
      bytes([
        120, 120, 237, 152, 128, 200, 128, 231, 136, 128, 230, 137, 128, 121, 121, 237, 152, 128,
        200, 128, 231, 136, 128, 230, 137, 128, 0, 0, 0, 0,
      ]),
      "\ud600\u0200\u7200\u6240",
      4,
      0,
      false,
      -5,
    ],
    [
      -1,
      [
        120, 120, 237, 152, 128, 200, 128, 231, 136, 128, 230, 137, 128, 121, 121, 237, 152, 128,
        200, 128, 231, 136, 128, 230, 137, 128, 0, 0, 0, 0,
      ],
    ],
  ],
  ["fill", [bytes([]), "", 4, 8, "base64url"], [-2, []]],
  ["swap64", [bytes([])], ["undefined", []]],
  ["isAscii", [bytes([0, 0, 191, 0, 143, 0, 0, 224])], [false, [0, 0, 191, 0, 143, 0, 0, 224]]],
  ["isLatin1", ["\u4800\u5000\u9820\uae00\u9978\u6800\u4800\u2800"], [false]],
  ["btoa", [""], [""]],
  ["atob", ["0Q///\f"], [-1]],
  [
    "copy",
    [bytes([0, 56, 217, 0, 239, 191, 224, 191]), bytes([239, 224, 64, 128]), 0, 6, 2],
    [2, [0, 56, 217, 0, 239, 191, 224, 191], [224, 191, 64, 128]],
  ],
  ["hexSlice", [bytes([0, 239]), "2", 2], ["", [0, 239]]],
  [
    "base64Write",
    [bytes([170, 170, 170, 170]), "\ud300\u2b00\u4300\u1b00", -3, 8],
    ["RangeError ERR_OUT_OF_RANGE Index out of range"],
  ],
  [
    "base64Write",
    [
      bytes([
        170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170,
        170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170,
      ]),
      "-!0!0a+J=+0000aa!a==--a!!Q",
      0,
      32,
    ],
    [
      4,
      [
        251, 77, 26, 248, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170,
        170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170,
      ],
    ],
  ],
  ["byteLengthUtf8", [""], [0]],
  ["compare", [bytes([]), bytes([])], [0, [], []]],
  ["compareOffset", [bytes([]), bytes([]), 0, 0, 0, 0], [0, [], []]],
  ["indexOfNumber", [bytes([239, 143, 143, 0]), 200, -11, false, 13], [-1, [239, 143, 143, 0]]],
  ["indexOfBuffer", [bytes([]), bytes([]), -13, 3, false, 1], [0, [], []]],
  [
    "indexOfString",
    [
      bytes([
        120, 120, 121, 121, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        0, 0,
      ]),
      "",
      -20,
      0,
      false,
      -5,
    ],
    [
      0,
      [
        120, 120, 121, 121, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        0, 0,
      ],
    ],
  ],
  [
    "fill",
    [bytes([170, 170, 170, 170, 170, 170, 170, 170]), "", 6, 10, "ucs2"],
    [-2, [170, 170, 170, 170, 170, 170, 170, 170]],
  ],
  ["swap64", [bytes([])], ["undefined", []]],
  ["isUtf8", [bytes([])], [true, []]],
  ["isLatin1", ["\u9400\u5400\u1440\ud300\u2b00\u4300\ub600\u0000"], [false]],
  ["btoa", ["\u0c00\u8c00\ua700\uba80"], [-1]],
  ["atob", ["=00==Q\f/"], [-2]],
  [
    "copy",
    [bytes([191, 0, 0, 0]), bytes([143, 191, 191, 0, 0, 239, 0, 224]), 0, 1, 3],
    [3, [191, 0, 0, 0], [0, 0, 0, 0, 0, 239, 0, 224]],
  ],
  [
    "latin1Slice",
    [bytes([239, 143, 239, 224, 0, 239, 239, 191]), 2, undefined],
    ["\u00ef\u00e0\u0000\u00ef\u00ef\u00bf", [239, 143, 239, 224, 0, 239, 239, 191]],
  ],
  [
    "base64Write",
    [bytes([170, 170, 170, 170]), "", 8, Infinity],
    ['RangeError ERR_BUFFER_OUT_OF_BOUNDS "offset" is outside of buffer bounds'],
  ],
  [
    "base64Write",
    [bytes([170, 170, 170, 170, 170, 170, 170, 170]), "a =+= + Q=0 J0=+Q-", 0, 8],
    [0, [170, 170, 170, 170, 170, 170, 170, 170]],
  ],
  ["byteLengthUtf8", [""], [0]],
  ["compare", [bytes([56, 224]), bytes([])], [1, [56, 224], []]],
  ["compareOffset", [bytes([]), bytes([]), 0, 0, 0, 0], [0, [], []]],
  [
    "indexOfNumber",
    [bytes([224, 0, 224, 0, 0, 0]), 116, -11, false, -1],
    [-1, [224, 0, 224, 0, 0, 0]],
  ],
  ["indexOfBuffer", [bytes([]), bytes([]), -9, 3, false, 7], [0, [], []]],
  [
    "indexOfString",
    [
      bytes([
        120, 120, 211, 128, 234, 185, 128, 239, 181, 128, 230, 144, 128, 121, 121, 211, 128, 234,
        185, 128, 239, 181, 128, 230, 144, 128, 0, 0, 0, 0,
      ]),
      "\u04c0\uae40\ufd40\u6400",
      -12,
      0,
      false,
      11,
    ],
    [
      -1,
      [
        120, 120, 211, 128, 234, 185, 128, 239, 181, 128, 230, 144, 128, 121, 121, 211, 128, 234,
        185, 128, 239, 181, 128, 230, 144, 128, 0, 0, 0, 0,
      ],
    ],
  ],
  [
    "fill",
    [bytes([170, 170, 170, 170]), -1, 2, 2, "base64url"],
    ["undefined", [170, 170, 170, 170]],
  ],
  ["swap64", [bytes([])], ["undefined", []]],
  ["isUtf8", [bytes([0, 0, 224, 143])], [false, [0, 0, 224, 143]]],
  ["isLatin1", [""], [true]],
  [
    "btoa",
    [
      "\u5600\ue600\u9100\u1900\ue100\u8400\uc400\u0400\udf00\u1740\ud160\u0e00\u5e00\uc980\u7c00\u7c00",
    ],
    [-1],
  ],
  ["atob", ["Q0Q0/0\f==Q"], [-2]],
  [
    "copy",
    [bytes([239, 0, 143, 239]), bytes([56, 64, 239, 0, 191, 191]), 2, 2, 2],
    [2, [239, 0, 143, 239], [56, 64, 143, 239, 191, 191]],
  ],
  ["base64Slice", [bytes([]), 5, 5], ["", []]],
  [
    "hexWrite",
    [
      bytes([170, 170, 170, 170, 170, 170, 170, 170]),
      "\u5d00\u60008\ua840\u8700\uff00\u5f00\u3200\ubd00\u2500\u6880\u4600\u5600\ue600\u9180\u4e00\u9e40\u6d00\u5500\u1880\u7640\u0500\uad00\u9500\ubd00\u2500\ucd00\ub540\u1200\u9d00\ua000\u4000",
      -3,
      -Infinity,
    ],
    ["RangeError ERR_OUT_OF_RANGE Index out of range"],
  ],
  [
    "base64Write",
    [
      bytes([
        170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170,
        170, 170, 170, 170, 170, 170,
      ]),
      "!!00+ Q0J -Q!Q! = + =QJa+!",
      0,
      24,
    ],
    [
      6,
      [
        211, 79, 144, 208, 159, 144, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170, 170,
        170, 170, 170, 170, 170, 170,
      ],
    ],
  ],
  ["byteLengthUtf8", ["\uc200\u3200\u2200\u9200"], [12]],
  ["compare", [bytes([]), bytes([143, 0])], [-1, [], [143, 0]]],
  ["compareOffset", [bytes([]), bytes([]), 0, 0, 0, 0], [0, [], []]],
  ["indexOfNumber", [bytes([]), 52, 13, false, 13], [-1, []]],
  ["indexOfBuffer", [bytes([]), bytes([]), 9, 1, false, 1], [0, [], []]],
  [
    "indexOfString",
    [
      bytes([
        120, 120, 121, 121, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        0, 0,
      ]),
      "",
      -20,
      0,
      false,
      -5,
    ],
    [
      0,
      [
        120, 120, 121, 121, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        0, 0,
      ],
    ],
  ],
  [
    "fill",
    [bytes([170, 170, 170, 170, 170, 170, 170, 170]), -1, 2, 2, undefined],
    ["undefined", [170, 170, 170, 170, 170, 170, 170, 170]],
  ],
  ["swap32", [bytes([])], ["undefined", []]],
  ["isUtf8", [bytes([143, 0, 0, 143])], [false, [143, 0, 0, 143]]],
  ["isLatin1", ["\u4200\u4d00\u3538\u6500\u0d40\u2a80\ud800\u3840"], [false]],
  ["btoa", ["\u2a80\ud800\u3800\u9800\uf800\u5800\ub800\ub300"], [-1]],
  ["atob", ["Q0/\fQ0//\f0\f="], [-2]],
  [
    "copy",
    [bytes([191, 239, 0, 224]), bytes([143, 0, 56, 0]), 3, 1, 1],
    [1, [191, 239, 0, 224], [143, 0, 56, 239]],
  ],
  [
    "latin1Slice",
    [
      bytes([
        191, 64, 0, 239, 191, 191, 143, 191, 191, 191, 143, 0, 239, 0, 0, 224, 239, 64, 239, 0, 0,
        0, 239, 0, 64, 184, 128, 239, 191, 239, 239, 224, 224, 0, 239, 143, 191, 239, 191, 0, 0,
        224, 0, 0, 191, 143, 0, 224, 0, 224, 0, 0, 0, 64, 239, 191,
      ]),
      0,
      -3,
    ],
    ["RangeError ERR_OUT_OF_RANGE Index out of range"],
  ],
  [
    "latin1WriteStatic",
    [bytes([170, 170, 170, 170]), "", 8, 1],
    ['RangeError ERR_BUFFER_OUT_OF_BOUNDS "offset" is outside of buffer bounds'],
  ],
  ["base64Write", [bytes([]), "", 0, 0], [0, []]],
  ["byteLengthUtf8", ["\u1c00\u1c00\u1c40\u1b00\u4e00\u9e00\u6e00\u5980"], [24]],
  ["compare", [bytes([0, 0]), bytes([224, 224])], [-1, [0, 0], [224, 224]]],
  ["compareOffset", [bytes([]), bytes([]), 0, 0, 0, 0], [0, [], []]],
  ["indexOfNumber", [bytes([]), 208, -3, false, 1], [-1, []]],
  ["indexOfBuffer", [bytes([]), bytes([]), -5, 4, false, 19], [0, [], []]],
  [
    "indexOfString",
    [
      bytes([
        120, 120, 121, 121, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        0, 0,
      ]),
      "",
      12,
      0,
      false,
      19,
    ],
    [
      12,
      [
        120, 120, 121, 121, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        0, 0,
      ],
    ],
  ],
  [
    "fill",
    [bytes([170, 170, 170, 170, 170, 170, 170, 170]), bytes([]), 2, 6, "ucs2"],
    [-1, [170, 170, 170, 170, 170, 170, 170, 170], []],
  ],
  ["swap32", [bytes([])], ["undefined", []]],
  [
    "isUtf8",
    [bytes([143, 224, 0, 143, 239, 0, 224, 224])],
    [false, [143, 224, 0, 143, 239, 0, 224, 224]],
  ],
  [
    "isLatin1",
    [
      "\ua000\u4000\ue000\u8000\u2040\uf580\u5180\u4400\u8400\uc439\u4200\ub240\u6400\u4000\ue000\u8000\u2038\uc800\ua800\u8840\ud400\u9400\u5400\uaf00\u6740\ude00\uae00\u9978\u6840\u4740\ube00\u8e40",
    ],
    [false],
  ],
  ["btoa", [""], [""]],
  ["atob", [""], [""]],
  ["copy", [bytes([191, 0]), bytes([]), 0, 2, 0], [0, [191, 0], []]],
  [
    "ucs2Slice",
    [bytes([143, 191, 143, 64, 191, 0]), undefined, 8],
    ["RangeError ERR_OUT_OF_RANGE Index out of range"],
  ],
  [
    "utf8WriteStatic",
    [
      bytes([170, 170, 170, 170, 170, 170, 170, 170]),
      "\u3c40\u3b00\u6e00\ube00\u8e40\u1400\ud400\u9400",
      100,
      -Infinity,
    ],
    ['RangeError ERR_BUFFER_OUT_OF_BOUNDS "offset" is outside of buffer bounds'],
  ],
  ["base64Write", [bytes([]), "0Q  ", 0, 0], [0, []]],
  [
    "byteLengthUtf8",
    [
      "\ufd00\u0000\ua000\u4000\ue038\u8800\u6840\u4740\ube00\u8e40\u13c0\ud540\ufc00\ufc00\ufc00\u9700\u8f40\u4600\u5600\ue600\uf600\u8600\u9600\uc100\uf100\u1480\ua400\ue440\u59c0\u8b00\ua300\u7b38\u1b40\ue880\uc600\ud600\u6600\u9e00\u6e40\ubd00\uc000\u6000\u9b00\ua000\u4000\ue000\u8040\u1f40",
    ],
    [142],
  ],
  ["compare", [bytes([143, 191]), bytes([224, 0])], [-1, [143, 191], [224, 0]]],
  ["compareOffset", [bytes([]), bytes([]), 0, 0, 0, 0], [0, [], []]],
  [
    "indexOfNumber",
    [
      bytes([
        239, 0, 224, 143, 64, 0, 239, 239, 0, 0, 0, 0, 191, 143, 143, 0, 0, 0, 0, 64, 64, 64, 184,
        224,
      ]),
      216,
      11,
      false,
      9,
    ],
    [
      -1,
      [
        239, 0, 224, 143, 64, 0, 239, 239, 0, 0, 0, 0, 191, 143, 143, 0, 0, 0, 0, 64, 64, 64, 184,
        224,
      ],
    ],
  ],
  ["indexOfBuffer", [bytes([]), bytes([]), -15, 4, false, 15], [0, [], []]],
  [
    "indexOfString",
    [
      bytes([
        120, 120, 225, 161, 128, 238, 144, 128, 235, 190, 128, 226, 175, 128, 121, 121, 225, 161,
        128, 238, 144, 128, 235, 190, 128, 226, 175, 128, 0, 0,
      ]),
      "\u1840\ue400\ubf80\u2bc0",
      -4,
      0,
      false,
      27,
    ],
    [
      -1,
      [
        120, 120, 225, 161, 128, 238, 144, 128, 235, 190, 128, 226, 175, 128, 121, 121, 225, 161,
        128, 238, 144, 128, 235, 190, 128, 226, 175, 128, 0, 0,
      ],
    ],
  ],
  [
    "fill",
    [
      bytes([170, 170, 170, 170, 170, 170, 170, 170]),
      "\uea00\u9a00\uca00\u7a00\uaa00\u5a00\u2500\ucd40",
      8,
      0,
      "ucs2",
    ],
    [-2, [170, 170, 170, 170, 170, 170, 170, 170]],
  ],
  ["swap16", [bytes([])], ["undefined", []]],
  ["isUtf8", [bytes([0, 0, 143, 224, 128, 239])], [false, [0, 0, 143, 224, 128, 239]]],
  ["isLatin1", [""], [true]],
  [
    "btoa",
    [
      "\u9c00\uc400\u0440\u7a00\uaa00\u5a00\ub200\ua240\u1100\u9900\ufc80\ufa00\u2a00\uda00\ua500\ue800\uc800\ua800\u8800\u0300\udb40\u7200\u8a20\uf000\uab00\ueb00\u0300\udb00\u7300\ucb00\ue300\ubb00\u5300\uab00\uc300\u9b40\uf500\u1d00\u8400\u5f00\u9700\u8f40\u4600\u5600\ue640\u2b80\uae40\ufd00",
    ],
    [-1],
  ],
  ["atob", ["/\fQ=00\f=/Q"], [-2]],
  [
    "copy",
    [bytes([]), bytes([0, 191, 224, 239, 143, 0, 239, 64]), 0, 0, 0],
    [0, [], [0, 191, 224, 239, 143, 0, 239, 64]],
  ],
  ["latin1Slice", [bytes([143, 191, 0, 143]), 3, 2.5], ["", [143, 191, 0, 143]]],
  [
    "latin1WriteStatic",
    [
      bytes([170, 170, 170, 170]),
      "\u0900\u5100\ud900\ua100\ua940\uf000\u1000\u3040\u8600\u3100\u5400\u1400\ud400\u2f00\ue700\u5f40\ucc00\u4c00\ucc00\u4c00\u6780\uaf00\u6700\udf40\u1600\ua600\ub600\ue100\ue900\u3100\ub940\u8000\u2000\uc040\u95c0\u2700\u9f00\ud700\u6a80\u1800\u1300\u6b40\u8200\uf200\ue200\u5200\u4200\u4d00",
      2.5,
      2.5,
    ],
    [2, [170, 170, 0, 0]],
  ],
  [
    "base64Write",
    [bytes([170, 170, 170, 170, 170, 170, 170, 170]), " +a!0=", 0, 8],
    [2, [249, 173, 170, 170, 170, 170, 170, 170]],
  ],
  ["byteLengthUtf8", [""], [0]],
  ["compare", [bytes([239, 143, 0, 224]), bytes([])], [1, [239, 143, 0, 224], []]],
  ["compareOffset", [bytes([]), bytes([]), 0, 0, 0, 0], [0, [], []]],
  ["indexOfNumber", [bytes([0, 239]), 196, -13, false, 17], [-1, [0, 239]]],
  ["indexOfBuffer", [bytes([]), bytes([]), 1, 4, false, -3], [0, [], []]],
  [
    "indexOfString",
    [
      bytes([
        120, 120, 121, 121, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        0, 0,
      ]),
      "",
      -20,
      0,
      false,
      3,
    ],
    [
      3,
      [
        120, 120, 121, 121, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        0, 0,
      ],
    ],
  ],
  [
    "fill",
    [bytes([170, 170, 170, 170, 170, 170, 170, 170]), -1, 0, 6, "base64"],
    ["undefined", [255, 255, 255, 255, 255, 255, 170, 170]],
  ],
  ["swap16", [bytes([])], ["undefined", []]],
  ["stringLengthUtf8", [bytes([0, 224, 224, 191, 0, 191])], [5, [0, 224, 224, 191, 0, 191]]],
  ["isLatin1", ["\uc000\ufb00\u9300\u8600\u3100\ub900\u1c00\u1c40"], [false]],
  ["btoa", ["\u4300\ub600\u4600\uf100\u7900\u4100\u4900\u9100"], [-1]],
  ["atob", ["Q=0/Q/"], [-2]],
  [
    "copy",
    [bytes([0, 191]), bytes([143, 239, 0, 0, 0, 0, 0, 0]), 4, 0, 2],
    [2, [0, 191], [143, 239, 0, 0, 0, 191, 0, 0]],
  ],
  [
    "indexOfString",
    [bytes([97, 98, 99, 97, 98, 99]), "b", 1.7, 1, true, 6],
    [1, [97, 98, 99, 97, 98, 99]],
  ],
  [
    "indexOfString",
    [bytes([97, 98, 99, 97, 98, 99]), "b", 4.5, 1, false, 6],
    [4, [97, 98, 99, 97, 98, 99]],
  ],
  [
    "indexOfString",
    [bytes([97, 98, 99, 97, 98, 99]), "", -0.5, 1, true, 6],
    [0, [97, 98, 99, 97, 98, 99]],
  ],
  [
    "indexOfString",
    [bytes([97, 98, 99, 97, 98, 99]), "c", 0, 1, true, 2.9],
    [-1, [97, 98, 99, 97, 98, 99]],
  ],
  [
    "indexOfString",
    [bytes([97, 98, 99, 97, 98, 99]), "c", 0, 1, true, NaN],
    [-1, [97, 98, 99, 97, 98, 99]],
  ],
  [
    "indexOfBuffer",
    [bytes([97, 98, 99, 97, 98, 99]), bytes([98]), 1.7, 1, true, 6],
    [1, [97, 98, 99, 97, 98, 99], [98]],
  ],
  [
    "indexOfBuffer",
    [bytes([97, 98, 99, 97, 98, 99]), bytes([98]), -1.5, 1, false, 5.5],
    [4, [97, 98, 99, 97, 98, 99], [98]],
  ],
  [
    "indexOfNumber",
    [bytes([97, 98, 99, 97, 98, 99]), 98, 1.7, true, 6],
    [1, [97, 98, 99, 97, 98, 99]],
  ],
  [
    "indexOfNumber",
    [bytes([97, 98, 99, 97, 98, 99]), 98, 4.5, false, 4.5],
    [1, [97, 98, 99, 97, 98, 99]],
  ],
];

const RELEASE_CASES: [number, string, unknown[], unknown[]][] = [
  [10, "base64Write", [bytes([0, 0, 0, 0]), "a\ud83d\ude00a", 0, 4], [0, [0, 0, 0, 0]]],
  [10, "base64Write", [bytes([0, 0, 0, 0]), "a\u0141\u0142c", 0, 4], [3, [104, 0, 92, 0]]],
  [10, "base64urlWrite", [bytes([0, 0, 0, 0]), "ab\u013dd", 0, 4], [1, [105, 0, 0, 0]]],
  [10, "hexWrite", [bytes([0, 0, 0, 0]), "6\u0131\u0132", 0, 4], [1, [97, 0, 0, 0]]],
  [10, "hexWrite", [bytes([0, 0, 0, 0]), "61\u01316\u0162", 0, 4], [2, [97, 22, 0, 0]]],
  [
    10,
    "fill",
    [bytes([0, 0, 0, 0]), "\u0161g==", 0, 4, "base64"],
    ["undefined", [106, 106, 106, 106]],
  ],
  [10, "indexOfString", [bytes([97, 0, 98, 0]), "a", 1, 3, true, 4], [0, [97, 0, 98, 0]]],
  [10, "indexOfString", [bytes([97, 0, 97, 0]), "a", 1, 3, true, 4], [0, [97, 0, 97, 0]]],
  [10, "atob", ["a\u0141"], [-2]],
  [14, "base64Write", [bytes([0, 0, 0, 0]), "a\ud83d\ude00a", 0, 4], [0, [0, 0, 0, 0]]],
  [14, "base64Write", [bytes([0, 0, 0, 0]), "a\u0141\u0142c", 0, 4], [3, [104, 0, 92, 0]]],
  [14, "base64urlWrite", [bytes([0, 0, 0, 0]), "ab\u013dd", 0, 4], [1, [105, 0, 0, 0]]],
  [14, "hexWrite", [bytes([0, 0, 0, 0]), "6\u0131\u0132", 0, 4], [1, [97, 0, 0, 0]]],
  [14, "hexWrite", [bytes([0, 0, 0, 0]), "61\u01316\u0162", 0, 4], [2, [97, 22, 0, 0]]],
  [
    14,
    "fill",
    [bytes([0, 0, 0, 0]), "\u0161g==", 0, 4, "base64"],
    ["undefined", [106, 106, 106, 106]],
  ],
  [14, "indexOfString", [bytes([97, 0, 98, 0]), "a", 1, 3, true, 4], [-1, [97, 0, 98, 0]]],
  [14, "indexOfString", [bytes([97, 0, 97, 0]), "a", 1, 3, true, 4], [2, [97, 0, 97, 0]]],
  [14, "atob", ["a\u0141"], [-2]],
  [15, "base64Write", [bytes([0, 0, 0, 0]), "a\ud83d\ude00a", 0, 4], [1, [105, 0, 0, 0]]],
  [15, "base64Write", [bytes([0, 0, 0, 0]), "a\u0141\u0142c", 0, 4], [1, [105, 0, 0, 0]]],
  [15, "base64urlWrite", [bytes([0, 0, 0, 0]), "ab\u013dd", 0, 4], [2, [105, 183, 0, 0]]],
  [15, "hexWrite", [bytes([0, 0, 0, 0]), "6\u0131\u0132", 0, 4], [0, [0, 0, 0, 0]]],
  [15, "hexWrite", [bytes([0, 0, 0, 0]), "61\u01316\u0162", 0, 4], [1, [97, 0, 0, 0]]],
  [15, "fill", [bytes([0, 0, 0, 0]), "\u0161g==", 0, 4, "base64"], [-1, [0, 0, 0, 0]]],
  [15, "indexOfString", [bytes([97, 0, 98, 0]), "a", 1, 3, true, 4], [-1, [97, 0, 98, 0]]],
  [15, "indexOfString", [bytes([97, 0, 97, 0]), "a", 1, 3, true, 4], [2, [97, 0, 97, 0]]],
  [15, "atob", ["a\u0141"], [-2]],
];

it("finds every primordial the binding reads", () => {
  expect(BUFFER_BINDING_PRIMORDIALS.filter((name) => !PRIMORDIALS.has(name))).toEqual([]);
});

it.each(FUZZED_CASES)("runs %s on %j as Node's binding does", (method, args, expected) => {
  expect(getOutcome(BINDING, method, args)).toEqual(expected);
});

it.each(RELEASE_CASES)(
  "on Node 26.%i, runs %s on %j as its binding does",
  (minor, method, args, expected) => {
    expect(getOutcome(getBinding(minor), method, args)).toEqual(expected);
  },
);

it.each([
  ["indexOfString", ["a", 0, 1, true]],
  ["indexOfBuffer", [bytes([97]), 0, 1, true]],
  ["indexOfNumber", [97, 0, true]],
])("stops at %s without an end, as Node 26.0.0 calls it", (method, args) => {
  expect(getOutcome(getBinding(0), method, [bytes([97]), ...args])).toEqual([
    "Error undefined stops at Buffer search",
  ]);
});
