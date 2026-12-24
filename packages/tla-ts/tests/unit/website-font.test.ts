import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import {
  createTlaMono,
  GEIST_MONO_URL,
  TLA_MONO_URL,
} from "../../../website/scripts/tla-mono/font";
import { createShaper } from "../../../website/scripts/tla-mono/shape";
import { check, compile } from "../../src";

const PASS = "\uFFFD OK";
const FAIL = "\uFFFD VIOLATION";
const VERDICTS = [PASS, FAIL];

const shapeLine = await createShaper(readFileSync(TLA_MONO_URL));

const getVerdict = (line: string) =>
  shapeLine(line).find((run) => VERDICTS.includes(run.text))?.text;

const getTinted = (line: string, tint: string) =>
  shapeLine(line)
    .filter((run) => run.tint === tint)
    .map((run) => run.text.trim());

const writeCounter = (initial: number, body: string, invariant: string) =>
  `let count = ${initial}; export const step = () => ${body}; export const small = () => count ${invariant}; // ?`;

const checkTypescript = async (source: string) => {
  const result = await check(await compile({ source, fileName: "counter.ts" }));
  return result.status === "success" ? PASS : FAIL;
};

const checkModule = (definitions: string) =>
  check({
    source: `---- MODULE Counter ----\nEXTENDS Integers, Sequences\nVARIABLE count\n${definitions}\n====`,
    config: "INIT Init\nNEXT Next\nINVARIANT small\nCHECK_DEADLOCK FALSE",
  });

describe("model check a line with TLA Mono", () => {
  it("commits the font that the generator writes", async () => {
    const font = await createTlaMono(readFileSync(GEIST_MONO_URL));
    expect(font.equals(readFileSync(TLA_MONO_URL))).toBe(true);
  });

  it.each([
    [writeCounter(0, "{ count += 1 }", "< 3"), FAIL],
    [writeCounter(0, "{ if (count < 2) count += 1 }", "< 3"), PASS],
    [writeCounter(0, "{ if (count < 3) count += 1 }", "< 3"), FAIL],
    [writeCounter(0, "{ if (count < 3) count += 1 }", "<= 3"), PASS],
    [writeCounter(5, "{ if (count < 2) count += 1 }", "< 3"), FAIL],
    ["let count = 0; inc = () => count = (count + 1) % 3; small = () => count < 3; // ?", PASS],
    ["Init == count = 0; Next == count' = count + 1; small == count < 3 // ?", FAIL],
    ["Init == count = 0 Next == count' = count + 1 small == count < 3 \\* ?", FAIL],
    ["inv count<3 | count=0 -> inc -> inc ?", PASS],
    ["inv count<3 | count=0 -> inc -> inc -> inc ?", FAIL],
    ["inv count<3 | count=0 -> inc -> inc -> dec -> inc ?", PASS],
    ["inv count<3 | count=0 -> dec ?", PASS],
    ["inv count>=0 | count=0 -> dec ?", FAIL],
    ["inv x<4 | x=0 -> +2 -> +1 ?", PASS],
    ["inv x<4 | x=0 -> +2 -> +2 ?", FAIL],
    ["inv count<=2 | count=0 -> inc -> inc ?", PASS],
    ["inv count<=2 | count=0 -> inc -> inc -> inc ?", FAIL],
  ])("answers %s", (line, verdict) => {
    expect(getVerdict(line)).toBe(verdict);
  });

  it.each([
    writeCounter(0, "{ count += 1 }", "< 3").replace("// ?", ""),
    writeCounter(100, "{ count += 1 }", "< 3"),
    writeCounter(0, "{ count *= 2 }", "< 3"),
    writeCounter(0, "{ count += 1; count += 1 }", "< 3"),
    writeCounter(0, "{ if (count < 2) count += 2 }", "< 3"),
    writeCounter(0, "{ if (count < 2) count += 1", "< 3"),
    writeCounter(0, "{ count = (count + 1) % 0 }", "< 3"),
    writeCounter(0, "{ x += 1 }", "< 3"),
    writeCounter(0, "{ counter += 1 }", "< 3"),
    writeCounter(0, "{ count += 1 }", "< 3 || true"),
    writeCounter(0, "{ count += 1 }", "== 3"),
    "let count = 0; count += 1; export const small = () => count < 3; // ?",
    "let count = 0; export const small = () => count < 3; export const step = () => { count += 1 }; // ?",
    "let count = 0; export const small = () => { count < 3 }; // ?",
    "let count = 0; Next == count' = count + 1; small == count < 3 // ?",
    "inv count<3 | x=0 -> inc ?",
    "inv count<3 | count=0 -> +2 -> jump -> +2 ?",
    "inv count<3 | count=0 inc ?",
  ])("gives no verdict on %s", (line) => {
    expect(getVerdict(line)).toBeUndefined();
    expect(getTinted(line, "fail")).toEqual([]);
  });

  it("colors the first step that breaks the invariant, and no later step", () => {
    const line = "inv count<2 | count=0 -> inc -> inc -> dec -> inc ?";
    expect(getTinted(line, "pass")).toEqual(["count=0", "inc"]);
    expect(getTinted(line, "fail")).toEqual(["inc", FAIL]);
  });

  it("colors the invariant that it checked", () => {
    expect(getTinted(writeCounter(0, "{ count += 1 }", "< 3"), "fail")).toEqual([
      "count < 3",
      FAIL,
    ]);
  });
});

describe("match tla-ts on the lines that TLA Mono reads", () => {
  it.each([
    writeCounter(0, "{ count += 12 }", "< 30"),
    writeCounter(10, "{ if (count < 12) count++ }", "< 12"),
    writeCounter(10, "{ if (count <= 12) count++ }", "<= 13"),
    writeCounter(4, "{ count = (count + 1) % 12 }", "< 12"),
    writeCounter(4, "{ count = (count + 1) % 12 }", "< 11"),
    writeCounter(9, "{ if (count > 0) count -= 1 }", "<= 9"),
    writeCounter(9, "{ if (count >= 3) count -= 3 }", "< 9"),
    "let x = 1; export const up = () => { if (x < 4) x += 1 }; export const wrap = () => { x = (x + 1) % 7 }; export const small = () => x < 7; // ?",
    "let x = 1; export const up = () => { if (x < 8) x += 1 }; export const wrap = () => { x = (x + 1) % 7 }; export const small = () => x < 7; // ?",
  ])("agrees on %s", async (line) => {
    expect(getVerdict(line)).toBe(await checkTypescript(line));
  });

  it("agrees on every guard and bound near the limit in TLA+", async () => {
    const guards = ["count < 9", "count <= 9", "count < 10", "count <= 10"];
    const bounds = ["count < 10", "count <= 10", "count < 11", "count <= 11"];
    const lines = [0, 9, 10, 11].flatMap((initial) =>
      guards.flatMap((guard) =>
        bounds.map(
          (bound) =>
            `Init == count = ${initial} Next == ${guard} /\\ count' = count + 1 small == ${bound} \\* ?`,
        ),
      ),
    );
    const results = await Promise.all(lines.map(checkModule));
    expect(lines.map(getVerdict)).toEqual(
      results.map((result) => (result.status === "success" ? PASS : FAIL)),
    );
  });

  it.each([
    ["count<3", 0, [1, 1, 1, -1]],
    ["count<=20", 12, [7, -3, 4, 1]],
    ["count>0", 2, [-1, 5, -6]],
    ["count>=0", 0, [1, -1, -1]],
    ["count>=10", 40, [-30, 1]],
    ["count<60", 0, [30, 29, -99, 99, 1]],
  ])("turns the same step of the %s trace red", async (invariant, initial, steps) => {
    const line = `inv ${invariant} | count=${initial}${steps.map((step) => ` -> ${step < 0 ? "" : "+"}${step}`).join("")} ?`;
    const result = await checkModule(
      [
        "VARIABLE taken",
        `Init == count = ${initial} /\\ taken = 0`,
        `Next == taken < ${steps.length} /\\ taken' = taken + 1 /\\ count' = count + <<${steps.join(", ")}>>[taken + 1]`,
        `small == ${invariant}`,
      ].join("\n"),
    );
    const isViolated = result.status === "invariant-violation";
    const safeCount = isViolated ? result.violation.trace.length - 1 : steps.length + 1;
    expect(getVerdict(line)).toBe(isViolated ? FAIL : PASS);
    expect(getTinted(line, "pass").filter((text) => text !== PASS)).toHaveLength(safeCount);
  });
});
