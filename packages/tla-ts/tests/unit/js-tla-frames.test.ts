import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { FRAME_ARG_KINDS, FRAME_ARGS, type FrameArg } from "../../src/js-tla-frames";
import { CANONICAL_MODULE } from "../../src/typescript/spec/canonical";
import { suspendDefinitions } from "../../src/typescript/spec/suspend";

const JS_TLA = readFileSync(join(import.meta.dirname, "../../ecmascript/JS.tla"), "utf8");

const getResumedSteps = () => {
  const resume = JS_TLA.slice(JS_TLA.indexOf("ResumeFrame(frame, r) =="));
  return new Map(
    [...resume.matchAll(/frame\.step = "(\w+)" -> \w+\(([^\n]*)\)$/gm)].map((match) => [
      match[1],
      match[2].match(/frame\.args\[\d+\]/g)?.length ?? 0,
    ]),
  );
};

describe("the types of the arguments of JS.tla's frames", () => {
  it("types each argument of every frame that ResumeFrame resumes", () => {
    const steps = getResumedSteps();
    expect(steps.size).toBeGreaterThan(100);
    expect(
      [...steps]
        .filter((step) => FRAME_ARGS.get(step[0])?.length !== step[1])
        .map((step) => step[0]),
    ).toEqual([]);
  });

  it("types no frame that ResumeFrame doesn't resume", () => {
    const steps = getResumedSteps();
    expect([...FRAME_ARGS.keys()].filter((step) => !steps.has(step))).toEqual([]);
  });

  const getArms = (name: string) => {
    const body = CANONICAL_MODULE.slice(CANONICAL_MODULE.indexOf(`${name}(kind, a,`));
    return [...body.slice(0, body.indexOf("[] OTHER")).matchAll(/kind = (\d+) ->/g)].map(
      (match) => FRAME_ARG_KINDS[Number(match[1])],
    );
  };
  const getKindsBut = (left: readonly FrameArg[]) =>
    FRAME_ARG_KINDS.filter((kind) => !left.includes(kind));

  it("walks every type of argument that holds an object or an environment, and stops on the rest", () => {
    expect(getArms("ArgRefs").toSorted()).toEqual(getKindsBut(["plain", "node"]).toSorted());
  });

  it("renumbers every type of argument that the walk keeps", () => {
    expect(getArms("RenameArg").toSorted()).toEqual(
      getKindsBut(["plain", "node", "state", "class"]).toSorted(),
    );
  });
});

describe("the types of a compiled call's captures", () => {
  const getCaptureKinds = (resumed: string, bound = "StatementResult(Ok(s, 1), Empty)") => {
    const codeArgs = suspendDefinitions(
      [
        {
          name: "Statements1",
          arity: 2,
          text: `Statements1(s, ctx) ==\n  LET q1 == ${bound}\n  IN  StatementResult(AwaitThen(ctx, Ok(q1.s, 2)), ${resumed})`,
        },
      ],
      new Set(),
      [],
      new Map(),
    ).codeArgs;
    return [...(codeArgs?.matchAll(/\d+/g) ?? [])].map(
      (match) => FRAME_ARG_KINDS[Number(match[0])],
    );
  };

  it("types a statement's result that the resumed code reads only through Val and IsAbrupt as a result", () => {
    expect(getCaptureKinds("Val(q1)")).toEqual(["result"]);
    expect(getCaptureKinds("IF IsAbrupt(q1) THEN Empty ELSE Val(q1)")).toEqual(["result"]);
  });

  it("keeps a state where the resumed code reads it another way", () => {
    expect(getCaptureKinds("q1")).toEqual(["state"]);
    expect(getCaptureKinds("q1.s")).toEqual(["state"]);
    expect(getCaptureKinds("IF IsAbrupt(q1) THEN q1 ELSE Val(q1)")).toEqual(["state"]);
  });

  it("types a resolved binding that the resumed code reads only through Val and IsAbrupt as a binding", () => {
    const resolved = "ResolveBinding(s, ctx, Units1, TRUE)";
    expect(getCaptureKinds("Val(q1)", resolved)).toEqual(["binding"]);
    expect(getCaptureKinds("IF IsAbrupt(q1) THEN Empty ELSE Val(q1)", resolved)).toEqual([
      "binding",
    ]);
  });

  it("keeps a state where the resumed code reads a resolved binding another way", () => {
    const resolved = "ResolveBinding(s, ctx, Units1, TRUE)";
    expect(getCaptureKinds("q1", resolved)).toEqual(["state"]);
    expect(getCaptureKinds("q1.s", resolved)).toEqual(["state"]);
  });

  it("keeps a state where the result is a callee's, whose value is a record of a function and its this", () => {
    expect(getCaptureKinds("Val(q1).f", "CalleeThen(Member1(s, ctx))")).toEqual(["state"]);
  });
});
