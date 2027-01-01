import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { compileTypeScriptFile } from "../../src/cli/typescript";
import type { CheckOptions } from "../../src/check";
import { type Natives, natives } from "../../src/js-tla-native";
import { check } from "../../src/parallel";
import { applyFunction } from "../../src/values";
import { runCli } from "./typescript-cli-harness";

const directory = mkdtempSync(join(tmpdir(), "tla-ts-learned-stops-"));

afterAll(() => rmSync(directory, { recursive: true }));

const checkModel = async (
  name: string,
  source: string,
  isLowerable = true,
  mostCalls = Number.POSITIVE_INFINITY,
) => {
  const path = join(directory, `${name}.ts`);
  writeFileSync(path, source);
  const goals: unknown[] = [];
  const prints: string[] = [];
  const calls = [0];
  const recordGoals = (learnKeys: CheckOptions["learnKeys"]): CheckOptions["learnKeys"] =>
    learnKeys &&
    (async (keys) => {
      goals.push(...keys.map((key) => key && applyFunction(key, "goal")));
      const learned = await learnKeys(keys);
      calls.push(0);
      return { ...learned, learnKeys: recordGoals(learned.learnKeys) };
    });
  const countCall = () => {
    calls[calls.length - 1]++;
    if (calls[calls.length - 1] > mostCalls) throw new Error("the step ran too often");
  };
  const countedNatives: Natives = {
    ...natives,
    getOverrides: (...args) =>
      natives.getOverrides(...args)?.map((builtin) => {
        const around = builtin.around;
        const evaluateLazy = builtin.evaluateLazy;
        if (around !== undefined && evaluateLazy !== undefined) {
          return {
            ...builtin,
            evaluateLazy: (...values) => {
              countCall();
              return evaluateLazy(...values);
            },
            around: {
              ...around,
              evaluate: (...values) => {
                countCall();
                return around.evaluate(...values);
              },
            },
          };
        }
        return builtin.name === "ActionCall"
          ? {
              ...builtin,
              evaluate: (...values) => {
                countCall();
                return builtin.evaluate(...values);
              },
            }
          : builtin;
      }),
  };
  const compiled = await compileTypeScriptFile(path, { isLowerable });
  const result = await check({
    ...compiled,
    learnKeys: recordGoals(compiled.learnKeys),
    natives: countedNatives,
    onPrint: (text) => prints.push(text),
  });
  return { goals, prints, firstCalls: calls[0], message: result.failure?.message, result };
};

const FORKS_STOP = `The first argument of Assert evaluated to FALSE; the second argument was:
"tla-ts can't take each way of a step or a load whose comparisons of times the host's clock gives fork more than 16 times"`;

describe("a step whose comparisons of the clock's times fork too often", () => {
  const SLOW_TURNS = `let last = 0;
const poll = () => {
  const now = performance.now();
  const wasSlow = now - last >= 5;
  last = now;
  if (wasSlow) setImmediate(poll);
};
export const start = () => {
  last = performance.now();
  setImmediate(poll);
};
export const holds = () => last >= 0;
`;

  it("stops without running each way again", async () => {
    const checked = await checkModel("turns", SLOW_TURNS, false, 19);
    expect(checked).toMatchObject({
      firstCalls: 19,
      message: FORKS_STOP,
      result: { failure: { exitCode: 14, callStack: undefined } },
    });
    expect(checked.result.failure?.trace).toHaveLength(1);
  });

  it.each([
    [[], 75],
    [["-workers", "2"], 75],
    [["-dfid", "3"], 255],
  ])("prints the stop and the state before it with %j", (flags, status) => {
    writeFileSync(join(directory, "turns.ts"), SLOW_TURNS);
    const result = runCli(directory, [...flags, "turns.ts"]);
    expect(result.stdout).toContain(FORKS_STOP);
    expect(result.stdout).toContain("Error: The behavior up to this point is:\nState 1:");
    expect(result.stdout).not.toContain("nested");
    expect(result.status).toBe(status);
  });
});

describe("a model that stops at a Node library", () => {
  it("runs the step once before it compiles again", async () => {
    const checked = await checkModel(
      "step",
      `import { inspect } from "node:util";
let text = "";
export const start = () => { text = inspect({ value: 1 }); };
export const isRight = () => text === "" || text === "{ value: 1 }";
`,
    );
    expect(checked).toMatchObject({
      goals: ["util"],
      firstCalls: 1,
      result: { status: "success", distinctStates: 2 },
    });
  });

  it("reads node:http's tables only for a model that uses them", async () => {
    const getSource = (use: string) => `import http from "node:http";
let code = 200;
export const fail = () => { code = 404; };
export const isRight = () => ${use};
`;
    const used = await checkModel(
      "table",
      getSource('http.STATUS_CODES[code] !== "Missing"'),
      false,
    );
    expect(used).toMatchObject({
      goals: ["http"],
      result: { status: "success", distinctStates: 2 },
    });
    const wrong = await checkModel(
      "table",
      getSource('http.STATUS_CODES[code] !== "Not Found"'),
      false,
    );
    expect(wrong.result.violation?.name).toBe("isRight");
    const unused = await checkModel("table", getSource("code > 0 && http !== undefined"), false);
    expect(unused).toMatchObject({ goals: [], result: { status: "success", distinctStates: 2 } });
  });

  it("runs URLSearchParams only for a model that uses it", async () => {
    const getSource = (method: string) => `const query = new URLSearchParams("page=1");
let requests = 0;
export const next = () => {
  requests = (requests + 1) % 3;
  query.${method}("page", String(requests + 1));
};
export const hasOnePage = () => query.getAll("page").length === 1;
export const isRepeated = () => query.toString() === new URLSearchParams(query.toString()).toString();
`;
    const right = await checkModel("query", getSource("set"), false);
    expect(right).toMatchObject({
      goals: ["url"],
      result: { status: "success", distinctStates: 3 },
    });
    const wrong = await checkModel("query", getSource("append"), false);
    expect(wrong.result.violation?.name).toBe("hasOnePage");
    const unused = await checkModel(
      "query",
      `let count = 0;
export const next = () => { count = 1; };
export const isPlain = () => !(Object(count) instanceof URLSearchParams);
`,
      false,
    );
    expect(unused).toMatchObject({ goals: [], result: { status: "success", distinctStates: 2 } });
  });

  it("runs URL for a model whose invariants read a changed URL", async () => {
    const getSource = (method: string) => `const url = new URL("https://shop.example/list");
export const next = () => {
  url.searchParams.${method}("page", String((Number(url.searchParams.get("page")) + 1) % 3));
};
export const clear = () => { url.search = ""; };
export const agrees = () => url.href === "https://shop.example/list" + (url.searchParams.size > 0 ? "?" + url.searchParams : "");
export const hasOnePage = (): boolean => new URL(url).searchParams.getAll("page").length < 2;
`;
    const right = await checkModel("url", getSource("set"), false);
    expect(right).toMatchObject({
      goals: ["url"],
      result: { status: "success", distinctStates: 4 },
    });
    const wrong = await checkModel("url", getSource("append"), false);
    expect(wrong.result.violation?.name).toBe("hasOnePage");
  });

  it("runs TextDecoder for a model that decodes one byte in each step", async () => {
    const getSource = (options: string) => `const decoder = new TextDecoder("utf-8");
const bytes = Buffer.from("h\u00e9\u{1f600}");
let position = 0;
let text = "";
export const next = () => {
  text += decoder.decode(bytes.subarray(position, position + 1)${options});
  position = (position + 1) % bytes.length;
  if (position === 1) text = "h";
};
export const isValid = (): boolean => !text.includes("\ufffd") && new TextDecoder().decode(bytes) === bytes.toString();
`;
    const right = await checkModel("encoding", getSource(", { stream: true }"), false);
    expect(right).toMatchObject({ goals: ["encoding"], result: { status: "success" } });
    const wrong = await checkModel("encoding", getSource(""), false);
    expect(wrong.result.violation?.name).toBe("isValid");
  });

  it("runs the step once where an invariant stops in the state it leads to", async () => {
    const checked = await checkModel(
      "invariant",
      `import { inspect } from "node:util";
let count = 0;
export const add = () => { count = 1; };
export const isRight = () => count === 0 || inspect(count) === "1";
`,
      false,
    );
    expect(checked).toMatchObject({
      goals: ["util"],
      firstCalls: 3,
      result: { status: "success", distinctStates: 2 },
    });
  });

  it("learns each library once", async () => {
    const checked = await checkModel(
      "each",
      `import { inspect } from "node:util";
import { createHash } from "node:crypto";
let text = "";
export const start = () => { text = inspect(createHash("md5").update("a").digest("hex")); };
export const isRight = () => text !== "a";
`,
      false,
    );
    expect(checked).toMatchObject({
      goals: ["crypto", "util"],
      result: { status: "success", distinctStates: 2 },
    });
  });

  it("prints each note once where an export stops before another's note", async () => {
    const checked = await checkModel(
      "notes",
      `import { format } from "node:util";
export const first = (value: 0 | 1) => { if (value === 1) throw new Error(format("%d", 1)); };
export const second = (value: 0 | 1) => { if (value === 1) throw new Error("2"); };
export const third = (value: 0 | 1) => { if (value === 1) throw new Error(format("%d", 3)); };
`,
    );
    expect(checked.goals).toEqual(["util"]);
    expect(checked.prints.toSorted()).toEqual([
      '"first throws (not a violation): 1"',
      '"second throws (not a violation): 2"',
      '"third throws (not a violation): 3"',
    ]);
  });

  it("compiles nothing for a program's own error with the words of a stop", async () => {
    const checked = await checkModel(
      "words",
      `let count = 0;
export const add = () => {
  if (count === 1) throw new Error("tla-ts can't run Node's util.inspect, which it doesn't model yet");
  count++;
};
export const isRight = () => count < 2;
`,
    );
    expect(checked.goals).toEqual([]);
  });

  it("stops by name where the library doesn't have the function", async () => {
    const checked = await checkModel(
      "missing",
      `import { getSystemErrorName, inspect } from "node:util";
let text = "";
export const start = () => { text = inspect(1) + getSystemErrorName(-2); };
export const isRight = () => text !== "a";
`,
    );
    expect(checked).toMatchObject({
      goals: ["util"],
      message: expect.stringContaining("tla-ts can't run Node's util.getSystemErrorName"),
    });
  });
});

const IN_A_STEP = `import { inspect } from "node:util";
let text = "";
export const start = (): void => { if (text === "") text = inspect({ value: 1 }); };
export const isRight = (): boolean => text === "" || text === "{ value: 1 }";
`;

const AT_LOAD = `import { inspect } from "node:util";
const shown = inspect({ value: 1 });
let count = 0;
export const add = (): void => { if (count < 2) count += shown === "{ value: 1 }" ? 1 : 9; };
export const isRight = (): boolean => count < 3;
`;

const TWO_LIBRARIES = `import { inspect } from "node:util";
import { createHash } from "node:crypto";
let text = "";
export const start = (): void => {
  if (text === "") text = inspect(createHash("md5").update("a").digest("hex"));
};
export const isRight = (): boolean => text === "" || text === "'0cc175b9c0f1b6a831c399e269772661'";
`;

const AFTER_A_VIOLATION = `import { inspect } from "node:util";
let count = 0;
let text = "";
export const add = (): void => {
  if (count === 3) return;
  count += 1;
  if (count === 3) text = inspect({ count });
};
export const isNotOne = (): boolean => count !== 1;
export const isRight = (): boolean => text === "" || text === "{ count: 3 }";
`;

const EVAL_IN_A_STEP = `let count = 0;
export const add = (): void => { if (count < 3) count += (0, eval)("count".length + "-4") as number; };
export const isRight = (): boolean => count < 4;
`;

const AFTER_A_TIMER = `import { inspect } from "node:util";
let count = 0;
let text = "";
export const add = (): void => {
  if (count === 3) return;
  count += 1;
  if (count === 1) setTimeout(() => { text = "timer"; }, 0);
  if (count === 3) text = inspect({ count });
};
export const isRight = (): boolean => count < 4;
`;

const countLines = (output: string, line: string) =>
  output.split("\n").filter((innerLine) => innerLine.startsWith(line)).length;

describe.each([
  ["-simulate", ["-simulate", "num=4", "-depth", "5", "-seed", "3"]],
  ["-generate", ["-generate", "num=4", "-depth", "5", "-seed", "3"]],
  ["-dfid", ["-dfid", "5", "-workers", "1"]],
])("%s of a model that stops at a Node library", (mode, args) => {
  const run = (name: string, source: string, flags: string[] = []) => {
    const file = `${name}${mode}.ts`;
    writeFileSync(join(directory, file), source);
    return runCli(directory, [...args, "-noGenerateSpecTE", ...flags, file]);
  };

  it.each([
    ["in a step", IN_A_STEP],
    ["while the module loads", AT_LOAD],
    ["twice, each time at another one", TWO_LIBRARIES],
    ["at an eval of a string that the program builds", EVAL_IN_A_STEP],
  ])("compiles again when it stops %s", (_title, source) => {
    const checked = run("library", source);
    expect(checked.stdout).not.toContain("tla-ts can't");
    expect(countLines(checked.stdout, "Starting... ")).toBe(1);
    expect(countLines(checked.stdout, "Finished computing initial states")).toBe(1);
    expect(checked.status).toBe(0);
  });

  it("notes a timer that an action leaves before the stop once", () => {
    const checked = run("timer", AFTER_A_TIMER);
    expect(checked.stdout.split("sets a timer").length).toBe(2);
    expect(checked.status).toBe(0);
  });

  it("prints a violation before the stop once and exits with its code", () => {
    const checked = run("violation", AFTER_A_VIOLATION, ["-continue"]);
    const isDepthFirst = mode === "-dfid";
    expect(countLines(checked.stdout, "Starting... ")).toBe(1);
    if (isDepthFirst) {
      expect(countLines(checked.stdout, "Error: Invariant isNotOne is violated.")).toBe(1);
      expect(countLines(checked.stdout, "Starting level 5: ")).toBe(1);
    }
    expect(checked.status).toBe(12);
  });
});
