import { describe, expect, it } from "vite-plus/test";
import { checkComponents, PASSING, runComponents, type ComponentStep } from "./react-components";

const NAMES = ["Size", "Fixed", "Free", "Chooser", "Stock", "Off", "Shrinking", "Heard", "Members"];

const exportOnly = (...names: string[]) =>
  NAMES.filter((name) => !names.includes(name)).map((name): [string, string] => [
    `export function ${name}(`,
    `function ${name}(`,
  ]);

const pick = (name: string, ...values: string[]): ComponentStep[] => [
  { kind: "mount", name },
  { kind: "view" },
  ...values.flatMap((value): ComponentStep[] => [
    { kind: "fire", event: `change select 2 "${value}"`, holds: "showsValue" },
    { kind: "view" },
  ]),
];

const getTexts = (lines: string[]) =>
  lines.map((line) => /<\/select>(.*)<\/p>$/.exec(line)?.[1] ?? line);

const PICKED = (value: string) => `change select 2 "${value}": showsValue is true`;

describe("changes a mounted React component's select as Chrome 159 does", () => {
  it.each([
    {
      title: "a controlled select",
      name: "Size",
      values: ["large", "small"],
      shown: ["<i>small</i>", PICKED("large"), "<i>large</i>", PICKED("small"), "<i>small</i>"],
    },
    {
      title: "a controlled select that ignores the change",
      name: "Fixed",
      values: ["large", "small"],
      shown: [
        "<i>medium</i> after 0",
        PICKED("large"),
        "<i>medium</i> after 1",
        PICKED("small"),
        "<i>medium</i> after 2",
      ],
    },
    {
      title: "a select without a value",
      name: "Free",
      values: ["large"],
      shown: ["<i>small</i>", PICKED("large"), "<i>large</i>"],
    },
    {
      title: "a select with a placeholder that a user can't pick",
      name: "Chooser",
      values: ["small"],
      shown: ["<i></i>", PICKED("small"), "<i>small</i>"],
    },
    {
      title: "a select that loses the picked option",
      name: "Shrinking",
      values: ["large"],
      shown: ["<i>small</i>", PICKED("large"), "<i>medium</i>"],
    },
    {
      title: "a select that React sets back between input and change",
      name: "Heard",
      values: ["large"],
      shown: [
        "<i>small</i><b>nothing</b>",
        PICKED("large"),
        "<i>small</i><b>input large, change small</b>",
      ],
    },
  ])("picks an option of $title", (select) => {
    expect(getTexts(runComponents("select.tsx", pick(select.name, ...select.values)))).toEqual(
      select.shown,
    );
  });

  it("picks an option that is no longer disabled", () => {
    const lines = runComponents("select.tsx", [
      { kind: "mount", name: "Stock" },
      { kind: "fire", event: "click button 5", holds: "showsValue" },
    ]);
    expect(lines).toEqual(["click button 5: showsValue is true"]);
  });

  it("reads each member of a select and its options as Chrome does", () => {
    expect(
      runComponents("select.tsx", [
        { kind: "mount", name: "Members" },
        { kind: "fire", event: "click p 1" },
        { kind: "view" },
      ]),
    ).toEqual(["<p>as in Chrome</p>"]);
  });

  it("finds no wrong value in six components", () => {
    const names = ["Size", "Fixed", "Free", "Chooser", "Stock", "Off"];
    const outcome = checkComponents("select.tsx", [], exportOnly(...names));
    expect(outcome.stop).toBeUndefined();
    expect(outcome.verdict).toBe(PASSING);
    expect(outcome.notes.map((note) => /^tla-ts renders (\w+)/.exec(note)?.[1])).toEqual(
      expect.arrayContaining(names),
    );
  });

  it("finds a component that shows an ignored choice", () => {
    const outcome = checkComponents(
      "select.tsx",
      [],
      [
        ...exportOnly("Fixed"),
        ["<i>medium</i> after {tries}", '<i>{tries === 0 ? "medium" : "large"}</i>'],
      ],
    );
    expect(outcome.events).toEqual(["mount Fixed", expect.stringMatching(/^change select 2 /)]);
    expect(outcome.verdict).toBe("Error: Invariant showsValue is violated.");
  });

  it.each([
    { name: "multiple", attribute: "multiple" },
    { name: "size", attribute: 'size={size === "small" ? undefined : 2}' },
  ])("stops at a select with $name, which picks options in another way", (select) => {
    const outcome = checkComponents(
      "select.tsx",
      [],
      [
        ...exportOnly("Free"),
        [
          "<select onChange={(event) => setSize(event.target.value)}>{SIZES}",
          `<select ${select.attribute} onChange={(event) => setSize(event.target.value)}>{SIZES}`,
        ],
      ],
    );
    expect(outcome.stop).toBe(
      `tla-ts can't run the browser's HTMLSelectElement.${select.name}, which its DOM model leaves out`,
    );
  });
});
