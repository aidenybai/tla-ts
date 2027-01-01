import { expect, it } from "vite-plus/test";
import { getSequence, print } from "./web-harness";

interface Field {
  local: "input" | "textarea";
  value: string;
  attributes?: Readonly<Record<string, string>>;
}

const getUnits = (text: string) => `<<${Array.from(Buffer.from(text)).join(", ")}>>`;

const FIELD = '[type |-> "object", id |-> 1]';

const getState = (field: Field) => {
  const attributes = Object.entries(field.attributes ?? {}).map(
    (entry) => `[ns |-> Null, local |-> N("${entry[0]}"), value |-> N("${entry[1]}")]`,
  );
  const iface = field.local === "input" ? "HTMLInputElement" : "HTMLTextAreaElement";
  return `[objs |-> PackHeap(<<[slots |-> [iface |-> "${iface}", ns |-> WebHtmlNamespace, local |-> N("${field.local}"), attrs |-> <<${attributes.join(", ")}>>, value |-> ${getSequence(Buffer.from(field.value))}]]>>)]`;
};

const PLACEHOLDER_STYLE = '(N("color") :> N("gray")) @@ (N("width") :> N("1px"))';
const FIELD_STYLE =
  '(N("color") :> N("black")) @@ (N("white-space-collapse") :> N("preserve-spaces")) @@ (N("text-wrap-mode") :> N("wrap")) @@ LayoutBare';

const getShown = (field: Field) =>
  `LET state == ${getState(field)}
       cx == [known |-> [node |-> ${FIELD}, pseudo |-> N("::placeholder")] :> [used |-> ${PLACEHOLDER_STYLE}]]
       box == FieldLine([s |-> state, cx |-> cx], [node |-> ${FIELD}, v |-> ${FIELD_STYLE}])
       text == box.kids[1]
   IN IF box.kids = <<>> THEN N("no text") ELSE CodePointsToUnits(text.node.name \\o N(" ") \\o text.v[N("color")] \\o N(" ") \\o text.v[N("text-wrap-mode")] \\o N(" ") \\o text.units)`;

const ROWS: readonly (readonly [Field, string])[] = [
  [{ local: "textarea", value: "" }, "no text"],
  [{ local: "textarea", value: "one" }, "::marker black wrap one"],
  [{ local: "textarea", value: "one\n" }, "::marker black wrap one\n\n"],
  [
    { local: "textarea", value: "", attributes: { placeholder: "hint" } },
    "::placeholder gray wrap hint",
  ],
  [
    { local: "textarea", value: "one", attributes: { placeholder: "hint" } },
    "::marker black wrap one",
  ],
  [
    { local: "textarea", value: "", attributes: { placeholder: "a\\rb\\r\\nc" } },
    "::placeholder gray wrap a\nb\nc",
  ],
  [
    { local: "input", value: "", attributes: { placeholder: "a\\rb\\nc" } },
    "::placeholder gray nowrap abc",
  ],
  [{ local: "input", value: "one" }, "::marker black nowrap one"],
  [
    { local: "input", value: "", attributes: { type: "number", placeholder: "hint" } },
    "::placeholder gray nowrap hint",
  ],
  [
    { local: "input", value: "abc", attributes: { type: "password" } },
    "::marker black nowrap \u2022\u2022\u2022",
  ],
  [{ local: "input", value: "abc", attributes: { type: "checkbox" } }, "no text"],
  [
    { local: "input", value: "", attributes: { type: "file" } },
    "::marker black nowrap No file chosen",
  ],
  [{ local: "input", value: "", attributes: { type: "date" } }, "::marker black nowrap yyyy-mm-dd"],
  [
    { local: "input", value: "2026-01-02", attributes: { type: "date" } },
    "::marker black nowrap 2026-01-02",
  ],
  [
    { local: "input", value: "", attributes: { type: "button", value: "Go" } },
    "::marker black nowrap Go",
  ],
  [{ local: "input", value: "", attributes: { type: "button" } }, "no text"],
  [{ local: "input", value: "", attributes: { type: "submit" } }, "::marker black nowrap Submit"],
  [{ local: "input", value: "", attributes: { type: "submit", value: "" } }, "no text"],
];

const getOption = (id: number, text: string, options: { isSelected: boolean }) =>
  `[slots |-> [iface |-> "HTMLOptionElement", ns |-> WebHtmlNamespace, local |-> N("option"), parent |-> [type |-> "object", id |-> 1], next |-> ${id === 3 ? "Null" : `[type |-> "object", id |-> ${id + 1}]`}, first |-> Null, isSelected |-> ${options.isSelected ? "TRUE" : "FALSE"}, attrs |-> <<[ns |-> Null, local |-> N("label"), value |-> N("${text}")]>>]]`;

const getSelect = (attributes: string) =>
  `[slots |-> [iface |-> "HTMLSelectElement", ns |-> WebHtmlNamespace, local |-> N("select"), parent |-> Null, next |-> Null, first |-> [type |-> "object", id |-> 2], attrs |-> <<${attributes}>>]]`;

it("shows the label of a drop-down box's chosen option, and no text of its own in a list box", async () => {
  const getPicked = (attributes: string) =>
    `LET state == [objs |-> PackHeap(<<${getSelect(attributes)}, ${getOption(2, "One", { isSelected: false })}, ${getOption(3, "Two", { isSelected: true })}>>)]
         box == FieldLine([s |-> state, cx |-> [known |-> <<>>]], [node |-> ${FIELD}, v |-> ${FIELD_STYLE}])
     IN IF FieldName(state, ${FIELD}) = Absent THEN "a list" ELSE box.kids[1].units = N("Two")`;
  expect(
    await print(
      [getPicked(""), getPicked('[ns |-> Null, local |-> N("size"), value |-> N("2")]')],
      { isNative: false },
    ),
  ).toEqual(["TRUE", '"a list"']);
});

it("shows a field's value, or its placeholder in the placeholder's style", async () => {
  const shown = await print(
    ROWS.map((row) => getShown(row[0])),
    { isNative: false },
  );
  expect(
    shown.map((units) =>
      String.fromCharCode(...(units.match(/\d+/g) ?? []).map((unit) => Number(unit))),
    ),
  ).toEqual(ROWS.map((row) => row[1]));
});

const getControl = (local: "input" | "select", attributes: Readonly<Record<string, string>>) => {
  const list = Object.entries(attributes).map(
    (entry) => `[ns |-> Null, local |-> N("${entry[0]}"), value |-> N("${entry[1]}")]`,
  );
  const iface = local === "input" ? "HTMLInputElement" : "HTMLSelectElement";
  return `[objs |-> PackHeap(<<[slots |-> [iface |-> "${iface}", ns |-> WebHtmlNamespace, local |-> N("${local}"), parent |-> Null, first |-> Null, attrs |-> <<${list.join(", ")}>>]]>>)]`;
};

const getClipped = (
  local: "input" | "select",
  attributes: Readonly<Record<string, string>>,
  mode = "horizontal-tb",
) =>
  `LET used == FieldUsed(${getControl(local, attributes)}, [node |-> ${FIELD}, pseudo |-> <<>>], N("writing-mode") :> N("${mode}"))
   IN [name \\in {N("overflow-x"), N("overflow-y")} |-> IF name \\in DOMAIN used THEN used[name] ELSE <<>>]
      = (N("overflow-x") :> N("__X__")) @@ (N("overflow-y") :> N("__Y__"))`;

const OVERFLOWS: readonly (readonly [string, string, string])[] = [
  [getClipped("input", {}), "hidden", ""],
  [getClipped("input", {}, "vertical-rl"), "", "hidden"],
  [getClipped("input", { type: "range" }), "", ""],
  [getClipped("select", { size: "0" }), "clip", "clip"],
  [getClipped("select", { size: "2" }), "", ""],
];

it("scrolls a text field along its line, and clips a drop-down box", async () => {
  const printed = await print(
    OVERFLOWS.map((row) => row[0].replace("__X__", row[1]).replace("__Y__", row[2])),
    { isNative: false },
  );
  expect(printed).toEqual(OVERFLOWS.map(() => "TRUE"));
});

// https://drafts.csswg.org/css-sizing-3/#min-content-zero
it("shrinks fields with a percentage for their width, but not buttons", async () => {
  const getShrinking = (type: string) => `FieldShrinks(${getControl("input", { type })}, ${FIELD})`;
  expect(
    await print(
      [
        getShrinking("text"),
        getShrinking("range"),
        getShrinking("submit"),
        getShrinking("color"),
        `FieldShrinks(${getControl("select", {})}, ${FIELD})`,
      ],
      { isNative: false },
    ),
  ).toEqual(["TRUE", "TRUE", "FALSE", "FALSE", "TRUE"]);
});

// https://drafts.csswg.org/css-position-3/#abspos-auto-size
it("stretches a positioned form control, but not an image button", async () => {
  const getStretched = (type: string, node: string) =>
    `FieldIsBox(${getControl("input", { type })}, [node |-> ${node}])`;
  expect(
    await print(
      [
        getStretched("text", FIELD),
        getStretched("image", FIELD),
        getStretched("text", "Null"),
        getStretched("text", `LayoutPseudo(${FIELD}, N("::marker"))`),
      ],
      { isNative: false },
    ),
  ).toEqual(["TRUE", "FALSE", "FALSE", "FALSE"]);
});

it("keeps an ellipsis and plain text in the anonymous block of a field", async () => {
  const getLent = (name: string, value: string) =>
    `LayoutLent((N("${name}") :> N("${value}")) @@ LayoutBare)[N("${name}")] = N("${value}")`;
  expect(
    await print(
      [
        getLent("text-overflow", "ellipsis"),
        getLent("unicode-bidi", "plaintext"),
        getLent("float", "left"),
      ],
      { isNative: false },
    ),
  ).toEqual(["TRUE", "TRUE", "FALSE"]);
});

// https://html.spec.whatwg.org/multipage/form-elements.html#textarea-wrapping-transformation
it("wraps the submitted lines of a hard text area after spaces where it can", async () => {
  expect(
    await print(
      ["one two three", "abcdefgh", "one"].map((line) => `FormLine(N("${line}"), 5)`),
      { isNative: false },
    ),
  ).toEqual(["one \ntwo \nthree", "abcde\nfgh", "one"].map((line) => getUnits(line)));
});

it("finds the place in wrapped lines that is nearest to a point", async () => {
  const style =
    '(N("font-size") :> N("20px")) @@ (N("font-family") :> N("Ahem")) @@ (N("line-height") :> N("1")) @@ (N("writing-mode") :> N("horizontal-tb"))';
  const getNearest = (across: number, down: number) =>
    `LET font == LayoutFont(${style})
         Line(i) == [k |-> "text", node |-> 1, x |-> 0, y |-> (i - 1) * 1280, w |-> 4 * font.advance, h |-> 1280, from |-> 4 * i - 3, to |-> 4 * i + 1, isBack |-> FALSE, isShut |-> FALSE, hyphen |-> 0, case |-> N("none"), mode |-> N("horizontal-tb"), font |-> font]
     IN ViewNearest([objs |-> <<>>], N("abcdefgh"), <<Line(1), Line(2)>>, LayoutNum(${across} * font.advance), NumFromInt(${down}))[2]`;
  expect(
    await print([getNearest(1, 5), getNearest(3, 25), getNearest(9, 25), getNearest(2, 90)], {
      isNative: false,
    }),
  ).toEqual(["1", "7", "8", "6"]);
});

// https://drafts.csswg.org/css-writing-modes-4/#inline-axis
it("puts a caret at the end of a field's text where the field's lines end", async () => {
  const getPlace = (mode: string, isRtl: string, isEnd = "TRUE") =>
    `LET caret == FieldCaret([mode |-> N("${mode}"), x |-> 10, y |-> 20, w |-> 30, h |-> 40], ${isEnd}, ${isRtl}) IN <<caret.x, caret.y, caret.w, caret.h>>`;
  expect(
    await print(
      [
        getPlace("horizontal-tb", "FALSE"),
        getPlace("horizontal-tb", "TRUE"),
        getPlace("vertical-rl", "FALSE"),
        getPlace("sideways-lr", "FALSE"),
        getPlace("sideways-lr", "TRUE"),
        getPlace("horizontal-tb", "TRUE", "FALSE"),
      ],
      { isNative: false },
    ),
  ).toEqual([
    "<<40, 20, 0, 40>>",
    "<<10, 20, 0, 40>>",
    "<<10, 60, 30, 0>>",
    "<<10, 20, 30, 0>>",
    "<<10, 60, 30, 0>>",
    "<<10, 20, 30, 40>>",
  ]);
});
