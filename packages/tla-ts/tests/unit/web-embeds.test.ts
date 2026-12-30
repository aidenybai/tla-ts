import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

it("reads what an SVG address says after its hash", async () => {
  const getAim = (address: string) =>
    `LET aim == VectorAim(N("${address}")) IN <<aim.view = N("a:~:b"), aim.view = <<>>, aim.rest = N("param(--x:1)")>>`;
  expect(
    await print(
      ["file.svg", "file.svg#a%3A~%3Ab", "file.svg#a%3A~%3Ab:~:param(--x:1)"].map(getAim),
      false,
    ),
  ).toEqual(["<<FALSE, TRUE, FALSE>>", "<<TRUE, FALSE, FALSE>>", "<<TRUE, FALSE, TRUE>>"]);
});

it("ignores a view specification with a space or an attribute that comes twice", async () => {
  const getBox = (inner: string) =>
    `LET spec == VectorSpec(N("svgView(${inner})")) IN IF N("viewBox") \\in DOMAIN spec THEN spec[N("viewBox")] = N("0,0,9,9") ELSE "none"`;
  expect(
    await print(
      [
        "viewBox(0,0,9,9)",
        "viewBox(0,0,9,9);preserveAspectRatio(none)",
        "transform(scale(2));viewBox(0,0,9,9)",
        " viewBox(0,0,9,9)",
        "viewBox(0,0,9,9) ;preserveAspectRatio(none)",
        "viewBox(0,0,9,9);viewBox(0,0,9,9)",
        "viewBox(0,0,9,9);",
        "",
      ].map(getBox),
      false,
    ),
  ).toEqual(["TRUE", "TRUE", "TRUE", '"none"', '"none"', '"none"', '"none"', '"none"']);
});

it("uses the dark scheme where a list has it and light isn't preferred", async () => {
  const lists = ["", 'N("light")', 'N("dark")', 'N("light"), N("dark")'];
  expect(
    await print(
      lists.map(
        (list) => `<<CssIsDarkUsed(<<${list}>>, FALSE), CssIsDarkUsed(<<${list}>>, TRUE)>>`,
      ),
      false,
    ),
  ).toEqual(["<<FALSE, FALSE>>", "<<FALSE, FALSE>>", "<<TRUE, TRUE>>", "<<FALSE, TRUE>>"]);
});

it("fits a document into the box of its element", async () => {
  const getSize = (fit: string) => {
    const data = `[width |-> StrToNum(N("16")), height |-> StrToNum(N("8")), ratio |-> StrToNum(N("2"))]`;
    const box = `<<StrToNum(N("48")), StrToNum(N("32"))>>`;
    return `LET size == SketchFitted([data |-> ${data}, density |-> OneNum], ${box}, N("${fit}")) IN <<LayoutUnits(size[1]) \\div 64, LayoutUnits(size[2]) \\div 64>>`;
  };
  expect(
    await print(["fill", "contain", "cover", "none", "scale-down"].map(getSize), false),
  ).toEqual(["<<48, 32>>", "<<48, 24>>", "<<64, 32>>", "<<16, 8>>", "<<16, 8>>"]);
});
