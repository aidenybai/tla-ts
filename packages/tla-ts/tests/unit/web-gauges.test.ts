import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const FIELD = '[type |-> "object", id |-> 1]';
const HALF = 'StrToNum(N("0.5"))';

interface Bar {
  kind: string;
  share: string;
  isTall?: boolean;
  isBack?: boolean;
}

const getState = (local: string, iface: string, attributes: Readonly<Record<string, string>>) => {
  const list = Object.entries(attributes).map(
    (entry) => `[ns |-> Null, local |-> N("${entry[0]}"), value |-> N("${entry[1]}")]`,
  );
  return `[objs |-> PackHeap(<<[slots |-> [iface |-> "${iface}", ns |-> WebHtmlNamespace, parent |-> Null, local |-> N("${local}"), value |-> N("${attributes.value ?? ""}"), isChecked |-> ${"checked" in attributes ? "TRUE" : "FALSE"}, isIndeterminate |-> FALSE, attrs |-> <<${list.join(", ")}>>]]>>)]`;
};

const getParts = (bar: Bar) => {
  const size = bar.isTall === true ? "<<16, 100>>" : "<<100, 16>>";
  const isTall = bar.isTall === true ? "TRUE" : "FALSE";
  const isBack = bar.isBack === true ? "TRUE" : "FALSE";
  return `LET parts == GaugeParts("${bar.kind}", ${bar.share}, ${size}, 20, ${isTall}, ${isBack})
    IN [i \\in DOMAIN parts |-> <<parts[i].part, parts[i].x, parts[i].y, parts[i].w, parts[i].h>>] \\o <<>>`;
};

it("fills a gauge from the start of its line", async () => {
  const bars = [
    { kind: "meter", share: HALF },
    { kind: "meter", share: HALF, isBack: true },
    { kind: "progress", share: HALF, isTall: true },
    { kind: "meter", share: "PosZero" },
    { kind: "progress", share: "Absent" },
    { kind: "range", share: HALF },
    { kind: "range", share: "OneNum", isBack: true },
  ];
  const printed = await print(bars.map(getParts), { isNative: false });
  expect(printed.map((text) => text.replaceAll(/\s/g, ""))).toEqual([
    '<<<<"track",0,0,100,16>>,<<"fill",0,0,50,16>>>>',
    '<<<<"track",0,0,100,16>>,<<"fill",50,0,50,16>>>>',
    '<<<<"track",0,0,16,100>>,<<"fill",0,0,16,50>>>>',
    '<<<<"track",0,0,100,16>>>>',
    '<<<<"track",0,0,100,16>>,<<"fill",25,0,50,16>>>>',
    '<<<<"track",0,6,100,4>>,<<"fill",0,6,50,4>>,<<"thumb",42,0,16,16>>>>',
    '<<<<"track",0,6,100,4>>,<<"fill",8,6,92,4>>,<<"thumb",0,0,16,16>>>>',
  ]);
});

it("reads how far a gauge is filled from its attributes", async () => {
  const meter = (attributes: Readonly<Record<string, string>>) =>
    getState("meter", "HTMLMeterElement", attributes);
  const progress = (attributes: Readonly<Record<string, string>>) =>
    getState("progress", "HTMLProgressElement", attributes);
  const range = getState("input", "HTMLInputElement", {
    type: "range",
    min: "10",
    max: "30",
    value: "15",
  });
  const getShare = (state: string, share: string) =>
    `LET state == ${state} IN GaugeShare(state, ${FIELD}, GaugeKind(state, ${FIELD})) = ${share}`;
  expect(
    await print(
      [
        getShare(meter({ min: "10", max: "20", value: "15" }), HALF),
        getShare(meter({ value: "3" }), "OneNum"),
        getShare(progress({ max: "8", value: "4" }), HALF),
        getShare(progress({ max: "8" }), "Absent"),
        getShare(range, 'StrToNum(N("0.25"))'),
      ],
      { isNative: false },
    ),
  ).toEqual(["TRUE", "TRUE", "TRUE", "TRUE", "TRUE"]);
});

// https://html.spec.whatwg.org/multipage/form-elements.html#the-meter-element
it("tells a meter's best region from the ones past it", async () => {
  const getMerit = (value: string, optimum: string) =>
    `GaugeMerit(WebMeter(${getState("meter", "HTMLMeterElement", { max: "100", low: "30", high: "60", value, optimum })}, ${FIELD}))`;
  expect(
    await print(
      [getMerit("50", "50"), getMerit("90", "50"), getMerit("10", "90"), getMerit("95", "90")],
      { isNative: false },
    ),
  ).toEqual(['"best"', '"fair"', '"poor"', '"best"']);
});

it("names the state of a control that it can't paint", async () => {
  const getName = (
    attributes: Readonly<Record<string, string>>,
    mode: string,
    name: string,
    accent = "auto",
  ) =>
    `GaugeUnpainted(${getState("input", "HTMLInputElement", attributes)}, ${FIELD}, N("${mode}"), N("${accent}")) = N("${name}")`;
  expect(
    await print(
      [
        getName({ type: "checkbox" }, "horizontal-tb", " checkbox "),
        getName({ type: "checkbox", checked: "" }, "horizontal-tb", " checkbox  checked"),
        getName({ type: "radio", checked: "" }, "vertical-rl", " radio  checked vertical-rl"),
        getName({ type: "checkbox" }, "horizontal-tb", " checkbox ", "red"),
        getName(
          { type: "checkbox", checked: "" },
          "horizontal-tb",
          " checkbox  checked in red",
          "red",
        ),
        getName({ type: "date", value: "2026-01-02" }, "horizontal-tb", " date 2026-01-02"),
      ],
      { isNative: false },
    ),
  ).toEqual(["TRUE", "TRUE", "TRUE", "TRUE", "TRUE", "TRUE"]);
});

// https://html.spec.whatwg.org/multipage/rendering.html#the-input-element-as-a-checkbox-and-radio-button-widgets
it("draws a checkbox and a radio button as the largest square in their box", async () => {
  const getTicked = (attributes: Readonly<Record<string, string>>) =>
    `LET state == ${getState("input", "HTMLInputElement", attributes)}
         parts == GaugeTicked(state, ${FIELD}, <<20, 16>>, 1)
     IN <<GaugeKind(state, ${FIELD}), [i \\in DOMAIN parts |-> <<parts[i].part, parts[i].round, parts[i].x, parts[i].y, parts[i].w, parts[i].h>>] \\o <<>>>>`;
  const printed = await print(
    [
      getTicked({ type: "checkbox" }),
      getTicked({ type: "checkbox", checked: "" }),
      getTicked({ type: "radio", checked: "" }),
    ],
    { isNative: false },
  );
  expect(printed.map((text) => text.replaceAll(/\s/g, ""))).toEqual([
    '<<"tick",<<<<"edge",2,2,0,16,16>>,<<"canvas",1,3,1,14,14>>>>>>',
    '<<"tick",<<<<"canvas",2,2,0,16,16>>,<<"fill",2,2,0,16,16>>,<<"mark",0,6,4,8,8>>>>>>',
    '<<"tick",<<<<"canvas",8,2,0,16,16>>,<<"fill",8,2,0,16,16>>,<<"mark",4,6,4,8,8>>>>>>',
  ]);
});

// https://drafts.csswg.org/css-color-4/#css-system-colors
it("resolves the accent colors from what an element's accent color is", async () => {
  const getTint = (word: string, units: string) =>
    `CssColorText(CssTintColor([t |-> "word", v |-> N("${word}")], ${units})) = `;
  const accent = 'CssAccentKey :> CssNamedColors[N("yellow")]';
  expect(
    await print(
      [
        `${getTint("accentcolor", accent)}N("rgb(255, 255, 0)")`,
        `${getTint("accentcolortext", accent)}N("rgb(0, 0, 0)")`,
        `${getTint("accentcolor", "CssAbsolute")}CssColorText(CssNamedColors[N("accentcolor")])`,
      ],
      { isNative: true },
    ),
  ).toEqual(["TRUE", "TRUE", "TRUE"]);
});

// https://drafts.csswg.org/css-ui-4/#appearance-switching
it("frames a native button or field, but not a select that keeps its border", async () => {
  const getFramed = (kind: string, look: string) =>
    `GaugeFramed("${kind}", N("${look}"), FALSE) = Absent`;
  expect(
    await print(
      [
        getFramed("button", "auto"),
        getFramed("button", "none"),
        getFramed("menu", "auto"),
        getFramed("menu", "menulist-button"),
        getFramed("field", "menulist-button"),
        getFramed("none", "auto"),
      ],
      { isNative: false },
    ),
  ).toEqual(["FALSE", "TRUE", "FALSE", "TRUE", "FALSE", "TRUE"]);
});
