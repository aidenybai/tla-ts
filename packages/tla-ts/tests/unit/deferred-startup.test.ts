import { describe, expect, it } from "vite-plus/test";
import { check, parseModule } from "../../src";

const RUNTIME = `---- MODULE Runtime ----
EXTENDS Naturals, TLC
Shown == PrintT("shown")
Unread == Assert(FALSE, "unread")
Pair == <<1, 2>>
Failing == 1 \\div 0
Endless == CHOOSE n \\in 1..2000000000 : n + 1 = 0
====`;

const checkRuntime = async (init: string) => {
  const prints: string[] = [];
  const result = await check({
    source: `---- MODULE Spec ----
EXTENDS Runtime
VARIABLE v
ASSUME PrintT("assumed")
Init == ${init}
Next == UNCHANGED v
====`,
    config: "INIT Init\nNEXT Next",
    preparedModules: [
      {
        name: "Runtime",
        text: RUNTIME,
        tokens: [],
        module: parseModule(RUNTIME),
        levels: undefined,
      },
    ],
    onPrint: (text) => prints.push(text),
  });
  return { status: result.status, message: result.failure?.message, prints };
};

describe("constant definitions of a JS.tla spec", () => {
  it("evaluates one that prints as the check starts, before its assumptions", async () => {
    expect(await checkRuntime("v = 0")).toEqual({
      status: "success",
      message: undefined,
      prints: ['"shown"', '"assumed"'],
    });
  });

  it("gives the value of one whose evaluation it deferred to its read", async () => {
    expect((await checkRuntime("v = Pair /\\ Pair = <<1, 2>>")).status).toBe("success");
  });

  it("never evaluates one that it never reads, whose evaluation takes two billion steps", async () => {
    expect((await checkRuntime("v = Pair")).status).toBe("success");
  });

  it("fails at the read of one whose evaluation fails", async () => {
    const outcome = await checkRuntime("v = Failing");
    expect(outcome.status).toBe("error");
    expect(outcome.message).toContain("0");
    expect(outcome.prints).toEqual(['"shown"', '"assumed"']);
  });
});
