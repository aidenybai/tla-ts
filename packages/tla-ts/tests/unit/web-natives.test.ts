import { createHash, pbkdf2Sync } from "node:crypto";
import { describe, expect, it } from "vite-plus/test";
import { getSequence, print } from "./web-harness";

const evaluate = async (expressions: readonly string[], isNative: boolean) => {
  const printed = await print(expressions, { isNative });
  return printed.map((text) => (text.match(/\d+/g) ?? []).map(Number));
};

const getOctets = (size: number) =>
  Uint8Array.from({ length: size }, (_value, index) => (index * 7 + size) % 256);

const PASSWORD = Buffer.from("password");
const NONCE = Buffer.from("somesalt");

const DIGESTS = ["SHA-1", "SHA-224", "SHA-256", "SHA-384", "SHA-512"];

const SPONGES = [
  { name: "SHA3-256", size: 32 },
  { name: "SHA3-384", size: 48 },
  { name: "SHA3-512", size: 64 },
  { name: "SHAKE128", size: 200 },
  { name: "SHAKE256", size: 200 },
];

const toList = (hex: string) => [...Buffer.from(hex, "hex")];

describe.each([
  {
    title: "the native operators",
    isNative: true,
    sizes: [0, 55, 56, 111, 112, 135, 136, 300],
    argonSizes: "2, 1100, 2",
    argonKeys: [
      "33d9bef1cfc3aaa71d9aaa9bb920e3148efd335bac7552fc32fc8fc38024da4c",
      "116b1e004e3ce5aef1f2e1353d6ffb9b6beadffeb0fead038d877a08b2c87f31",
      "2abcfb95187c9d0d784116e62cc93e63cdbc5a74314f8f79cb9458148098768f",
    ],
  },
  {
    title: "the TLA+ definitions",
    isNative: false,
    sizes: [3],
    argonSizes: "1, 8, 1",
    argonKeys: [
      "c519e603ac603ec1aeb5b71ec44a6179e3f3975b14c0c97e3914c79e6363e178",
      "cbf2bce47e6d23999626143fabc5db69164743ee000ddd3f8895a6f82cfb9a6e",
      "f137f8e186a403a679ccd0606e5ab5dcdafe43c1640855ac8c6e33e9bd63eeb3",
    ],
  },
])("$title", (kind) => {
  it("digest like Node", async () => {
    const inputs = kind.sizes.map(getOctets);
    const results = await evaluate(
      inputs.flatMap((octets) => [
        ...DIGESTS.map((name) => `DigestOf("${name}", ${getSequence(octets)})`),
        ...SPONGES.map(
          (sponge) => `SpongeOf("${sponge.name}", ${getSequence(octets)}, ${sponge.size})`,
        ),
      ]),
      kind.isNative,
    );
    expect(results).toEqual(
      inputs.flatMap((octets) => [
        ...DIGESTS.map((name) =>
          toList(createHash(name.replace("-", "")).update(octets).digest("hex")),
        ),
        ...SPONGES.map((sponge) =>
          toList(
            createHash(sponge.name, { outputLength: sponge.size }).update(octets).digest("hex"),
          ),
        ),
      ]),
    );
  });

  it.each(["SHA-1", "SHA-256", "SHA-384", "SHA-512"])("stretch %s like Node", async (name) => {
    const results = await evaluate(
      [`StretchKey("${name}", N("password"), N("somesalt"), 3, 20)`],
      kind.isNative,
    );
    expect(results).toEqual([[...pbkdf2Sync(PASSWORD, NONCE, 3, 20, name.replace("-", ""))]]);
  });

  it.each([
    { name: "argon2d", type: 0 },
    { name: "argon2i", type: 1 },
    { name: "argon2id", type: 2 },
  ])("fill the memory of $name like Node", async (argon) => {
    const results = await evaluate(
      [`ArgonOf(${argon.type}, N("password"), N("somesalt"), ${kind.argonSizes}, <<>>, <<>>, 32)`],
      kind.isNative,
    );
    expect(results).toEqual([toList(kind.argonKeys[argon.type])]);
  });

  it("raise numbers to a power", async () => {
    const modulus = 2n ** 521n - 1n;
    const base = 3n ** 200n;
    const exponent = 65_537n;
    let power = 1n;
    for (let step = 0n; step < exponent; step++) power = (power * base) % modulus;
    const toOctets = (number: bigint) => Buffer.from(number.toString(16).padStart(132, "0"), "hex");
    const [octets] = await evaluate(
      [
        `BigTo(BigPower(BigFrom(${getSequence(toOctets(base))}), <<1, 2>>, BigFrom(${getSequence(toOctets(modulus))})), 66)`,
      ],
      kind.isNative,
    );
    expect(octets).toEqual([...toOctets(power)]);
  });
});
