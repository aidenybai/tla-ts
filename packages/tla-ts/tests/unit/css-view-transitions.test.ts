import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getSpecificity = (selector: string) =>
  `LET list == CssParse(N("${selector}")) IN IF list = Absent THEN Absent ELSE CssSpecificity(list[1])`;

// https://drafts.csswg.org/css-view-transitions-2/#pseudo-element-class-additions
it("counts a name or a class of a view transition as a type, and an asterisk as nothing", async () => {
  const rows = [
    ["::view-transition", "<<0, 0, 1>>"],
    ["::view-transition-group(*)", "<<0, 0, 0>>"],
    ["::view-transition-group(one)", "<<0, 0, 1>>"],
    ["::view-transition-group-children(*)", "<<0, 0, 0>>"],
    ["::view-transition-new(*.wide)", "<<0, 0, 1>>"],
    ["::view-transition-new(.wide)", "<<0, 0, 1>>"],
    ["::view-transition-group()", "Absent"],
  ];
  expect(
    await print(
      rows.map((row) => getSpecificity(row[0])),
      true,
    ),
  ).toEqual(rows.map((row) => row[1]));
});

// https://drafts.csswg.org/css-view-transitions-2/#pseudo-classes-for-selective-vt
it("reads the types of an active view transition", async () => {
  const texts = [":active-view-transition", ":active-view-transition-type(one, two)"];
  const invalid = [
    ":active-view-transition-type()",
    ":active-view-transition-type(one two)",
    ":active-view-transition-type(3)",
  ];
  expect(
    await print(
      [
        ...texts.map((text) => `CssSelectorText(CssParse(N("${text}"))) = N("${text}")`),
        ...invalid.map((text) => `CssParse(N("${text}")) = Absent`),
      ],
      true,
    ),
  ).toEqual([...texts, ...invalid].map(() => "TRUE"));
});

const LOOK = `[w |-> NumFromInt(100), h |-> NumFromInt(40), turn |-> MatrixMove(NumFromInt(X), NumFromInt(20), PosZero), values |-> <<N("horizontal-tb"), N("ltr"), N("mixed"), N("normal"), N("none"), N("normal")>>, rims |-> [i \\in 1..12 |-> N("0px")]]`;
const getLook = (left: number) => LOOK.replace("X", String(left));
const getNamed = (name: string, old: string, now: string) =>
  `[name |-> N("${name}"), old |-> ${old}, fresh |-> Null, now |-> ${now}, classes |-> {}, within |-> <<>>]`;

// https://drafts.csswg.org/css-view-transitions-2/#style-transition-pseudo-elements-algorithm
it("moves a group from its old place to its new one, and fades what has one image", async () => {
  const getRules = (old: string, now: string) => `MorphRules(<<${getNamed("one", old, now)}>>)`;
  const holds = [
    [getRules(getLook(10), getLook(30)), "transform:matrix(1, 0, 0, 1, 30, 20);"],
    [
      getRules(getLook(10), getLook(30)),
      "{from{width:100px;height:40px;transform:matrix(1, 0, 0, 1, 10, 20);",
    ],
    [getRules(getLook(10), "Absent"), "-old(one){animation-name:-ua-view-transition-fade-out}"],
    [getRules("Absent", getLook(10)), "-new(one){animation-name:-ua-view-transition-fade-in}"],
  ];
  expect(
    await print(
      holds.map((row) => `FetchFind(${row[0]}, N("${row[1]}"), 1) # 0`),
      false,
    ),
  ).toEqual(holds.map(() => "TRUE"));
});
