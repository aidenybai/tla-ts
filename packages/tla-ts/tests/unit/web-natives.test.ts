import { createCipheriv, createECDH, createHash, pbkdf2Sync, scryptSync } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  brotliCompressSync,
  brotliDecompressSync,
  deflateRawSync,
  deflateSync,
  gzipSync,
  zstdCompressSync,
  zstdDecompressSync,
} from "node:zlib";
import { describe, expect, it } from "vite-plus/test";
import { check } from "../../src";
import { natives } from "../../src/js-tla-native";
import { foldNames } from "../../src/typescript/spec/library";

const ECMASCRIPT_DIRECTORY = join(import.meta.dirname, "../../ecmascript");
const DEFINITION_RE = /^(?=(?:[A-Z]\w*(?:\([^=\n]*\))?|x \\o\w+ y) *==)/m;
const HEAD_RE = /^(?:x (?=\\))?([A-Z]\w*|\\o\w+)(\((?:[^()]|\([^()]*\))*\))?/;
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
    "Node.tla",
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
).set("CharacterUnits", 'CharacterUnits == [letter \\in {"a"} |-> 97]\n');

const getNames = (text: string) =>
  text
    .replaceAll(/"[^"]*"/g, "")
    .replaceAll(/\\\*.*$/gm, "")
    .match(/\b[A-Z]\w*|\\o(?:plus|minus|times|slash)\b/g) ?? [];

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
  return text.startsWith("x ") || parameters?.includes("(_") === true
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
CONSTANTS None, Empty, Absent
${definitions.map(getDeclaration).join("")}${definitions.join("\n")}
====`;
  const printed: string[] = [];
  const result = await check({
    source: `---- MODULE Digests ----
EXTENDS ${module}
${foldNames(expressions.map((expression) => `ASSUME PrintT(${expression})`).join("\n"))}
====`,
    config: "CONSTANTS None = None Empty = Empty Absent = Absent",
    loadModule: (name) => (name === module ? library : undefined),
    natives: isNative ? natives : undefined,
    onPrint: (text) => printed.push(text),
  });
  expect(result.status).toBe("success");
  return printed.map((text) => (text.match(/\d+/g) ?? []).map(Number));
};

const getSequence = (octets: Uint8Array) => `<<${octets.join(", ")}>>`;

const getHexSequence = (hex: string) => getSequence(Buffer.from(hex, "hex"));

const getOctets = (size: number) =>
  Uint8Array.from({ length: size }, (_value, index) => (index * 7 + size) % 256);

const PASSWORD = Buffer.from("password");
const NONCE = Buffer.from("somesalt");

const CERTIFICATE =
  "MIIBlTCCAUegAwIBAgIUd+OX8juiBfU1iuNil/eZJ/j1nEswBQYDK2VwMDoxCzAJBgNVBAYTAlVTMRUwEwYDVQQKDAx0bGEtdHMsIEluYy4xFDASBgNVBAMMC2V4YW1wbGUuY29tMB4XDTI2MTIyNDAzMjYzNFoXDTM2MTIyMTAzMjYzNFowOjELMAkGA1UEBhMCVVMxFTATBgNVBAoMDHRsYS10cywgSW5jLjEUMBIGA1UEAwwLZXhhbXBsZS5jb20wKjAFBgMrZXADIQDU8priI5FzyREpF5Np5ImoftgxczcGerQ2euOEmXATGaNfMF0wHQYDVR0OBBYEFJAsT1S0BU2tVKxeMDeGQhkqsNyBMA8GA1UdEwEB/wQFMAMBAf8wKwYDVR0RBCQwIoILZXhhbXBsZS5jb22CDSouZXhhbXBsZS5vcmeHBH8AAAEwBQYDK2VwA0EAhHpXj7H/zrhKt75inkaS2+bTK6y18tb0KUtPcR2nj0g/4PFFgNMmNFdbDVS/yzdNhAz40Mj1yoI3sbkET1UuDw==";

const OLDER_RECORDS = [
  {
    suite: "TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256",
    isEtm: false,
    secret:
      "fce62406b5ae7ccf863d9dc67ffeb38cb491da1f347afbd4ece97ee5113b3e39afb8946f0596a5aca29df734743c9bd8",
    randoms:
      "1ec3d6e54da4b4e672d15ad42f218277639290d2c1c297a17a553f047e535fa7422a6b864e84f3079eb139ad0607f3d6b6e7bf074d89b3180452f69494f07682",
    record: "8780b5ed88c78b415510e1a25266093589b0998673037358a1cf17ef4bbf573d79d16a4a51",
    text: "hello records",
  },
  {
    suite: "TLS_RSA_WITH_AES_128_CBC_SHA",
    isEtm: true,
    secret:
      "65112901aa5e8381d9c03141d0af2479160ab2702f0c19fb3b2740f63644e3e03eca6188b9f2499d81786fa2edfc91b6",
    randoms:
      "0387272c19cec0015ed49f37879969c53009fdfec029c9efd041d20fe12205f2ca1b435e954abfb069b735e9b3cad0b549b1c7f5e5b2b8b99e301816157caa08",
    record:
      "485b70a721135687a1d904c3ea00623298288a6c59db47e0b861b1929b654268b946c16b1c31e8aa3d53ef5233d243958b12e3f0",
    text: "hello records",
  },
];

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
    cipherSize: 300,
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
    cipherSize: 37,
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

  it("hash the nodes and leaves of SLH-DSA", async () => {
    const seed = getOctets(24);
    const place = getOctets(32);
    const short = Buffer.concat([place.subarray(3, 4), place.subarray(8, 16), place.subarray(19)]);
    const hash = (name: string, block: number, octets: Uint8Array) => [
      ...createHash(name)
        .update(Buffer.concat([seed, Buffer.alloc(block - 24), short, octets]))
        .digest()
        .subarray(0, 24),
    ];
    const run = (isSponge: string, octets: Uint8Array) =>
      `SlhHash(24, ${isSponge}, ${getSequence(seed)}, ${getSequence(place)}, ${getSequence(octets)})`;
    const results = await evaluate(
      [
        run("FALSE", getOctets(24)),
        run("FALSE", getOctets(48)),
        run("TRUE", getOctets(48)),
        "SlhLeaf(1, FALSE, <<7>>, <<9>>, 3, <<5, 6>>, 11)",
      ],
      kind.isNative,
    );
    expect(results).toEqual([
      hash("sha256", 64, getOctets(24)),
      hash("sha512", 128, getOctets(48)),
      [
        ...createHash("shake256", { outputLength: 24 })
          .update(Buffer.concat([seed, place, getOctets(48)]))
          .digest(),
      ],
      [140],
    ]);
  });

  it.each([16, 24, 32])("encipher like Node with a key of %i octets", async (size) => {
    const bits = 8 * size;
    const key = getOctets(size);
    const vector = Buffer.concat([getOctets(12), Buffer.from("fffffffe", "hex")]);
    const nonce = getOctets(12);
    const extra = getOctets(21);
    const text = getOctets(kind.cipherSize);
    const keys = `CipherKeys(${getSequence(key)})`;
    const start = `GaloisStart(${getSequence(key)}, ${getSequence(nonce)})`;
    const chained = createCipheriv(`aes-${bits}-cbc`, key, vector).setAutoPadding(false);
    const whole = text.subarray(0, text.length - (text.length % 16));
    const sealed = chained.update(whole);
    const covered = createCipheriv(
      size === 16 ? "aes-128-gcm" : size === 24 ? "aes-192-gcm" : "aes-256-gcm",
      key,
      nonce,
    );
    covered.setAAD(extra);
    const cover = covered.update(text);
    covered.final();
    const results = await evaluate(
      [
        `CipherChain(${keys}, ${getSequence(vector)}, ${getSequence(whole)})`,
        `CipherUnchain(${keys}, ${getSequence(vector)}, ${getSequence(sealed)})`,
        `CipherCounter(${keys}, ${getSequence(vector)}, 128, ${getSequence(text)})`,
        `GaloisCover(${start}, ${getSequence(text)})`,
        `GaloisTag(${start}, ${getSequence(extra)}, ${getSequence(cover)}, 16)`,
      ],
      kind.isNative,
    );
    expect(results).toEqual([
      [...sealed],
      [...whole],
      [...createCipheriv(`aes-${bits}-ctr`, key, vector).update(text)],
      [...cover],
      [...covered.getAuthTag()],
    ]);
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

describe("SLH-DSA", () => {
  it.each([
    {
      name: "SLH-DSA-SHA2-128f",
      key: "92cc1c3d1863826a903db920e65b0ccae41cbbe64e1d259b7d184bfb6962f801a4c08f576e0143e97f3525b1fd1df26e257c7cbd8d61455519bf9735a84f75ca",
    },
    {
      name: "SLH-DSA-SHAKE-128f",
      key: "676ed18b226f772093076639c94634d0c3edd58c01b1e89f59e861160abfa9b4d40bbf34543d12aeab3c2ec05cc3153a29be9f1f41b43fa1f4c4ef879b41a357",
    },
    {
      name: "SLH-DSA-SHA2-192f",
      key: "9ae9a67052d883de521cc2f9ef22780b7c3b326eb1a455e4d017e4da7e079e27aaa9a5a4325d2276044e75af102b8b0dc8059d3a9abc5234404fc423f2cd4be634e5539cd3aac53530a18243c4aa52cf6f18555065301f9566262e1b04040be8",
    },
  ])("make the keys of $name like Node", async (kind) => {
    const key = Buffer.from(kind.key, "hex");
    const seeds = key.subarray(0, (3 * key.length) / 4);
    const results = await evaluate([`SlhKey("${kind.name}", ${getSequence(seeds)})`], true);
    expect(results).toEqual([[...key]]);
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

  it.each(["secp224r1", "secp256k1", "brainpoolP256r1"])(
    "find the public point of a secret on %s like Node",
    async (name) => {
      const secret = Buffer.from(getOctets(28));
      const exchange = createECDH(name);
      exchange.setPrivateKey(secret);
      const point = exchange.getPublicKey();
      const short = exchange.getPublicKey(null, "compressed");
      const curve = `NodeCurveOf(N("${name}"))`;
      const results = await evaluate(
        [
          `CurveWrite(${curve}, CurvePlain(${curve}, CurveTimes(${curve}, BigFrom(${getSequence(secret)}), ${curve}.start)))`,
          `CurveWrite(${curve}, CurveRead(${curve}, ${getSequence(short)}))`,
        ],
        true,
      );
      expect(results).toEqual([[...point], [...point]]);
    },
  );

  it("make the codes of CMAC and SipHash like their specifications", async () => {
    const key = getSequence(Uint8Array.from({ length: 16 }, (_value, index) => index));
    const message = getSequence(Uint8Array.from({ length: 15 }, (_value, index) => index));
    const cipherKey = getSequence(Buffer.from("2b7e151628aed2a6abf7158809cf4f3c", "hex"));
    const block = getSequence(Buffer.from("6bc1bee22e409f96e93d7e117393172a", "hex"));
    const cipher = '[family |-> "aes", mode |-> "cbc"]';
    const results = await evaluate(
      [
        `NodeCipherMac(${cipher}, ${cipherKey}, <<>>)`,
        `NodeCipherMac(${cipher}, ${cipherKey}, ${block})`,
        `NodeSipOf(${key}, ${message}, 8)`,
      ],
      true,
      "ESNode",
    );
    expect(results).toEqual([
      toList("bb1d6929e95937287fa37d129b756746"),
      toList("070a16b46b4d4144f79bdd9dd04a287c"),
      toList("e545be4961ca29a1"),
    ]);
  });

  it("derive the keys of PKCS #12 like OpenSSL", async () => {
    const results = await evaluate(
      [
        `NodeWideKey("SHA-1", 1, N("smeg"), ${getSequence(Buffer.from("0a58cf64530d823f", "hex"))}, 1, 24)`,
        `NodeWideKey("SHA-1", 2, N("smeg"), ${getSequence(Buffer.from("0a58cf64530d823f", "hex"))}, 1, 8)`,
      ],
      true,
      "ESNode",
    );
    expect(results).toEqual([
      toList("8aaae6297b6cb04642ab5b077851284eb7128f1a2a7fbca3"),
      toList("79993dfe048d3b76"),
    ]);
  });

  it("read a certificate like Node", async () => {
    const certificate = `NodeReadCertificate(${getSequence(Buffer.from(CERTIFICATE, "base64"))})`;
    const results = await evaluate(
      [
        `NodeNameText(${certificate}.subject, FALSE)`,
        `JoinUnits([i \\in 1..3 |-> NodeGeneralText(NodeAltNames(${certificate})[i])], N(", "))`,
        `NodeHexNumber(BigFrom(${certificate}.serial))`,
        `NodeCertifies(${certificate}, 130, N("a.example.org"), 0)`,
        `IF NodeCertifies(${certificate}, 130, N("example.org"), 0) = Absent THEN <<0>> ELSE <<1>>`,
        `IF NodeHasIssued(${certificate}, ${certificate}) THEN <<1>> ELSE <<0>>`,
      ],
      true,
    );
    expect(results).toEqual([
      [...Buffer.from("C=US\nO=tla-ts\\, Inc.\nCN=example.com")],
      [...Buffer.from("DNS:example.com, DNS:*.example.org, IP Address:127.0.0.1")],
      [...Buffer.from("77E397F23BA205F5358AE36297F79927F8F59C4B")],
      [...Buffer.from("*.example.org")],
      [0],
      [1],
    ]);
  });

  it("open a TLS 1.3 record like RFC 8448", async () => {
    const secret = "9e40646ce79a7f9dc05af8889bce6552875afa0b06df0087f792ebb7c17504a5";
    const record =
      "a23f7054b62c94d0affafe8228ba55cbefacea42f914aa66bcab3f2b9819a8a5b46b395bd54a9a20441e2b62974e1f5a6292a2977014bd1e3deae63aeebb21694915e4";
    const suite = `(CHOOSE suite \\in {NodeSuites[i] : i \\in DOMAIN NodeSuites} : suite.std = N("TLS_AES_128_GCM_SHA256"))`;
    const way = `TlsModernWay(${suite}, ${getHexSequence(secret)})`;
    const results = await evaluate(
      [
        `TlsOpen(${way}, 23, ${getHexSequence(record)}).octets`,
        `IF TlsOpen(${way}, 23, ${getHexSequence(`${record.slice(0, -2)}00`)}) = Empty THEN <<1>> ELSE <<0>>`,
      ],
      true,
    );
    expect(results).toEqual([Array.from({ length: 50 }, (_value, index) => index), [1]]);
  });

  it.each(OLDER_RECORDS)("open a TLS 1.2 record that Node sealed with $suite", async (kind) => {
    const suite = `(CHOOSE suite \\in {NodeSuites[i] : i \\in DOMAIN NodeSuites} : suite.std = N("${kind.suite}"))`;
    const block = `TlsPrf(771, TlsHash(771, ${suite}), ${getHexSequence(kind.secret)}, N("key expansion"), ${getHexSequence(kind.randoms)}, TlsBlockSize(${suite}))`;
    const way = `[TlsOlderWays(771, ${suite}, ${block}, ${kind.isEtm ? "TRUE" : "FALSE"})[1] EXCEPT !.count = 1]`;
    const results = await evaluate(
      [`TlsOpen(${way}, 23, ${getHexSequence(kind.record)}).octets`],
      true,
    );
    expect(results).toEqual([[...Buffer.from(kind.text)]]);
  });
});

const STREAM_TEXT = Buffer.from("A stream of text, a stream of words, and a stream of text again.");
const LONG_TEXT = Buffer.from(
  Array.from({ length: 90 }, (_value, index) => `${index * index} words of text. `).join(""),
);
const DAMAGED_FRAME =
  "KLUv/WAsAG0HAKaQNCQwrzYHoM8ntFpIH5NUSxOxZf0VpDYhanz5yFGkDuwSlFQQfAIsACYAKQDQn4UD1MOWjDJehXRJSR0WWOCld6H3Qf3RBO+y0927SVLmVUAmBAgRiIEblYm28HmP7C3J7vjU+1VF5n1/TO0uChlS41cR44bB1P7uuWHqb0UBhrib/LTlZx3dYPRpifFxYvXGYUkd5NcuTfPlqsRqFdFq6ZBOfXxuVAKOY8YzuYtV9wVGg8MDABF+JhWm9QOlHm5ZcTIsHilSLKfYcXyHJYkk1E53KwgAWE1aaLiSCY2a+AEDgD786Jg42g5UFA==";

const getStart = (mode: string, params: string) =>
  `[mode |-> "${mode}", isUnzip |-> FALSE, params |-> ${params}, pledged |-> Absent, level |-> 6, bits |-> 15, memory |-> 8, strategy |-> 0, rejects |-> FALSE, dictionary |-> <<>>, stream |-> Absent, error |-> 0, flush |-> 0, isComplete |-> TRUE, hasOutput |-> FALSE, sniffed |-> 0, out |-> <<>>, left |-> 0, room |-> 0]`;

const runStream = async (mode: string, octets: Uint8Array, finish: number, params = "<<>>") => {
  const lists = await evaluate(
    [
      `ZlibWork(${getStart(mode, params)}, ${getSequence(octets)}, 4000, ${finish}).out`,
      `LET fault == ZlibFault(ZlibWork(${getStart(mode, params)}, ${getSequence(octets)}, 4000, ${finish})) IN IF fault = Absent THEN 0 ELSE fault.number`,
    ],
    false,
    "ESNode",
  );
  return { out: Buffer.from(lists[0]), fault: lists[1][0] };
};

describe("the compression streams of Node", () => {
  it.each([
    {
      mode: "deflate raw",
      finish: 4,
      params: "<<>>",
      wanted: "c1QoLilKTcxVyE9TKEmtKNFRSEQSKc8vSinWUUjMS0ERBilUSExPzMzTAwA=",
    },
    {
      mode: "gzip",
      finish: 4,
      params: "<<>>",
      wanted:
        "H4sIAAAAAAAAE3NUKC4pSk3MVchPUyhJrSjRUUhEEinPL0op1lFIzEtBEQYpVEhMT8zM0wMAdR+jfUAAAAA=",
    },
    {
      mode: "brotli encode",
      finish: 2,
      params: "1 :> 3",
      wanted: "Gz8AAEDdlurox9BNcfArBn/QgaZAQUFVVHV2XJ3gRg0ovgzU+Or4NTC9pPgCJ1c2",
    },
  ])("write the octets that Node does for $mode", async (kind) => {
    const did = await runStream(kind.mode, STREAM_TEXT, kind.finish, kind.params);
    expect(did.out.toString("base64")).toBe(kind.wanted);
  });

  it.each([
    { mode: "inflate", finish: 4, octets: deflateSync(LONG_TEXT) },
    { mode: "inflate raw", finish: 4, octets: deflateRawSync(LONG_TEXT, { level: 1 }) },
    { mode: "gunzip", finish: 4, octets: gzipSync(LONG_TEXT) },
    { mode: "brotli decode", finish: 2, octets: brotliCompressSync(LONG_TEXT) },
    { mode: "zstd decompress", finish: 2, octets: zstdCompressSync(LONG_TEXT) },
    {
      mode: "zstd decompress",
      finish: 2,
      octets: zstdCompressSync(LONG_TEXT, { params: { 100: 19, 201: 1 } }),
    },
  ])("read what Node writes for $mode", async (kind) => {
    const did = await runStream(kind.mode, kind.octets, kind.finish);
    expect(did.out.toString()).toBe(LONG_TEXT.toString());
  });

  it.each([
    { mode: "brotli encode", params: "1 :> 9", decode: brotliDecompressSync },
    { mode: "zstd compress", params: "<<>>", decode: zstdDecompressSync },
    { mode: "zstd compress", params: "(100 :> 19) @@ (201 :> 1)", decode: zstdDecompressSync },
  ])("write what Node reads for $mode with $params", async (kind) => {
    const did = await runStream(kind.mode, LONG_TEXT, 2, kind.params);
    expect(did.out.length).toBeLessThan(LONG_TEXT.length / 2);
    expect(kind.decode(did.out).toString()).toBe(LONG_TEXT.toString());
  });

  it("refuse a Zstandard stream that doesn't end with its last symbol", async () => {
    const did = await runStream("zstd decompress", Buffer.from(DAMAGED_FRAME, "base64"), 2);
    expect(did).toEqual({ out: Buffer.alloc(0), fault: 20 });
  });
});

const HEADER_BLOCKS = [
  {
    headers: [
      [":method", "GET"],
      [":scheme", "http"],
      [":path", "/"],
      [":authority", "www.example.com"],
    ],
    hex: "828684418cf1e3c2e5f23a6ba0ab90f4ff",
  },
  {
    headers: [
      [":method", "GET"],
      [":scheme", "http"],
      [":path", "/"],
      [":authority", "www.example.com"],
      ["cache-control", "no-cache"],
    ],
    hex: "828684be5886a8eb10649cbf",
  },
  {
    headers: [
      [":method", "GET"],
      [":scheme", "https"],
      [":path", "/index.html"],
      [":authority", "www.example.com"],
      ["custom-key", "custom-value"],
    ],
    hex: "828785bf408825a849e95ba97d7f8925a849e95bb8e8b4bf",
  },
];

const getText = (text: string) => getSequence(Buffer.from(text, "latin1"));

const getHeader = (header: readonly string[]) =>
  `[name |-> ${getText(header[0])}, value |-> ${getText(header[1])}, isSecret |-> FALSE]`;

const getEncoder = (count: number): string =>
  count === 0
    ? "H2NewEncoder(4096)"
    : `H2Encode(${getEncoder(count - 1)}, <<${HEADER_BLOCKS[count - 1].headers.map(getHeader).join(", ")}>>).encoder`;

describe("the HTTP/2 of Node", () => {
  it("writes headers like nghttp2", async () => {
    const blocks = await evaluate(
      HEADER_BLOCKS.map(
        (block, index) =>
          `H2Encode(${getEncoder(index)}, <<${block.headers.map(getHeader).join(", ")}>>).octets`,
      ),
      false,
      "ESNode",
    );
    expect(blocks.map((octets) => Buffer.from(octets).toString("hex"))).toEqual(
      HEADER_BLOCKS.map((block) => block.hex),
    );
  });

  it("reads the headers of a block", async () => {
    const block = HEADER_BLOCKS[0];
    const start = `H2Feed(H2NewDecoder, ${getHexSequence(block.hex)})`;
    const decoders = block.headers.map((_header, index) =>
      Array.from({ length: index }).reduce<string>(
        (decoder) => `H2DecodeNext(${decoder}, TRUE).decoder`,
        start,
      ),
    );
    const headers = await evaluate(
      decoders.flatMap((decoder) => [
        `H2DecodeNext(${decoder}, TRUE).header.name`,
        `H2DecodeNext(${decoder}, TRUE).header.value`,
      ]),
      false,
      "ESNode",
    );
    expect(headers.map((octets) => Buffer.from(octets).toString("latin1"))).toEqual(
      block.headers.flat(),
    );
  });

  it.each([
    { text: "u=1", urgency: 1, isIncremental: 0 },
    { text: "u=1, i", urgency: 1, isIncremental: 1 },
    { text: "i=?0;a=1,u=7", urgency: 7, isIncremental: 0 },
    { text: 'a=(1 2 "x");q=:YWI=:,u=2', urgency: 2, isIncremental: 0 },
  ])("reads the priority $text like nghttp2", async (kind) => {
    const priority = `H2ReadPriority(${getText(kind.text)}, [urgency |-> 3, isIncremental |-> FALSE])`;
    const read = await evaluate(
      [`<<${priority}.urgency, IF ${priority}.isIncremental THEN 1 ELSE 0>>`],
      false,
      "ESNode",
    );
    expect(read).toEqual([[kind.urgency, kind.isIncremental]]);
  });

  it.each(["u=8", "u=2,", 'u="1"', 'x=(1"a"),u=1', 'x=%"%c3",u=1'])(
    "refuses the priority %s like nghttp2",
    async (text) => {
      const read = await evaluate(
        [
          `IF H2ReadPriority(${getText(text)}, [urgency |-> 3, isIncremental |-> FALSE]) = Empty THEN 1 ELSE 0`,
        ],
        false,
        "ESNode",
      );
      expect(read).toEqual([[1]]);
    },
  );
});
