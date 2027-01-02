import { expect, it } from "vite-plus/test";
import { getSequence, print } from "./web-harness";

const GLYPH_COUNT = 12;
const FIRST_CODE = 97;
const COVERAGE_BYTES = 6;

const getShorts = (...values: number[]) =>
  values.flatMap((value) => [(value >> 8) & 255, value & 255]);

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
  const tags = ["hist", "salt", "zero", "liga", "hwid"];
  const indices = [0, 1, 0, 2, 0];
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
  `LET items == FontShaped(<<${getFace(asks)}>>, N("abcdc"), FontAlone) IN [i \\in DOMAIN items |-> <<items[i].glyph, items[i].count>>] \\o <<>>`;

const printAll = (expressions: string[]) => print(expressions, { isNative: false });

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
      `FontWide(<<${getFace("FontUsual")}>>, 64000, N("abcdc"), FontAlone)`,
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
    `LET font == [faces |-> <<${getFace(asks)}>>, size |-> 64000, up |-> "none", exact |-> Absent] IN FontSeen(font, FontShown(font.faces, N("abcd"), FALSE, FontAlone)).letters = `;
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

// https://learn.microsoft.com/typography/opentype/spec/gpos#lookup-type-2-subtable-pair-adjustment-positioning
it("tells how far apart two glyphs are by pairs, by classes and by an old table", async () => {
  const pairs = getShorts(1, 12, 4, 0, 1, 18, 1, 1, 1, 2, 5, -50, 7, 30);
  const classes = getShorts(
    ...[
      [2, 32, 5, 0, 38, 46, 2, 2],
      [0, 0, 0, 0, 0, 0, 9, -40],
      [1, 1, 1, 1, 1, 1, 1],
      [2, 1, 5, 7, 1],
    ].flat(),
  );
  const old = getShorts(2, 0, 0, 0, 1, 5, -20, 3, 2, 15);
  const getApart = (table: number[], kind: number, one: number, other: number) =>
    `FontApart([bytes |-> ${getSequence(Uint8Array.from(table))}], [kind |-> ${kind}, tables |-> <<0>>, value |-> 1], ${one}, ${other})`;
  expect(
    await printAll([
      getApart(pairs, 2, 1, 5),
      getApart(pairs, 2, 1, 6),
      getApart(pairs, 2, 1, 7),
      getApart(pairs, 2, 2, 7),
      getApart(classes, 2, 1, 6),
      getApart(classes, 2, 1, 8),
      getApart(old, 0, 1, 5),
      getApart(old, 0, 3, 2),
      getApart(old, 0, 3, 5),
    ]),
  ).toEqual(["-50", "0", "30", "0", "-40", "0", "-20", "15", "0"]);
});

// https://learn.microsoft.com/typography/opentype/spec/gpos#lookup-type-4-subtable-mark-to-base-attachment-positioning
it("puts a mark's anchor on the one that its base has for its class", async () => {
  const table = getShorts(
    ...[
      [1, 12, 20, 2, 26, 48],
      [1, 2, 2, 3],
      [1, 1, 1],
      [2, 0, 10, 1, 16, 1, 50, -20, 1, 60, 0],
      [1, 6, 0, 1, 300, 700],
    ].flat(),
  );
  const getPlace = (base: number, mark: number) =>
    `FontAnchored([bytes |-> ${getSequence(Uint8Array.from(table))}], [kind |-> 104, tables |-> <<0>>, value |-> 1], ${base}, ${mark})`;
  expect(await printAll([getPlace(1, 2), getPlace(1, 3), getPlace(4, 2)])).toEqual([
    "<<250, 720>>",
    "Absent",
    "Absent",
  ]);
});

it("names the language of a text for its fonts", async () => {
  expect(
    await print(
      [
        `FontTongueOf(N("tr-TR")) = N("TRK ")`,
        `FontTongueOf(N("DE")) = N("DEU ")`,
        `FontTongueOf(N("en")) = <<>>`,
        `FontTongueOf(<<>>) = <<>>`,
        `<<FontIsMark(97), FontIsMark(769), FontIsMark(8204)>>`,
      ],
      { isNative: true },
    ),
  ).toEqual(["TRUE", "TRUE", "TRUE", "TRUE", "<<FALSE, TRUE, FALSE>>"]);
});

const LETTERS =
  "[face |-> Null, font |-> Absent, isAhem |-> FALSE, ranges |-> <<<<0, 767>>>>, scale |-> OneNum, lookups |-> <<>>]";

// https://drafts.csswg.org/css-fonts-4/#cluster-matching
it("reads a letter and its mark as the character that they're equivalent to, where the font has that", async () => {
  const getCodes = (faces: string, codes: string) =>
    `LET all == FontClusters(<<${faces}>>, ${codes}) IN [i \\in DOMAIN all |-> <<all[i].code, all[i].count>>] \\o <<>>`;
  expect(
    await printAll([
      getCodes(LETTERS, "<<106, 780, 120>>"),
      getCodes(LETTERS, "<<120, 780>>"),
      getCodes("", "<<106, 780>>"),
    ]),
  ).toEqual([
    "<<<<496, 2>>, <<120, 1>>>>",
    "<<<<120, 1>>, <<780, 1>>>>",
    "<<<<106, 1>>, <<780, 1>>>>",
  ]);
});

// https://www.unicode.org/reports/tr53/
it("puts Arabic marks in the order in which they're drawn", async () => {
  expect(
    await printAll([
      "FontMarked(<<1576, 1648, 1620>>)",
      "FontMarked(<<1576, 1614, 1617>>)",
      "FontMarked(<<1576, 1619, 1620>>)",
      "FontMarked(<<1576, 1614, 1621, 1620>>)",
    ]),
  ).toEqual([
    "<<1576, 1620, 1648>>",
    "<<1576, 1617, 1614>>",
    "<<1576, 1619, 1620>>",
    "<<1576, 1621, 1620, 1614>>",
  ]);
});

it("joins Arabic letters past marks, but not past a separator or a letter that joins on one side", async () => {
  const getForms = (codes: readonly number[]) =>
    `[i \\in 1..${codes.length} |-> FontFormOf(<<${codes.join(", ")}>>, i)] = `;
  const [beh, alef, mark, apart, joiner] = [1576, 1575, 1614, 8204, 8205];
  expect(
    await printAll([
      `${getForms([beh, beh, beh])} <<N("init"), N("medi"), N("fina")>>`,
      `${getForms([beh, mark, beh])} <<N("init"), <<>>, N("fina")>>`,
      `${getForms([beh, apart, beh])} <<N("isol"), <<>>, N("isol")>>`,
      `${getForms([alef, beh, joiner])} <<N("isol"), N("init"), <<>>>>`,
    ]),
  ).toEqual(["TRUE", "TRUE", "TRUE", "TRUE"]);
});

// https://drafts.csswg.org/css-text-4/#boundary-shaping
it("knows the letters beside a text, in it or in the next inline boxes", async () => {
  const font = "[beside |-> <<<<1576>>, <<1575>>>>]";
  const units = "<<1614, 1576, 1577, 1614>>";
  expect(
    await printAll([
      `FontAround(${font}, ${units}, 2, 3)`,
      `FontAround(${font}, ${units}, 3, 4)`,
      `FontAround([size |-> 1], ${units}, 3, 4)`,
      `FontAround(${font}, <<97, 98>>, 1, 2)`,
    ]),
  ).toEqual([
    "<<<<1576>>, <<1577>>>>",
    "<<<<1576>>, <<1575>>>>",
    "<<<<1576>>, <<>>>>",
    "<<<<>>, <<>>>>",
  ]);
});

it("shows a non-breaking space or hyphen as the other one of a font that lacks it", async () => {
  const getGlyph = (first: number, code: number) =>
    `LET bytes == <<0, 6, 0, 12, 0, 0, ${first >> 8}, ${first & 255}, 0, 1, 0, 5>> IN FontGlyph([bytes |-> bytes, map |-> [format |-> 6, encoding |-> "unicode", at |-> 0]], ${code})`;
  expect(
    await printAll([
      getGlyph(8208, 8208),
      getGlyph(8208, 8209),
      getGlyph(8209, 8209),
      getGlyph(8208, 8210),
      getGlyph(32, 160),
      getGlyph(160, 32),
    ]),
  ).toEqual(["5", "5", "5", "0", "5", "0"]);
});

// https://www.unicode.org/reports/tr44/#Default_Ignorable_Code_Point
it("gives characters without a picture no width", async () => {
  const host = `[face |-> Null, font |-> Absent, isAhem |-> TRUE, ranges |-> <<>>, scale |-> OneNum, lookups |-> <<>>]`;
  expect(
    await printAll(
      [120, 1564, 6158, 8288, 8292, 65039].map(
        (code) => `FontGlyphWide(640, [face |-> ${host}, glyph |-> 0, code |-> ${code}])`,
      ),
    ),
  ).toEqual(["640", "0", "0", "0", "0", "0"]);
});

// https://svgwg.org/svg2-draft/text.html#TextLayoutAlgorithm
it("gives the glyph of a ligature in SVG text to the letter that it starts at", async () => {
  const letters = `[i \\in DOMAIN text |-> [node |-> IF i < 6 THEN 7 ELSE 8, up |-> 1, c |-> text[i], isOpen |-> i # 2]] \\o <<>>`;
  const fonts = `1 :> [faces |-> <<${getFace(`N("liga") :> 1`)}>>, up |-> "none"]`;
  expect(
    await printAll([
      `LET text == N("b cdac") shaped == ShapeShaped(${letters}, ${fonts}, LAMBDA one : <<one.c>>) IN [i \\in DOMAIN shaped |-> [k \\in DOMAIN shaped[i] |-> <<shaped[i][k].glyph, shaped[i][k].count>>]] = <<<<<<2, 1>>>>, <<>>, <<<<8, 2>>>>, <<>>, <<<<1, 1>>>>, <<<<3, 1>>>>>>`,
    ]),
  ).toEqual(["TRUE"]);
});

// https://drafts.csswg.org/css-writing-modes-4/#text-combine-compression
it("takes a font's half-width forms for two combined characters that both have one", async () => {
  const getForms = (codes: string) =>
    `LET faces == CombineFaces(<<${getFace("<<>>")}>>, ${codes}) IN IF faces = <<>> THEN <<>> ELSE LET items == FontShaped(faces, ${codes}, FontAlone) IN [i \\in DOMAIN items |-> items[i].glyph] \\o <<>>`;
  expect(
    await printAll([getForms("<<97, 97>>"), getForms("<<97, 98>>"), getForms("<<97, 97, 97>>")]),
  ).toEqual(["<<5, 5>>", "<<>>", "<<>>"]);
});
