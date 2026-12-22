import { createHash, pbkdf2Sync } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { check } from "../../src";
import { natives } from "../../src/js-tla-native";
import { foldNames } from "../../src/typescript/spec/library";

const ECMASCRIPT_DIRECTORY = join(import.meta.dirname, "../../ecmascript");
const DEFINITION_RE = /^(?=[A-Z]\w*(?:\([^=\n]*\))? *==)/m;
const HEAD_RE = /^([A-Z]\w*)(\((?:[^()]|\([^()]*\))*\))?/;
const PARAMETER_RE = /\w+(\([^()]*\))?/g;

const readModule = (name: string) => readFileSync(join(ECMASCRIPT_DIRECTORY, name), "utf8");

const DEFINITIONS = new Map(
  [
    ...readdirSync(join(ECMASCRIPT_DIRECTORY, "dom")).map((name) => `dom/${name}`),
    "JS.tla",
    "ESNumber.tla",
    "ESBigNat.tla",
  ]
    .flatMap((name) => readModule(name).split(DEFINITION_RE))
    .flatMap((text) => {
      const name = HEAD_RE.exec(text)?.[1];
      const body = text.replaceAll(/^(?:RECURSIVE|----|====|LOCAL|EXTENDS|\\\*|\(\*).*$/gm, "");
      return name === undefined || name === "N" ? [] : [[name, foldNames(body)] as const];
    })
    .toReversed(),
);

const getNames = (text: string) =>
  text
    .replaceAll(/"[^"]*"/g, "")
    .replaceAll(/\\\*.*$/gm, "")
    .match(/\b[A-Z]\w*/g) ?? [];

const getUsedDefinitions = (text: string, used = new Set<string>()): string[] =>
  getNames(text).flatMap((name) => {
    const definition = DEFINITIONS.get(name);
    if (definition === undefined || used.has(name)) return [];
    used.add(name);
    return [...getUsedDefinitions(definition, used), definition];
  });

const getDeclaration = (text: string) => {
  const head = HEAD_RE.exec(text);
  const parameters = head?.[2];
  return parameters?.includes("(_") === true
    ? ""
    : `RECURSIVE ${head?.[1]}${parameters?.replaceAll(PARAMETER_RE, "_") ?? ""}\n`;
};

const evaluate = async (expressions: readonly string[], isNative: boolean) => {
  const definitions = getUsedDefinitions(expressions.join(" "));
  const library = `---- MODULE ESDom ----
EXTENDS Integers, Sequences, FiniteSets, TLC
${definitions.map(getDeclaration).join("")}${definitions.join("\n")}
====`;
  const printed: string[] = [];
  const result = await check({
    source: `---- MODULE Digests ----
EXTENDS ESDom
${foldNames(expressions.map((expression) => `ASSUME PrintT(${expression})`).join("\n"))}
====`,
    config: "",
    loadModule: (name) => (name === "ESDom" ? library : undefined),
    natives: isNative ? natives : undefined,
    onPrint: (text) => printed.push(text),
  });
  expect(result.status).toBe("success");
  return printed.map((text) => (text.match(/\d+/g) ?? []).map(Number));
};

const getSequence = (octets: Uint8Array) => `<<${octets.join(", ")}>>`;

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
