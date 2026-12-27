import { expect, it } from "vite-plus/test";
import { getJsTlaRuntime } from "../../src/compile";
import { check } from "../../src/parallel";

const checkView = async (names: string[], expression: string) => {
  const runtime = await getJsTlaRuntime();
  const view = runtime.getView(names, []);
  const result = await check({
    source: `---- MODULE ProgramCode ----
EXTENDS ${view.name}
VARIABLE v
Start == [a |-> 0]
Init == v = Start
Next == v.a = 0 /\\ v' = [v EXCEPT !.a = IF ${expression} THEN 1 ELSE 2]
IsTrue == v.a # 2
====`,
    config: [
      "INIT Init",
      "NEXT Next",
      "INVARIANT IsTrue",
      "CHECK_DEADLOCK FALSE",
      ...view.module.constants.map((constant) => `CONSTANT ${constant.name} = ${constant.name}`),
    ].join("\n"),
    preparedModules: [...runtime.modules, view],
  });
  return [result.status, result.distinctStates];
};

const ONE = '[type |-> "number", value |-> [k |-> "fin", s |-> 0, m |-> <<1>>, e |-> 0]]';

it("checks a program whose view adds a definition after the ones an earlier program used", async () => {
  expect(await checkView(["IsNumber"], `IsNumber(${ONE})`)).toEqual(["success", 2]);
  expect(await checkView(["IsNumber", "CountStep"], `CountStep(${ONE})`)).toEqual(["success", 2]);
});
