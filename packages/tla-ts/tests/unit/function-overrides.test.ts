import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { check, type CheckProgress } from "../../src";
import { DIST_CLI } from "./cli-harness";

const COUNTER = `---- MODULE Counter ----
EXTENDS Integers
VARIABLE count
Step(n) == n
Init == count = 0
Next == count' = Step(count)
Small == count < 3
====`;

const CONFIG = "INIT Init\nNEXT Next\nINVARIANT Small\n";

const evaluate = (expression: string, implementation: unknown) =>
  check({
    source: `---- MODULE Root ----\nEXTENDS Integers, Sequences\nApply(value) == value\nASSUME ${expression}\n====`,
    config: "",
    loadFunctions: (name) => (name === "Root" ? { Apply: implementation } : undefined),
  });

describe("JavaScript operator overrides", () => {
  it("runs the function in place of the operator's body", async () => {
    const result = await check({
      source: COUNTER,
      config: CONFIG,
      loadFunctions: (name) =>
        name === "Counter" ? { Step: (count: number) => count + 1 } : undefined,
    });
    expect(result.violation?.name).toBe("Small");
    expect(result.violation?.trace.length).toBe(4);
  });

  it.each([
    ["an integer", "Apply(-2) = -1", (value: number) => value + 1],
    ["a boolean", "Apply(TRUE) = FALSE", (isOpen: boolean) => !isOpen],
    ["a string", 'Apply("a") = "ab"', (value: string) => `${value}b`],
    ["a sequence", "Apply(<<1, 2>>) = <<2, 1>>", (value: number[]) => value.toReversed()],
    ["an empty sequence", "Apply(<<>>) = <<0>>", (value: number[]) => [...value, 0]],
    ["a set", "Apply(1..3) = {1, 2, 3, 4}", (value: Set<number>) => new Set([4, ...value])],
    [
      "a record",
      'Apply([page |-> "list", items |-> <<1>>]) = [items |-> <<1>>, page |-> "done"]',
      (value: object) => ({ ...value, page: "done" }),
    ],
    [
      "a function over strings",
      'Apply([key \\in {"a", "b"} |-> 1]) = [a |-> 1, b |-> 2]',
      (value: object) => ({ ...value, b: 2 }),
    ],
  ])("passes and returns %s", async (_name, expression, implementation) => {
    expect((await evaluate(expression, implementation)).status).toBe("success");
  });

  it("overrides an operator that the root reaches through a named INSTANCE", async () => {
    const result = await check({
      source: "---- MODULE Root ----\nRules == INSTANCE Rules\nASSUME Rules!Flag\n====",
      config: "",
      loadModule: (name) =>
        name === "Rules" ? "---- MODULE Rules ----\nFlag == FALSE\n====" : undefined,
      loadFunctions: (name) => (name === "Rules" ? { Flag: () => true } : undefined),
    });
    expect(result.status).toBe("success");
  });

  it.each([
    ["undefined", () => undefined],
    ["1.5", () => 1.5],
    ["2147483648", () => 2 ** 31],
    ["[object Promise]", async () => 1],
  ])("rejects %s as a returned value", async (text, implementation) => {
    await expect(evaluate("Apply(1) = 1", implementation)).rejects.toThrow(
      `The JavaScript override Root.Apply returned ${text}, which TLA+ has no value for`,
    );
  });

  it("rejects an argument that has no JavaScript value", async () => {
    await expect(
      evaluate("Apply([key \\in {3} |-> 1]) = 1", (value: unknown) => value),
    ).rejects.toThrow("tla-ts can't pass a FcnRcdValue to JavaScript");
  });

  it("reports what the function throws", async () => {
    const result = await evaluate("Apply(1) = 1", () => {
      throw new RangeError("no stock");
    });
    expect(result.status).toBe("assumption-violation");
    expect(result.violation?.message).toBe(
      "The JavaScript override Root.Apply threw:\nRangeError: no stock",
    );
  });

  it.each([
    [{ Stpe: () => 1 }, "The JavaScript override of Counter exports Stpe"],
    [{ Step: 1 }, "The JavaScript override Counter.Step is not a function"],
  ])("rejects the exports %o", async (functions, message) => {
    await expect(
      check({ source: COUNTER, config: CONFIG, loadFunctions: () => functions }),
    ).rejects.toThrow(message);
  });

  it("checks on one worker, because a worker can't receive a function", async () => {
    const kinds: CheckProgress["kind"][] = [];
    const result = await check({
      source: COUNTER,
      config: CONFIG,
      workers: 2,
      loadFunctions: (name) =>
        name === "Counter" ? { Step: (count: number) => count + 1 } : undefined,
      onProgress: (progress) => kinds.push(progress.kind),
    });
    expect(result.violation?.trace.length).toBe(4);
    expect(kinds).toContain("one-worker");
  });

  it.each([
    [
      "loads the file beside the module",
      "exports.Step = (count) => count + 1;",
      12,
      "Loading Step operator override from Counter.override.js.",
    ],
    ["names a file that doesn't load", "exports.Step = ;", 255, "tla-ts can't load "],
  ])("%s from the command line", (_name, text, status, message) => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-functions-"));
    writeFileSync(join(directory, "Counter.tla"), COUNTER);
    writeFileSync(join(directory, "Counter.cfg"), CONFIG);
    writeFileSync(join(directory, "Counter.override.js"), text);
    const result = spawnSync(process.execPath, [DIST_CLI, "Counter.tla", "-noGenerateSpecTE"], {
      cwd: directory,
      encoding: "utf8",
    });
    rmSync(directory, { recursive: true });
    expect(result.stdout + result.stderr).toContain(message);
    expect(result.stdout + result.stderr).not.toContain("tla-ts crashed");
    expect(result.status).toBe(status);
  });
});
