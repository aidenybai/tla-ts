import { beforeAll, describe, expect, it } from "vite-plus/test";

process.env.TLA_TS_NATIVE = "differential";
let source: typeof import("../../src");
let config: typeof import("../../src/config");
let search: typeof import("../../src/search");
let native: typeof import("../../src/js-tla-native");
let evaluation: typeof import("../../src/evaluate");
beforeAll(async () => {
  source = await import("../../src");
  config = await import("../../src/config");
  search = await import("../../src/search");
  native = await import("../../src/js-tla-native");
  evaluation = await import("../../src/evaluate");
});

const RUNTIME = `---- MODULE Runtime ----
EXTENDS Naturals, Sequences, FiniteSets, TLC
CONSTANTS Empty
Ok(s, v) == [s |-> s, c |-> [type |-> "normal", value |-> v, target |-> Empty]]
IsAbrupt(r) == r.c.type # "normal"
Val(r) == r.c.value
Pick(a, b) == IF a > 0 THEN a ELSE b
Sign(n) == <<IF n > 0 THEN "positive" ELSE "other", n>>
Cases(n) == CASE n = 0 -> "zero" [] n < 0 -> "negative" [] OTHER -> "positive"
Late(a, b) == LET c == a + 1 d == b * 2 IN IF a > 10 THEN c ELSE d
Lazy(a, b) == IF a THEN 1 ELSE b
Then(a, b) == IF a THEN b ELSE 0
RECURSIVE Count(_, _)
Count(n, acc) == IF n = 0 THEN acc ELSE Count(n - 1, acc + 1)
RECURSIVE Tally(_, _)
Tally(n, acc) == IF n = 0 THEN PrintT(acc) ELSE IF n < 0 THEN FALSE ELSE Tally(n - 1, acc + 1)
RECURSIVE Sum(_)
Sum(s) == IF s = <<>> THEN 0 ELSE Head(s) + Sum(Tail(s))
Squares(n) == [i \\in 1..n |-> i * i]
Printed(n) == [i \\in 1..n |-> PrintT(i)]
Evens(S) == {x \\in S : x % 2 = 0}
Doubled(S) == {2 * x : x \\in S}
Least(S) == CHOOSE x \\in S : \\A y \\in S : x <= y
Has(S, n) == \\E x \\in S : x = n
All(S) == \\A x \\in S : x > 0
Bump(r) == [r EXCEPT !.a = @ + 1, !.b[2] = "two"]
Field(r) == r.b[1]
Twice(F(_), x) == F(F(x))
Applied(x) == Twice(LAMBDA y : y + 3, x)
Ignore(F(_), x) == F(1)
Pass(a) == Ignore(LAMBDA y : y + 1, a)
\\* An operator too large for the analysis to read, which then claims none of its parameters.
Huge(n, x) == CASE n = 0 -> x ${Array.from({ length: 6000 }, (_value, index) => `[] n = ${index + 1} -> n`).join(" ")} [] OTHER -> 0
Selected(s) == SelectSeq(s, LAMBDA x : x > 2)
Local(n) == LET Inc(m) == m + n IN Inc(Inc(1))
RECURSIVE Fact(_)
Fact(n) == IF n <= 1 THEN 1 ELSE n * Fact(n - 1)
Kinds(v) == v \\in {"a", "b"}
Result(n) == LET r == Ok(n, n + 1) IN IF IsAbrupt(r) THEN 0 ELSE Val(r)
Domain(f) == DOMAIN f
Pairs(n) == {<<x, y>> : x \\in 1..n, y \\in 1..n}
Records == {[a |-> 1, b |-> "x"], [a |-> 2, b |-> "y"], [a |-> 3, b |-> "z"]}
Named(n) == (CHOOSE r \\in Records : r.a = n).b
Fields == {r.b : r \\in Records}
Large == {r \\in Records : r.a > 1}
\\* Constants that each read the one before twice, which evaluate once each where a read
\\* evaluates them as the interpreter does, and 2^40 times where each read evaluates them again.
D0 == 1
${Array.from({ length: 40 }, (_value, index) => `D${index + 1} == IF D${index} = D${index} THEN 1 ELSE 0`).join("\n")}
Deep(x) == x + D40
OnlyOther(n) == CASE OTHER -> n + 1
\\* Operators nested in ELSE branches that can't make a parameter strict, which an analysis that
\\* reads every branch reads 2^30 times.
Nested(x0, y0) == IF x0 THEN x0 ELSE ${Array.from(
  { length: 30 },
  (_value, index) => 30 - index,
).reduce(
  (inner, level) =>
    `LET L${level}(x${level}, y${level}) == IF x${level} THEN x${level} ELSE ${inner} IN L${level}(x${level - 1}, y${level - 1})`,
  "y30",
)}
====`;

const PREPARED_RUNTIME = {
  name: "Runtime",
  text: RUNTIME,
  tokens: [],
  levels: undefined,
};

const checkCall = async (expression: string, maxSetSize?: number) => {
  const prints: string[] = [];
  const result = await source.check({
    source: `---- MODULE Spec ----
EXTENDS Runtime
VARIABLE v
Init == v = 0 /\\ PrintT(${expression})
Next == UNCHANGED v
====`,
    config: "INIT Init\nNEXT Next\nCONSTANT Empty = Empty",
    preparedModules: [{ ...PREPARED_RUNTIME, module: source.parseModule(RUNTIME) }],
    onPrint: (text) => prints.push(text),
    maxSetSize,
  });
  return [result.status, result.failure?.message, ...prints];
};

describe("JS.tla's operators evaluated natively", () => {
  it.each([
    ["Pick(0, 7)", "7"],
    ["Pick(2, 7)", "2"],
    ["<<Sign(1), Sign(0)>>", '<<<<"positive", 1>>, <<"other", 0>>>>'],
    ["<<Cases(0), Cases(0 - 3), Cases(4)>>", '<<"zero", "negative", "positive">>'],
    ["<<Late(11, 1), Late(1, 4)>>", "<<12, 8>>"],
    ["Lazy(TRUE, 1 \\div 0)", "1"],
    ["Then(FALSE, 1 \\div 0)", "0"],
    ["Count(100000, 0)", "100000"],
    ["Sum(<<1, 2, 3, 4>>)", "10"],
    ["Squares(4)", "<<1, 4, 9, 16>>"],
    ["Evens(1..9)", "{2, 4, 6, 8}"],
    ["Doubled({1, 2, 3})", "{2, 4, 6}"],
    ["Least({5, 3, 9})", "3"],
    [
      "<<Has({1, 2}, 2), Has({1, 2}, 3), All({1, 2}), All({0, 1})>>",
      "<<TRUE, FALSE, TRUE, FALSE>>",
    ],
    ['Bump([a |-> 1, b |-> <<"one", "2">>])', '[a |-> 2, b |-> <<"one", "two">>]'],
    ['Field([a |-> 1, b |-> <<"one">>])', '"one"'],
    ["Applied(1)", "7"],
    ["Pass(1 \\div 0)", "2"],
    ["Huge(7, Ignore(LAMBDA y : y \\div 0, 0))", "7"],
    ["Selected(<<1, 3, 2, 4>>)", "<<3, 4>>"],
    ["Local(5)", "11"],
    ["Fact(10)", "3628800"],
    ['<<Kinds("a"), Kinds("c")>>', "<<TRUE, FALSE>>"],
    ["Result(4)", "5"],
    ["Domain([a |-> 1, b |-> 2])", '{"a", "b"}'],
    ["Cardinality(Pairs(3))", "9"],
    ["Named(2)", '"y"'],
    ["Fields", '{"x", "y", "z"}'],
    ["Large", '{[a |-> 2, b |-> "y"], [a |-> 3, b |-> "z"]}'],
    ["Deep(1)", "2"],
    ["OnlyOther(2)", "3"],
    ["Nested(TRUE, 1 \\div 0)", "TRUE"],
  ])("gives %s as TLC does", async (expression, printed) => {
    expect(await checkCall(expression)).toEqual(["success", undefined, printed]);
  });

  it("builds a function past -maxSetSize natively", async () => {
    const outcome = await checkCall("Printed(12)[12]", 10);
    expect(outcome.slice(0, 14)).toEqual([
      "success",
      undefined,
      ...Array.from({ length: 12 }, (_value, index) => String(index + 1)),
    ]);
  });

  it("prints from a native tail call whose lazy argument grows each turn", async () => {
    expect(await checkCall("Tally(100000, 0)")).toEqual([
      "success",
      undefined,
      "100000",
      "100000",
      "TRUE",
    ]);
  });

  it("fails as TLC does where the TLA+ fails", async () => {
    const outcome = await checkCall("Pick(0, 1 \\div 0)");
    expect(outcome[0]).toBe("error");
    expect(outcome[1]).toContain("The second argument of \\div is 0.");
  });

  it("evaluates each environment's own definitions", () => {
    const environment = search.createCheckEnvironment(
      config.parseConfig("INIT Init\nNEXT Next\nCONSTANT Empty = Empty"),
      {
        source: `---- MODULE Spec ----
EXTENDS Runtime
VARIABLE v
Shown == Result(v)
Init == v = 4
Next == UNCHANGED v
====`,
        preparedModules: [{ ...PREPARED_RUNTIME, module: source.parseModule(RUNTIME) }],
        natives: native.natives,
      },
      () => {},
    ).specification.environment;
    const evaluateShown = (inner: typeof environment) => {
      const shown = inner.definitions.get("Shown@Spec");
      if (shown?.kind !== "Operator") throw new Error("no definition of Shown");
      return evaluation.evaluate(shown.body, {
        environment: inner,
        scope: undefined,
        state: [4],
        next: undefined,
      });
    };
    expect(evaluateShown(environment)).toBe(5);
    const isAbrupt = environment.definitions.get("IsAbrupt@Runtime");
    if (isAbrupt === undefined) throw new Error("no definition of IsAbrupt");
    const copy: typeof environment = {
      ...environment,
      definitions: new Map(environment.definitions).set("Val@Runtime", isAbrupt),
      evaluators: new WeakMap(),
      entryEvaluators: new WeakMap(),
      operatorCodes: new WeakMap(),
      definitionEvaluators: new WeakMap(),
    };
    expect(evaluateShown(copy)).toBe(false);
  });

  it("evaluates the runtime's constant operators natively as the check starts", () => {
    const started = search.createCheckEnvironment(
      config.parseConfig("INIT Init\nNEXT Next\nCONSTANT Empty = Empty"),
      {
        source: `---- MODULE Spec ----
EXTENDS Runtime
VARIABLE v
Counted == Count(10, 0)
Init == v = Counted
Next == UNCHANGED v
====`,
        preparedModules: [{ ...PREPARED_RUNTIME, module: source.parseModule(RUNTIME) }],
        natives: native.natives,
      },
      () => {},
    ).specification;
    search.reportStartup(started, config.parseConfig("INIT Init\nNEXT Next"), undefined);
    expect(
      started.environment.compiler.getNativeOperatorCount(started.environment),
    ).toBeGreaterThan(0);
  });
});
