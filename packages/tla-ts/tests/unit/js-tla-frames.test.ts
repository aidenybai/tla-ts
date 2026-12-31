import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import type { Expression, OperatorDefinition } from "../../src/ast";
import {
  FRAME_ARG_KINDS,
  FRAME_ARGS,
  SUSPENDING_STEPS,
  type FrameArg,
} from "../../src/js-tla-frames";
import { parseModule } from "../../src/parser";
import { CANONICAL_MODULE } from "../../src/typescript/spec/canonical";
import { INTERPRETER } from "../../src/typescript/spec/runtime";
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
      getKindsBut(["plain", "node", "state", "class", "opaque"]).toSorted(),
    );
  });
});

describe("the types of a compiled call's captures", () => {
  const getKinds = (bound: string, last: string) => {
    const codeArgs = suspendDefinitions(
      [
        {
          name: "Statements1",
          arity: 2,
          text: `Statements1(s, ctx) ==\n  LET q1 == ${bound}\n  IN  ${last}`,
        },
      ],
      new Set(),
      new Set(),
      [],
      new Map(),
    ).codeArgs;
    return [...(codeArgs?.matchAll(/\d+/g) ?? [])].map(
      (match) => FRAME_ARG_KINDS[Number(match[0])],
    );
  };
  const getCaptureKinds = (resumed: string, bound = "StatementResult(Ok(s, 1), Empty)") =>
    getKinds(bound, `PutValueThen(${resumed}, AwaitThen(ctx, Ok(q1.s, 2)))`);

  it("keeps no value that the resumed code reads only as the value of its last statement", () => {
    const bound = "StatementResult(Ok(s, 1), Empty)";
    expect(getKinds(bound, "StatementResult(AwaitThen(ctx, Ok(q1.s, 2)), Val(q1))")).toEqual([]);
  });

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

  it.each([
    ["IdentifierValue(s, ctx.lex, Units1, TRUE, <<>>)", "result"],
    ["MemberValue1(s, ctx, Units2)", "result"],
    ["MemberValuej9onqh0h_3(s, ctx, Units2)", "result"],
    ['ArrayCreate(s, 0, Intrinsic(s, "ArrayPrototype"))', "result"],
    ['OrdinaryObjectCreate(s, Intrinsic(s, "ObjectPrototype"))', "result"],
    ["ToStr(s, Undefined)", "result"],
    ["SpreadIntoArray(s, Undefined, Undefined, 0)", "index"],
    ["IteratorToList(s, Undefined, <<>>)", "list"],
    ["CalleeThen(Member1(s, ctx))", "callee"],
  ])("types the result of %s that the resumed code reads only through Val as %s", (bound, kind) => {
    expect(getCaptureKinds("Val(q1)", bound)).toEqual([kind]);
    expect(getCaptureKinds("q1.s", bound)).toEqual(["state"]);
  });

  it("types the result of another call, whose value it can't tell, as opaque where the resumed code reads only its value", () => {
    expect(getCaptureKinds("Val(q1)", "Member1(s, ctx)")).toEqual(["opaque"]);
    expect(getCaptureKinds("IF IsAbrupt(q1) THEN Empty ELSE Val(q1)", "Member1(s, ctx)")).toEqual([
      "opaque",
    ]);
    expect(getCaptureKinds("q1", "Member1(s, ctx)")).toEqual(["state"]);
    expect(getCaptureKinds("q1.s", "Member1(s, ctx)")).toEqual(["state"]);
    expect(getCaptureKinds("IF IsAbrupt(q1) THEN q1 ELSE Val(q1)", "Member1(s, ctx)")).toEqual([
      "state",
    ]);
  });

  it("types the value that a call waits on by the expression it waits on", () => {
    const codeArgs = suspendDefinitions(
      [
        {
          name: "Statements1",
          arity: 2,
          text: "Statements1(s, ctx) ==\n  LET q1 == StatementResult(AwaitThen(ctx, Ok(s, 1)), Empty)\n  IN  PutValueThen(Val(q1), AwaitThen(ctx, Ok(q1.s, 2)))",
        },
      ],
      new Set(),
      new Set(),
      [],
      new Map(),
    ).codeArgs;
    expect(codeArgs).toBe(
      `ProgramCodeArgs == <<<<${FRAME_ARG_KINDS.indexOf("context")}>>, <<${FRAME_ARG_KINDS.indexOf("result")}>>, <<>>>>`,
    );
  });
});

interface Suspensions {
  returned: Set<string>;
  passed: Map<string, Set<number>>;
}

type Binding = "suspended" | "settled";

const canReturnSuspension = (
  expression: Expression | undefined,
  scope: ReadonlyMap<string, Binding>,
  found: Suspensions,
): boolean => {
  const canReturn = (inner: Expression | undefined, innerScope = scope) =>
    canReturnSuspension(inner, innerScope, found);
  switch (expression?.kind) {
    case "Let": {
      const inner = new Map(scope);
      for (const definition of expression.definitions) {
        if (definition.kind !== "Operator") continue;
        inner.set(
          definition.name,
          definition.params.length === 0 && canReturn(definition.body, inner)
            ? "suspended"
            : "settled",
        );
      }
      return canReturn(expression.body, inner);
    }
    case "If": {
      const condition = expression.condition;
      const tested =
        condition.kind === "Apply" &&
        (condition.operator === "IsSuspended" || condition.operator === "IsAbrupt") &&
        condition.args[0].kind === "Identifier"
          ? condition.args[0].name
          : undefined;
      return (
        canReturn(expression.consequent) ||
        canReturn(
          expression.alternative,
          tested === undefined ? scope : new Map([...scope, [tested, "settled"]]),
        )
      );
    }
    case "Case":
      return expression.arms.some((arm) => canReturn(arm.body)) || canReturn(expression.other);
    case "Identifier":
      return scope.has(expression.name)
        ? scope.get(expression.name) === "suspended"
        : found.returned.has(expression.name);
    case "Except":
      return canReturn(expression.function);
    case "FieldAccess":
      return expression.field === "c" && canReturn(expression.record);
    case "Record":
      return canReturn(expression.fields.find((field) => field.name === "c")?.value);
    case "Apply":
      return (
        !scope.has(expression.operator) &&
        (found.returned.has(expression.operator) ||
          [...(found.passed.get(expression.operator) ?? [])].some((index) =>
            canReturn(expression.args[index]),
          ))
      );
    default:
      return false;
  }
};

const getSuspendingOperators = (settled: ReadonlySet<string>) => {
  const operators = parseModule(JS_TLA).definitions.filter(
    (definition): definition is OperatorDefinition =>
      definition.kind === "Operator" && !settled.has(definition.name),
  );
  const getScope = (operator: OperatorDefinition, suspended: number) =>
    new Map(
      operator.params.map((param, index): [string, Binding] => [
        param.name,
        index === suspended ? "suspended" : "settled",
      ]),
    );
  const passed = new Map<string, Set<number>>(
    operators.map((operator) => [operator.name, new Set()]),
  );
  const returned = new Set(["Suspend"]);
  const grow = (step: (operator: OperatorDefinition) => boolean) => {
    while (operators.filter(step).length > 0);
  };
  grow((operator) => {
    const indexes = passed.get(operator.name) ?? new Set();
    const size = indexes.size;
    for (const index of operator.params.keys()) {
      const scope = getScope(operator, index);
      if (canReturnSuspension(operator.body, scope, { returned: new Set(), passed })) {
        indexes.add(index);
      }
    }
    return indexes.size > size;
  });
  grow((operator) => {
    if (returned.has(operator.name)) return false;
    const isFound = canReturnSuspension(operator.body, getScope(operator, -1), {
      returned,
      passed,
    });
    if (isFound) returned.add(operator.name);
    return isFound;
  });
  return returned;
};

describe("the steps that suspend a compiled call", () => {
  it("lists every operator of JS.tla that can return a suspension, but those that a loop or another step runs", () => {
    const stackOfSyncResources = "StackMethod";
    const runByLoops = [
      "EvaluateFor",
      "ForDeclarationThen",
      "ForInOf",
      "ForInOfBindThen",
      "ForInOfBody",
      "ForInOfClose",
      "ForInOfHeadThen",
      "ForInOfNextThen",
      "ForInOfStatementThen",
      "IterationEvaluation",
      "LabelledEvaluation",
      "LoopFrom",
      "LoopFromThen",
      "LoopIteration",
      "LoopRun",
      "LoopRunNext",
    ];
    const runBySteps = [
      "AsyncGeneratorYield",
      "AsyncIteratorClose",
      "AsyncYieldThen",
      "Await",
      "AwaitIfAsync",
      "DisposeAwaitedThen",
      "DisposeFrom",
      "DisposeResources",
      "DisposeResultThen",
      "EvaluateYield",
      "ResumeFrame",
      "ResumeFrames",
      "Suspend",
      "UnwrapYieldResumptionThen",
      "Yield",
      "YieldStarInnerThen",
      "YieldStarLoop",
      "YieldStarResumeThen",
      "YieldStarReturnThen",
      "YieldStarYield",
    ];
    expect(
      [...getSuspendingOperators(new Set([...INTERPRETER, stackOfSyncResources]))].toSorted(),
      "Add a new operator to SUSPENDING_STEPS if compiled code calls it. Otherwise add it to runByLoops or runBySteps, whichever calls it.",
    ).toEqual([...SUSPENDING_STEPS, ...runByLoops, ...runBySteps].toSorted());
  });
});
