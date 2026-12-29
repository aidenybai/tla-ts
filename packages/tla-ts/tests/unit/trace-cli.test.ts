import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { runCli } from "./typescript-cli-harness";

const LOCK = `let holder: "a" | "b" | null = null;
let grants = 0;
export const acquire = (client: "a" | "b") => {
  if (holder !== null || grants > 2) return;
  holder = client;
  grants += 1;
};
export const release = (client: "a" | "b") => {
  if (holder !== client) return;
  holder = null;
};
export const isBounded = () => grants < 3;
`;

const PRICE = `let price = "1.5";
let list = "[ 1, 2 ]";
export const raise = () => {
  price = "2.5";
  list += "";
};
let share = 0.5;
`;

const JUGS = `---- MODULE Jugs ----
EXTENDS Naturals
VARIABLES big, small
Init == big = 0 /\\ small = 0
FillBig == big' = 5 /\\ small' = small
BigToSmall == small' = (IF big + small < 3 THEN big + small ELSE 3) /\\ big' = big - (small' - small)
EmptySmall == small' = 0 /\\ big' = big
Next == FillBig \\/ BigToSmall \\/ EmptySmall
NotSolved == big # 4
====
`;

const STORE = `import { request } from "tla-ts:io";
let stock = 1;
let sold = 0;
export const readStock = () => request("read stock", () => stock);
export const sell = () =>
  request("sell", () => {
    stock -= 1;
    sold += 1;
  });
export const countSold = () => sold;
`;

const SHOP = `import { countSold, readStock, sell } from "../store.ts";
export const buy = async () => {
  const stock = await readStock();
  if (stock === 0) return false;
  await sell();
  return true;
};
export const neverOversold = () => countSold() <= 1;
`;

const toLines = (steps: unknown[]) => steps.map((step) => JSON.stringify(step)).join("\n");

describe("--trace", () => {
  let directory = "";

  beforeAll(() => {
    directory = mkdtempSync(join(tmpdir(), "tla-ts-trace-"));
    writeFileSync(join(directory, "lock.tla.ts"), LOCK);
    writeFileSync(join(directory, "price.tla.ts"), PRICE);
    writeFileSync(join(directory, "Jugs.tla"), JUGS);
    writeFileSync(join(directory, "Jugs.cfg"), "INIT Init\nNEXT Next\nINVARIANT NotSolved\n");
    mkdirSync(join(directory, "src"));
    writeFileSync(join(directory, "store.ts"), STORE);
    writeFileSync(join(directory, "src/shop.ts"), SHOP);
  });

  afterAll(() => rmSync(directory, { recursive: true, force: true }));

  const runTrace = (spec: string, text: string, args: string[] = []) => {
    writeFileSync(join(directory, "trace.json"), text);
    return runCli(directory, [spec, "--trace", "trace.json", ...args]);
  };

  it("accepts a JSON array for a TypeScript model", () => {
    const steps = [{ holder: null }, { action: "acquire", state: { holder: "b" } }, { grants: 1 }];
    const result = runTrace("lock.tla.ts", JSON.stringify(steps, null, 2));
    expect(result.stdout).toContain(
      "The spec allows the trace: a behavior of the spec matches all of its 3 steps.",
    );
    expect(result.stdout).not.toContain("Model checking completed");
    expect(result.status).toBe(0);
  });

  it("accepts JSON on each line, with a byte order mark, blank lines and CRLF", () => {
    const text = `\uFEFF${toLines([{ holder: null }, { holder: "a" }]).replace("\n", "\r\n\r\n")}\r\n`;
    const result = runTrace("lock.tla.ts", text);
    expect(result.stdout).toContain("matches all of its 2 steps");
    expect(result.status).toBe(0);
  });

  it("exits with 15 at the first step that the model doesn't allow", () => {
    const steps = [
      { holder: null },
      { holder: "a" },
      { action: "acquire", state: { holder: "b" } },
    ];
    const result = runTrace("lock.tla.ts", toLines(steps));
    expect(result.stdout).toContain(
      "Error: The action acquire doesn't lead from step 1 of the trace to step 2.",
    );
    expect(result.stdout).toContain("Step 2 of the trace (acquire):\nholder = 'b'\n");
    expect(result.stdout).toContain("Error: The behavior up to this point is:\nState 1:");
    expect(result.stdout).toMatch(/State 2: <acquire\("a"\) line/);
    expect(result.status).toBe(15);
  });

  it("exits with 15 where a value has another type than the one that looks like it in the model", () => {
    const allowed = runTrace(
      "price.tla.ts",
      '[{"price":"1.5","list":"[ 1, 2 ]"},{"price":"2.5","share":0.5}]',
    );
    expect(allowed.stdout).toContain("matches all of its 2 steps");
    expect(allowed.status).toBe(0);
    const rejected = runTrace("price.tla.ts", '[{"price":1.5,"list":[1,2],"share":"0.5"}]');
    expect(rejected.stdout).toContain(
      'The closest that the spec comes: an initial state has price = "1.5", list = "[ 1, 2 ]", share = "0.5" (number).',
    );
    expect(rejected.status).toBe(15);
  });

  it("exits with 12 at a state that violates an invariant", () => {
    const steps = [
      { big: 0 },
      { big: 5 },
      { big: 2 },
      { small: 0 },
      { small: 2 },
      { big: 5 },
      { big: 4 },
    ];
    const result = runTrace("Jugs.tla", toLines(steps));
    expect(result.stdout).toContain("Error: Invariant NotSolved is violated.");
    expect(result.stdout).toContain("State 7: <BigToSmall line");
    expect(result.status).toBe(12);
  });

  it("follows a TLA+ spec whose trace is allowed or not", () => {
    const allowed = runTrace("Jugs.tla", '[{"big":0,"small":0},{"big":5},{"small":3}]');
    expect(allowed.stdout).toContain("matches all of its 3 steps");
    expect(allowed.status).toBe(0);
    const rejected = runTrace("Jugs.tla", '[{"big":1}]');
    expect(rejected.stdout).toContain(
      "Error: Step 0 of the trace isn't an initial state of the spec.",
    );
    expect(rejected.status).toBe(15);
  });

  it.each([
    ["an unknown variable", '[{"holdr":null}]', 'Step 0 of the trace holds "holdr"'],
    ["an unknown action", '[{},{"action":"steal"}]', "Its actions are acquire, release."],
    ["an empty file", "", "The trace holds no steps"],
    ["an empty array", "[]", "The trace holds no steps"],
    ["a line that isn't JSON", '{"grants":0}\n{"grants":', "Line 2 of trace.json isn't JSON"],
    ["an array that isn't JSON", '[{"grants":0},', "trace.json isn't JSON"],
    ["a step that isn't an object", "[1]", "Step 0 of trace.json isn't an object"],
  ])("exits with 255 for %s", (_name, text, message) => {
    const result = runTrace("lock.tla.ts", text);
    expect(`${result.stdout}${result.stderr}`).toContain(message);
    expect(result.status).toBe(255);
  });

  it("exits with 255 for a file that doesn't exist", () => {
    const result = runCli(directory, ["lock.tla.ts", "--trace", "missing.json"]);
    expect(`${result.stdout}${result.stderr}`).toContain(
      "The trace file missing.json doesn't exist",
    );
    expect(result.status).toBe(255);
  });

  it("rejects options that search, and more than one spec", () => {
    const simulated = runTrace("lock.tla.ts", "[{}]", ["-simulate"]);
    expect(simulated.stdout).toContain("--trace follows one behavior");
    expect(simulated.status).toBe(1);
    const several = runTrace("lock.tla.ts", "[{}]", ["Jugs.tla"]);
    expect(several.stderr).toContain("--trace applies to one specification");
    expect(several.status).toBe(1);
    const missing = runCli(directory, ["lock.tla.ts", "--trace"]);
    expect(missing.stdout).toContain("expect a file name for --trace option");
    expect(missing.status).toBe(1);
  });

  describe("with a service directory", () => {
    const start = { "store.stock": 1, running: [] };
    const buy = { action: "shop_buy" };

    it("follows calls, requests and the variables of the files they use", () => {
      const steps = [
        start,
        { action: "shop_buy", state: { running: ["shop.buy()"], openRequests: ["read stock"] } },
        { action: "CompleteRequest", state: { openRequests: ["sell"] } },
        { "store.stock": 0, returned: ["shop.buy() returns TRUE"] },
      ];
      const result = runTrace("src", toLines(steps));
      expect(result.stdout).toContain("matches all of its 4 steps");
      expect(result.status).toBe(0);
    });

    it("finds the race that a trace recorded", () => {
      const read = { action: "CompleteRequest", state: { "store.stock": 1 } };
      const steps = [start, buy, buy, read, read, { "store.stock": 0 }, { "store.stock": -1 }];
      const result = runTrace("src", toLines(steps));
      expect(result.stdout).toContain("Error: Invariant shop.neverOversold is violated.");
      expect(result.status).toBe(12);
    });

    it("shows the same variables in a check without a trace", () => {
      const result = runCli(directory, ["src"]);
      expect(result.stdout).toContain(`State 1: <Initial predicate>
/\\ running = <<>>
/\\ returned = <<>>
/\\ openRequests = <<>>
/\\ store.stock = 1
/\\ store.sold = 0
`);
      expect(result.stdout).not.toContain("heap =");
      expect(result.status).toBe(12);
    });

    it("rejects a value of another type than the service holds", () => {
      const wrong = [
        { "store.stock": "1" },
        { "store.sold": null },
        { running: {} },
        { openRequests: "" },
      ];
      for (const step of wrong) {
        expect(runTrace("src", toLines([step])).status).toBe(15);
      }
    });

    it("rejects a result that the service can't return", () => {
      const steps = [start, buy, { returned: ["shop.buy() returns FALSE"] }];
      const result = runTrace("src", toLines(steps));
      expect(result.stdout).toContain("Error: No step of the spec leads from step 1");
      expect(result.status).toBe(15);
    });

    it("starts as many calls at once as -calls sets", () => {
      const text = toLines([start, buy, buy, buy]);
      const result = runTrace("src", text);
      expect(result.stdout).toContain("shop_buy can't happen after step 2.");
      expect(result.status).toBe(15);
      expect(runTrace("src", text, ["-calls", "3"]).status).toBe(0);
    });
  });
});
