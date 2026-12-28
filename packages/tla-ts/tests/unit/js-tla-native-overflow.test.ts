import { expect, it } from "vite-plus/test";
import { check, parseModule } from "../../src";

const PROGRAM = `---- MODULE ProgramCode ----
EXTENDS Naturals
NativeFirst(first, second) ==
  LET name0 == first
${Array.from({ length: 1500 }, (_value, index) => `      name${index + 1} == name${index}`).join("\n")}
  IN name1500
====`;

const STARTS = Array.from(
  { length: 50 },
  (_value, index) => `Start${index} == Deep(${10_000 - index * 200})`,
);

it("leaves an argument unread that an operator never reads, after a stack overflow in its analysis", async () => {
  const result = await check({
    source: `---- MODULE Spec ----
EXTENDS ProgramCode, TLC
VARIABLE v
RECURSIVE Deep(_)
Deep(n) == IF n = 0 THEN NativeFirst(1, 2) ELSE 0 + Deep(n - 1)
${STARTS.join("\n")}
Init == v = NativeFirst(1, Assert(FALSE, "read"))
Next == UNCHANGED v
====`,
    config: "INIT Init\nNEXT Next",
    preparedModules: [
      {
        name: "ProgramCode",
        text: PROGRAM,
        tokens: [],
        levels: undefined,
        module: parseModule(PROGRAM),
      },
    ],
  });
  expect([result.status, result.failure?.message]).toEqual(["success", undefined]);
});
