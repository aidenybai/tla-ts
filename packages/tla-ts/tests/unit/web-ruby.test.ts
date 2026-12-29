import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getEntry = (type: string) =>
  `[t |-> "${type}", isBare |-> FALSE, box |-> [k |-> "ruby", node |-> 1, v |-> Empty, kids |-> <<>>, flow |-> "flow", display |-> N("ruby-${type}")]]`;

const getCounts = (types: readonly string[]) =>
  `LET segments == RubySegments(<<${types.map(getEntry).join(", ")}>>, Empty)
IN [i \\in DOMAIN segments |-> <<Len(segments[i].bases), Len(segments[i].levels)>>] \\o <<>>`;

const HOST_FONT =
  '[faces |-> <<>>, size |-> 1024, advance |-> 512, exact |-> Absent, up |-> "none"]';

it("groups bases with the annotations after them, also where there is no base", async () => {
  expect(await print([getCounts(["text"]), getCounts(["base", "text", "base"])], false)).toEqual([
    "<<<<0, 1>>>>",
    "<<<<1, 1>>, <<1, 0>>>>",
  ]);
});

it("turns a block ruby in a line into a ruby", async () => {
  expect(await print(['CssLineOf(N("block ruby")) = N("ruby")'], false)).toEqual(["TRUE"]);
});

it("measures ideographs as one em and other letters as half of one", async () => {
  const printed = await print(
    ["<<97, 22269, 12354, 65393>>, 1, 5", "<<55360, 56320>>, 1, 3"].map(
      (run) => `FontRunWidth(${HOST_FONT}, ${run})`,
    ),
    false,
  );
  expect(printed).toEqual(["3072", "1024"]);
});
