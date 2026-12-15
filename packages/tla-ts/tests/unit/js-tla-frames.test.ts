import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { FRAME_ARG_KINDS, FRAME_ARGS, type FrameArg } from "../../src/js-tla-frames";
import { CANONICAL_MODULE } from "../../src/typescript/spec/canonical";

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
