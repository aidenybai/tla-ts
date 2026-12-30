import { expect, it } from "vite-plus/test";
import { getSequence, print } from "./web-harness";

interface Field {
  local: "input" | "textarea";
  value: string;
  attributes?: Readonly<Record<string, string>>;
}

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
  '(N("color") :> N("black")) @@ (N("white-space-collapse") :> N("preserve-spaces")) @@ (N("text-wrap-mode") :> N("wrap"))';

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

const getOption = (id: number, text: string, isSelected: boolean) =>
  `[slots |-> [iface |-> "HTMLOptionElement", ns |-> WebHtmlNamespace, local |-> N("option"), parent |-> [type |-> "object", id |-> 1], next |-> ${id === 3 ? "Null" : `[type |-> "object", id |-> ${id + 1}]`}, first |-> Null, isSelected |-> ${isSelected ? "TRUE" : "FALSE"}, attrs |-> <<[ns |-> Null, local |-> N("label"), value |-> N("${text}")]>>]]`;

const getSelect = (attributes: string) =>
  `[slots |-> [iface |-> "HTMLSelectElement", ns |-> WebHtmlNamespace, local |-> N("select"), parent |-> Null, next |-> Null, first |-> [type |-> "object", id |-> 2], attrs |-> <<${attributes}>>]]`;

it("shows the label of a drop-down box's chosen option, and no text of its own in a list box", async () => {
  const getPicked = (attributes: string) =>
    `LET state == [objs |-> PackHeap(<<${getSelect(attributes)}, ${getOption(2, "One", false)}, ${getOption(3, "Two", true)}>>)]
         box == FieldLine([s |-> state, cx |-> [known |-> <<>>]], [node |-> ${FIELD}, v |-> ${FIELD_STYLE}])
     IN IF FieldName(state, ${FIELD}) = Absent THEN "a list" ELSE box.kids[1].units = N("Two")`;
  expect(
    await print(
      [getPicked(""), getPicked('[ns |-> Null, local |-> N("size"), value |-> N("2")]')],
      false,
    ),
  ).toEqual(["TRUE", '"a list"']);
});

it("shows a field's value, or its placeholder in the placeholder's style", async () => {
  const shown = await print(
    ROWS.map((row) => getShown(row[0])),
    false,
  );
  expect(
    shown.map((units) =>
      String.fromCharCode(...(units.match(/\d+/g) ?? []).map((unit) => Number(unit))),
    ),
  ).toEqual(ROWS.map((row) => row[1]));
});
