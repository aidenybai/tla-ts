import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { expect, it } from "vite-plus/test";
import { compile } from "../../src/compile";
import { tokenize } from "../../src/lexer";
import { check } from "../../src/parallel";
import { parse } from "../../src/parser";

const isKept = async (reference: WeakRef<() => void>) => {
  // HACK: Node exposes gc only to a context made after --expose-gc is set.
  setFlagsFromString("--expose-gc");
  const collectGarbage: unknown = runInNewContext("gc");
  for (let pass = 0; pass < 10; pass++) {
    // HACK: V8 keeps a WeakRef's target until the task that made the WeakRef ends, and longer when it was already marking.
    await new Promise((resolve) => setTimeout(resolve));
    if (typeof collectGarbage === "function") collectGarbage();
  }
  return reference.deref() !== undefined;
};

const checkProgram = async (source: string) => {
  const onPrint = () => {};
  const compiled = await compile({ source, fileName: "/tla-ts/entry.ts" });
  const result = await check({ ...compiled, workers: 1, onPrint });
  return { status: result.status, printer: new WeakRef(onPrint) };
};

const COUNTER = "let count = 0;\nexport const tick = () => {\n  count = 1 - count;\n};";

it("frees a program whose compiled code holds a regular expression once the next check starts", async () => {
  const finished = await checkProgram(
    'let count = 0;\nconst strip = (text: string) => text.replace(/\\((.*)\\)/g, "").length;\nexport const tick = () => {\n  count = strip("a(b)");\n};',
  );
  const next = await checkProgram(COUNTER);
  expect([finished.status, next.status, await isKept(finished.printer)]).toEqual([
    "success",
    "success",
    false,
  ]);
});

it("frees a spec that extends a prepared module once the next check starts", async () => {
  const text = "---- MODULE Shared ----\nVARIABLE x\nCopy == x\nTHEOREM Named == TRUE\n====";
  const tokens = tokenize(text);
  const shared = {
    name: "Shared",
    text,
    tokens,
    module: parse(text, "tlc", tokens),
    levels: undefined,
  };
  const checkShared = async () => {
    const loadModule = () => undefined;
    const result = await check({
      source:
        "---- MODULE Main ----\nEXTENDS Integers, Shared\nVARIABLE y\nInit == x = 0 /\\ y = 0\nNext == x' = 1 - x /\\ y' = Copy\n====",
      config: "INIT Init\nNEXT Next",
      preparedModules: [shared],
      loadModule,
      workers: 1,
    });
    return { states: result.distinctStates, loader: new WeakRef(loadModule) };
  };
  const finished = await checkShared();
  const next = await checkShared();
  expect([finished.states, next.states, await isKept(finished.loader)]).toEqual([3, 3, false]);
});
