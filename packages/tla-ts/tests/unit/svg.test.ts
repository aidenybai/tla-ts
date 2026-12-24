import { describe, expect, it } from "vite-plus/test";
import { check } from "../../src/parallel";

const SVG = `---- MODULE SVG ----
LOCAL INSTANCE Integers
SVGElemToString(elem) == TRUE
NodeOfRingNetwork(cx, cy, r, n, m) == [x |-> 0, y |-> 0]
PointOnLine(from, to, segment) ==
    [x |-> from.x + ((to.x - from.x) \\div segment),
     y |-> from.y + ((to.y - from.y) \\div segment)]
====`;

const evaluateSvg = async (expression: string) => {
  const prints: string[] = [];
  const result = await check({
    source: `---- MODULE M ----
EXTENDS Integers, Sequences, TLC, SVG
Element(name, attrs, children, innerText) ==
  [name |-> name, attrs |-> attrs, children |-> children, innerText |-> innerText]
ASSUME PrintT(${expression})
====`,
    config: "",
    loadModule: (name) => (name === "SVG" ? SVG : undefined),
    overriddenModules: new Set(["SVG"]),
    onPrint: (text) => prints.push(text),
  });
  return [...prints, ...(result.violation ? [result.violation.message] : [])].join("\n");
};

describe("check runs CommunityModules' SVG operators in Java when its jar is on the class path, as TLC does", () => {
  it.each([
    [`Element("g", [z_y |-> "1", b |-> "2"], <<>>, "")`, `"<g z-y='1' b='2'></g>"`],
    [
      `Element("g", <<>>, <<>>, "<<1, <<2>>>> < >")`,
      `"<g>&lt;&lt;1, &lt;&lt;2&gt;&gt;&gt;&gt; < ></g>"`,
    ],
    [
      `Element("g", <<>>, <<Element("a", <<>>, <<>>, "x"), Element("b", <<>>, <<>>, "")>>, "t")`,
      `"<g>t<a>x</a><b></b></g>"`,
    ],
    [
      `Element("g", <<>>, 3 :> Element("a", <<>>, <<>>, "") @@ 1 :> Element("b", <<>>, <<>>, ""), "")`,
      `"<g><a></a><b></b></g>"`,
    ],
  ])("formats %s", async (element, expected) => {
    expect(await evaluateSvg(`SVGElemToString(${element})`)).toBe(expected);
  });

  it.each([
    ["<<>>", "An SVG element must be a record. Value given is of type: tlc2.value.impl.TupleValue"],
    ['[name |-> "g"]', `Attempted to access nonexistent field 'attrs' of record\n[name |-> "g"]`],
    ['Element("g", <<1>>, <<>>, "")', "Was unable to convert element to a record: <<1>>"],
    [
      'Element("g", <<>>, {}, "")',
      "Was unable to convert element to a tuple or (function) record: {}",
    ],
  ])("reports the invalid element %s", async (element, expected) => {
    expect((await evaluateSvg(`SVGElemToString(${element})`)).endsWith(`\n${expected}`)).toBe(true);
  });

  it.each([
    ["10, 10, 5, 3, 4", "[x |-> 9, y |-> 5]"],
    ["-3, -7, 100, 5, 7", "[x |-> -25, y |-> -104]"],
    ["0, 0, 100, 1, 0", "[x |-> 0, y |-> 0]"],
    ["2147483647, 2, 2147483647, 0, 3", "[x |-> 2147483647, y |-> 2]"],
  ])("places the node NodeOfRingNetwork(%s)", async (args, expected) => {
    expect(await evaluateSvg(`NodeOfRingNetwork(${args})`)).toBe(expected);
  });

  it("rounds a point toward 0, where the definition rounds down", async () => {
    expect(await evaluateSvg("PointOnLine([x |-> 0, y |-> 0], [x |-> -1, y |-> -1], 2)")).toBe(
      "[x |-> 0, y |-> 0]",
    );
  });

  it("reports the segment 0, for which TLC gives the point 2147483647", async () => {
    expect(await evaluateSvg("PointOnLine([x |-> 1, y |-> 2], [x |-> 5, y |-> 0], 0)")).toContain(
      "The second argument of \\div is 0.",
    );
  });

  it("finds a point between distant points, where TLC's integers overflow", async () => {
    expect(
      await evaluateSvg(
        "PointOnLine([x |-> 2000000000, y |-> 0], [x |-> -2000000000, y |-> 0], 2)",
      ),
    ).toBe("[x |-> 0, y |-> 0]");
  });

  it("names the field a point doesn't have, where TLC throws a NullPointerException", async () => {
    expect(await evaluateSvg("PointOnLine([x |-> 1, y |-> 2], [x |-> 5], 2)")).toContain(
      "Attempted to access nonexistent field 'y' of record\n[x |-> 5]",
    );
  });
});
