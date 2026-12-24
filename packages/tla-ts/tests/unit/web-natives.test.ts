import { createCipheriv, createHash, pbkdf2Sync, scryptSync } from "node:crypto";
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
    ...["dom", "node"].flatMap((folder) =>
      readdirSync(join(ECMASCRIPT_DIRECTORY, folder))
        .filter((name) => name.endsWith(".tla"))
        .map((name) => `${folder}/${name}`),
    ),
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

const evaluate = async (
  expressions: readonly string[],
  isNative: boolean,
  module: "ESDom" | "ESNode" = "ESDom",
) => {
  const definitions = getUsedDefinitions(expressions.join(" "));
  const library = `---- MODULE ${module} ----
EXTENDS Integers, Sequences, FiniteSets, TLC
${definitions.map(getDeclaration).join("")}${definitions.join("\n")}
====`;
  const printed: string[] = [];
  const result = await check({
    source: `---- MODULE Digests ----
EXTENDS ${module}
${foldNames(expressions.map((expression) => `ASSUME PrintT(${expression})`).join("\n"))}
====`,
    config: "",
    loadModule: (name) => (name === module ? library : undefined),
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
    scrypt: { N: 1024, r: 8, p: 2 },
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
    scrypt: { N: 4, r: 2, p: 2 },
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

  it("fill the memory of scrypt like Node", async () => {
    const results = await evaluate(
      [
        `ScryptOf(N("password"), N("somesalt"), ${kind.scrypt.N}, ${kind.scrypt.r}, ${kind.scrypt.p}, 40)`,
      ],
      kind.isNative,
      "ESNode",
    );
    expect(results).toEqual([[...scryptSync(PASSWORD, NONCE, 40, kind.scrypt)]]);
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

describe("the operators of Node's crypto binding", () => {
  it.each([
    { name: "MD5", digest: "md5" },
    { name: "RIPEMD-160", digest: "ripemd160" },
    { name: "SM3", digest: "sm3" },
    { name: "BLAKE2s", digest: "blake2s256" },
    { name: "SHA-512/224", digest: "sha512-224" },
    { name: "SHA-512/256", digest: "sha512-256" },
  ])("digest with $name like Node", async (kind) => {
    const inputs = [0, 55, 64, 130].map(getOctets);
    const results = await evaluate(
      inputs.map((octets) => `NodeDigestOf("${kind.name}", ${getSequence(octets)})`),
      true,
      "ESNode",
    );
    expect(results).toEqual(
      inputs.map((octets) => toList(createHash(kind.digest).update(octets).digest("hex"))),
    );
  });

  it.each([
    { cipher: "des-ede3-cbc", family: "des", keySize: 24, blockSize: 8 },
    { cipher: "sm4-cbc", family: "sm4", keySize: 16, blockSize: 16 },
    { cipher: "aes-192-cbc", family: "aes", keySize: 24, blockSize: 16 },
  ])("chain blocks of $cipher both ways like Node", async (kind) => {
    const key = getOctets(kind.keySize);
    const start = getOctets(kind.blockSize);
    const octets = getOctets(48);
    const cipher = createCipheriv(kind.cipher, key, start).setAutoPadding(false);
    const covered = cipher.update(octets);
    const run = (input: Uint8Array, isBack: string) =>
      `NodeChain([family |-> "${kind.family}", mode |-> "cbc"], NodeBlockKeys([family |-> "${kind.family}"], ${getSequence(key)}), ${getSequence(start)}, ${getSequence(input)}, ${isBack}).out`;
    const results = await evaluate([run(octets, "FALSE"), run(covered, "TRUE")], true, "ESNode");
    expect(results).toEqual([[...covered], [...octets]]);
  });
});
