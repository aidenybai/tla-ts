import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { runCli } from "./typescript-cli-harness";

const directory = mkdtempSync(join(tmpdir(), "tla-ts-counter-"));
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const check = (source: string, workers: number) => {
  writeFileSync(join(directory, "spec.ts"), source);
  const result = runCli(directory, ["-strictThrows", "-workers", String(workers), "spec.ts"]);
  return {
    status: result.status,
    stderr: result.stderr,
    stdout: result.stdout.replace(/^(?:Running |Starting\.\.\. |Finished |Progress\().*\n/gm, ""),
  };
};

const OFF_THE_FAST_PATH =
  "const read = (parts: TemplateStringsArray) => parts;\nconst parts = read`first`;\n";
const TEN_THOUSAND_CALLS = `${OFF_THE_FAST_PATH}type Digit = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
class Store {
  count = 0;
}
const store = new Store();
export const add = (first: Digit, second: Digit, third: Digit, fourth: Digit) => {
  store.count++;
};
`;
const COPIED = `let mode = 0;
let copied = -1;
export const turn = () => {
  mode++;
  copied = store.count;
  if (mode === 3) throw new Error("mode 3");
};
${TEN_THOUSAND_CALLS.replace("count = 0", "count = 7").replace("store.count++;", "store.count++;\n  copied = -1;")}`;

describe("stops at a counter that nothing reads", () => {
  it("says so in place of the state counts, with 1 and 4 workers", () => {
    const single = check(TEN_THOUSAND_CALLS, 1);
    expect(single).toMatchObject({ status: 0, stderr: "" });
    expect(single.stdout).toContain("Model checking completed. No error has been found.");
    expect(single.stdout).toContain(
      "tla-ts stopped because store.count counts up for ever and nothing reads it. It checked every state that differs in more than that number, so the result holds for every value of store.count.",
    );
    expect(single.stdout).not.toContain("states generated");
    expect(check(TEN_THOUSAND_CALLS, 4)).toEqual(single);
  });

  it("prints a fault's trace with real numbers, with 1 and 4 workers", () => {
    const single = check(COPIED, 1);
    expect(single.status).toBe(14);
    expect(single.stdout).toContain("mode 3");
    expect(single.stdout).toContain("State 3: ");
    expect(single.stdout.match(/copied = .+/g)).toEqual([
      "copied = -1",
      "copied = 7",
      "copied = 7",
    ]);
    expect(check(COPIED, 4)).toEqual(single);
  });

  it("finds a late violation beside a counter whose text a call returns", () => {
    const source = `${OFF_THE_FAST_PATH}type Digit = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
let counter = 0;
export const add = (first: Digit, second: Digit, third: Digit, fourth: Digit) => {
  counter++;
};
export const createUniqueId = () => \`cl-\${counter++}\`;
let depth = 0;
export const nest = () => {
  depth++;
};
export const isShallow = () => depth < 2;
`;
    const result = check(source, 1);
    expect(result.status).toBe(12);
    expect(result.stdout).toContain("Invariant isShallow is violated.");
    expect(result.stdout.match(/^.*depth = .+/gm)).toEqual(
      [0, 1, 2].map((depth) => expect.stringContaining(`depth = ${depth}`)),
    );
  });

  it("finds the fault of a call that reads it only in a late state, with 4 workers", () => {
    const result = check(
      `type Digit = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
const store = { count: 0 };
export const add = (first: Digit, second: Digit, third: Digit, fourth: Digit) => {
  store.count++;
};
let mode = 0;
export const turn = () => {
  mode = Math.min(mode + 1, 3);
};
export const read = () => {
  if (mode === 3 && store.count === 0) throw new Error("reached");
};
`,
      4,
    );
    expect(result.status).toBe(14);
    expect(result.stdout).toContain('"read throws: reached');
  });

  it("counts no contract as met that only the unknown number in a failed proof could meet, with 4 workers", () => {
    const result = check(
      `import { TLA } from "tla";
let stage: "a" | "b" | "c" = "a";
export const pick = (next: "a" | "b" | "c") => {
  stage = next;
};
${TEN_THOUSAND_CALLS.replace("store.count++", 'if (stage === "a" && store.count < 1) store.count++')}class Box {
  get(text: string) {
    return text;
  }
}
TLA.contract(Box.prototype.get, ({ args, exit }) => {
  TLA.assume(args[0] === "b" && store.count === 7);
  return exit.ok;
});
const box = new Box();
export const show = () => {
  box.get(stage);
};
`,
      4,
    );
    expect(result.status).toBe(75);
    expect(result.stdout).toContain("No call that tla-ts makes meets what Box_getContract assumes");
  });

  it("counts a contract as met that the first unknown state meets", () => {
    const result = check(
      `import { TLA } from "tla";
let mode = "none";
export const turn = () => {
  mode = mode === "none" ? "one" : "two";
};
${TEN_THOUSAND_CALLS}class Box {
  get(text: string) {
    return text;
  }
}
TLA.contract(Box.prototype.get, ({ args, exit }) => {
  TLA.assume(args[0] === "one");
  return exit.ok && exit.value === "one";
});
const box = new Box();
export const pick = () => {
  box.get(mode);
};
`,
      1,
    );
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("store.count counts up for ever");
  });

  it.each([
    [
      "a call that waits for 1000",
      995,
      'export const wait = () => {\n  if (store.count === 1000) throw new Error("reached");\n};\n',
      '"reached"',
      14,
    ],
    [
      "an invariant that needs less than 500",
      495,
      "export const isSmall = () => store.count < 500;\n",
      "isSmall",
      12,
    ],
  ])("finds the fault of %s", (_title, start, reader, fault, status) => {
    const result = check(
      `${TEN_THOUSAND_CALLS.replace("count = 0", `count = ${start}`)}${reader}`,
      4,
    );
    expect(result.status).toBe(status);
    expect(result.stdout).toContain(fault);
    expect(result.stdout).not.toContain("for ever");
  });
});

it("says that a stored time moves later for ever, with 1 and 4 workers", () => {
  const source = `type Digit = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
let last = 0;
export const keep = (first: Digit, second: Digit, third: Digit, fourth: Digit) => {
  const now = Date.now();
  if (now - last < 100) last = now;
};
`;
  const single = check(source, 1);
  expect(single).toMatchObject({ status: 0, stderr: "" });
  expect(single.stdout).toContain("Model checking completed. No error has been found.");
  expect(single.stdout).toContain(
    "tla-ts stopped because a stored time moves later for ever. It checked every later value that the time can have, so the result holds for all of them.",
  );
  expect(single.stdout).not.toContain("states generated");
  expect(check(source, 4)).toEqual(single);
});
