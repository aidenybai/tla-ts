import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getSelector = (names: readonly string[], kind: string) =>
  `<<${names.map((name) => `[comb |-> 32, simple |-> <<[k |-> "${kind}", name |-> N("${name}"), host |-> Absent, list |-> <<>>]>>]`).join(", ")}>>`;

// https://drafts.csswg.org/css-nesting-1/#nest-selector
it("leaves out of a nesting selector what it can't stand for", async () => {
  const plain = getSelector(["one"], "class");
  const marker = getSelector(["marker"], "element");
  const nest = '<<[comb |-> 32, simple |-> <<[k |-> "nest"]>>]>>';
  const holding = `<<[comb |-> 32, simple |-> <<[k |-> "has", list |-> <<${plain}>>]>>]>>`;
  const outer = `<<${plain}, ${marker}, ${holding}>>`;
  const getList = (list: string) => `CssNested(<<${list}>>, ${outer}, FALSE)[1][1].simple[1].list`;
  const within = `<<[comb |-> 32, simple |-> <<[k |-> "has", list |-> <<${nest}>>]>>]>>`;
  expect(
    await print(
      [
        `${getList(nest)} = <<${plain}, ${holding}>>`,
        `${getList(within)}[1][1].simple[1].list = <<${plain}>>`,
      ],
      { isNative: true },
    ),
  ).toEqual(["TRUE", "TRUE"]);
});

// https://drafts.csswg.org/selectors-4/#type-nmsp
it("puts a compound without a type in the default namespace, but not the subject of :is()", async () => {
  const getSpaces = (selector: string) =>
    `LET ctx == [isReal |-> FALSE, isInHas |-> FALSE, isRelative |-> FALSE, names |-> (<<>> :> N("urn:a"))]
         HasSpace(parts) == [i \\in DOMAIN parts |-> "space" \\in DOMAIN parts[i]] \\o <<>>
         list == CssList(CssTokensOf(N("${selector}")), ctx)
         inner == SelectSeq(list[1][1].simple, LAMBDA one : one.k = "is")
     IN <<HasSpace(list[1]), IF inner = <<>> THEN <<>> ELSE HasSpace(inner[1].list[1])>>`;
  const selectors = [".one b .two", "*|*.one", "*|*:is(.one .two)", ":is(.one)", ":host(.one)"];
  expect(await print(selectors.map(getSpaces), { isNative: false })).toEqual([
    "<<<<TRUE, FALSE, TRUE>>, <<>>>>",
    "<<<<FALSE>>, <<>>>>",
    "<<<<FALSE>>, <<TRUE, FALSE>>>>",
    "<<<<TRUE>>, <<FALSE>>>>",
    "<<<<FALSE>>, <<>>>>",
  ]);
});

const getMatch = (layer: string, inline: number) =>
  `[origin |-> 2, depth |-> 0, inline |-> ${inline}, layers |-> <<<<"low">>, <<"high">>>>, layer |-> ${layer}, spec |-> <<0, 0, 0>>, near |-> 0, order |-> 0, base |-> Absent, spaces |-> <<>>, tree |-> Null, names |-> <<>>`;

const getRolledBack = (rows: readonly (readonly [string, number, string, boolean])[]) => {
  const matches = rows.map(
    (row) =>
      `${getMatch(row[0], row[1])}, block |-> <<[name |-> N("color"), value |-> "${row[2]}", important |-> ${row[3] ? "TRUE" : "FALSE"}]>>]`,
  );
  return `LET left == CssRolledBack(CssCandidates(<<${matches.join(", ")}>>, {N("color")}), N("revert-layer")) IN [i \\in DOMAIN left |-> left[i].d.value]`;
};

// https://drafts.csswg.org/css-cascade-5/#revert-layer
it("rolls an important declaration back to below its layer's normal ones", async () => {
  const sheet = [
    ['<<"low">>', 0, "low", false],
    ['<<"high">>', 0, "high", false],
    ["<<>>", 0, "bare", false],
  ] as const;
  const [normal, important, style] = await print(
    [
      getRolledBack(sheet),
      getRolledBack([...sheet, ['<<"high">>', 0, "first", true]]),
      getRolledBack([...sheet, ["<<>>", 1, "first", true]]),
    ],
    { isNative: true },
  );
  expect(normal).toBe('<<"high", "low">>');
  expect(important).toBe('<<"low">>');
  expect(style).toBe('<<"bare", "high", "low">>');
});

// https://drafts.csswg.org/css-namespaces-3/#declaration
it("reads an empty namespace name as no namespace", async () => {
  expect(
    await print(["CssNamespace(<<>>) = Null", "CssNamespace(<<97>>) = Str(<<97>>)"], {
      isNative: true,
    }),
  ).toEqual(["TRUE", "TRUE"]);
});

// https://github.com/w3c/csswg-drafts/issues/12906
it("rounds the width of a line and its distance to a box to whole pixels", async () => {
  const cases: readonly (readonly [string, string])[] = [
    ["0px", "0px"],
    ["0.1px", "1px"],
    ["-0.1px", "-1px"],
    ["2.75px", "2px"],
    ["-2.75px", "-2px"],
    ["thick", "5px"],
  ];
  const printed = await print(
    cases.map(
      (entry) =>
        `CssText(CssThickParts(CssPartsOfText(N("outline-${entry[0] === "thick" ? "width" : "offset"}"), N("${entry[0]}")))) = N("${entry[1]}")`,
    ),
    { isNative: true },
  );
  expect(printed).toEqual(cases.map(() => "TRUE"));
});

// https://html.spec.whatwg.org/multipage/rendering.html#magic-border-selector
it("gives the cells of a table a border only where the table's own isn't zero", async () => {
  const getElement = (local: string, parent: string, attributes: string) =>
    `[slots |-> [iface |-> "HTMLElement", ns |-> WebHtmlNamespace, local |-> N("${local}"), parent |-> ${parent}, attrs |-> <<${attributes}>>]]`;
  const getCount = (border: string) => {
    const attribute = `[ns |-> Null, local |-> N("border"), value |-> N("${border}")]`;
    const table = getElement("table", "Null", attribute);
    const cell = getElement("td", '[type |-> "object", id |-> 1]', "");
    return `Len(CssHintsFor([objs |-> PackHeap(<<${table}, ${cell}>>)], [type |-> "object", id |-> 2], N("td")))`;
  };
  const all = `Len(CssForType(CssHintEntries, N("td")))`;
  const cases = ["1", "", "x", "0", "00", "0px"].map((border) => `${getCount(border)} = ${all}`);
  expect(await print(cases, { isNative: true })).toEqual([
    "TRUE",
    "TRUE",
    "TRUE",
    "FALSE",
    "FALSE",
    "FALSE",
  ]);
});

// https://drafts.csswg.org/css-values-5/#attr-notation
it("finds an attribute's namespace among those that the sheet declares", async () => {
  const names = ["size", "|size", "none|size", "aa|size", "AA|size", "*|size", "aa| size"];
  const getAsked = (name: string) =>
    `LET asked == CssAttrAsked(CssTokensOf(N("${name}")), (N("aa") :> N("urn:a")) @@ (N("none") :> <<>>))
  IN IF asked.lead = <<>> THEN "nothing" ELSE IF asked.lead[1].t # "ident" THEN "another" ELSE IF asked.space = Null THEN "none" ELSE IF asked.space = Str(N("urn:a")) THEN "urn:a" ELSE "wrong"`;
  expect(await print(names.map(getAsked), { isNative: true })).toEqual(
    ["none", "none", "none", "urn:a", "nothing", "another", "nothing"].map((word) => `"${word}"`),
  );
});

// https://drafts.css-houdini.org/css-properties-values-api-1/#dependency-cycles
it("lets a value with units of a letter's size depend on what decides its font", async () => {
  const getTie = (unit: string, name: string) =>
    `N("${name}") \\in CssOwnSizes({N("${unit}")}, FALSE)`;
  expect(
    await print(
      [
        getTie("ch", "font-weight"),
        getTie("lh", "line-height"),
        getTie("em", "font-size"),
        getTie("em", "font-weight"),
        getTie("rch", "font-weight"),
      ],
      { isNative: true },
    ),
  ).toEqual(["TRUE", "TRUE", "TRUE", "FALSE", "FALSE"]);
});

// https://drafts.csswg.org/css-anchor-position-1/#fallback-apply
it("cascades the declarations of a position option", async () => {
  const option =
    '[block |-> <<CssDeclared([name |-> N("top"), value |-> N("1px")], FALSE)>>, base |-> Absent, spaces |-> <<>>, tree |-> Null]';
  expect(
    await print([`CssCandidates(<<FallMatch(${option})>>, {N("top")})[1].d.value = N("1px")`], {
      isNative: false,
    }),
  ).toEqual(["TRUE"]);
});
