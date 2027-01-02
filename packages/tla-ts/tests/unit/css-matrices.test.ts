import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

// https://drafts.csswg.org/geometry-1/#parse-a-string-into-an-abstract-matrix
it("works out math functions in the text of a matrix", async () => {
  const same: readonly (readonly [string, string])[] = [
    ["translateX(calc(2 * 2.5px))", "translateX(5px)"],
    ["translate(calc(1in + 4px), max(1px, 3px))", "translate(100px, 3px)"],
    ["rotate(calc(0.25turn))", "rotate(90deg)"],
    ["scale(calc(1 + 1))", "scale(2)"],
  ];
  const invalid = [
    "translateX(calc(1em))",
    "translateX(calc(50%))",
    "scale(calc(1px))",
    "scale(foo(1))",
  ];
  expect(
    await print(
      [
        ...same.map((pair) => `MatrixParse(N("${pair[0]}")) = MatrixParse(N("${pair[1]}"))`),
        ...invalid.map((text) => `MatrixParse(N("${text}")) = Absent`),
      ],
      { isNative: true },
    ),
  ).toEqual([...same, ...invalid].map(() => "TRUE"));
});
