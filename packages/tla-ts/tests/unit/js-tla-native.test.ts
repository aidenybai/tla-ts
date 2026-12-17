import { describe, expect, it } from "vite-plus/test";
import {
  getPrinted,
  IDENTIFIER_STATE,
  IDENTIFIER_VALUES,
  NAMESPACE_GETS,
  NAMESPACE_STATE,
} from "./js-tla-native-harness";

const FLOAT_FORMATS = ["float16", "float32", "float64"];

const FLOAT_VALUES = [
  0,
  -0,
  1,
  -1.5,
  0.1,
  -1 / 3,
  123_456.789,
  65_504,
  65_519,
  65_520,
  -65_520,
  2 ** -24,
  2 ** -25,
  3 * 2 ** -25,
  2 ** -14 - 2 ** -25,
  2 ** -149,
  2 ** -150,
  2 ** -126,
  3.402_823_466_385_288_6e38,
  3.402_823_567_797_336_6e38,
  2 ** 53 + 2,
  1e300,
  -1e-300,
  2 ** -1022,
  Number.MIN_VALUE,
  Number.MAX_VALUE,
  Number.NaN,
  Infinity,
  -Infinity,
];

const encodeUnits = (text: string) =>
  `<<${Array.from({ length: text.length }, (_value, index) => text.charCodeAt(index)).join(", ")}>>`;

const encodeFloat = (value: number) =>
  `StringToNumber(${encodeUnits(Object.is(value, -0) ? "-0" : String(value))})`;

const getFloatPatterns = (size: number) => {
  let state = size;
  const random = Array.from({ length: 12 }, () =>
    Array.from({ length: size }, () => {
      state = (state * 1_103_515_245 + 12_345) % 2 ** 31;
      return state % 256;
    }),
  );
  const ones = Array.from({ length: size }, () => 255);
  const top = (byte: number, low: number) => [...Array.from({ length: size - 1 }, () => low), byte];
  return [...random, ones, top(0x80, 0), top(0x7f, 255), top(0x7f, 0), top(0xff, 0), top(0, 1)];
};

describe("runs JS.tla's native operators as their TLA+ does", () => {
  it("reads a RegExp's characters and their code unit offsets as the TLA+ does", async () => {
    const samples = [
      "",
      "abc",
      "\ud800\udc00\udbff\udfff",
      "a😀b",
      "\udc00\ud800",
      "\ud800\ud800\udc00\udfff",
    ];
    const body = `ASSUME PrintT(<<${samples
      .flatMap((sample) =>
        ["FALSE", "TRUE"].map((flag) => `RxInput(${encodeUnits(sample)}, ${flag})`),
      )
      .join(",\n")}>>)`;
    const expected = await getPrinted("JS", body);
    expect(expected[0]).toBe("success");
    expect(await getPrinted("ESRuntime", body)).toEqual(expected);
  });

  it("finds a bounded run of a property or its complement as the TLA+ does", async () => {
    const body = String.raw`Chars == <<65, 66, 97, 33, 0, 5760, 65>>
Property == [k |-> "ranges", id |-> RegExpIDStartId]
Sets == <<Property, [k |-> "diff", left |-> [k |-> "all", vi |-> FALSE], right |-> Property],
         [k |-> "range", lo |-> 65, hi |-> 97]>>
Matcher(c, neg, f) == [cs |-> Sets[c], cm |-> [ic |-> FALSE], invert |-> neg, dir |-> f]
ASSUME PrintT([c \in 1..Len(Sets), neg \in BOOLEAN, f \in BOOLEAN, limit \in 0..Len(Chars) |->
  RxSetPrefix([in |-> Chars], Matcher(c, neg, f), IF f THEN 0 ELSE Len(Chars), limit)])`;
    const expected = await getPrinted("JS", body);
    expect(expected[0]).toBe("success");
    expect(await getPrinted("ESRuntime", body)).toEqual(expected);
  });

  it("encodes Numbers as float bytes as the TLA+ does", async () => {
    const body = `ASSUME PrintT(<<${FLOAT_FORMATS.flatMap((format) =>
      FLOAT_VALUES.map(
        (value) => `ToString(FloatBytes(${encodeFloat(value)}, FloatFormat("${format}")))`,
      ),
    ).join(",\n")}>>)`;
    const expected = await getPrinted("JS", body);
    expect(expected[0]).toBe("success");
    expect(await getPrinted("ESRuntime", body)).toEqual(expected);
  });

  it("decodes float bytes as the TLA+ does", async () => {
    const body = `ASSUME PrintT(<<${FLOAT_FORMATS.flatMap((format, index) =>
      getFloatPatterns(2 ** (index + 1)).map(
        (bytes) => `ToString(FloatFromBytes(<<${bytes.join(", ")}>>, FloatFormat("${format}")))`,
      ),
    ).join(",\n")}>>)`;
    const expected = await getPrinted("JS", body);
    expect(expected[0]).toBe("success");
    expect(await getPrinted("ESRuntime", body)).toEqual(expected);
  });

  it("decodes each hexadecimal group as one code unit, including unmatched surrogates", async () => {
    const body = String.raw`
ASSUME PrintT(HexUnits("") = <<>>)
ASSUME PrintT(HexUnits("00000041d8000061dc00d83dde00fffeffff") =
              <<0, 65, 55296, 97, 56320, 55357, 56832, 65534, 65535>>)
ASSUME PrintT(HexUnits("FAce") = <<64206>>)`;
    const expected = await getPrinted("JS", body);
    expect(expected).toEqual(["success", undefined, "TRUE", "TRUE", "TRUE"]);
    expect(await getPrinted("ESRuntime", body)).toEqual(expected);
  });

  it("reads identifiers as the TLA+ does", async () => {
    const expected = await getPrinted("JS", IDENTIFIER_VALUES);
    expect(expected[0]).toBe("success");
    expect(await getPrinted("ESRuntime", IDENTIFIER_VALUES)).toEqual(expected);
  });

  it.each([
    ["a name that isn't units", 'IdentifierValue(ChainState, 12, "x", TRUE, <<>>)'],
    [
      "a strict that fails where a global's reference reads it",
      "IdentifierValue(ChainState, 13, Name(1), CHOOSE x \\in {} : TRUE, <<>>)",
    ],
    [
      "an environment past the heap",
      "IdentifierValue(ChainState, 30, <<120>>, TRUE, <<1, 12, 5>>)",
    ],
  ])(
    "reads identifiers as the TLA+ does on %s",
    { timeout: 180_000 },
    async (_value, expression) => {
      const body = `${IDENTIFIER_STATE}\nASSUME PrintT(ToString(${expression}))`;
      const expected = await getPrinted("JS", body);
      expect(expected[1]).toBeDefined();
      expect(await getPrinted("ESRuntime", body)).toEqual(expected);
    },
  );

  it("gets a namespace's exports as the TLA+ does", async () => {
    const expected = await getPrinted("JS", NAMESPACE_GETS);
    expect(expected[0]).toBe("success");
    expect(await getPrinted("ESRuntime", NAMESPACE_GETS)).toEqual(expected);
  });

  it.each([
    ["a local name its environment lacks", "Obj(4), Str(<<107>>)"],
    ["an export name that isn't units", "Obj(9), Str(<<121>>)"],
    ["a key without a value", "Obj(4), Sym(1)"],
    ["a deferred namespace", "Obj(10), Str(<<120>>)"],
  ])(
    "gets a namespace's export as the TLA+ does on %s",
    { timeout: 180_000 },
    async (_value, args) => {
      const body = `${NAMESPACE_STATE}\nASSUME PrintT(ToString(NamespaceGet(NamespaceState, ${args})))`;
      expect(await getPrinted("ESRuntime", body)).toEqual(await getPrinted("JS", body));
    },
  );
});
