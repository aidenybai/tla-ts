import { describe, expect, it } from "vite-plus/test";
import { check, parseModule } from "../../src";

const RUNTIME = `---- MODULE Runtime ----
EXTENDS Naturals, FiniteSets, TLC
Id(n) == n
Stopped(n) == IF PrintT(n) THEN Assert(n > 1, "stopped") ELSE FALSE
====`;

const checkStopped = async (calls: number, value: number) => {
  const prints: string[] = [];
  const result = await check({
    source: `---- MODULE Spec ----
EXTENDS Runtime
VARIABLE v
Init == v = 0 /\\ Cardinality({Id(i) : i \\in 1..${calls}}) = ${calls} /\\ Stopped(${value})
Next == UNCHANGED v
====`,
    config: "INIT Init\nNEXT Next",
    preparedModules: [
      {
        name: "Runtime",
        text: RUNTIME,
        tokens: [],
        levels: undefined,
        module: parseModule(RUNTIME),
      },
    ],
    onPrint: (text) => prints.push(text),
  });
  return [result.status, result.failure?.message, ...prints];
};

describe("a runtime operator's Assert, once the operators run natively", () => {
  it("stops the check as the interpreter does", async () => {
    const interpreted = await checkStopped(10, 1);
    expect(interpreted.slice(0, 1)).toEqual(["error"]);
    expect(await checkStopped(200_001, 1)).toEqual(interpreted);
  });

  it("lets the check go on where it holds, as the interpreter does", async () => {
    const interpreted = await checkStopped(10, 2);
    expect(interpreted).toEqual(["success", undefined, "2"]);
    expect(await checkStopped(200_001, 2)).toEqual(interpreted);
  });
});
