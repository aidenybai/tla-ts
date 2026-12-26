import crypto from "node:crypto";
import { describe, expect, it } from "vite-plus/test";
import {
  CRYPTO_BINDING,
  CRYPTO_BINDING_PRIMORDIALS,
} from "../../src/typescript/spec/crypto-binding";

interface Context {
  state: Uint32Array;
  length: number;
}

interface NativeHash {
  update: (data: Uint8Array) => boolean;
  digest: (encoding: string) => string;
}

interface NativeHmac extends NativeHash {
  init: (name: string, key: Uint8Array) => void;
}

interface Binding {
  Hash: new (algorithm: string | NativeHash) => NativeHash;
  Hmac: new () => NativeHmac;
  createContext: (digest: string) => Context;
  finalizeContext: (context: Context) => Uint8Array;
}

const uncurryThis = Function.prototype.bind.bind(Function.prototype.call);
const PRIMORDIALS = new Map<string, unknown>([
  ["ArrayBufferIsView", ArrayBuffer.isView],
  ["MathFloor", Math.floor],
  ["ObjectAssign", Object.assign],
  ["ObjectDefineProperty", Object.defineProperty],
  ["ReflectConstruct", Reflect.construct],
  ["RegExpPrototypeExec", uncurryThis(RegExp.prototype.exec)],
  ["StringPrototypeToLowerCase", uncurryThis(String.prototype.toLowerCase)],
]);
const FACADE = new Map<string, unknown>([
  ["uncurryThis", uncurryThis],
  ["Buffer", Buffer],
  ["FastBuffer", Reflect.get(Buffer, Symbol.species)],
  ["libViewGet", Reflect.get],
  ["normalizeEncoding", (encoding: string) => encoding],
]);
const binding: Binding = new Function(
  ...CRYPTO_BINDING_PRIMORDIALS,
  ...FACADE.keys(),
  `${CRYPTO_BINDING}\nreturn { Hash, Hmac, createContext, finalizeContext };`,
)(...CRYPTO_BINDING_PRIMORDIALS.map((name) => PRIMORDIALS.get(name)), ...FACADE.values());

const DIGESTS = ["md5", "sha1", "sha224", "sha256", "sha384", "sha512"];
const LENGTHS = [0, 1, 3, 55, 56, 57, 63, 64, 65, 111, 112, 113, 119, 120, 127, 128, 129, 200, 256];
const BYTES = Buffer.from(Array.from({ length: 256 }, (_value, index) => (index * 167 + 13) % 256));

// The state after 2 ** 29 zero bytes, whose length in bits needs more than 32 bits, and Node's digest of them.
const LARGE = [
  ["md5", "aa559b4e3523a6c931f08f4df52d58f2", [4030756232, 2922712292, 1993860534, 371049071]],
  [
    "sha1",
    "5b088492c9f4778f409b7ae61477dec124c99033",
    [938029910, 1251684687, 2942067358, 1435607081, 1427933127],
  ],
  [
    "sha224",
    "51c5558279b342c054a1cca5b5d026fd5c504999cfa4d4a7dea3f474",
    [524740439, 368663233, 4110475495, 4028233647, 1948242540, 376544516, 873396056, 1586886112],
  ],
  [
    "sha256",
    "9acca8e8c22201155389f65abbf6bc9723edc7384ead80503839f49dcc56d767",
    [3247723286, 248528400, 1309697257, 797640274, 3844568237, 106865193, 3385049670, 235716722],
  ],
  [
    "sha384",
    "4b631514998787c0a4b9ab56756f6a0ac1dc465b8c80da143a9bbb4981fb72ca2799e57788d6b274930ae5332e4fe53f",
    [
      1176306836, 4065227375, 739050035, 3136717234, 1762248304, 91256544, 3714540921, 2778242286,
      752589943, 930458617, 2595393711, 2866129462, 3807371233, 3389975004, 615585942, 3302378401,
    ],
  ],
  [
    "sha512",
    "df68d060d2adafc2c4794407118f8116d000715233b2550302115556380d1d5b018ebce1c7fa412a8bc5e01e097b33db64d1e9117b3f7bdd8925f09b6594590a",
    [
      4026777463, 472539049, 4248829476, 3209375844, 3385796089, 1541655837, 3024159874, 4048588248,
      1866117726, 978324021, 1203225435, 1444484829, 2964018000, 753232175, 2464819420, 621468696,
    ],
  ],
] as const;

describe.each(DIGESTS)("hashes with %s", (name) => {
  it("agrees with Node at every length near the end of a block", () => {
    const getHash = (length: number) => {
      const hash = new binding.Hash(name);
      hash.update(BYTES.subarray(0, length >> 1));
      const copy = new binding.Hash(hash);
      hash.update(BYTES.subarray(length >> 1, length));
      copy.update(BYTES.subarray(length >> 1, length));
      return [hash.digest("hex"), copy.digest("hex")];
    };
    expect(LENGTHS.map(getHash)).toEqual(
      LENGTHS.map((length) => {
        const digest = crypto.createHash(name).update(BYTES.subarray(0, length)).digest("hex");
        return [digest, digest];
      }),
    );
  });

  it("agrees with Node on an HMAC with a key of every length", () => {
    const getHmac = (length: number) => {
      const hmac = new binding.Hmac();
      hmac.init(name, BYTES.subarray(0, length));
      hmac.update(BYTES);
      return hmac.digest("hex");
    };
    expect(LENGTHS.map(getHmac)).toEqual(
      LENGTHS.map((length) =>
        crypto.createHmac(name, BYTES.subarray(0, length)).update(BYTES).digest("hex"),
      ),
    );
  });
});

it.each(LARGE)("agrees with Node on 512 MB with %s", (name, digest, state) => {
  const context = binding.createContext(name);
  context.state.set(state);
  context.length = 2 ** 29;
  expect(Buffer.from(binding.finalizeContext(context)).toString("hex")).toBe(digest);
});
