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
      true,
    ),
  ).toEqual(["TRUE", "TRUE"]);
});

const getMatch = (layer: string, inline: number) =>
  `[origin |-> 2, depth |-> 0, inline |-> ${inline}, layers |-> <<<<"low">>, <<"high">>>>, layer |-> ${layer}, spec |-> <<0, 0, 0>>, near |-> 0, order |-> 0, base |-> Absent, tree |-> Null, names |-> <<>>`;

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
    true,
  );
  expect(normal).toBe('<<"high", "low">>');
  expect(important).toBe('<<"low">>');
  expect(style).toBe('<<"bare", "high", "low">>');
});

// https://drafts.csswg.org/css-namespaces-3/#declaration
it("reads an empty namespace name as no namespace", async () => {
  expect(
    await print(["CssNamespace(<<>>) = Null", "CssNamespace(<<97>>) = Str(<<97>>)"], true),
  ).toEqual(["TRUE", "TRUE"]);
});
