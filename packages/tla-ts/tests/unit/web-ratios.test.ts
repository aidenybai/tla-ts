import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

it("limits a width that comes from a height by what the ratio makes of the height", async () => {
  const getWidth = (height: string, most: string) => {
    const values = `(N("aspect-ratio") :> N("1 / 1")) @@ (N("height") :> N("${height}")) @@ (N("min-width") :> N("0px")) @@ (N("max-width") :> N("${most}")) @@ (N("border-collapse") :> N("separate")) @@ (N("direction") :> N("ltr")) @@ LayoutBare`;
    const box = `[k |-> "block", node |-> [type |-> "object", id |-> 7], v |-> ${values}]`;
    return `AspectClamp([mode |-> N("horizontal-tb")], ${box}, 32000, 51200, 0, 0, 640)`;
  };
  expect(
    await print(
      [
        getWidth("500px", "max-content"),
        getWidth("500px", "10px"),
        getWidth("auto", "max-content"),
      ],
      false,
    ),
  ).toEqual(["32000", "640", "640"]);
});
