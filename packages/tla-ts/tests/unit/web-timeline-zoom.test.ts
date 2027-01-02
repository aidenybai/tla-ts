import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const TARGET = `[node |-> [type |-> "object", id |-> 7], pseudo |-> <<>>]`;

const getValue = (text: string, zoom: string, options: { isKnown: boolean }) =>
  `LET known == ${options.isKnown ? `${TARGET} :> [used |-> N("-zoom") :> ${zoom}]` : "<<>>"}
  IN TimelineZoomed([s |-> [objs |-> <<>>], cx |-> [known |-> known]], ${TARGET}, N("${text}"))`;

// https://drafts.csswg.org/css-viewport/#zoom-property
it("scales the lengths of a timeline's range by the zoom of its target", async () => {
  const two = "NumFromInt(2)";
  expect(
    await print(
      [
        `(${getValue("entry 100px", two, { isKnown: true })}) = N("entry 200px")`,
        `(${getValue("50%", two, { isKnown: true })}) = N("50%")`,
        `(${getValue("25px", two, { isKnown: true })}) = N("50px")`,
        `(${getValue("25px", two, { isKnown: false })}) = N("25px")`,
      ],
      { isNative: true },
    ),
  ).toEqual(Array(4).fill("TRUE"));
});
