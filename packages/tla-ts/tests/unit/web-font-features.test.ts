import { expect, it } from "vite-plus/test";
import { getSequence, print } from "./web-harness";

const GLYPH_COUNT = 12;
const FIRST_CODE = 97;
const COVERAGE_BYTES = 6;

const getShorts = (...values: number[]) => values.flatMap((value) => [value >> 8, value & 255]);

const getTag = (tag: string) => [...tag].map((letter) => letter.charCodeAt(0));

const getLinked = (head: number[], tables: number[][], lead: (index: number) => number[]) => {
  const width = lead(0).length + 2;
  let place = head.length + width * tables.length;
  const links = tables.flatMap((table, index) => {
    const link = [...lead(index), ...getShorts(place)];
    place += table.length;
    return link;
  });
  return [...head, ...links, ...tables.flat()];
};

const getCoverage = (glyph: number) => getShorts(1, 1, glyph);

const getLookup = (kind: number, table: number[]) =>
  getLinked(getShorts(kind, 0, 1), [table], () => []);

const SINGLE = getLookup(1, [...getShorts(2, 8, 1, 5), ...getCoverage(1)]);
const ALTERNATES = getLookup(3, [
  ...getShorts(1, 8, 1, 8 + COVERAGE_BYTES),
  ...getCoverage(2),
  ...getShorts(2, 6, 7),
]);
const LIGATURE_TABLE = [
  ...getShorts(1, 8, 1, 8 + COVERAGE_BYTES),
  ...getCoverage(3),
  ...getShorts(1, 4, 8, 2, 4),
];
const LIGATURE = getLookup(7, [...getShorts(1, 4, 0, 8), ...LIGATURE_TABLE]);

const getSubstitutions = () => {
  const lookups = [SINGLE, ALTERNATES, LIGATURE];
  const tags = ["hist", "salt", "zero", "liga"];
  const indices = [0, 1, 0, 2];
  const features = getLinked(
    getShorts(tags.length),
    indices.map((index) => getShorts(0, 1, index)),
    (index) => getTag(tags[index]),
  );
  const list = getLinked(getShorts(lookups.length), lookups, () => []);
  const start = 10;
  return [...getShorts(1, 0, 0, start, start + features.length), ...features, ...list];
};

const getFace = (asks: string) => {
  const map = getShorts(6, 0, 0, FIRST_CODE, 5, 1, 2, 3, 4, 5);
  const widths = Array.from({ length: GLYPH_COUNT }, (_value, index) =>
    getShorts(100 * index, 0),
  ).flat();
  const substitutions = getSubstitutions();
  const bytes = getSequence(Uint8Array.from([...map, ...widths, ...substitutions]));
  const tables = `(N("hmtx") :> [at |-> ${map.length}]) @@ (N("GSUB") :> [at |-> ${map.length + widths.length}])`;
  const font = `[bytes |-> ${bytes}, tables |-> ${tables}, units |-> 1000, metrics |-> ${GLYPH_COUNT}, map |-> [format |-> 6, encoding |-> "unicode", at |-> 0]]`;
  return `LET font == ${font} IN [face |-> Null, font |-> font, isAhem |-> FALSE, ranges |-> <<>>, scale |-> OneNum, lookups |-> FontLookups(font, ${asks}, <<>>)]`;
};

const getGlyphs = (asks: string) =>
  `LET items == FontShaped(<<${getFace(asks)}>>, N("abcdc")) IN [i \\in DOMAIN items |-> <<items[i].glyph, items[i].count>>] \\o <<>>`;

const printAll = (expressions: string[]) => print(expressions, false);

// https://drafts.csswg.org/css-fonts-4/#font-feature-settings-prop
it("puts a font's other glyphs and ligatures in place of a text's own glyphs", async () => {
  expect(
    await printAll([
      getGlyphs("<<>>"),
      getGlyphs('N("hist") :> 1'),
      getGlyphs('N("hist") :> 0'),
      getGlyphs('N("salt") :> 2'),
      getGlyphs('N("salt") :> 3'),
      getGlyphs("FontUsual"),
      `FontWide(<<${getFace("FontUsual")}>>, 64000, N("abcdc"))`,
    ]),
  ).toEqual([
    "<<<<1, 1>>, <<2, 1>>, <<3, 1>>, <<4, 1>>, <<3, 1>>>>",
    "<<<<5, 1>>, <<2, 1>>, <<3, 1>>, <<4, 1>>, <<3, 1>>>>",
    "<<<<1, 1>>, <<2, 1>>, <<3, 1>>, <<4, 1>>, <<3, 1>>>>",
    "<<<<1, 1>>, <<7, 1>>, <<3, 1>>, <<4, 1>>, <<3, 1>>>>",
    "<<<<1, 1>>, <<2, 1>>, <<3, 1>>, <<4, 1>>, <<3, 1>>>>",
    "<<<<1, 1>>, <<2, 1>>, <<8, 2>>, <<3, 1>>>>",
    "89600",
  ]);
});

it("names a glyph by the letter that looks the same, or else by its number", async () => {
  const getLetters = (asks: string) =>
    `FontSeen([faces |-> <<${getFace(asks)}>>, size |-> 64000, up |-> "none", exact |-> Absent], N("abcd")).letters = `;
  expect(
    await printAll([
      `${getLetters('N("hist") :> 1')} N("ebcd")`,
      `${getLetters('N("salt") :> 1')} N("a") \\o CodePointsToUnits(<<FontPrivatePlane + 6>>) \\o N("cd")`,
    ]),
  ).toEqual(["TRUE", "TRUE"]);
});

// https://drafts.csswg.org/css-fonts-4/#font-variant-alternates-prop
it("reads the numbers that a family's rules give the names of alternates", async () => {
  const rule = `[k |-> "font-feature-values", family |-> N("Other, 'My Font'"), values |-> <<
    [kind |-> N("styleset"), entries |-> <<[name |-> N("fine"), values |-> <<NumFromInt(2), NumFromInt(14)>>]>>],
    [kind |-> N("character-variant"), entries |-> <<[name |-> N("fine"), values |-> <<NumFromInt(3), NumFromInt(2)>>]>>],
    [kind |-> N("swash"), entries |-> <<[name |-> N("curly"), values |-> <<NumFromInt(4)>>]>>]>>]`;
  const getAsks = (family: string, text: string) =>
    `FontAlternates([facts |-> <<${rule}>>], N("${family}"), N("${text}")) = `;
  expect(
    await printAll([
      `${getAsks("my font", "styleset(fine)")} (N("ss02") :> 1) @@ (N("ss14") :> 1)`,
      `${getAsks("my font", "character-variant(fine, none)")} (N("cv03") :> 2)`,
      `${getAsks("my font", "swash(curly) historical-forms")} (N("swsh") :> 4) @@ (N("cswh") :> 4) @@ (N("hist") :> 1)`,
      `${getAsks("my font", "stylistic(fine)")} <<>>`,
      `${getAsks("third", "styleset(fine)")} <<>>`,
      `FontSettings(N("\\"liga\\" 0, \\"dlig\\", \\"swsh\\" 3, \\"smcp\\" off")) = (N("liga") :> 0) @@ (N("dlig") :> 1) @@ (N("swsh") :> 3) @@ (N("smcp") :> 0)`,
    ]),
  ).toEqual(["TRUE", "TRUE", "TRUE", "TRUE", "TRUE", "TRUE"]);
});

// https://drafts.csswg.org/css-fonts-4/#font-synthesis-intro
it("makes letters bolder or slanted only where neither the face nor the styles speak against it", async () => {
  const getLook = (look: { weight: number; face: string; style: string }) => {
    const bytes = getSequence(
      Uint8Array.from([...getShorts(0, 0, look.weight), ...Array(46).fill(0)]),
    );
    const font = `[bytes |-> ${bytes}, tables |-> (N("OS/2") :> [at |-> 0]) @@ (N("head") :> [at |-> 6])]`;
    const state = `[objs |-> PackHeap(<<[slots |-> [rule |-> Null, values |-> (${look.face}) @@ FontDefaults]]>>)]`;
    const usual = `(N("font-weight") :> N("400")) @@ (N("font-style") :> N("normal")) @@ (N("font-synthesis-weight") :> N("auto")) @@ (N("font-synthesis-style") :> N("auto"))`;
    return `LET style == ${look.style} @@ ${usual} IN FontLook(${state}, [font |-> ${font}, face |-> [type |-> "object", id |-> 1]], LAMBDA name : style[name])`;
  };
  const light = { weight: 400, face: "<<>>" };
  const bold = 'N("font-weight") :> N("700")';
  const italic = 'N("font-style") :> N("italic")';
  const looks = [
    { ...light, style: "<<>>" },
    { ...light, style: `(${bold}) @@ (${italic})` },
    { ...light, style: `(${bold}) @@ (N("font-synthesis-weight") :> N("none"))` },
    { ...light, style: `(${italic}) @@ (N("font-synthesis-style") :> N("oblique-only"))` },
    { ...light, style: `(N("font-style") :> N("oblique 20deg"))` },
    { weight: 700, face: "<<>>", style: `(${bold})` },
    { weight: 400, face: '[weight |-> N("400 900")]', style: `(${bold})` },
    { weight: 400, face: '[style |-> N("italic")]', style: `(${italic})` },
  ];
  const expected = [
    "400 normal",
    "400+ italic",
    "400 normal",
    "400 normal",
    "400 italic",
    "700 normal",
    "400 normal",
    "400 normal",
  ];
  expect(
    await printAll(looks.map((look, index) => `(${getLook(look)}) = N("${expected[index]}")`)),
  ).toEqual(looks.map(() => "TRUE"));
});

const getScripts = () => {
  const system = getShorts(0, 65535, 1, 2);
  const script = [...getShorts(0, 1), ...getTag("TRK "), ...getShorts(10), ...system];
  return getSequence(
    Uint8Array.from([...getShorts(1), ...getTag("latn"), ...getShorts(8), ...script]),
  );
};

it("finds the features of a language", async () => {
  const shown = await printAll([
    `LET at == FontSystems(${getScripts()}, 0, N("TRK ")) IN <<at, FontListed(${getScripts()}, at[1] + 4)>>`,
    `FontSystems(${getScripts()}, 0, N("DEU "))`,
  ]);
  expect(shown).toEqual(["<<<<18>>, <<2>>>>", "<<>>"]);
});
