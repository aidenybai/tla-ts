import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const STYLE =
  '(N("text-overflow") :> N("clip")) @@ (N("white-space-collapse") :> N("collapse")) @@ (N("unicode-bidi") :> N("normal"))';

const getText = (text: string, node = "Null") =>
  `[k |-> "text", node |-> ${node}, v |-> ${STYLE}, start |-> 1, units |-> N("${text}")]`;

const getBlock = (kids: readonly string[], display = "block", flow = "flow") =>
  `[k |-> "block", node |-> Null, v |-> ${STYLE}, kids |-> <<${kids.join(", ")}>>, flow |-> "${flow}", display |-> N("${display}")]`;

const RUN_IN = `[isRunIn |-> TRUE] @@ ${getText("R")}`;
const SPACE = getText(" ");
const FLOAT = getBlock([getText("F")], "block", "float");
const MARKER = getText("M", '[type |-> "pseudo", of |-> Null, name |-> N("::marker")]');

const DEEPEST = 4;

const getLetters = (kids: string, depth: number): string =>
  depth === DEEPEST
    ? "<<>>"
    : `ConcatMap(${kids}, LAMBDA box${depth} : IF box${depth}.k = "text" THEN box${depth}.units ELSE N("[") \\o ${getLetters(`box${depth}.kids`, depth + 1)} \\o N("]"))`;

const getShape = (kids: readonly string[]) =>
  `CodePointsToUnits(${getLetters(`LayoutRunIn([s |-> Null], <<${kids.join(", ")}>>, ${STYLE})`, 0)})`;

const ROWS: readonly (readonly [readonly string[], string])[] = [
  [[RUN_IN, SPACE, getBlock([getText("text")])], "[Rtext]"],
  [[RUN_IN, SPACE, RUN_IN, getBlock([])], "[R R]"],
  [[RUN_IN, FLOAT, getBlock([getText("text")])], "[R[F]text]"],
  [[RUN_IN, getBlock([MARKER, getText("text")])], "[MRtext]"],
  [[RUN_IN, getBlock([getBlock([getText("in")]), getBlock([])])], "[[Rin][]]"],
  [[RUN_IN, getBlock([getBlock([getText("in")], "flow-root")])], "[[R][in]]"],
  [[RUN_IN, getBlock([getText("in")], "flow-root")], "[R][in]"],
  [[RUN_IN, getText("text"), getBlock([getText("in")])], "[Rtext][in]"],
  [[getText("text"), RUN_IN, getText("more"), RUN_IN], "text[Rmore][R]"],
];

// https://drafts.csswg.org/css-display-4/#run-in-layout
it("puts run-in boxes into the block after them, or into an anonymous one", async () => {
  expect(
    await print(
      ROWS.map((row) => `(${getShape(row[0])}) = N("${row[1]}")`),
      { isNative: false },
    ),
  ).toEqual(ROWS.map(() => "TRUE"));
});

it("gives a run-in box the type of a block where it has to be one", async () => {
  const types = [
    ["run-in", "inline", "block"],
    ["run-in flow-root", "inline-block", "flow-root"],
    ["run-in table", "inline-table", "table"],
    ["run-in list-item", "inline list-item", "list-item"],
    ["run-in ruby", "ruby", "block ruby"],
  ];
  expect(
    await print(
      types.map(
        (type) =>
          `<<CssRunInAs(N("${type[0]}")), CssBlockOf(N("${type[0]}"))>> = <<N("${type[1]}"), N("${type[2]}")>>`,
      ),
      { isNative: false },
    ),
  ).toEqual(types.map(() => "TRUE"));
});
