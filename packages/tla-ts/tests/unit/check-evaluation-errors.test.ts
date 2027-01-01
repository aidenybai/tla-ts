import { describe, expect, it } from "vite-plus/test";
import {
  check,
  type CheckResult,
  formatValue,
  TlaConfigError,
  TlaEvaluationError,
} from "../../src";
import {
  STACK_OVERFLOW_MESSAGE,
  UNEXPECTED_EVAL_EXCEPTION,
  UNEXPECTED_EXCEPTION,
} from "../../src/errors";
import { getExitCode } from "../../src/exit-codes";
import { getOutDegreeSummary } from "../../src/tlc/summary";
import type { TlcVersion } from "../../src/tlc/version";
import {
  checkModule,
  checkSteps,
  formatCallStackLines,
  formatFingerprintLines,
} from "./check-harness";

const getFailureSummary = (result: CheckResult) => [
  result.status,
  result.failure?.trace.map((step) => formatValue(step.state.x)),
  [result.generatedStates, result.distinctStates, result.queuedStates, result.depth],
  result.failure?.exitCode,
];

const ALL_MODULES = "Integers, Sequences, FiniteSets, TLC, Bags, Json";

const getJavaError = (signature: string, message: string) =>
  `Attempted to apply the operator overridden by the Java method\npublic static tlc2.${signature},\nbut it produced the following error:\n${message}`;

const getOverrideMessages = (cases: string[][]) =>
  Promise.all(
    cases.map(
      async (item) =>
        (
          await check({
            source: `---- MODULE M ----\nEXTENDS ${item[0]}\n${item[1]}\nVARIABLE x\nInit == x = 0\nNext == x' = x\n====`,
            config: `INIT Init\nNEXT Next\nCONSTANT ${item[2]}`,
          })
        ).violation?.message,
    ),
  );

describe("evaluation errors match TLC", () => {
  it.each([undefined, 1])(
    "checks each record field's name before its value with coverage %j",
    async (coverage) => {
      const printed: string[] = [];
      const result = await check({
        source:
          '---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == /\\ x = 0\n        /\\ PrintT([first |-> 7, later |-> "v"] \\in [later : 1..2, last : {0}])\n        /\\ PrintT([first |-> "v", later |-> 7] \\in [first : 1..2, last : {0}])\nNext == UNCHANGED x\n====',
        config: "INIT Init\nNEXT Next",
        coverage,
        onPrint: (line) => printed.push(line),
      });
      expect(printed).toEqual(["FALSE"]);
      expect(result.failure?.message).toBe(
        'Attempted to check if the value:\n"v"\nis in the integer interval 1..2',
      );
      expect(result.failure?.trailingOutput).toEqual(["FALSE"]);
    },
  );

  it.each([
    ["PROPERTY State", "<<0>>"],
    ["CONSTRAINT State", "<<0>>"],
    ["ACTION_CONSTRAINT Step", "<<1>>"],
  ])(
    "evaluates the value of %s that isn't a boolean once under coverage, as TLC does",
    async (use, line) => {
      const printed: string[] = [];
      const result = await check({
        source:
          "---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nNext == x < 2 /\\ x' = x + 1\nSpec == Init /\\ [][Next]_x\nState == [a |-> PrintT(<<x>>)]\nStep == [a |-> PrintT(<<x'>>)]\n====",
        config: `SPECIFICATION Spec\n${use}`,
        coverage: 1,
        onPrint: (text) => printed.push(text),
      });
      expect(result.failure?.message).toContain(
        "TLC expected a boolean value, but did not find one.",
      );
      expect([printed, result.failure?.trailingOutput]).toEqual([[line], [line]]);
    },
  );

  it.each([
    ['IF "a" :> 1 THEN 1 ELSE 2', "(a function  of the form (d1 :> e1 @@ ... @@ dN :> eN))"],
    [
      "IF [k \\in 1..2 |-> k] THEN 1 ELSE 2",
      "(a function  of the form (d1 :> e1 @@ ... @@ dN :> eN))",
    ],
    ["IF [a |-> 1] THEN 1 ELSE 2", "(a record)"],
    ["IF <<1, 2>> THEN 1 ELSE 2", "(a tuple)"],
    [
      '1 \\in ("a" :> 1)',
      "Attempted to check if the value:\n1\nis an element of the function [a |-> 1]",
    ],
    [
      "1 \\in [k \\in {} |-> k]",
      "Attempted to check if the value:\n1\nis an element of the function <<>>",
    ],
    ["1 \\in [a |-> 1]", "Attempted to check if element:\n1\nis in the record:\n[a |-> 1]"],
    ["1 \\in <<1>>", "Attempted to check set membership in a tuple value."],
    ['{1, "a"} \\in <<1>>', "Attempted to check set membership in a tuple value."],
  ])("words the function in %s like TLC", async (expression, message) => {
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nNext == x' = x /\\ (${expression}) = TRUE\n====`,
      config: "INIT Init\nNEXT Next",
    });
    expect(result.failure?.message).toContain(message);
  });

  it.each([
    ["[a |-> 1]", "Attempted to check equality of record:\n[a |-> 1]\nwith non-record\n{}"],
    ['"a" :> 1', "Attempted to check equality of the function [a |-> 1] with the value:\n{}"],
    ['"a b" :> 1', 'Attempted to check equality of the function ("a b" :> 1) with the value:\n{}'],
  ])("words a failed comparison of %s with a set like TLC", async (value, message) => {
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS TLC\nVARIABLE x\nInit == x = ${value}\nNext == UNCHANGED x\nInv == x = {}\n====`,
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
    });
    expect(result.failure?.message).toContain(message);
  });

  it.each(["y \\notin [a : Int]", "~([a |-> 1] = y)"])(
    "checks %s on a function on 1..0 as on the equal <<>>, where TLC fails on a non-record",
    async (invariant) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE y\nInit == y = [i \\in 1..0 |-> i]\nNext == UNCHANGED y\nInv == ${invariant}\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      });
      expect([result.status, result.distinctStates]).toEqual(["success", 1]);
    },
  );

  it.each([
    [undefined, "TLCGetSet"],
    ["1.7.4" as const, "TLC"],
  ])(
    "reports a TLCSet key that fails to print as an error of its Java method, as TLC %s does",
    async (version, module) => {
      const result = await check({
        source:
          '---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = TLCSet({1, "a"}, 2)\nNext == UNCHANGED x\n====',
        config: "INIT Init\nNEXT Next",
        version,
      });
      expect([
        result.failure?.message,
        formatFingerprintLines(result) ?? [],
        result.failure?.exitCode,
      ]).toEqual([
        `Attempted to apply the operator overridden by the Java method\npublic static tlc2.value.impl.Value tlc2.module.${module}.TLCSet(tlc2.value.impl.Value,tlc2.value.impl.Value),\nbut it produced the following error:\nAttempted to compare string "a" with non-string:\n1`,
        [],
        75,
      ]);
    },
  );

  it("reports a CASE with no true guard like TLC", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nVARIABLE x\nASSUME CASE 1 = 2 -> 3\nInit == x = 0\nNext == UNCHANGED x\n====",
      config: "INIT Init\nNEXT Next",
    });
    expect(result.violation?.message).toBe(
      "Attempted to evaluate a CASE with no conditions true.\nline 3, col 8 to line 3, col 22 of module M",
    );
  });

  it("reports a CASE with no true guard in the next-state relation like TLC", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nVARIABLE x\nInit == x = 0\nNext == CASE x = 5 -> x' = 0\n  [] x = 6 -> x' = 1\n====",
      config: "INIT Init\nNEXT Next",
    });
    expect(result.failure?.message).toBe(
      "TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: In computing next states, TLC encountered a CASE with no conditions true.\nline 4, col 9 to line 5, col 20 of module M",
    );
    expect(result.failure?.exitCode).toBe(75);
  });

  it("reports the behavior up to a state whose invariant fails to evaluate", async () => {
    const result = await checkSteps(
      "Inv == 1 \\div (2 - x) >= 0",
      "INIT Init\nNEXT Next\nINVARIANT Inv",
    );
    expect(result.failure?.message).toBe(
      "Evaluating invariant Inv failed.\nThe second argument of \\div is 0.",
    );
    expect(getFailureSummary(result)).toEqual(["error", ["0", "1", "2"], [3, 3, 0, 3], 76]);
  });

  it("exits with the invariant's status when ENABLED fails in an invariant of a successor, as TLC does", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nA == (CASE x = 0 -> x' = 1)\nNext == x < 1 /\\ x' = x + 1\nInv == ENABLED A \\/ x > 5\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
    });
    expect(result.failure?.message).toBe(
      "Evaluating invariant Inv failed.\nIn computing ENABLED, TLC encountered a CASE with no conditions true.\nline 5, col 7 to line 5, col 26 of module M",
    );
    expect(getFailureSummary(result)).toEqual(["error", ["0", "1"], [2, 2, 0, 2], 76]);
  });

  it.each([
    [
      "0 \\in [{1} -> {2}]",
      "Attempted to check if \n0\nwhich is not a TLC function value, is in the set of functions:\n{<<2>>}",
    ],
    [
      "0 \\in SUBSET {1}",
      "Attempted to check if the non-enumerable value\n0\nis element of\n{{}, {1}}",
    ],
    [
      "Nat \\in SUBSET {1}",
      "Attempted to check if the non-enumerable value\nNat\nis element of\n{{}, {1}}",
    ],
    ["0 \\in Seq({1})", "Attempted to check if the value:\n0\nis an element of Seq({1})."],
  ])("reports a value that can't be an element of %s like TLC", async (expression, message) => {
    const result = await checkModule(`ASSUME ${expression}`);
    expect(result.violation?.message).toBe(message);
  });

  const recordWithTuple =
    "Attempted to check equality of record:\n[a |-> 1, b |-> 2, c |-> 3]\nwith non-record\n<<0, 0>>";
  it.each([
    ["[f EXCEPT ![J] = 9][J] = 9", "{J, K}", true, recordWithTuple],
    ["[f EXCEPT ![[a |-> 1, b |-> 2, c |-> 3]] = 9][J] = 9", "{J, K}", true, recordWithTuple],
    ["[<<f>> EXCEPT ![1][J] = 9][1][J] = 9", "{J, K}", true, recordWithTuple],
    ["[f EXCEPT ![<<J>>] = 9][<<J>>] = 9", "{<<J>>, <<K>>}", true, recordWithTuple],
    [
      '[f EXCEPT ![J] = Assert(FALSE, "new value")][J] = 9',
      "{J, K}",
      true,
      'The first argument of Assert evaluated to FALSE; the second argument was:\n"new value"',
    ],
    ["[f EXCEPT ![K] = 9][K] = 9", "{J, K}", true, undefined],
    ["[f EXCEPT ![J] = 9][J] = 9", "{J, K}", false, undefined],
  ])(
    "compares the key of %s over the domain %s, sorted first: %s, with each key before it, as TLC's FcnRcdValue#takeExcept does",
    async (expression, domain, isSorted, message) => {
      const result = await checkModule(
        `ASSUME LET J == [a |-> 1, b |-> 2, c |-> 3] K == <<0, 0>> f == [k \\in ${domain} |-> 0] IN ${isSorted ? "DOMAIN f # {} /\\ " : ""}${expression}`,
      );
      expect([result.status, result.violation?.message]).toEqual([
        message === undefined ? "success" : "assumption-violation",
        message,
      ]);
    },
  );

  it.each([
    ["=>", "40, 2", "P => Q when P"],
    ["/\\", "TRUE, 40", "P /\\ Q when Q"],
    ["\\/", "40, FALSE", "P \\/ Q when P"],
    ["<=>", "40, TRUE", "P <=> Q when P or Q was not a boolean."],
  ])(
    "reports %s that an operator argument names at its application, like TLC",
    async (operator, args, form) => {
      const result = await checkModule(
        `Apply(Op(_, _), p, q) == Op(p, q)\nASSUME Apply(${operator}, ${args})`,
      );
      expect(result.violation?.message).toBe(
        `Attempted to evaluate an expression of form ${form}${form.endsWith(".") ? "" : " was\nan integer."}\nline 6, col 26 to line 6, col 33 of module M`,
      );
    },
  );

  it.each([
    [
      "<=>",
      "Applied",
      "P <=> Q when P or Q was not a boolean.",
      "line 5, col 12 to line 5, col 19",
    ],
    ["<=>", "Passed", "P <=> Q when P or Q was not a boolean.", "line 4, col 22 to line 4, col 28"],
    ["=>", "Applied", "P => Q when P was\nan integer.", "line 5, col 12 to line 5, col 19"],
    ["=>", "Passed", "P => Q when P was\nan integer.", "line 4, col 22 to line 4, col 28"],
  ])(
    "reports %s that a LET's INSTANCE substitutes at its application in %s, like TLC",
    async (operator, definition, form, range) => {
      const inner =
        "---- MODULE I ----\nEXTENDS Integers\nCONSTANT Op(_, _)\nTwice(F(_, _), a) == F(a, a)\nApplied == Op(2, 3)\nPassed == Twice(Op, 4)\n====";
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nASSUME LET Sum == INSTANCE I WITH Op <- ${operator} IN Sum!${definition}\n====`,
        config: "",
        loadModule: (name) => (name === "I" ? inner : undefined),
      });
      expect(result.violation?.message).toBe(
        `Attempted to evaluate an expression of form ${form}\n${range} of module I`,
      );
    },
  );

  it.each([
    ["=>", "P => Q when P was\nan integer."],
    ["/\\", "P /\\ Q when P was\nan integer."],
    ["\\/", "P \\/ Q when P was\nan integer."],
    ["<=>", "P <=> Q when P or Q was not a boolean."],
  ])(
    "reports %s that a LET's INSTANCE substitutes at its application when another LET definition reaches it, like TLC",
    async (operator, form) => {
      const inner =
        "---- MODULE I ----\nEXTENDS Integers\nCONSTANT Op(_, _)\nApplied == Op(2, 3)\n====";
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nASSUME LET Sum == INSTANCE I WITH Op <- ${operator}\n           Reached == Sum!Applied\n       IN  Reached\n====`,
        config: "",
        loadModule: (name) => (name === "I" ? inner : undefined),
      });
      expect(result.violation?.message).toBe(
        `Attempted to evaluate an expression of form ${form}\nline 4, col 12 to line 4, col 19 of module I`,
      );
    },
  );

  it.each([
    [
      "\\/",
      "ASSUME Sum!Applied",
      "Attempted to evaluate an expression of form P \\/ Q when P was\nan integer.\nline 5, col 12 to line 5, col 19 of module I",
    ],
    ["=", "ASSUME ~Sum!Applied", undefined],
  ])(
    "applies the built-in %s that a module's INSTANCE substitutes in a definition, where TLC's processConstantDefns throws a NullPointerException",
    async (operator, assumption, message) => {
      const inner =
        "---- MODULE I ----\nEXTENDS Integers\nCONSTANT Op(_, _)\nTwice(F(_, _), a) == F(a, a)\nApplied == Op(2, 3)\nPassed == Twice(Op, 4)\n====";
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nSum == INSTANCE I WITH Op <- ${operator}\n${assumption}\n====`,
        config: "",
        loadModule: (name) => (name === "I" ? inner : undefined),
      });
      expect([result.status, result.violation?.message]).toEqual([
        message === undefined ? "success" : "assumption-violation",
        message,
      ]);
    },
  );

  it.each([
    ["\\E i \\in 1..2147483647 : i = 3", "success"],
    ["\\A i \\in 1..2147483647 : i < 3", "assumption-violation"],
  ])(
    "evaluates %s without allocating the interval, where TLC's Tool#contexts runs out of memory",
    async (assumption, status) => {
      const result = await checkModule(`ASSUME ${assumption}`);
      expect(result.status).toBe(status);
    },
  );

  it.each([
    ["UNCHANGED <<>> /\\ x = 0", ["success", undefined]],
    [
      "x = 0 /\\ UNCHANGED x",
      [
        "error",
        "In evaluation, the identifier x is either undefined or not an operator.\nline 3, col 28 to line 3, col 28 of module M",
      ],
    ],
  ])(
    "evaluates %s in Init as a predicate with no next state, as TLC's Tool#getInitStates does",
    async (init, expected) => {
      const result = await check({
        source: `---- MODULE M ----\nVARIABLE x\nInit == ${init}\nNext == UNCHANGED x\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect([result.status, result.failure?.message]).toEqual(expected);
    },
  );

  it("prints UNION {Nat} in the message of a failed Len, where TLC's UnionValue#toString fails to enumerate it", async () => {
    const result = await checkModule("ASSUME Len(UNION {Nat, Nat}) = 0");
    expect(result.violation?.message).toBe(
      "The argument of Len should be a sequence, but instead it is:\nUNION({Nat})",
    );
  });

  // Deviation from TLC: UnionValue#toString enumerates UNION {Nat} while TLC builds the message, and the enumeration's error replaces the argument error, with exit code 75.
  it.each([
    [
      "Len(UNION {Nat})",
      "The argument of Len should be a sequence, but instead it is:\nUNION({Nat})",
    ],
    [
      "RandomSubset(1, UNION {Nat})",
      "The second argument of RandomSubset should be a a finite set, but instead it is:\nUNION({Nat})",
    ],
    [
      "RandomSetOfSubsets(1, 1, UNION {Nat})",
      "The third argument of RandomSetOfSubsets should be a finite set, but instead it is:\nUNION({Nat})",
    ],
  ])(
    "reports the argument error of %s in Next with its exit code, where TLC's UnionValue#toString fails to enumerate UNION {Nat}",
    async (expression, message) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, Sequences, TLC, Randomization\nVARIABLE x\nInit == x = 0\nNext == x < 2 /\\ x' = x + 1 /\\ PrintT(${expression})\n====`,
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      });
      expect([result.failure?.message, result.failure?.exitCode, result.generatedStates]).toEqual([
        message,
        255,
        1,
      ]);
    },
  );

  it.each([
    [
      "UNION {{Ka1}, {Ku1}, {Kc1}}",
      ["error", "Attempted to check equality of the differently-typed model values a_1 and c_1"],
    ],
    [
      "UNION {{Kc1, Ku1}, {Ka1, Ku1}}",
      ["error", "Attempted to check equality of the differently-typed model values c_1 and a_1"],
    ],
    [
      "UNION {{v} : v \\in {Ka1, Ku1, Kc1}}",
      ["error", "Attempted to check equality of the differently-typed model values a_1 and c_1"],
    ],
    ["UNION {{Ka1, Ka2}, {Ku1}}", ["success", undefined]],
  ])(
    "checks each element of %s against the ones before it as TLC's UnionValue#union does",
    async (value, expected) => {
      const result = await check({
        source: `---- MODULE M ----\nCONSTANTS Ka1, Ku1, Kc1, Ka2\nVARIABLE x\nInit == x = ${value}\nNext == UNCHANGED x\n====`,
        config: "CONSTANTS\nKa1 = a_1\nKu1 = u1\nKc1 = c_1\nKa2 = a_2\nINIT Init\nNEXT Next",
      });
      expect([result.status, result.failure?.message]).toEqual(expected);
    },
  );

  it.each(["[a |-> Len(3), s |-> CASE 1 -> 2]", "[a : Len(3), s : CASE 1 -> 2]"])(
    "evaluates the fields of %s in the order they're written, like TLC",
    async (expression) => {
      const result = await checkModule(`F(s) == s\nASSUME ${expression} = {}`);
      expect(result.violation?.message).toBe(
        "The argument of Len should be a sequence, but instead it is:\n3",
      );
    },
  );

  it("passes an operator whose body is a literal to a Java override as an operator, which TLC passes as the literal", async () => {
    const result = await checkModule("One(a, b) == 1\nASSUME SortSeq(<<2, 1>>, One) = <<>>");
    expect(result.violation?.message).toBe(
      "The second argument of SortSeq should be a boolean function, but instead it is:\n1",
    );
  });

  it("reports a negative count of RandomSubset as its argument error, where TLC passes it to new ValueVec", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers, Randomization\nASSUME RandomSubset(-1, {1}) = {}\n====",
      config: "",
    });
    expect(result.violation?.message).toBe(
      "The first argument of RandomSubset should be a nonnegative integer, but instead it is:\n-1",
    );
  });

  const vmLimitFailure =
    "Attempted to apply the operator overridden by the Java method\npublic static tlc2.value.impl.Value tlc2.module.Randomization.RandomSubset(tlc2.value.impl.Value,tlc2.value.impl.Value),\nbut it produced the following error:\nRequested array size exceeds VM limit";

  it.each([
    ["{}", vmLimitFailure],
    ["1..0", vmLimitFailure],
    ["[{1} -> {}]", vmLimitFailure],
    ["{x \\in 1..3 : x \\div 0 = 1}", "The second argument of \\div is 0."],
  ])(
    "fails to allocate the 2^31 - 2 picks of RandomSubset from %s as TLC's getRandomSubset does",
    async (set, message) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, Randomization\nASSUME RandomSubset(2147483646, ${set}) = {}\n====`,
        config: "",
      });
      expect(result.violation?.message).toBe(message);
    },
  );

  it.each(["(1..2) \\X (1..2147483647)", "[a : 1..2147483646, b : {1}]"])(
    "fails to allocate the elements of an interval in RandomSubset(2, %s) past the JVM's array limit, as IntervalValue#toSetEnum does inside TLC's Java method",
    async (set) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, Randomization\nASSUME RandomSubset(2, ${set}) # {}\n====`,
        config: "",
      });
      expect(result.violation?.message).toBe(vmLimitFailure);
    },
  );

  it.each([
    ["Init == x \\in [1..2147483647 -> {1}]", ["FunctionSet"]],
    [
      "Starts == UNION {[1..n -> {1}] : n \\in {0, 2147483647}}\nInit == x \\in Starts",
      ["Apply", "SetMap", "FunctionSet"],
    ],
  ])(
    "fails to allocate the domain of a function over 1..2^31 - 1 in %s as TLC's SetOfFcnsValue does",
    async (definitions, sources) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\n${definitions}\nNext == UNCHANGED x\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect([
        result.failure?.exitCode,
        result.failure?.fingerprint?.reason,
        result.failure?.fingerprint?.sources.map((source) => source.kind),
      ]).toEqual([75, "Requested array size exceeds VM limit", sources]);
    },
  );

  it("names the sources of the first variable in TLC's order that a replayed successor can't fingerprint, as TLCStateMut#fingerPrint walks them", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nCONSTANT Server\nVARIABLES msgs, pending\nInit == msgs = {} /\\ pending = [s \\in Server |-> 0]\nRequest(s, t) ==\n  LET m == [type |-> SUBSET \"req\", src |-> s, dst |-> t]\n  IN /\\ msgs' = msgs \\cup {m}\n     /\\ pending' = [pending EXCEPT ![s] = m]\nNext == \\E s, t \\in Server : s # t /\\ Request(s, t)\n====",
      config: "CONSTANT Server = {s1, s2}\nINIT Init\nNEXT Next",
    });
    expect(
      result.failure?.fingerprint?.sources.map((source) => {
        const range = source.location.range;
        return (
          range && `${range.start.line}:${range.start.column}-${range.end.line}:${range.end.column}`
        );
      }),
    ).toEqual(["6:12-6:56", "6:22-6:33"]);
  });

  it.each([
    [
      "Init == x = <<Ku1, {v \\in ({Ku1, 1} \\X {Kc1, Ku1}) : v # Ka1}>>\nNext == UNCHANGED x",
      ["Line 5, column 9 to line 5, column 63 in M", "Line 5, column 54 to line 5, column 60 in M"],
    ],
    [
      "Init == x = 0\nNext == x' = <<Ku1, {v \\in ({Ku1, 1} \\X {Kc1, Ku1}) : v # Ka1}>>",
      ["Line 6, column 55 to line 6, column 61 in M"],
    ],
  ])(
    "keeps the frames of a filter that fails as the replay fingerprints a state, as TLC's CallStack#freeze does, for %s",
    async (definitions, frames) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS TLC\nCONSTANTS Ka1, Kc1, Ku1\nVARIABLE x\n${definitions}\n====`,
        config:
          "CONSTANTS\nKc1 = c_1\nKu1 = u1\nKa1 = a_1\nINIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      });
      expect([formatCallStackLines(result), result.failure?.fingerprint?.reason]).toEqual([
        frames,
        "Attempted to check equality of the typed model value a_1 and the non-model value\n<<u1, c_1>>",
      ]);
    },
  );

  it.each([
    [
      '[[a |-> 0, b |-> n] EXCEPT !["a"] = @]',
      "g",
      [
        "Line 5, column 9 to line 5, column 75 in M",
        "Line 5, column 9 to line 5, column 29 in M",
        "Line 5, column 9 to line 5, column 13 in M",
        "Line 5, column 18 to line 5, column 29 in M",
        "Line 5, column 34 to line 5, column 75 in M",
        "Line 7, column 8 to line 7, column 25 in M",
        "Line 7, column 14 to line 7, column 25 in M",
        "Line 7, column 14 to line 7, column 16 in M",
      ],
    ],
    [
      "[[a |-> [c |-> n, d |-> 0], b |-> n] EXCEPT !.a.c = @]",
      "g.a",
      [
        "Line 5, column 9 to line 5, column 91 in M",
        "Line 5, column 9 to line 5, column 29 in M",
        "Line 5, column 9 to line 5, column 13 in M",
        "Line 5, column 18 to line 5, column 29 in M",
        "Line 5, column 34 to line 5, column 91 in M",
        "Line 7, column 8 to line 7, column 29 in M",
        "Line 7, column 16 to line 7, column 29 in M",
        "Line 7, column 16 to line 7, column 20 in M",
      ],
    ],
    [
      "[[a |-> [c |-> n, d |-> 0], b |-> n] EXCEPT !.b = 1, !.a.c = @]",
      "g.a",
      [
        "Line 5, column 9 to line 5, column 100 in M",
        "Line 5, column 9 to line 5, column 29 in M",
        "Line 5, column 9 to line 5, column 13 in M",
        "Line 5, column 18 to line 5, column 29 in M",
        "Line 5, column 34 to line 5, column 100 in M",
        "Line 7, column 8 to line 7, column 29 in M",
        "Line 7, column 16 to line 7, column 29 in M",
        "Line 7, column 16 to line 7, column 20 in M",
      ],
    ],
    [
      "[[a |-> [c |-> n, d |-> 0], b |-> n] EXCEPT !.a = @]",
      "g.a",
      [
        "Line 5, column 9 to line 5, column 89 in M",
        "Line 5, column 9 to line 5, column 29 in M",
        "Line 5, column 9 to line 5, column 13 in M",
        "Line 5, column 18 to line 5, column 29 in M",
        "Line 5, column 34 to line 5, column 89 in M",
        "Line 7, column 8 to line 7, column 29 in M",
        "Line 7, column 16 to line 7, column 29 in M",
        "Line 7, column 16 to line 7, column 20 in M",
        "Line 5, column 46 to line 5, column 63 in M",
      ],
    ],
    [
      "[[a |-> [c |-> n, d |-> 0], b |-> n] EXCEPT !.a.z = 1]",
      "g.a",
      [
        "Line 5, column 9 to line 5, column 91 in M",
        "Line 5, column 9 to line 5, column 29 in M",
        "Line 5, column 9 to line 5, column 13 in M",
        "Line 5, column 18 to line 5, column 29 in M",
        "Line 5, column 34 to line 5, column 91 in M",
        "Line 7, column 8 to line 7, column 29 in M",
        "Line 7, column 16 to line 7, column 29 in M",
        "Line 7, column 16 to line 7, column 20 in M",
        "Line 5, column 46 to line 5, column 63 in M",
      ],
    ],
  ])(
    "gives no source to the records on a path that %s finds, as TLC's takeExcept builds new ones",
    async (except, checked, frames) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nCONSTANTS q\nVARIABLES g, f, n\nInit == n = 0 /\\ f = (q :> n) /\\ g = ${except}\nNext == UNCHANGED <<f, g, n>>\nInv == ${checked} \\in {${checked}} \\cup {f}\n====`,
        config: "CONSTANTS q = q\nINIT Init\nNEXT Next\nINVARIANT Inv",
      });
      expect(formatCallStackLines(result)).toEqual(frames);
    },
  );

  it.each([
    [
      "{{Ku2, Kc1, Ku1}, [f |-> {v \\in ({Ku2, Ka1} \\X {Ka1, Ku2}) : v \\in {Ka1}}]}",
      [
        "Line 5, column 9 to line 5, column 98 in M",
        "Line 5, column 9 to line 5, column 89 in M",
        "Line 5, column 76 to line 5, column 86 in M",
        "Line 5, column 82 to line 5, column 86 in M",
      ],
      "Attempted to compare record:\n[f |-> {v \\in {<<u2, u2>>, <<u2, a_1>>, <<a_1, u2>>, <<a_1, a_1>>} : <expression line 5, col 76 to line 5, col 86 of module M> }]\nwith non-record\n{u2, c_1, u1}",
    ],
    [
      "{{Ku1, Ka1}, {v \\in ({Ku1, Ka1} \\X {Ku1}) : v # Ka1}}",
      [
        "Line 5, column 9 to line 5, column 76 in M",
        "Line 5, column 9 to line 5, column 67 in M",
        "Line 5, column 59 to line 5, column 65 in M",
      ],
      "Attempted to check equality of the typed model value a_1 and the non-model value\n<<a_1, u1>>",
    ],
  ])(
    "drops the fingerprint of a filter that fails as TLC's toString formats it while Init enumerates x \\in %s",
    async (set, frames, reason) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS TLC\nCONSTANTS Ka1, Kc1, Ku1, Ku2\nVARIABLES x, y\nInit == x \\in ${set} /\\ y = 0\nNext == UNCHANGED <<x, y>>\n====`,
        config: "CONSTANTS\nKu2 = u2\nKa1 = a_1\nKc1 = c_1\nKu1 = u1\nINIT Init\nNEXT Next",
      });
      expect([formatCallStackLines(result), result.failure?.fingerprint?.reason]).toEqual([
        frames,
        reason,
      ]);
    },
  );

  it.each([
    [
      "{{s \\in SUBSET {1} : 1 \\div 0 = 1}, {2}}",
      [
        "Line 5, column 35 to line 5, column 46 in M",
        "Line 5, column 35 to line 5, column 42 in M",
      ],
    ],
    [
      "{<<{s \\in SUBSET {1} : 1 \\div 0 = 1}>>, <<{2}>>}",
      [
        "Line 5, column 37 to line 5, column 48 in M",
        "Line 5, column 37 to line 5, column 44 in M",
      ],
    ],
    [
      '[a |-> {{s \\in (SUBSET {1}) \\ {{}} : s > "a"}, {2}}]',
      ["Line 5, column 51 to line 5, column 57 in M"],
    ],
    [
      "<<{{s \\in SUBSET {1} : PrintT(s)}, {2}}, {s \\in SUBSET {1} : 1 \\div 0 = 1}>>",
      [
        "Line 5, column 75 to line 5, column 86 in M",
        "Line 5, column 75 to line 5, column 82 in M",
      ],
    ],
    [
      "<<{{s \\in SUBSET {1} : PrintT(s)}, {2}}, {{s \\in SUBSET {1} : 1 \\div 0 = 1}, {2}}>>",
      [
        "Line 5, column 76 to line 5, column 87 in M",
        "Line 5, column 76 to line 5, column 83 in M",
      ],
    ],
  ])(
    "lists the positions of the predicate that fails once as TLC fingerprints a state with %s",
    async (value, frames) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nInit == x = 0\nNext == x' = ${value}\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect(formatCallStackLines(result)).toEqual(frames);
    },
  );

  it.each(["1..36", "1..2147483647"])(
    "fails to fingerprint SUBSET UNION (%s) at its first element that is no set, as for any interval",
    async (interval) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = SUBSET UNION (${interval})\nNext == x' = x\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect([result.failure?.exitCode, result.failure?.fingerprint?.reason]).toEqual([
        75,
        "Attempted to enumerate UNION(s), but some element of s is nonenumerable.",
      ]);
    },
  );

  it.each([
    ["\\E g \\in UNION (1..4) : x' = g"],
    ["x' = CHOOSE g \\in UNION (1..4) : TRUE"],
    ["x' = 1 /\\ \\A g \\in UNION (1..4) : TRUE"],
  ])(
    "fingerprints a UNION over an interval whose first element is no set in %s, as TLC's UnionValue#elements does",
    async (next) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == ${next}\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect([
        result.failure?.exitCode,
        result.failure?.fingerprint?.reason,
        result.failure?.fingerprint?.sources.map((source) => source.kind),
      ]).toEqual([
        75,
        "Attempted to enumerate UNION(s), but some element of s is nonenumerable.",
        ["Apply"],
      ]);
    },
  );

  it.each(["1..4", "1..2147483647"])(
    "checks membership in UNION (%s) at the interval's first element, as TLC's UnionValue#member does",
    async (interval) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0 /\\ 3 \\notin UNION (${interval})\nNext == x' = x\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect(result.failure?.message).toBe(
        "Attempted to check if the value:\n3\nis an element of the integer 1",
      );
    },
  );

  it.each([
    ["Next == x < 3 /\\ x' = x + 1 /\\ A'", ""],
    ["Next == x < 3 /\\ x' = x + 1\nC == A'", "ACTION_CONSTRAINT C"],
    ["Next == x < 3 /\\ x' = x + 1\nProp == [][A']_x", "PROPERTY Prop"],
  ])(
    "reports the variable a prime reads inside a primed PrintT that SANY levels constant in %s, where TLC throws a NullPointerException",
    async (definitions, config) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nA == PrintT(x')\nInit == x = 0\n${definitions}\n====`,
        config: `INIT Init\nNEXT Next\n${config}`,
      });
      expect([
        result.failure?.message.endsWith(
          "In evaluation, the identifier x is either undefined or not an operator.\nline 4, col 13 to line 4, col 13 of module M",
        ),
        result.failure?.exitCode,
      ]).toEqual([true, 75]);
    },
  );

  it("holds the $Tuple of an EXCEPT selector with two arguments in the call stack, as SANY builds and TLC evaluates it", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLES g, c\nInit == g = [r \\in 0..2, k \\in 0..3 |-> 0] /\\ c = <<0, 0>>\nNext == g' = [g EXCEPT ![c[0], c[2]] = 1 - @] /\\ UNCHANGED c\n====",
      config: "INIT Init\nNEXT Next",
    });
    expect(formatCallStackLines(result)).toEqual([
      "Line 5, column 9 to line 5, column 60 in M",
      "Line 5, column 9 to line 5, column 45 in M",
      "Line 5, column 14 to line 5, column 45 in M",
      "Line 5, column 25 to line 5, column 36 in M",
      "Line 5, column 26 to line 5, column 29 in M",
    ]);
  });

  it("pops the frames of an initial predicate that fails to allocate a constant's function set, as TLC's CallStackTool does for an OutOfMemoryError", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nStarts == [1..2147483647 -> {1}]\nInit == x \\in Starts\nNext == UNCHANGED x\n====",
      config: "INIT Init\nNEXT Next",
    });
    expect([
      result.failure?.message,
      formatCallStackLines(result),
      result.failure?.fingerprint,
    ]).toEqual(["Requested array size exceeds VM limit", [], undefined]);
  });

  it("draws each element of a set once for RandomSubset with more picks than elements, as TLC's full-period generator does", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers, Randomization\nASSUME RandomSubset(1000000000, {1, 2}) = {1, 2}\n====",
      config: "",
    });
    expect(result.violation).toBeUndefined();
  });

  it("evaluates a record's fields in an invariant in the order they're written, like TLC", async () => {
    const result = await checkSteps(
      "F(s) == s\nInv == [a |-> 1 \\div x, s |-> CASE x -> 2] = 1",
      "INIT Init\nNEXT Next\nINVARIANT Inv",
    );
    expect(result.failure?.message).toBe("The second argument of \\div is 0.");
  });

  it("compares a value with the elements of a constant definition's set like TLC", async () => {
    const result = await checkModule(
      "S == {<<y>> : y \\in {1, 2, 3, 4}}\nASSUME [<<y>> \\in S |-> y + 1][2] = 3",
    );
    expect(result.violation?.message).toBe(
      "Attempted to compare integer 2 with non-integer:\n<<3>>",
    );
  });

  it("counts the states that the replay of a failed invariant adds", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nCONSTANTS Nodes\nVARIABLES nodeState\nLegalSets == {{}}\nTypeOK == nodeState \\in [Nodes -> [set: LegalSets]]\nInit == nodeState = [n \\in Nodes |-> [set |-> {}]]\nNext == \\E n \\in Nodes : nodeState' = [nodeState EXCEPT ![n].set = 1]\n====",
      config:
        "CONSTANT Nodes = {A, B}\nINIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE\nINVARIANT TypeOK",
    });
    expect(result.failure?.message).toBe(
      "Evaluating invariant TypeOK failed.\nAttempted to compare integer 1 with non-integer:\n{}",
    );
    expect(result.failure?.fingerprint?.sources.map((source) => source.kind)).toEqual([
      "FunctionSet",
      "RecordSet",
    ]);
    expect([result.distinctStates, result.failure?.exitCode]).toEqual([3, 75]);
  });

  it.each([
    [
      "the value of a variable",
      'VARIABLES n, a, b, c\nvars == <<n, a, b, c>>\nInit == n = 0 /\\ a = 0 /\\ b = {1, 2} /\\ c = <<0, "a">>\nA1 == n < 2 /\\ n\' = n + 1 /\\ a\' = (IF (CASE 2 = 0 -> a [] 2 = 1 -> 1 [] OTHER -> 0) > (n * c[1]) THEN (CASE 2 = 0 -> a [] 2 = 1 -> 1 [] OTHER -> 0) ELSE (n * c[1])) /\\ b\' = {k \\in b : k > 1} /\\ c\' = <<c[1], (IF c[2] = "a" THEN "b" ELSE "a")>>\nA2 == \\E i \\in 0..2 : n < 2 /\\ n\' = n + 1 /\\ a\' = ((1 + 0) - (IF i > n THEN i ELSE n)) /\\ b\' = (b \\cup {n}) /\\ c\' = <<c[1], (IF c[2] = "a" THEN "b" ELSE "a")>>\nA3 == n < 2 /\\ n\' = n + 1 /\\ a\' = (a - c[1]) /\\ c\' = (IF n = 1 THEN <<c[1], c[1]>> ELSE c) /\\ UNCHANGED <<b>>\nNext == A1 \\/ A2 \\/ A3\nSpec == Init /\\ [][Next]_vars /\\ SF_vars(Next) /\\ WF_<<n, a>>(A3)\nProp1 == [][((0 + a) < (Cardinality(b) * 2)) => ((0 + a) < (Cardinality(b) * 2))\']_n\nProp2 == ((c[1] < Cardinality(b)) ~> ((CHOOSE k1 \\in 0..3 : k1 >= (Cardinality(b)) % 4) = (Cardinality(b) - 3)))',
      'Attempted to check equality of integer 0 with non-integer:\n"a"',
    ],
    [
      "a field of a variable",
      "VARIABLES n, a, b, c\nvars == <<n, a, b, c>>\nInit == n = 0 /\\ a = [q |-> {1}, p |-> 2] /\\ b = {1, 2} /\\ c = \"a\"\nA1 == \\E i \\in 0..2, j \\in {0, 2} : n < 4 /\\ n' = n + 1 /\\ b' = (b \\cap 0..1) /\\ UNCHANGED <<a, c>>\nA2 == \\E i \\in 0..2, j \\in {0, 2} : n < 4 /\\ n' = n + 1 /\\ a' = [a EXCEPT !.q = (IF Cardinality(a.q) > 1 THEN {} ELSE a.q \\cup {(Cardinality(b)) % 3})] /\\ c' = (IF c = \"a\" THEN \"b\" ELSE \"a\") /\\ UNCHANGED <<b>>\nA3 == \\E i \\in 0..2, j \\in {0, 2} : n < 4 /\\ n' = n + 1 /\\ a' = (IF n = 1 THEN [a EXCEPT !.q = <<>>] ELSE [a EXCEPT !.p = (Cardinality(b)) % 4]) /\\ b' = {(k + 1) % 6 : k \\in b} /\\ UNCHANGED <<c>>\nNext == A1 \\/ A2 \\/ A3\nSpec == Init /\\ [][Next]_vars /\\ SF_n(Next)\nProp1 == ((n = 0) ~> (n > 0))\nProp2 == []<>(n > 2)",
      "Attempted to check equality of the function <<>> with the value:\n{1}",
    ],
  ])(
    "reports the FingerprintException of comparing %s as TLC replays a step that fails its liveness check into a new SetOfStates",
    async (_kind, definitions, reason) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, Sequences, FiniteSets, TLC\n${definitions}\n====`,
        config: "SPECIFICATION Spec\nPROPERTY Prop1 Prop2\nCHECK_DEADLOCK FALSE",
      });
      expect([
        result.failure?.exitCode,
        result.failure?.fingerprint?.reason,
        result.failure?.fingerprint?.sources.map((source) => source.kind),
      ]).toEqual([75, reason, ["Tuple"]]);
    },
  );

  it.each([
    ["\\E n \\in ({1} \\cup 2) : x' = n", ["Apply"]],
    ["x' = x /\\ \\A n \\in ({1} \\cup 2) : TRUE", ["Apply"]],
    ["x' = CHOOSE n \\in ({1} \\cup 2) : TRUE", ["Apply"]],
    ["x' = Cardinality({n + 1 : n \\in ({1} \\cup 2)})", ["Apply"]],
    ["x' \\in ({1} \\cup 2)", ["Apply"]],
    ["x' \\in {1} \\cup ({1} \\cup 2)", ["Apply", "Apply"]],
    ["x' \\in UNION {Nat}", ["Apply"]],
    ["x' = Cardinality({n \\in ({1} \\cup 2) : TRUE})", undefined],
  ])(
    "reports the sources of a set the replay of %s fails to enumerate like TLC",
    async (next, sources) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, FiniteSets\nVARIABLE x\nInit == x = 0\nNext == ${next}\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect(result.failure?.fingerprint?.sources.map((source) => source.kind)).toEqual(sources);
    },
  );

  it.each([
    [
      "an initial state",
      "Init == x = 1 /\\ x \\subseteq {1} /\\ y = 0\nNext == UNCHANGED <<x, y>>",
      "",
      "line 4, col 30 to line 4, col 32 of module M",
    ],
    [
      "a next state",
      "Init == x = 0 /\\ y = 0\nNext == x' = 1 /\\ x' \\subseteq {1} /\\ y' = y",
      "TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: ",
      "line 5, col 32 to line 5, col 34 of module M",
    ],
    [
      "a next state that an operator parameter names",
      "Init == x = 0 /\\ y = 0\nOp(v) == v' = 1 /\\ v' \\subseteq {1}\nNext == Op(x) /\\ y' = y",
      "TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: ",
      "line 5, col 33 to line 5, col 35 of module M",
    ],
  ])(
    "fails like TLC's SubsetValue#member when a bound variable of %s isn't a set",
    async (_state, definitions, prefix, source) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLES x, y\n${definitions}\n====`,
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      });
      expect([result.failure?.message, formatFingerprintLines(result)]).toEqual([
        `${prefix}Attempted to check if the non-enumerable value\n1\nis element of\n{{}, {1}}`,
        [source],
      ]);
    },
  );

  it.each([
    ["UNION {Nat}", ["line 5, col 51 to line 5, col 61 of module M"]],
    ["SUBSET {Nat}", ["line 5, col 51 to line 5, col 62 of module M"]],
    ["[{0} -> {Nat}]", ["line 5, col 51 to line 5, col 64 of module M"]],
    [
      "SUBSET {[a |-> Nat]}",
      [
        "line 5, col 51 to line 5, col 70 of module M",
        "line 5, col 59 to line 5, col 69 of module M",
      ],
    ],
    ["Seq({Nat})", undefined],
    ["[s \\in {{}, {Nat}} |-> IF s = {} THEN Nat ELSE 0]", undefined],
  ])(
    "reports the sources of the values TLC fingerprints down to the one that fails in %s",
    async (value, sources) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, Sequences\nVARIABLE x, y\nInit == x = 0 /\\ y = 0\nNext == x < 3 /\\ x' = x + 1 /\\ y' = IF x = 1 THEN ${value} ELSE 0\nInv == x < 3\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      });
      expect(formatFingerprintLines(result)).toEqual(sources);
    },
  );

  it.each([
    ["{Kc2, Ka3, Kc1, Ku2}", "a_1 and c_2", undefined],
    ["[f |-> {Kc2, Ka3, Kc1}]", "a_1 and c_2", undefined],
    ["{{Ka3, Kc1}, {Ku2}}", "c_1 and a_1", ["line 7, col 27 to line 7, col 31 of module M"]],
    [
      "[f |-> {Kc1, Kd1}, g |-> Ka3]",
      "d_1 and c_1",
      ["line 7, col 21 to line 7, col 30 of module M"],
    ],
  ])(
    "reports the sources TLC's TLCStateMut#fingerPrint holds when a replayed %s fails to sort under a symmetry",
    async (value, models, sources) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS TLC\nCONSTANTS Ka1, Ka3, Kc1, Kc2, Ku2, Kd1\nVARIABLE x\nSym == Permutations({Ka1, Ka3})\nInit == x = 0\nNext == x' = ${value}\n====`,
        config:
          "CONSTANTS\nKc2 = c_2\nKc1 = c_1\nKu2 = u2\nKa3 = a_3\nKa1 = a_1\nKd1 = d_1\nINIT Init\nNEXT Next\nSYMMETRY Sym",
      });
      expect([
        result.failure?.message,
        formatFingerprintLines(result),
        formatCallStackLines(result),
      ]).toEqual([
        `${UNEXPECTED_EXCEPTION}Attempted to compare the differently-typed model values ${models}`,
        sources,
        [],
      ]);
    },
  );

  it.each([
    [
      "<<{Ka1, Ka2, Kc2}, Kc1>>",
      [
        "line 7, col 14 to line 7, col 37 of module M",
        "line 7, col 16 to line 7, col 30 of module M",
      ],
    ],
    [
      "[f |-> {Ka1, Ka2, Kc2}, g |-> Kc1]",
      [
        "line 7, col 14 to line 7, col 47 of module M",
        "line 7, col 21 to line 7, col 35 of module M",
      ],
    ],
    [
      "<<<<{Ka1, Ka2, Kc2}>>, Kc1>>",
      [
        "line 7, col 14 to line 7, col 41 of module M",
        "line 7, col 16 to line 7, col 34 of module M",
        "line 7, col 18 to line 7, col 32 of module M",
      ],
    ],
    [
      "{<<{Ka1, Ka2, Kc2}, Kc1>>}",
      [
        "line 7, col 14 to line 7, col 39 of module M",
        "line 7, col 15 to line 7, col 38 of module M",
        "line 7, col 17 to line 7, col 31 of module M",
      ],
    ],
  ])(
    "reports the sources of a replayed %s that a symmetry leaves in place, as TLC's compareTo of each value holding the failing set does",
    async (value, sources) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS TLC\nCONSTANTS Ka1, Ka2, Kc1, Kc2, Ku1, Ku2\nVARIABLE x\nSym == Permutations({Ka1, Ku1, Ku2})\nInit == x = 0\nNext == x' = ${value}\n====`,
        config:
          "CONSTANTS\nKc2 = c_2\nKa2 = a_2\nKa1 = a_1\nKu2 = u2\nKc1 = c_1\nKu1 = u1\nINIT Init\nNEXT Next\nSYMMETRY Sym",
      });
      expect([result.failure?.message, formatFingerprintLines(result)]).toEqual([
        `${UNEXPECTED_EXCEPTION}Attempted to compare the differently-typed model values c_2 and a_1`,
        sources,
      ]);
    },
  );

  it.each([
    [
      "<<Ku1, {v \\in ({Kc1} \\X {Ka1, Kc2}) : v # Ku1}>>",
      "c_2 and a_1",
      [
        "line 7, col 14 to line 7, col 61 of module M",
        "line 7, col 29 to line 7, col 47 of module M",
        "line 7, col 38 to line 7, col 47 of module M",
      ],
    ],
    [
      '{{v \\in ({Ku1} \\X {Ka1, Kc1}) : v # <<"s", Kc1>>}, {Kc1, Ka1}}',
      "c_1 and a_1",
      [
        "line 7, col 14 to line 7, col 75 of module M",
        "line 7, col 23 to line 7, col 41 of module M",
        "line 7, col 32 to line 7, col 41 of module M",
      ],
    ],
    [
      "[f |-> {v \\in ({Kc1} \\X {Ka1, Kc2}) : v # Ku1}]",
      "c_2 and a_1",
      [
        "line 7, col 14 to line 7, col 60 of module M",
        "line 7, col 29 to line 7, col 47 of module M",
        "line 7, col 38 to line 7, col 47 of module M",
      ],
    ],
  ])(
    "reports the sources of a replayed %s whose filter fails as a symmetry permutes it, as TLC's permute of each value holding it does",
    async (value, models, sources) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS TLC\nCONSTANTS Ka1, Ka2, Kc1, Kc2, Ku1\nVARIABLE x\nSym == Permutations({Ka2, Ku1})\nInit == x = 0\nNext == x' = ${value}\n====`,
        config:
          "CONSTANTS\nKc2 = c_2\nKa2 = a_2\nKa1 = a_1\nKu1 = u1\nKc1 = c_1\nINIT Init\nNEXT Next\nSYMMETRY Sym",
      });
      expect([result.failure?.message, formatFingerprintLines(result)]).toEqual([
        `${UNEXPECTED_EXCEPTION}Attempted to compare the differently-typed model values ${models}`,
        sources,
      ]);
    },
  );

  it.each([
    [
      "[f |-> [v \\in {Kc1, Ku3} |-> v]]",
      "CONSTANTS Ka1, Kc1, Ku3\nVARIABLE x\nSym == Permutations({Ka1, Ku3})",
      "CONSTANTS\nKu3 = u3\nKc1 = c_1\nKa1 = a_1",
      "a_1 and c_1",
    ],
    [
      "<<SUBSET {Ku1, Kc1}>>",
      "CONSTANTS Ka1, Kc1, Ku1\nVARIABLE x\nSym == Permutations({Ku1, Ka1})",
      "CONSTANTS\nKu1 = u1\nKc1 = c_1\nKa1 = a_1",
      "c_1 and a_1",
    ],
  ])(
    "reports no source for a replayed %s whose permuted value fails to sort, as TLC sorts that new value in compareTo",
    async (value, declarations, constants, models) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS TLC\n${declarations}\nInit == x = 0\nNext == x' = ${value}\n====`,
        config: `${constants}\nINIT Init\nNEXT Next\nSYMMETRY Sym`,
      });
      expect([
        result.failure?.message,
        formatFingerprintLines(result),
        formatCallStackLines(result),
      ]).toEqual([
        `${UNEXPECTED_EXCEPTION}Attempted to compare the differently-typed model values ${models}`,
        undefined,
        [],
      ]);
    },
  );

  it("reports each value holding a set that fails to sort as TLC's deepNormalize walks a state before it evaluates the VIEW", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals, TLC\nCONSTANTS Ka1, Kc1, Kc2, Ku1, Ku2, Ku3\nVARIABLES x, y\nInit == x \\in {Ku1, Kc1, Ku3} /\\ y = 0\nNext == y < 2 /\\ y' = y + 1 /\\ x' \\in {x, [f |-> Kc1, g |-> {Kc2, Ka1, Ku1, Ku2}]}\nSym == Permutations({Kc1, Ku1})\nView == x\n====",
      config:
        "CONSTANTS\nKu1 = u1\nKu3 = u3\nKc1 = c_1\nKa1 = a_1\nKu2 = u2\nKc2 = c_2\nINIT Init\nNEXT Next\nSYMMETRY Sym\nVIEW View",
    });
    expect([result.failure?.message, formatFingerprintLines(result)]).toEqual([
      `${UNEXPECTED_EXCEPTION}Attempted to compare the differently-typed model values a_1 and c_2`,
      [
        "line 6, col 43 to line 6, col 81 of module M",
        "line 6, col 61 to line 6, col 80 of module M",
      ],
    ]);
  });

  it("reports the set a permuted record keeps as TLC's compareTo does when a set it is compared with fails to sort", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals, TLC\nCONSTANTS Ka2, Kc1, Ku1, Ku2\nVARIABLES x, y\nInit == x = [f |-> Ka2, g |-> {Ku1}] /\\ y = 0\nNext == y < 1 /\\ y' = y + 1 /\\ x' = [x EXCEPT !.g = {Ku1, Kc1}]\nSym == Permutations({Ku1, Ka2, Ku2})\n====",
      config:
        "CONSTANTS\nKu2 = u2\nKc1 = c_1\nKu1 = u1\nKa2 = a_2\nINIT Init\nNEXT Next\nSYMMETRY Sym\nCHECK_DEADLOCK FALSE",
    });
    expect([result.failure?.message, formatFingerprintLines(result)]).toEqual([
      `${UNEXPECTED_EXCEPTION}Attempted to compare the differently-typed model values c_1 and a_2`,
      ["line 6, col 53 to line 6, col 62 of module M"],
    ]);
  });

  it("sorts a permuted set before the set it is compared with, as TLC's SetEnumValue#compareTo does, so Init's replay keeps its frames", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS TLC\nCONSTANTS Ka2, Kc1, Ku2, Ku3\nVARIABLES x, y\nInit == x = {{Kc1}, {Ku2}} /\\ y = 0\nNext == UNCHANGED <<x, y>>\nSym == Permutations({Ku3, Ka2, Ku2})\n====",
      config:
        "CONSTANTS\nKu3 = u3\nKu2 = u2\nKc1 = c_1\nKa2 = a_2\nINIT Init\nNEXT Next\nSYMMETRY Sym",
    });
    expect([
      result.failure?.message,
      formatCallStackLines(result),
      result.failure?.fingerprint,
    ]).toEqual([
      "Attempted to compare the differently-typed model values a_2 and c_1",
      [
        "Line 5, column 9 to line 5, column 35 in M",
        "Line 5, column 9 to line 5, column 26 in M",
        "Line 5, column 31 to line 5, column 35 in M",
      ],
      undefined,
    ]);
  });

  it.each([
    [
      'Request(s) ==\n  LET m == [type |-> SUBSET "req", src |-> s]\n  IN msgs\' = msgs \\cup {m}\nNext == \\E s \\in {1, 2} : Request(s)',
      [
        "line 6, col 14 to line 6, col 26 of module M",
        "line 5, col 12 to line 5, col 45 of module M",
        "line 5, col 22 to line 5, col 33 of module M",
      ],
    ],
    [
      'Next == \\E s \\in {1, 2} : LET m == [type |-> SUBSET "req", src |-> s] IN msgs\' = msgs \\cup {m}',
      [
        "line 4, col 82 to line 4, col 94 of module M",
        "line 4, col 36 to line 4, col 69 of module M",
        "line 4, col 46 to line 4, col 57 of module M",
      ],
    ],
  ])(
    "reports the sources of a LET value in a failed successor, which TLC's Tool#getActions leaves unbound and builds again: %s",
    async (definitions, sources) => {
      const result = await check({
        source: `---- MODULE M ----\nVARIABLE msgs\nInit == msgs = {}\n${definitions}\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect(formatFingerprintLines(result)).toEqual(sources);
    },
  );

  it.each([
    [
      '[c : {"a", "b"}, a : b]',
      [
        "line 5, col 48 to line 5, col 74 of module M",
        "line 6, col 20 to line 6, col 42 of module M",
        "line 5, col 48 to line 5, col 74 of module M",
      ],
    ],
    [
      '[c : {"a", "b"}, a : {b}]',
      [
        "line 5, col 48 to line 5, col 74 of module M",
        "line 6, col 20 to line 6, col 44 of module M",
        "line 6, col 41 to line 6, col 43 of module M",
        "line 5, col 48 to line 5, col 74 of module M",
      ],
    ],
    [
      '{r \\in [c : {"a", "b"}, a : b] : TRUE}',
      [
        "line 5, col 48 to line 5, col 74 of module M",
        "line 6, col 27 to line 6, col 49 of module M",
        "line 5, col 48 to line 5, col 74 of module M",
      ],
    ],
  ])(
    "reports b again when b \\subseteq %s fails inside the set b, as TLC's catches on each value method do",
    async (set, sources) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE b\nInit == b = {}\nNext == \\E c \\in {"a", "b"}, a \\in 0..2 : b' = b \\cup {[c |-> c, a |-> a]}\nInv == b \\subseteq ${set}\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      });
      expect(formatFingerprintLines(result)).toEqual(sources);
    },
  );

  it.each([
    ["a \\cap {1, 2}", 26, 31],
    ["a \\ {3}", 20, 25],
  ])(
    "leaves the source of %s off the set it keeps whole, as TLC's \\cap and \\ return a new value",
    async (operation, end, start) => {
      const result = await check({
        source: `---- MODULE M ----\nVARIABLES a, b\nInit == a = {1, 2} /\\ b = {}\nNext == a' = ${operation} /\\ b' = a \\ {[k |-> 1]}\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect(formatCallStackLines(result)).toEqual([
        `Line 4, column 9 to line 4, column ${start + 19} in M`,
        `Line 4, column 9 to line 4, column ${end} in M`,
        `Line 4, column ${start} to line 4, column ${start + 19} in M`,
        `Line 4, column ${start + 5} to line 4, column ${start + 19} in M`,
        `Line 4, column ${start + 9} to line 4, column ${start + 19} in M`,
        `Line 4, column ${start + 10} to line 4, column ${start + 18} in M`,
      ]);
    },
  );

  it.each([
    [
      "<<>>",
      "57",
      ["Line 4, column 26 to line 4, column 29 in M"],
      ["line 4, col 26 to line 4, col 29 of module M"],
    ],
    ["<<1>>", "58", [], undefined],
    ["[n \\in {} |-> 0]", "69", [], undefined],
  ])(
    "fingerprints the result of SortSeq(%s) only when TLC returns the tuple it was given",
    async (sequence, end, sourceFrames, sources) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0 /\\ SortSeq(${sequence}, LAMBDA a, b : a < b) = {1}\nNext == UNCHANGED x\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect(formatCallStackLines(result)).toEqual([
        `Line 4, column 9 to line 4, column ${end} in M`,
        "Line 4, column 9 to line 4, column 13 in M",
        `Line 4, column 18 to line 4, column ${end} in M`,
        ...sourceFrames,
      ]);
      expect(formatFingerprintLines(result)).toEqual(sources);
    },
  );

  it.each([
    [
      "(<<1>> :> 2)[1]",
      "UNCHANGED x",
      "Attempted to check equality of the function <<1>> with the value:\n1",
      ["line 4, col 14 to line 4, col 18 of module M"],
      [
        "Line 4, column 9 to line 4, column 27 in M",
        "Line 4, column 13 to line 4, column 27 in M",
        "Line 4, column 14 to line 4, column 18 in M",
      ],
    ],
    [
      "[(<<1>> :> 2) EXCEPT ![1] = 3]",
      "UNCHANGED x",
      "Attempted to check equality of the function <<1>> with the value:\n1",
      ["line 4, col 15 to line 4, col 19 of module M"],
      [
        "Line 4, column 9 to line 4, column 42 in M",
        "Line 4, column 13 to line 4, column 42 in M",
        "Line 4, column 15 to line 4, column 19 in M",
      ],
    ],
    [
      "({1} :> 2)[1]",
      "UNCHANGED x",
      "Attempted to check equality of the set {1} with the value:\n1",
      ["line 4, col 14 to line 4, col 16 of module M"],
      [
        "Line 4, column 9 to line 4, column 25 in M",
        "Line 4, column 13 to line 4, column 25 in M",
        "Line 4, column 14 to line 4, column 16 in M",
      ],
    ],
    [
      "([a |-> 1] :> 2)[1]",
      "UNCHANGED x",
      "Attempted to check equality of record:\n[a |-> 1]\nwith non-record\n1",
      ["line 4, col 14 to line 4, col 22 of module M"],
      [
        "Line 4, column 9 to line 4, column 31 in M",
        "Line 4, column 13 to line 4, column 31 in M",
        "Line 4, column 14 to line 4, column 22 in M",
      ],
    ],
    [
      "(1 :> 2)[<<1>>]",
      "UNCHANGED x",
      "Attempted to check equality of integer 1 with non-integer:\n<<1>>",
      undefined,
      ["Line 4, column 9 to line 4, column 27 in M", "Line 4, column 13 to line 4, column 27 in M"],
    ],
    [
      "((1 :> 3) @@ (<<1>> :> 2))[2]",
      "UNCHANGED x",
      "Attempted to apply the operator overridden by the Java method\npublic static tlc2.value.impl.Value tlc2.module.TLC.CombineFcn(tlc2.value.impl.Value,tlc2.value.impl.Value),\nbut it produced the following error:\nAttempted to check equality of the function <<1>> with the value:\n1",
      undefined,
      [
        "Line 4, column 9 to line 4, column 41 in M",
        "Line 4, column 13 to line 4, column 41 in M",
        "Line 4, column 14 to line 4, column 37 in M",
      ],
    ],
    [
      "(<<1>> :> 2)",
      "x' = x[1]",
      `${UNEXPECTED_EXCEPTION}Attempted to check equality of the function <<1>> with the value:\n1`,
      undefined,
      ["Line 5, column 9 to line 5, column 17 in M", "Line 5, column 14 to line 5, column 17 in M"],
    ],
    [
      "(<<1>> :> 2)",
      "x' = [x EXCEPT ![1] = 3]",
      `${UNEXPECTED_EXCEPTION}Attempted to check equality of the function <<1>> with the value:\n1`,
      undefined,
      ["Line 5, column 9 to line 5, column 32 in M", "Line 5, column 14 to line 5, column 32 in M"],
    ],
  ])(
    "blames the domain element of x = %s with Next == %s only where FcnRcdValue#select compares a sourced element, like TLC",
    async (init, next, message, sources, callStack) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS TLC\nVARIABLE x\nInit == x = ${init}\nNext == ${next}\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect([
        result.failure?.message,
        formatFingerprintLines(result),
        formatCallStackLines(result),
        result.failure?.exitCode,
      ]).toEqual([message, sources, callStack, 75]);
    },
  );

  it.each([
    ["({1} \\X {2}) \\ {0}", ["line 5, col 33 to line 5, col 35 of module M"]],
    ["[a : {1}] \\ {0}", ["line 5, col 30 to line 5, col 32 of module M"]],
    [
      "SUBSET (({1} \\X {2}) \\cup {0})",
      [
        "line 5, col 18 to line 5, col 47 of module M",
        "line 5, col 26 to line 5, col 46 of module M",
      ],
    ],
  ])(
    "blames %s for a failed comparison under -coverage only where TLC sizes it, not where TLC reads its elements",
    async (set, sources) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == \\E q \\in ${set} : x' = 1\n====`,
        config: "INIT Init\nNEXT Next",
        coverage: 1,
      });
      expect(formatFingerprintLines(result)).toEqual(sources);
    },
  );

  it.each<[string, string[]]>([
    [
      "\\E q \\in (SUBSET [{{1}, 2} -> {3}]) \\cup {4} : TRUE",
      [
        "Line 5, column 9 to line 5, column 69 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 69 in M",
        "Line 5, column 28 to line 5, column 62 in M",
        "Line 5, column 29 to line 5, column 52 in M",
        "Line 5, column 36 to line 5, column 52 in M",
        "Line 5, column 37 to line 5, column 44 in M",
      ],
    ],
    [
      "((SUBSET [{{1}, 2} -> {3}]) \\ {4}) # {}",
      [
        "Line 5, column 9 to line 5, column 57 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 57 in M",
        "Line 5, column 20 to line 5, column 51 in M",
        "Line 5, column 21 to line 5, column 44 in M",
        "Line 5, column 28 to line 5, column 44 in M",
        "Line 5, column 29 to line 5, column 36 in M",
      ],
    ],
    [
      "\\E q \\in {1} \\X ((SUBSET [{{1}, 2} -> {3}]) \\cup {4}) : TRUE",
      [
        "Line 5, column 9 to line 5, column 78 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 78 in M",
        "Line 5, column 28 to line 5, column 71 in M",
        "Line 5, column 36 to line 5, column 70 in M",
        "Line 5, column 37 to line 5, column 60 in M",
        "Line 5, column 44 to line 5, column 60 in M",
        "Line 5, column 45 to line 5, column 52 in M",
      ],
    ],
    [
      "\\E q \\in {w \\in (SUBSET [{{1}, 2} -> {3}]) \\cup {4} : TRUE} : TRUE",
      [
        "Line 5, column 9 to line 5, column 84 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 84 in M",
        "Line 5, column 35 to line 5, column 69 in M",
        "Line 5, column 36 to line 5, column 59 in M",
        "Line 5, column 43 to line 5, column 59 in M",
        "Line 5, column 44 to line 5, column 51 in M",
      ],
    ],
    [
      "\\E q \\in UNION {SUBSET [{{1}, 2} -> {3}]} : TRUE",
      [
        "Line 5, column 9 to line 5, column 66 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 66 in M",
        "Line 5, column 28 to line 5, column 59 in M",
        "Line 5, column 35 to line 5, column 58 in M",
        "Line 5, column 42 to line 5, column 58 in M",
        "Line 5, column 43 to line 5, column 50 in M",
      ],
    ],
  ])("lists the SUBSET whose base fails under -coverage: %s", async (next, callStack) => {
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == x' = 1 /\\ ${next}\n====`,
      config: "INIT Init\nNEXT Next",
      coverage: 1,
    });
    expect(formatCallStackLines(result)).toEqual(callStack);
  });

  it.each([
    [
      "{1} = ((({1} \\X {2}) \\cup {0}) \\X {3})",
      undefined,
      ["Line 6, column 8 to line 6, column 45 in M", "Line 6, column 8 to line 6, column 10 in M"],
    ],
    [
      "[k : ({1} \\X {2}) \\cup {0}] \\in {{1}, {2}}",
      undefined,
      [
        "Line 6, column 8 to line 6, column 49 in M",
        "Line 6, column 40 to line 6, column 49 in M",
        "Line 6, column 41 to line 6, column 43 in M",
      ],
    ],
    [
      "{1} = SUBSET (({1} \\X {2}) \\cup {0})",
      1,
      [
        "Line 6, column 8 to line 6, column 43 in M",
        "Line 6, column 8 to line 6, column 10 in M",
        "Line 6, column 14 to line 6, column 43 in M",
        "Line 6, column 22 to line 6, column 42 in M",
      ],
    ],
    [
      "UNION {SUBSET (({1} \\X {2}) \\cup {0})} = {1}",
      1,
      [
        "Line 6, column 8 to line 6, column 51 in M",
        "Line 6, column 8 to line 6, column 45 in M",
        "Line 6, column 15 to line 6, column 44 in M",
        "Line 6, column 23 to line 6, column 43 in M",
      ],
    ],
    [
      "[(({1} \\X {2}) \\cup {0}) -> {3}] \\subseteq {1}",
      1,
      ["Line 6, column 8 to line 6, column 53 in M", "Line 6, column 8 to line 6, column 39 in M"],
    ],
    [
      "SUBSET (({1} \\X {2}) \\cup {0}) \\in SUBSET {1}",
      1,
      [
        "Line 6, column 8 to line 6, column 52 in M",
        "Line 6, column 43 to line 6, column 52 in M",
        "Line 6, column 8 to line 6, column 37 in M",
        "Line 6, column 16 to line 6, column 36 in M",
      ],
    ],
    [
      "<<1, 2>> = [e \\in ({1} \\X {2}) \\cup {0} |-> 1]",
      undefined,
      ["Line 6, column 8 to line 6, column 53 in M", "Line 6, column 8 to line 6, column 15 in M"],
    ],
    [
      "[e \\in ({1} \\X {2}) \\cup {0} |-> 1] \\in Seq({1})",
      undefined,
      ["Line 6, column 8 to line 6, column 55 in M"],
    ],
  ])(
    "blames only the sets that TLC sizes or opens for the failed comparison in %s with -coverage %s",
    async (invariant, coverage, callStack) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, Sequences\nVARIABLE x\nInit == x = 0\nNext == x' = x\nInv == ${invariant}\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
        coverage,
      });
      expect(formatCallStackLines(result)).toEqual([
        "Line 4, column 9 to line 4, column 13 in M",
        ...callStack,
      ]);
    },
  );

  it.each([
    [
      "SetToBag({Ka1, Ku1, Kc2}) (+) SetToBag({Ku1})",
      "Attempted to compare the differently-typed model values a_1 and c_2",
      undefined,
      ["Line 5, column 9 to line 5, column 57 in M"],
    ],
    [
      "[a |-> 1] :> 2 @@ <<1, 2>> :> 1",
      "Attempted to compare record:\n[a |-> 1]\nwith non-record\n<<1, 2>>",
      ["line 5, col 13 to line 5, col 21 of module M"],
      [],
    ],
  ])(
    "fails on x = %s only where TLC's FcnRcdValue#sort first sorts the function it built unsorted",
    async (init, message, sources, callStack) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, TLC, Bags\nCONSTANTS Ka1, Ku1, Kc2\nVARIABLE x\nInit == x = ${init}\nNext == UNCHANGED x\n====`,
        config: "CONSTANTS\nKa1 = a_1\nKu1 = u1\nKc2 = c_2\nINIT Init\nNEXT Next",
      });
      expect([
        result.failure?.message,
        formatFingerprintLines(result),
        formatCallStackLines(result),
        result.failure?.exitCode,
      ]).toEqual([message, sources, callStack, 75]);
    },
  );

  it.each([
    [
      "Next == x' = x /\\ F",
      "INIT Init\nNEXT Next",
      "line 5, col 1 to line 5, col 22",
      [
        "Line 6, column 9 to line 6, column 19 in M",
        "Line 6, column 9 to line 6, column 14 in M",
        "Line 6, column 19 to line 6, column 19 in M",
        "Line 5, column 1 to line 5, column 22 in M",
      ],
    ],
    [
      "Spec == Init /\\ [][F]_x",
      "SPECIFICATION Spec",
      "line 5, col 1 to line 5, col 22",
      ["Line 5, column 1 to line 5, column 22 in M"],
    ],
    [
      "Next == x' = x",
      "INIT Init\nNEXT F",
      "line 5, col 1 to line 5, col 22",
      ["Line 5, column 1 to line 5, column 22 in M"],
    ],
    [
      "Next == LET G[n \\in 1..2] == x = n IN G",
      "INIT Init\nNEXT Next",
      "line 6, col 13 to line 6, col 34",
      ["Line 6, column 13 to line 6, column 34 in M"],
    ],
  ])(
    "blames the definition of a function an action names in %s with %j, as TLC's getNextStates enters it",
    async (definition, config, location, callStack) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nF[n \\in 1..2] == x = n\n${definition}\n====`,
        config,
        isWarningEnabled: false,
      });
      expect([
        result.failure?.message,
        formatCallStackLines(result),
        result.failure?.exitCode,
      ]).toEqual([
        `${UNEXPECTED_EXCEPTION}In computing next states, TLC expected a boolean expression,\nbut instead found <<FALSE, FALSE>>.\n${location} of module M`,
        callStack,
        75,
      ]);
    },
  );

  it.each([undefined, 1])(
    "names an action with parameters that the configuration replaces with a value, with coverage %s",
    async (coverage) => {
      const result = await check({
        source:
          "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nAdd == x < 2 /\\ x' = x + 1\nSet(n) ==\n  /\\ n < 9\n  /\\ UNCHANGED x\nNext == Add \\/ \\E n \\in {1} : Set(n)\n====",
        config: "INIT Init\nNEXT Next\nCONSTANT Set = TRUE",
        coverage,
      });
      expect([result.failure?.message, result.failure?.trace?.at(-1)?.action]).toEqual([
        "Successor state is not completely specified by action Set of the next-state relation. The following variable is not defined: x.\n",
        "Set",
      ]);
      expect(result.coverage?.relations.map((relation) => relation.label)).toEqual(
        coverage && [
          "Init line 4, col 1 to line 4, col 4 of module M",
          "Add line 5, col 1 to line 5, col 3 of module M",
          "Set line 6, col 1 to line 6, col 6 of module M (9 31 9 36)",
        ],
      );
    },
  );

  it.each(["Set(1)", "One"])(
    "rejects an invariant that names the action %s, which the configuration replaces with a value, as SANY's level counts the action",
    async (action) => {
      await expect(
        check({
          source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x < 2 /\\ x' = x + 1\nSet(n) == x' = n\nOne == x' = 1\nInv == x < 9 \\/ ${action}\n====`,
          config:
            "INIT Init\nNEXT Next\nINVARIANT Inv\nCHECK_DEADLOCK FALSE\nCONSTANTS Set = TRUE\nOne = TRUE",
        }),
      ).rejects.toThrow(
        "The invariant Inv is not a state predicate (one with no primes or temporal operators).",
      );
    },
  );

  it("blames the name of an action the configuration replaces with a model value", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nAdd == x < 2 /\\ x' = x + 1\nSkip == UNCHANGED x\nNext == Add \\/ Skip\n====",
      config: "INIT Init\nNEXT Next\nCONSTANT Skip = a",
    });
    expect([
      result.failure?.message,
      formatCallStackLines(result),
      result.failure?.exitCode,
    ]).toEqual([
      `${UNEXPECTED_EXCEPTION}In computing next states, TLC expected a boolean expression,\nbut instead found a.\nline 7, col 16 to line 7, col 19 of module M`,
      ["Line 7, column 16 to line 7, column 19 in M"],
      75,
    ]);
  });

  const createSubstituteModel = (constants: string, use: string) => ({
    source:
      "---- MODULE M ----\nEXTENDS Naturals\nCONSTANT C\nVARIABLE x\nInit == x = C\nNext == UNCHANGED x\nK == 7\nD == 1 + 1\n====",
    config: `${constants}\n${use}`,
  });

  it.each([
    [
      "SPECIFICATION D",
      "In computing initial states, TLC expected a boolean expression,\nbut instead found 2.\nline 8, col 6 to line 8, col 10 of module M",
    ],
    [
      "INIT D\nNEXT Next",
      "In computing initial states, TLC expected a boolean expression,\nbut instead found 2.\nline 8, col 6 to line 8, col 10 of module M",
    ],
    [
      "INIT Init\nNEXT D",
      `${UNEXPECTED_EXCEPTION}In computing next states, TLC expected a boolean expression,\nbut instead found 2.\nline 8, col 6 to line 8, col 10 of module M`,
    ],
    [
      "INIT Init\nNEXT Next\nINVARIANT D",
      "TLC expected a boolean value, but did not find one. line 8, col 6 to line 8, col 10 of module M",
    ],
  ])(
    "evaluates a definition that substitutes a constant when the configuration names it in %j, as TLC keeps its OpDefNode",
    async (use, message) => {
      const result = await check(createSubstituteModel("CONSTANT C <- D", use));
      expect([result.failure?.message, result.failure?.exitCode]).toEqual([message, 75]);
    },
  );

  it.each([
    ["SPECIFICATION D", "The value of D is equal to 2"],
    ["INIT D\nNEXT Next", "The initial predicate D cannot be a constant."],
    ["INIT Init\nNEXT D", "The next state action D cannot be a constant."],
    ["INIT Init\nNEXT Next\nINVARIANT D", "The invariant of D is equal to 2"],
  ])(
    "rejects a definition that substitutes a constant and another definition in %j, as TLC keeps its value",
    async (use, message) => {
      await expect(check(createSubstituteModel("CONSTANTS C <- D\nK <- D", use))).rejects.toThrow(
        message,
      );
    },
  );

  it.each([
    ["3", "SPECIFICATION D", "The value of D is equal to 3"],
    ["3", "INIT D\nNEXT Next", "The initial predicate D cannot be a constant."],
    ["3", "INIT Init\nNEXT D", "The next state action D cannot be a constant."],
    ['"s"', "INIT Init\nNEXT Next\nINVARIANT D", 'The invariant of D is equal to "s"'],
  ])(
    "rejects the literal %s that substitutes a definition in %j, as TLC keeps its value",
    async (literal, use, message) => {
      await expect(
        check({
          source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == UNCHANGED x\nK == 7\nD == ${literal}\n====`,
          config: `CONSTANT K <- D\n${use}`,
        }),
      ).rejects.toThrow(message);
    },
  );

  it.each([
    ["Next == x' = x", "INIT F\nNEXT Next"],
    ["Spec == F /\\ [][x' = x]_x", "SPECIFICATION Spec"],
  ])(
    "fails to fingerprint the definition of a function an initial predicate names in %s with %j, as TLC's getInitStates enters it",
    async (definition, config) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nF[n \\in 1..2] == x = n\n${definition}\n====`,
        config,
      });
      expect([
        result.failure?.message,
        formatFingerprintLines(result),
        formatCallStackLines(result),
      ]).toEqual([
        "In evaluation, the identifier x is either undefined or not an operator.\nline 5, col 18 to line 5, col 18 of module M",
        ["line 5, col 1 to line 5, col 22 of module M"],
        [
          "Line 5, column 1 to line 5, column 22 in M",
          "Line 5, column 18 to line 5, column 22 in M",
          "Line 5, column 18 to line 5, column 18 in M",
        ],
      ]);
    },
  );

  it.each([
    ["{Ku3, Ka2, Kd2} \\X {Ku3, Ka2, Kd2}", ["line 4, col 13 to line 4, col 46 of module M"]],
    ["[{Kc1, Kc3} -> {Ku3, Ka2, Kd2}]", ["line 4, col 13 to line 4, col 43 of module M"]],
    [
      "<<{Ku3, Ka2, Kd2} \\X {Ku3, Ka2, Kd2}>>",
      [
        "line 4, col 13 to line 4, col 50 of module M",
        "line 4, col 15 to line 4, col 48 of module M",
      ],
    ],
    [
      "[f |-> [{Kc1, Kc3} -> {Ku3, Ka2, Kd2}]]",
      [
        "line 4, col 13 to line 4, col 51 of module M",
        "line 4, col 20 to line 4, col 50 of module M",
      ],
    ],
  ])(
    "lists the fingerprint trace of x = %s from the pass that sorts its unsorted sets, like TLC",
    async (init, sources) => {
      const result = await check({
        source: `---- MODULE M ----\nCONSTANTS Ka2, Kc1, Kc3, Kd2, Ku3\nVARIABLE x\nInit == x = ${init}\nNext == UNCHANGED x\n====`,
        config:
          "CONSTANTS\nKa2 = a_2\nKu3 = u3\nKd2 = d_2\nKc1 = c_1\nKc3 = c_3\nINIT Init\nNEXT Next",
      });
      expect([
        result.failure?.message,
        formatFingerprintLines(result),
        formatCallStackLines(result),
        result.failure?.exitCode,
      ]).toEqual([
        "Attempted to compare the differently-typed model values d_2 and a_2",
        sources,
        [],
        75,
      ]);
    },
  );

  it.each(["\\E t \\in U : x' = t", "x' = CHOOSE t \\in U : TRUE"])(
    "reports a union of tuples and strings that %s fails to sort like TLC",
    async (next) => {
      const result = await check({
        source: `---- MODULE M ----\nVARIABLE x\nU == ({"t0"} \\X {0}) \\cup {"null"}\nInit == x = "none"\nNext == ${next}\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect(result.failure?.message).toContain(
        'Attempted to compare the function <<"t0", 0>> with the value:\n"null"',
      );
      expect(result.failure?.fingerprint).toBeUndefined();
    },
  );

  it.each([
    ["<<1, 2>>[3]", ["Tuple"]],
    ["[a |-> 1][1]", ["Record"]],
    ['[<<1, 2>> EXCEPT !["a"] = 1]', ["Tuple"]],
    ["[{1} EXCEPT ![1] = 1]", ["SetEnumeration"]],
    ["{1, 2}[1]", undefined],
  ])(
    "reports the source of a value the replay of x' = %s fails to apply like TLC",
    async (value, sources) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x' = ${value}\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect(result.failure?.fingerprint?.sources.map((source) => source.kind)).toEqual(sources);
    },
  );

  it.each([
    [
      "[a |-> 0]",
      "y \\subseteq Nat",
      ["Line 4, column 9 to line 4, column 21 in M", "Line 6, column 8 to line 6, column 22 in M"],
      false,
    ],
    [
      "<<1>>",
      "y \\subseteq Nat",
      ["Line 4, column 9 to line 4, column 17 in M", "Line 6, column 8 to line 6, column 22 in M"],
      false,
    ],
    [
      "{[a |-> 0]}",
      "y \\subseteq {1}",
      [
        "Line 4, column 9 to line 4, column 23 in M",
        "Line 6, column 8 to line 6, column 22 in M",
        "Line 4, column 13 to line 4, column 23 in M",
        "Line 6, column 20 to line 6, column 22 in M",
      ],
      true,
    ],
  ])(
    "blames y = %s for failing %s only where TLC's Tool finds it Enumerable and calls isSubsetEq",
    async (value, invariant, callStack, isFingerprinted) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE y\nInit == y = ${value}\nNext == UNCHANGED y\nInv == ${invariant}\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      });
      expect([
        formatCallStackLines(result),
        result.failure?.fingerprint !== undefined,
        result.failure?.exitCode,
      ]).toEqual([callStack, isFingerprinted, 75]);
    },
  );

  it.each([
    ["{k : k \\in {3}} \\ (3 \\cup {1})", ["SetMap", "Apply"]],
    ["{k : k \\in {3}} \\cap (3 \\cup {1})", ["SetMap", "Apply"]],
    ["(3 \\cup {1}) \\cap {k : k \\in {3}}", ["SetMap", "Apply"]],
  ])("reports the set whose method computes %s and fails like TLC", async (set, sources) => {
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x' = x /\\ (${set}) = {}\n====`,
      config: "INIT Init\nNEXT Next",
    });
    expect(result.failure?.fingerprint?.sources.map((source) => source.kind)).toEqual(sources);
  });

  it.each([
    ["\\cap, 1, UNION {{1, 2}}", "line 5, col 31 to line 5, col 44 of module M"],
    ["\\subseteq, UNION {{1, 2}}, 1", "line 5, col 33 to line 5, col 46 of module M"],
  ])(
    "names the set whose method fails when a parameter applies the built-in in Op(%s), as TLC does",
    async (args, set) => {
      const result = await check({
        source: `---- MODULE M ----\nVARIABLE x\nOp(f(_, _), a, b) == f(a, b) = {}\nInit == x = 0\nNext == x' = x /\\ Op(${args})\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect(formatFingerprintLines(result)?.at(-1)).toBe(set);
      expect(result.failure?.fingerprint?.reason).toBe(
        "Attempted to check if the value:\n1\nis an element of the integer 1",
      );
    },
  );

  it.each([
    ['{3} \\cup {"a"}', 'Attempted to check equality of integer 3 with non-integer:\n"a"'],
    ['(1..2) \\cap {"a"}', 'Attempted to check equality of string "a" with non-string:\n1'],
    ['{"a"} \\ {3}', 'Attempted to check equality of integer 3 with non-integer:\n"a"'],
  ])("fails to compute %s with TLC's reason", async (set, reason) => {
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x' = x /\\ (${set}) = {}\n====`,
      config: "INIT Init\nNEXT Next",
    });
    expect(result.failure?.fingerprint?.reason).toBe(reason);
  });

  it.each([
    ['3 \\in UNION SUBSET {"a"}', '"a"'],
    ['\\E s \\in SUBSET {"a"} : 3 \\in s', '"a"'],
    ["\\E s \\in SUBSET {<<n>> : n \\in 1..25}, t \\in {1} : 3 \\in s", "<<1>>"],
    ["\\E r \\in [a : {1}] : 3 \\in DOMAIN r", '"a"'],
    ["3 \\in DOMAIN CHOOSE r \\in [a : {1}] : TRUE", '"a"'],
    ["\\E r \\in UNION {[a : {1}]} : 3 \\in DOMAIN r", '"a"'],
    ['\\E v \\in {{"b", "a"}, {"c"}} : 3 \\in v', '"c"'],
    ['\\E v \\in {{"d", "c"}, {"b", "a"}} : 3 \\in v', '"b"'],
    ['\\E v \\in {<<{"c"}>>, <<{"b", "a"}>>} : 3 \\in v[1]', '"c"'],
    ["\\E v \\in {[b |-> 1, a |-> 2]} : v \\in [b : {1}, a : {2}] /\\ 3 \\in DOMAIN v", '"a"'],
    ['\\E v \\in {[b |-> 1, a |-> 2]} : v # [i \\in {"b", "a"} |-> 1] /\\ 3 \\in DOMAIN v', '"a"'],
    ['\\E v \\in {[b |-> 1, a |-> 2]} : [i \\in {"b", "a"} |-> 1] # v /\\ 3 \\in DOMAIN v', '"a"'],
  ])("searches the sorted set in %s from the element, as TLC does", async (condition, member) => {
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x' = x /\\ (${condition})\n====`,
      config: "INIT Init\nNEXT Next",
    });
    expect(result.failure?.message).toBe(
      `TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: Attempted to compare integer 3 with non-integer:\n${member}`,
    );
  });

  it("applies the function CHOOSE binds to a tuple pattern as that function", async () => {
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x' = x /\\ (CHOOSE <<a, b>> \\in {[i \\in {1, 2} |-> i]} : TRUE).z = 1\n====`,
      config: "INIT Init\nNEXT Next",
    });
    expect(result.failure?.message).toBe(
      'TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: Attempted to check equality of integer 1 with non-integer:\n"z"',
    );
  });

  it.each([
    ["({<<1>>} \\cup {2}) = {}", ["SetEnumeration", "Tuple"]],
    ["({[a |-> 1]} \\cap {{1}}) = {}", ["SetEnumeration", "SetEnumeration", "SetEnumeration"]],
    ["2 \\in {<<1>>}", ["SetEnumeration", "Tuple"]],
    ['{("a" :> 1), <<2>>} = {}', ["SetEnumeration", "Tuple"]],
  ])("reports the value that fails to compare in %s like TLC", async (predicate, sources) => {
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nNext == x' = x /\\ ${predicate}\n====`,
      config: "INIT Init\nNEXT Next",
    });
    expect(result.failure?.fingerprint?.sources.map((source) => source.kind)).toEqual(sources);
  });

  it.each([
    ['{1} # (((UNION {1..2, {x}}) \\ {"a"}) \\ {x})', ["SetEnumeration", "SetEnumeration"]],
    ['{1} # UNION {(UNION {1..2, {x}}) \\ {"a"}}', ["SetEnumeration", "SetEnumeration"]],
    [
      '<<{1}>> # <<(((UNION {1..2, {x}}) \\ {"a"}) \\ {x})>>',
      ["Tuple", "SetEnumeration", "SetEnumeration"],
    ],
  ])(
    "frames the set that %s converts as an argument only as its stream opens, like TLC",
    async (invariant, sources) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == x' = (x + 1) % 3\nInv == ${invariant}\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      });
      expect([
        result.failure?.fingerprint?.reason,
        result.failure?.fingerprint?.sources.map((source) => source.kind),
      ]).toEqual(['Attempted to check equality of string "a" with non-string:\n0', sources]);
    },
  );

  it.each([
    [
      "PrintT([y \\in {{9}, 2} |-> 1] # [y \\in {{9}, 2} |-> 2])",
      88,
      [
        [34, 88],
        [41, 87],
        [41, 62],
        [48, 55],
      ],
    ],
    [
      "LET S == {{9}, 2} IN PrintT([y \\in S |-> 1] # [y \\in S |-> 1])",
      95,
      [
        [34, 95],
        [55, 95],
        [62, 94],
        [62, 76],
        [43, 50],
      ],
    ],
    [
      "LET S == {{9}, 2} f == [y \\in S |-> 1] IN PrintT(f # [y \\in S |-> 2])",
      102,
      [
        [34, 102],
        [76, 102],
        [83, 101],
        [83, 83],
        [57, 71],
        [43, 50],
      ],
    ],
    [
      "LET S == {{9}, 2} IN PrintT(DOMAIN [y \\in S |-> 1] # {})",
      89,
      [
        [34, 89],
        [55, 89],
        [62, 88],
        [62, 83],
        [69, 83],
        [43, 50],
      ],
    ],
  ])(
    "frames the domain of the function in %s after the function, as FcnLambdaValue#toFcnRcd heads the frames of its domain's size()",
    async (expression, end, frames) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, TLC, FiniteSets, Sequences, Bags\nCONSTANT M1, M2\nVARIABLE x\nInit == x = 0\nNext == x' = x /\\ PrintT("n") /\\ ${expression}\n====`,
        config: "CONSTANT M1 = M1\nCONSTANT M2 = M2\nINIT Init\nNEXT Next",
      });
      const getLine = (startColumn: number, endColumn: number) =>
        `Line 6, column ${startColumn} to line 6, column ${endColumn} in M`;
      expect([
        result.failure?.fingerprint?.reason,
        formatCallStackLines(result),
        result.failure?.exitCode,
      ]).toEqual([
        "Attempted to compare integer 2 with non-integer:\n{9}",
        [
          getLine(9, end),
          getLine(9, 29),
          getLine(9, 14),
          ...frames.map((frame) => getLine(frame[0], frame[1])),
        ],
        75,
      ]);
    },
  );

  it.each([
    [
      "x[3]",
      "x' = x",
      "Attempted to access index 3 of tuple\n<<0, 0>>\nwhich is out of bounds.",
      ["line 6, col 13 to line 6, col 20 of module M"],
      [],
    ],
    [
      "IF x[1] = 1 THEN x[3] ELSE 0",
      "x' = <<1, 0>>",
      "Attempted to access index 3 of tuple\n<<1, 0>>\nwhich is out of bounds.",
      ["line 7, col 14 to line 7, col 21 of module M"],
      [],
    ],
    [
      "<<1, 2>>[x[1] + 3]",
      "x' = x",
      "Attempted to access index 3 of tuple\n<<1, 2>>\nwhich is out of bounds.",
      [],
      ["Line 6, column 9 to line 6, column 20 in M"],
    ],
  ])(
    "fails to fingerprint a state whose VIEW %s fails on a value the replay of %s built, as TLC's VIEW applies the state's values",
    async (view, next, reason, sources, callStack) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, TLC, FiniteSets, Sequences, Bags\nCONSTANT M1, M2\nVARIABLE x\nV == ${view}\nInit == x = <<0, 0>>\nNext == ${next}\n====`,
        config:
          "CONSTANT M1 = M1\nCONSTANT M2 = M2\nINIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE\nVIEW V",
      });
      expect([
        result.failure?.fingerprint?.reason ?? result.failure?.message,
        formatFingerprintLines(result) ?? [],
        formatCallStackLines(result) ?? [],
        result.failure?.exitCode,
      ]).toEqual([reason, sources, callStack, 75]);
    },
  );

  it("prints the frames of a filter that fails to fingerprint once in a spec with a string outside Latin-1, as TLC does", async () => {
    const result = await check({
      source:
        '---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nV == x\nInit == x = {v \\in SUBSET {"日"} : 1 \\in v}\nNext == x\' = x\n====',
      config: "INIT Init\nNEXT Next",
    });
    expect([formatFingerprintLines(result) ?? [], formatCallStackLines(result)]).toEqual([
      [],
      ["Line 5, column 9 to line 5, column 42 in M", "Line 5, column 35 to line 5, column 41 in M"],
    ]);
  });

  it.each([
    [
      '{v \\in SUBSET {"a"} : 1 \\in v}',
      "x",
      ["Line 5, column 9 to line 5, column 42 in M", "Line 5, column 35 to line 5, column 41 in M"],
    ],
    [
      '{v \\in SUBSET {"a"} : 1 \\in v}',
      "<<x>>",
      ["Line 5, column 9 to line 5, column 42 in M", "Line 5, column 35 to line 5, column 41 in M"],
    ],
    ["0", '[i \\in {1, 2} |-> i = "a"]', ["Line 5, column 9 to line 5, column 13 in M"]],
  ])(
    "prints the frames of the state, not of the VIEW, where x = %s fails to fingerprint under the VIEW %s, as TLC does",
    async (init, view, callStack) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nV == ${view}\nInit == x = ${init}\nNext == x' = x\n====`,
        config: "INIT Init\nNEXT Next\nVIEW V",
      });
      expect([formatFingerprintLines(result) ?? [], formatCallStackLines(result)]).toEqual([
        [],
        callStack,
      ]);
    },
  );

  it("reports the failure of a VIEW on a successor that holds Nat, as TLCStateMut#fingerPrint evaluates the VIEW on the deep-normalized state", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nV == IF x[1] = 1 THEN 1 \\div 0 ELSE 0\nInit == x = <<0, 0>>\nNext == x' = <<1, Nat>>\n====",
      config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE\nVIEW V",
    });
    expect([
      result.failure?.message,
      result.failure?.trace.map((step) => formatValue(step.state.x)),
      result.failure?.traceFailure?.message,
      result.failure?.fingerprint,
      formatCallStackLines(result),
      result.failure?.exitCode,
    ]).toEqual([
      "The second argument of \\div is 0.",
      ["<<0, 0>>"],
      `${UNEXPECTED_EVAL_EXCEPTION}The second argument of \\div is 0.`,
      undefined,
      [],
      255,
    ]);
  });

  it.each([
    [
      "[k \\in {} |-> k]",
      "Attempted to compare overridden value Nat with non-overridden value:\n{}",
    ],
    [
      "[k \\in {1} \\ {1} |-> k]",
      "Attempted to compare overridden value Nat with non-overridden value:\n{}",
    ],
    [
      "[k \\in 1..0 |-> k] @@ <<>>",
      "Attempted to compare overridden value Nat with non-overridden value:\n{}",
    ],
    ["<<>>", "Attempted to check equality of the set {} with the value:\nNat"],
    ["[k \\in 1..0 |-> k]", "Attempted to check equality of the set {} with the value:\nNat"],
  ])(
    "checks if the empty function %s is in [Nat -> Nat] against its domain as TLC's SetOfFcnsValue#member does, which compares Nat first unless the domain is an interval",
    async (value, message) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nInit == x = ${value} /\\ x \\in [Nat -> Nat]\nNext == UNCHANGED x\n====`,
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      });
      expect([result.failure?.message, result.failure?.exitCode]).toEqual([message, 75]);
    },
  );

  it.each([
    [
      "<<1, {{1}, Nat}>>",
      "Attempted to compare overridden value Nat with non-overridden value:\n{1}",
      [
        "line 7, col 27 to line 7, col 43 of module M",
        "line 7, col 32 to line 7, col 41 of module M",
      ],
    ],
    [
      "<<1, {Nat, 1}>>",
      "Attempted to compare integer 1 with non-integer:\nNat",
      [
        "line 7, col 27 to line 7, col 41 of module M",
        "line 7, col 32 to line 7, col 39 of module M",
      ],
    ],
    [
      '<<1, [{1, "a"} -> {}]>>',
      'Attempted to compare string "a" with non-string:\n1',
      [
        "line 7, col 27 to line 7, col 49 of module M",
        "line 7, col 32 to line 7, col 47 of module M",
        "line 7, col 33 to line 7, col 40 of module M",
      ],
    ],
  ])(
    "fails on the successor %s, whose set can't be sorted, under a VIEW that leaves the set out, as TLCStateMut#fingerPrint deep-normalizes a state first",
    async (value, reason, sources) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, TLC, FiniteSets, Sequences, Bags\nCONSTANT M1, M2\nVARIABLE x\nV == x[1]\nInit == x = <<0, 0>>\nNext == (x[1] = 0 /\\ x' = ${value}) \\/ (x[1] = 1 /\\ x' = <<2, x[2]>>)\n====`,
        config:
          "CONSTANT M1 = M1\nCONSTANT M2 = M2\nINIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE\nVIEW V",
      });
      // Deviation from TLC: TLCTrace#printTrace's second error is a NullPointerException.
      expect([
        result.failure?.message,
        result.failure?.trace.map((step) => formatValue(step.state.x)),
        result.failure?.traceFailure?.message,
        result.failure?.fingerprint?.reason,
        formatFingerprintLines(result),
        result.failure?.exitCode,
      ]).toEqual([
        `${UNEXPECTED_EXCEPTION}${reason}`,
        ["<<0, 0>>"],
        `${UNEXPECTED_EXCEPTION}${reason}`,
        reason,
        sources,
        75,
      ]);
    },
  );

  it.each([
    ["{1} \\in S", "Attempted to compare the set {1} with the value:\n1"],
    ["{{1}} \\in SUBSET S", "Attempted to compare the set {1} with the value:\n1"],
    ["{1} \\in UNION {S}", "Attempted to compare the set {1} with the value:\n1"],
  ])("searches a converted filter S by halves for %s, as TLC does", async (expression, reason) => {
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS Integers, FiniteSets\nVARIABLE x\nInit == x = 0\nNext == x' = 0 /\\ LET S == {v \\in UNION {q \\in SUBSET (x..1) : q # {7}} : v # 9} IN Cardinality(S) = 2 /\\ ${expression}\n====`,
      config: "INIT Init\nNEXT Next",
    });
    expect(result.failure?.message).toBe(`${UNEXPECTED_EXCEPTION}${reason}`);
  });

  it.each([
    ["{}", "TRUE", "Attempted to compare the set {} with the value:\nTRUE"],
    ["1", "TRUE", "Attempted to compare integer 1 with non-integer:\nTRUE"],
    ["TRUE", "1", "Attempted to compare boolean TRUE with non-boolean:\n1"],
    ['"a"', "{}", 'Attempted to compare string "a" with non-string:\n{}'],
    ["<<1>>", "2", "Attempted to compare the function <<1>> with the value:\n2"],
    ["[a |-> 1]", "2", "Attempted to compare record:\n[a |-> 1]\nwith non-record\n2"],
  ])(
    "reports comparing %s with %s under symmetry in the words of the first value's compareTo, as TLC does",
    async (initial, next, message) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS TLC\nCONSTANT P\nVARIABLE x\nInit == x = [p \\in P |-> ${initial}]\nNext == \\E p \\in P : x' = [x EXCEPT ![p] = ${next}]\nPerms == Permutations(P)\n====`,
        config: "CONSTANT P = {p1, p2}\nINIT Init\nNEXT Next\nSYMMETRY Perms",
      });
      expect(result.failure?.message).toBe(
        `TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: ${message}`,
      );
    },
  );

  it.each([
    ["x = [p \\in P |-> 0]", "UNCHANGED x", ""],
    [
      "x = 0",
      "x' = [p \\in P |-> 0]",
      "TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: ",
    ],
  ])(
    "fails where a symmetry that maps two model values to one permutes a function in Init == %s and Next == %s, as TLC's FcnRcdValue#sort does",
    async (init, next, prefix) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS TLC\nCONSTANTS a, b, c, v, w\nVARIABLE x\nP == {a, b, c}\nSym == {[p \\in P |-> CASE p = a -> b [] p = b -> c [] p = c -> b]} \\cup Permutations({v, w})\nInit == ${init}\nNext == ${next}\n====`,
        config: "CONSTANTS a = a\nb = b\nc = c\nv = v\nw = w\nINIT Init\nNEXT Next\nSYMMETRY Sym",
      });
      expect(result.failure?.message).toBe(
        `${prefix}The value\nb\noccurs multiple times in the function domain.`,
      );
    },
  );

  it.each(["", "\nVIEW V"])(
    "fails on an initial state whose set can't be sorted, with the config tail %j, as TLCStateMut#fingerPrint deep-normalizes a state before its VIEW",
    async (view) => {
      const result = await check({
        source:
          "---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nV == x[1]\nInit == x = <<0, {Nat, {1}}>>\nNext == x' = x\n====",
        config: `INIT Init\nNEXT Next${view}`,
      });
      expect(result.failure?.message).toBe("Attempted to compare the set {1} with the value:\nNat");
    },
  );

  it.each([
    ["x = [k \\in {1, 2} |-> k \\div 0]", "x' = x", ["FunctionConstruction"]],
    ["x = 0", "x' = [k \\in 1..2 |-> k \\div 0]", ["FunctionConstruction"]],
    ["x = 0", "x' = [k \\in {1, 2} |-> <<1, 2>>[k + 1]]", ["FunctionConstruction", "Tuple"]],
    [
      "x = 0",
      "x' = [j \\in {1} |-> [k \\in {1, 2} |-> k \\div 0]]",
      ["FunctionConstruction", "FunctionConstruction"],
    ],
    ["x = 0", "x' = [k \\in Nat |-> k \\div 0][1]", undefined],
  ])(
    "reports a function whose body fails in %s or %s as one TLC can't fingerprint",
    async (init, next, sources) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == ${init}\nNext == ${next}\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect(result.failure?.fingerprint?.sources.map((source) => source.kind)).toEqual(sources);
      expect(result.failure?.exitCode).toBe(sources ? 75 : 255);
    },
  );

  it.each([
    ["x' = Filter /\\ {} = x'", ["SetEnumeration"]],
    ["x' = 1 /\\ {1} # Filter", ["SetEnumeration"]],
    ["x' = Filter /\\ x' = {}", undefined],
    ["x' = 1 /\\ {} = (1 \\div 0)", undefined],
  ])("reports the left side of %s that fails to compare like TLC", async (next, sources) => {
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nFilter == {n \\in SUBSET {1} : 1 \\div 0 = 1}\nNext == ${next}\n====`,
      config: "INIT Init\nNEXT Next",
    });
    expect(result.failure?.fingerprint?.sources.map((source) => source.kind)).toEqual(sources);
  });

  it("records the replay of a filter that fails to compare once", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x' = {n \\in SUBSET {1} : 1 \\div 0 = 1} /\\ x' = {}\n====",
      config: "INIT Init\nNEXT Next",
    });
    const ranges = result.failure?.callStack?.map((expression) => {
      const range = expression.location.range;
      return range ? `${range.start.column}-${range.end.column}` : "";
    });
    expect(new Set(ranges)).toEqual(new Set(["9-57", "9-46", "51-57", "34-45", "34-41"]));
    expect(ranges?.at(-1)).toBe("34-41");
  });

  it.each([
    ["{{}} # {0}", ["39-48", "39-42", "40-41"]],
    ["{{{}}} # {{0}}", ["39-52", "39-44", "40-43", "41-42"]],
    ["<<<<{}>>>> = <<<<0>>>>", ["39-60", "39-48", "41-46", "43-44"]],
    ["[a |-> {}] # [a |-> 0]", ["39-60", "39-48", "46-47"]],
  ])(
    "fingerprints each element of %s that fails to compare, as TLC's equals does",
    async (comparison, frames) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, FiniteSets, TLC\nVARIABLE x\nInit == x = 0\nNext == x < 2 /\\ x' = x + 1 /\\ PrintT(${comparison})\n====`,
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      });
      const ranges = result.failure?.callStack?.map((expression) => {
        const range = expression.location.range;
        return range && `${range.start.column}-${range.end.column}`;
      });
      expect([...new Set(ranges)].slice(5)).toEqual(frames);
    },
  );

  it.each(["G", "[G EXCEPT ![<<2, 2>>] = 7]"])(
    "traces the body of the lazy function %s built at startup, as TLC's CallStackTool#eval rebinds each FcnLambdaValue",
    async (definition) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE n\nG == [<<x, y>> \\in (0 .. 4) \\X (0 .. 4) |-> IF x < y THEN x + Nat ELSE x]\nGap == ${definition}\nInit == n = 0\nNext == n' = Gap[<<0, 1>>]\n====`,
        config: "INIT Init\nNEXT Next",
      });
      const ranges = result.failure?.callStack?.map((expression) => {
        const range = expression.location.range;
        return range && `${range.start.line}:${range.start.column}-${range.end.column}`;
      });
      expect([...new Set(ranges)]).toEqual(["7:9-26", "7:14-26", "4:45-72", "4:59-65"]);
    },
  );

  it.each(["WF", "SF"])(
    "starts the call stack of the ENABLED an instanced %s checks at its action, as TLC's Liveness does",
    async (fairness) => {
      const result = await check({
        source: `---- MODULE P ----\nEXTENDS Naturals\nVARIABLES x, y\n---- MODULE I ----\nVARIABLES a, b\nStep == a = 0 /\\ a' = 1 /\\ b' = (b = 1)\nFair == ${fairness}_<<a, b>>(Step)\n====\nS == INSTANCE I WITH a <- x, b <- y\nInit == x = 0 /\\ y = TRUE\nSpec == Init /\\ [][S!Step]_<<x, y>> /\\ S!Fair\nProp == <>[](x = 1)\n====`,
        config: "SPECIFICATION Spec\nPROPERTY Prop",
      });
      const ranges = result.failure?.callStack?.map((expression) => {
        const range = expression.location.range;
        return range && `${range.start.line}:${range.start.column}-${range.end.column}`;
      });
      expect([...new Set(ranges)]).toEqual([
        "7:21-24",
        "6:9-39",
        "6:9-23",
        "6:9-13",
        "6:18-23",
        "6:28-39",
        "6:34-38",
      ]);
    },
  );

  it.each([
    [
      "Init == x = {} /\\ x = 0 /\\ p = 1\nNext == UNCHANGED <<p, x>>",
      ["9-32", "9-23", "9-14", "19-23", "13-14"],
    ],
    [
      "Init == p = 0 /\\ x = 0\nNext == x' = {} /\\ x' = 0 /\\ p' = 1",
      ["9-35", "9-25", "9-15", "20-25", "14-15"],
    ],
  ])(
    "fingerprints the value a variable holds when %s compares it again, as TLC's lval.equals does",
    async (definitions, frames) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLES p, x\n${definitions}\n====`,
        config: "INIT Init\nNEXT Next",
      });
      const ranges = result.failure?.callStack?.map((expression) => {
        const range = expression.location.range;
        return range && `${range.start.column}-${range.end.column}`;
      });
      expect([result.failure?.fingerprint?.reason, [...new Set(ranges)]]).toEqual([
        "Attempted to check equality of the set {} with the value:\n0",
        frames,
      ]);
    },
  );

  it("records each prefix of a chain of infix conjunctions as TLC nests them", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers\nVARIABLES x, y\nInit == x = 0 /\\ y = 0\nNext == x' = 1 /\\ y' = (TRUE /\\ 2 /\\ TRUE /\\ TRUE)\n====",
      config: "INIT Init\nNEXT Next",
    });
    const ranges = result.failure?.callStack?.map((expression) => {
      const range = expression.location.range;
      return range && `${range.start.column}-${range.end.column}`;
    });
    expect([...new Set(ranges)]).toEqual(["9-50", "9-14", "19-50", "25-49", "25-41", "25-33"]);
  });

  it("records the variables of an UNCHANGED tuple in order", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLES a, b, c\nInit == a = 0 /\\ b = 0 /\\ c = 0\nNext == UNCHANGED <<a, b, c>> /\\ 1 \\div 0 = 1\n====",
      config: "INIT Init\nNEXT Next",
    });
    const names = result.failure?.callStack?.flatMap((expression) =>
      expression.kind === "Identifier" ? [expression.name] : [],
    );
    expect(names).toEqual(["a", "b", "c"]);
  });

  it("keeps nested tuples and operators in an UNCHANGED as TLC does", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLES x, y, z\nvars == <<x, y>>\nInit == x = 0 /\\ y = 0 /\\ z = 0\nNext ==\n  \\/ z' = (z + 1) % 3 /\\ UNCHANGED <<vars, <<x>>>>\n  \\/ y' \\in {y, 1} /\\ UNCHANGED <<<<z>>, vars>>\n  \\/ x < 2 /\\ x' = x + 1 /\\ UNCHANGED <<z, <<y>>, x>>\n  \\/ x < 2 /\\ x' = x + 1 /\\ UNCHANGED <<z, y>>\n====",
      config: "INIT Init\nNEXT Next",
    });
    expect([result.failure, result.generatedStates, result.distinctStates, result.depth]).toEqual([
      undefined,
      25,
      9,
      5,
    ]);
  });

  it.each([
    ["the next-state relation", "TRUE", "x' = 1 - x /\\ UNCHANGED (LET m == y IN m)", 0],
    [
      "ENABLED",
      "ENABLED (y' = 1 - y /\\ UNCHANGED (LET m == x IN m))",
      "x' = 1 - x /\\ UNCHANGED y",
      0,
    ],
    [
      "the next-state relation under -coverage",
      "TRUE",
      "x' = 1 - x /\\ UNCHANGED (LET m == y IN m)",
      1,
    ],
    [
      "ENABLED under -coverage",
      "ENABLED (y' = 1 - y /\\ UNCHANGED (LET m == x IN m))",
      "x' = 1 - x /\\ UNCHANGED y",
      1,
    ],
  ])(
    "keeps the variable a LET names under UNCHANGED in %s, as TLC's Tool#getVar looks through the LET",
    async (_title, invariant, next, coverage) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLES x, y\nInit == x = 0 /\\ y = 0\nNext == ${next}\nInv == ${invariant}\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
        coverage: coverage || undefined,
      });
      expect([result.failure, result.generatedStates, result.distinctStates, result.depth]).toEqual(
        [undefined, 3, 2, 2],
      );
    },
  );

  it.each([
    ["an initial predicate", "(LET m == x IN m) = 0 /\\ y = 0", "UNCHANGED <<x, y>>", [2, 1, 1]],
    ["a primed LET", "x = 0 /\\ y = 0", "(LET m == x IN m)' = 1 - x /\\ UNCHANGED y", [3, 2, 2]],
    [
      "a LET of a primed variable",
      "x = 0 /\\ y = 0",
      "(LET m == x' IN m) = 1 - x /\\ UNCHANGED y",
      [3, 2, 2],
    ],
  ])(
    "assigns the variable a LET names in %s under -coverage, as TLC's Tool#getVar and Spec#getPrimedVar look through the LET",
    async (_title, init, next, counts) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLES x, y\nInit == ${init}\nNext == ${next}\n====`,
        config: "INIT Init\nNEXT Next",
        coverage: 1,
      });
      expect([result.failure, result.generatedStates, result.distinctStates, result.depth]).toEqual(
        [undefined, ...counts],
      );
    },
  );

  it.each([
    ["an initial predicate", "Lab = 0 /\\ y = 0", "UNCHANGED <<x, y>>", undefined, [2, 1, 1]],
    [
      "a primed definition",
      "x = 0 /\\ y = 0",
      "x < 2 /\\ Lab' = x + 1 /\\ UNCHANGED y",
      undefined,
      [3, 3, 3],
    ],
    [
      "a definition of a primed variable",
      "x = 0 /\\ y = 0",
      "x < 2 /\\ NLab = x + 1 /\\ UNCHANGED y",
      undefined,
      [3, 3, 3],
    ],
    [
      "a primed definition in a set",
      "x = 0 /\\ y = 0",
      "x < 2 /\\ Lab' \\in {x + 1, x + 2} /\\ UNCHANGED y",
      undefined,
      [5, 4, 3],
    ],
    [
      "UNCHANGED",
      "x = 0 /\\ y = 0",
      "y < 2 /\\ UNCHANGED Lab /\\ y' = y + 1",
      undefined,
      [3, 3, 3],
    ],
    [
      "UNCHANGED under -coverage",
      "x = 0 /\\ y = 0",
      "y < 2 /\\ UNCHANGED Lab /\\ y' = y + 1",
      1,
      [3, 3, 3],
    ],
  ])(
    "assigns the variable a labeled definition names in %s, as TLC's Tool#getVar and Spec#getPrimedVar look through the label",
    async (_title, init, next, coverage, counts) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLES x, y\nLab == lab :: x\nNLab == lab :: x'\nInit == ${init}\nNext == ${next}\n====`,
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
        coverage,
      });
      expect([result.failure, result.generatedStates, result.distinctStates, result.depth]).toEqual(
        [undefined, ...counts],
      );
    },
  );

  it("warns about a changed variable that a labeled definition names under UNCHANGED at the name, as TLC's Tool#getVar looks through the label", async () => {
    const warnings: string[] = [];
    await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers\nVARIABLES x, y\nLab == lab :: x\nNLab == lab :: x'\nInit == x = 0 /\\ y = 0\nNext == x' = 1 /\\ UNCHANGED Lab /\\ y' = y\n====",
      config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      onProgress: (progress) => {
        if (progress.kind === "warning") warnings.push(progress.text);
      },
    });
    expect(warnings).toEqual([
      "The variable x was changed while it is specified as UNCHANGED at\nline 7, col 29 to line 7, col 31 of module M",
    ]);
  });

  it("warns about a changed variable that a LET definition names under UNCHANGED at the name, as TLC does", async () => {
    const warnings: string[] = [];
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers\nVARIABLES x, y\nInit == x = 0 /\\ y = 0\nNext == LET m == y IN (y' = 1 /\\ UNCHANGED m /\\ x' = x)\n====",
      config: "INIT Init\nNEXT Next",
      onProgress: (progress) => {
        if (progress.kind === "warning") warnings.push(progress.text);
      },
    });
    expect(result.status).toBe("deadlock");
    expect(warnings).toEqual([
      "The variable y was changed while it is specified as UNCHANGED at\nline 5, col 44 to line 5, col 44 of module M",
    ]);
  });

  it.each([
    ["K", "x' = 1", []],
    ["1..2", "x' = 1", []],
    ["<<K>>", "x' = 1", []],
    ["x + 0", "x' = 0", ["Line 5, column 6 to line 5, column 10 in M"]],
  ])(
    "leaves the body of N == %s off the call stack under UNCHANGED N only for a constant, whose value TLC's Tool#processUnchangedImpl0Arity finds precomputed",
    async (body, step, bodyFrames) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nCONSTANT K\nVARIABLES x, y\nN == ${body}\nInit == x = 0 /\\ y = 0\nNext == ${step} /\\ UNCHANGED N /\\ y'[1] = 0\n====`,
        config: "INIT Init\nNEXT Next\nCONSTANT K = 3",
      });
      expect(formatCallStackLines(result)).toEqual([
        "Line 7, column 9 to line 7, column 42 in M",
        "Line 7, column 9 to line 7, column 29 in M",
        "Line 7, column 9 to line 7, column 14 in M",
        "Line 7, column 19 to line 7, column 29 in M",
        "Line 7, column 29 to line 7, column 29 in M",
        ...bodyFrames,
        "Line 7, column 34 to line 7, column 42 in M",
        "Line 7, column 34 to line 7, column 38 in M",
        "Line 7, column 34 to line 7, column 35 in M",
        "Line 7, column 34 to line 7, column 34 in M",
      ]);
    },
  );

  it.each([
    [
      "Init ==\n    /\\ a \\in 1..2147483647\n    /\\ b \\in TRUE\nNext == UNCHANGED <<a, b>>",
      [
        "Line 5, column 5 to line 6, column 17 in M",
        "Line 5, column 8 to line 5, column 26 in M",
        "Line 6, column 8 to line 6, column 17 in M",
      ],
    ],
    [
      "Init == a = 0 /\\ b = 0\nNext == a' \\in 1..2147483647 /\\ b' \\in TRUE",
      [
        "Line 5, column 9 to line 5, column 43 in M",
        "Line 5, column 9 to line 5, column 28 in M",
        "Line 5, column 33 to line 5, column 43 in M",
      ],
    ],
  ])(
    "keeps the call stack of a step that draws from an interval past V8's array length, which TLC's IntervalValue#elements streams: %s",
    async (definitions, frames) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLES a, b\n${definitions}\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect(formatCallStackLines(result)).toEqual(frames);
    },
  );

  it("warns about a changed variable that a definition names under UNCHANGED at the name written there, as TLC's Tool#processUnchanged does", async () => {
    const warnings: string[] = [];
    await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers\nVARIABLES x, y\nZy == y\nInit == x = 0 /\\ y = 0\nNext == y' = 1 /\\ UNCHANGED Zy /\\ x' = x\n====",
      config: "INIT Init\nNEXT Next",
      onProgress: (progress) => {
        if (progress.kind === "warning") warnings.push(progress.text);
      },
    });
    expect(warnings).toEqual([
      "The variable y was changed while it is specified as UNCHANGED at\nline 6, col 29 to line 6, col 30 of module M",
    ]);
  });

  it.each([
    ["a tuple that holds a LET definition", "x < 2 /\\ UNCHANGED Flat", [2, 1, 1], []],
    ["a definition of that tuple", "x < 2 /\\ UNCHANGED Chain", [2, 1, 1], []],
    [
      "a tuple after an element's variable changed",
      "x < 2 /\\ x' = x + 1 /\\ UNCHANGED Flat",
      [1, 1, 1],
      [
        "The variable x was changed while it is specified as UNCHANGED at\nline 6, col 11 to line 6, col 12 of module M",
      ],
    ],
    [
      "a definition TLC computes at startup",
      "x < 2 /\\ UNCHANGED K /\\ UNCHANGED <<x, y>>",
      [2, 1, 1],
      [],
    ],
  ])(
    "keeps each element of %s under UNCHANGED, as TLC's Tool#processUnchangedImpl0Arity enters the definition's body",
    async (_title, next, counts, expectedWarnings) => {
      const warnings: string[] = [];
      const prints: string[] = [];
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLES x, y\nDx == x\nLy == LET k == y IN k\nFlat == <<Dx, Ly>>\nChain == Flat\nK == PrintT("k")\nInit == x = 0 /\\ y = 0\nNext == ${next}\n====`,
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
        onPrint: (text) => prints.push(text),
        onProgress: (progress) => {
          if (progress.kind === "warning") warnings.push(progress.text);
        },
      });
      expect([
        result.failure,
        result.generatedStates,
        result.distinctStates,
        result.depth,
        prints,
        warnings,
      ]).toEqual([undefined, ...counts, ['"k"'], expectedWarnings]);
    },
  );

  it.each([
    ["holds", "ENABLED (UNCHANGED Flat)", []],
    [
      "warns after an element's variable changed",
      "x > 0 \\/ ~ENABLED (x' = x + 1 /\\ UNCHANGED Flat)",
      [
        "The variable x was changed while it is specified as UNCHANGED at\nline 6, col 11 to line 6, col 12 of module M",
      ],
    ],
  ])(
    "%s under ENABLED for UNCHANGED of a tuple that holds a LET definition, as TLC's Tool#enabledUnchanged enters the definition's body",
    async (_title, invariant, expectedWarnings) => {
      const warnings: string[] = [];
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLES x, y\nDx == x\nLy == LET k == y IN k\nFlat == <<Dx, Ly>>\nInit == x = 0 /\\ y = 0\nNext == x < 2 /\\ x' = x + 1 /\\ y' = y\nInv == ${invariant}\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv\nCHECK_DEADLOCK FALSE",
        onProgress: (progress) => {
          if (progress.kind === "warning") warnings.push(progress.text);
        },
      });
      expect([result.failure, result.generatedStates, result.distinctStates, warnings]).toEqual([
        undefined,
        3,
        3,
        expectedWarnings,
      ]);
    },
  );

  it("keeps each element of an instance's tuple that holds a LET definition under UNCHANGED, where TLC evaluates the definition and fails on an unassigned variable", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers\nVARIABLES x, y\nI == INSTANCE A WITH p <- x, q <- y\nInit == x = 0 /\\ y = 0\nNext == x < 2 /\\ UNCHANGED I!mixed\n====",
      config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      loadModule: (name) =>
        name === "A"
          ? "---- MODULE A ----\nVARIABLES p, q\nLq == LET k == q IN k\nmixed == <<p, Lq>>\n===="
          : undefined,
    });
    expect([result.failure, result.generatedStates, result.distinctStates, result.depth]).toEqual([
      undefined,
      2,
      1,
      1,
    ]);
  });

  it.each([
    "A == UNCHANGED <<a, f[2], g[2]>> /\\ f' = f /\\ g' = g",
    "A == [FALSE]_<<a, f[2], g[2]>> /\\ f' = f /\\ g' = g",
    "U == <<a, f[2], g[2]>>\nA == UNCHANGED U /\\ f' = f /\\ g' = g",
    "A == LET U == <<a, f[2], g[2]>> IN UNCHANGED U /\\ f' = f /\\ g' = g",
    "A == UNCHANGED <<a, <<a, f[2], g[2]>>>> /\\ f' = f /\\ g' = g",
  ])(
    "fails at the last element of an UNCHANGED tuple under ENABLED, which TLC's Tool#enabledUnchanged checks right after the first: %s",
    async (action) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLES a, f, g\nvars == <<a, f, g>>\nInit == a = 0 /\\ f = [i \\in {1} |-> 0] /\\ g = [i \\in {1} |-> 1]\n${action}\nNext == UNCHANGED vars\nSpec == Init /\\ [][Next]_vars /\\ WF_vars(A)\nProp == <>(a = 1)\n====`,
        config: "SPECIFICATION Spec\nPROPERTY Prop",
      });
      expect(result.failure?.message).toBe(
        `${UNEXPECTED_EXCEPTION}Attempted to apply function:\n<<1>>\nto argument 2, which is not in the domain of the function.`,
      );
    },
  );

  it.each([
    [
      "A == b' = 1 /\\ c' = 1 /\\ UNCHANGED <<a, b, c>>",
      [
        "The variable c was changed while it is specified as UNCHANGED at\nline 6, col 44 to line 6, col 44 of module M",
      ],
    ],
    [
      "U == <<c, a, b>>\nA == a' = 1 /\\ b' = 1 /\\ UNCHANGED U",
      [
        "The variable b was changed while it is specified as UNCHANGED at\nline 6, col 14 to line 6, col 14 of module M",
      ],
    ],
    ["U == <<c, a, b + 0>>\nA == a' = 1 /\\ b' = 1 /\\ UNCHANGED U", []],
    ["A == a' = 1 /\\ b' = 1 /\\ UNCHANGED <<c, a, b + 0>>", []],
  ])(
    "warns about the variable TLC's Tool#enabledUnchanged reaches first in an UNCHANGED tuple, checking the elements after the first last to first: %s",
    async (action, expectedWarnings) => {
      const warnings: string[] = [];
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLES a, b, c\nvars == <<a, b, c>>\nInit == a = 0 /\\ b = 0 /\\ c = 0\n${action}\nNext == UNCHANGED vars\nSpec == Init /\\ [][Next]_vars /\\ WF_vars(A)\nProp == []<>(a = 0)\n====`,
        config: "SPECIFICATION Spec\nPROPERTY Prop",
        onProgress: (progress) => {
          if (progress.kind === "warning") warnings.push(progress.text);
        },
      });
      expect([result.status, warnings]).toEqual(["success", expectedWarnings]);
    },
  );

  it.each([
    "A == c' = 1 - c /\\ f' = f /\\ UNCHANGED <<b, c, f[3]>>",
    "U == <<b, c, f[3]>>\nA == c' = 1 - c /\\ f' = f /\\ UNCHANGED U",
    "A == c' = 1 - c /\\ f' = f /\\ (LET t == <<b, c, f[3]>> IN UNCHANGED t)",
    "A == c' = 1 - c /\\ f' = f /\\ UNCHANGED <<b, <<b, c, f[3]>>>>",
    "Keep == UNCHANGED <<b, c, f[3]>>\nA == c' = 1 - c /\\ f' = f /\\ Keep",
  ])(
    "evaluates the fairness condition of a step of Next whose UNCHANGED TLC's Tool#enabledUnchanged fails on but its next-state relation doesn't reach: %s",
    async (action) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLES b, c, f\nvars == <<b, c, f>>\nInit == b = 0 /\\ c = 0 /\\ f = <<1, 2>>\n${action}\nNext == A \\/ UNCHANGED vars\nSpec == Init /\\ [][Next]_vars /\\ WF_vars(A)\nProp == <>(c = 1)\n====`,
        config: "SPECIFICATION Spec\nPROPERTY Prop\nCHECK_DEADLOCK FALSE",
      });
      expect(result.failure?.message).toBe(
        `${UNEXPECTED_EXCEPTION}Attempted to access index 3 of tuple\n<<1, 2>>\nwhich is out of bounds.`,
      );
    },
  );

  it.each([
    "A == [FALSE]_<<b, f, f[2]>> /\\ c' = 1 - c",
    "Keep == [FALSE]_<<b, f, f[2]>>\nA == Keep /\\ c' = 1 - c",
    "A == [FALSE]_<<b, <<f>>, f[2]>> /\\ c' = 1 - c",
  ])(
    "evaluates the fairness condition of a step of Next whose [A]_v TLC's Tool#enabledUnchanged fails on: %s",
    async (action) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLES b, c, f\nvars == <<b, c, f>>\nInit == b = 0 /\\ c = 0 /\\ f = <<1, 2>>\n${action}\nNext == A \\/ UNCHANGED vars\nSpec == Init /\\ [][Next]_vars /\\ WF_vars(A)\nProp == <>(c = 1)\n====`,
        config: "SPECIFICATION Spec\nPROPERTY Prop\nCHECK_DEADLOCK FALSE",
      });
      expect([
        result.failure?.message,
        result.failure?.exitCode,
        result.generatedStates,
        result.distinctStates,
      ]).toEqual([
        expect.stringContaining(
          "The action formula A appearing in a WF_v(A) or SF_v(A) operator does not specify the primed value of the variable f occurring in the state formula v.\n",
        ),
        255,
        3,
        2,
      ]);
    },
  );

  it("warns about a changed variable in the fairness condition of a step of Next whose UNCHANGED holds an expression, as TLC's Tool#enabledUnchanged does", async () => {
    const warnings: string[] = [];
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers\nVARIABLES b, c, f\nvars == <<b, c, f>>\nInit == b = 0 /\\ c = 0 /\\ f = <<1, 2>>\nA == b' = 1 - b /\\ c' = 1 /\\ f' = f /\\ UNCHANGED <<f[1], b>>\nNext == A \\/ UNCHANGED vars\nSpec == Init /\\ [][Next]_vars /\\ WF_vars(A)\nProp == <>(c = 1)\n====",
      config: "SPECIFICATION Spec\nPROPERTY Prop\nCHECK_DEADLOCK FALSE",
      onProgress: (progress) => {
        if (progress.kind === "warning") warnings.push(progress.text);
      },
    });
    expect([result.status, warnings]).toEqual([
      "liveness-violation",
      [
        "The variable b was changed while it is specified as UNCHANGED at\nline 6, col 58 to line 6, col 58 of module M",
      ],
    ]);
  });

  it("warns about the changed variable that ENABLED of a fair step reaches first in Tool#enabledUnchanged's order, after the one the step reaches first", async () => {
    const warnings: string[] = [];
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers\nVARIABLES b, c, e\nvars == <<b, c, e>>\n\nInit == b = 0 /\\ c = 0 /\\ e = 0\nA == b' = 1 - b /\\ c' = 1 - c /\\ UNCHANGED <<e, b, c>>\nNext == A \\/ UNCHANGED vars\nSpec == Init /\\ [][Next]_vars /\\ WF_vars(A)\nProp == <>(c = 1)\n====",
      config: "SPECIFICATION Spec\nPROPERTY Prop\nCHECK_DEADLOCK FALSE",
      onProgress: (progress) => {
        if (progress.kind === "warning") warnings.push(progress.text);
      },
    });
    expect([result.status, warnings]).toEqual([
      "liveness-violation",
      [
        "The variable b was changed while it is specified as UNCHANGED at\nline 7, col 49 to line 7, col 49 of module M",
        "The variable c was changed while it is specified as UNCHANGED at\nline 7, col 52 to line 7, col 52 of module M",
      ],
    ]);
  });

  it.each([
    [
      "a step that assigns through a definition whose body is a LET",
      "Lb == LET k == b IN k\nA == Lb' = 0 /\\ UNCHANGED <<a, <<a, b>>, <<c, b>>>>",
      [
        "The variable b was changed while it is specified as UNCHANGED at\nline 6, col 37 to line 6, col 37 of module M",
        "The variable b was changed while it is specified as UNCHANGED at\nline 6, col 47 to line 6, col 47 of module M",
      ],
    ],
    [
      "a step that assigns a variable after its UNCHANGED",
      "A == b' = 0 /\\ UNCHANGED <<a, <<a, b>>, <<c, b>>>> /\\ a' = a",
      [
        "The variable b was changed while it is specified as UNCHANGED at\nline 5, col 36 to line 5, col 36 of module M",
        "The variable b was changed while it is specified as UNCHANGED at\nline 5, col 46 to line 5, col 46 of module M",
      ],
    ],
  ])(
    "warns about the changed variable that ENABLED of a fair step reaches first in Tool#enabledUnchanged's order for %s",
    async (_title, definitions, expected) => {
      const warnings: string[] = [];
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLES a, b, c\nvars == <<a, b, c>>\n${definitions}\nInit == a = 0 /\\ b \\in {0, 1} /\\ c = 0\nNext == A \\/ UNCHANGED vars\nSpec == Init /\\ [][Next]_vars /\\ WF_vars(A)\nProp == <>(c = 1)\n====`,
        config: "SPECIFICATION Spec\nPROPERTY Prop\nCHECK_DEADLOCK FALSE",
        onProgress: (progress) => {
          if (progress.kind === "warning") warnings.push(progress.text);
        },
      });
      expect([result.status, warnings]).toEqual(["liveness-violation", expected]);
    },
  );

  it("warns about a changed variable that a LET definition names under UNCHANGED with -coverage, which evaluates the definition at each reference as TLC does", async () => {
    const warnings: string[] = [];
    await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers\nVARIABLES x, y\nInit == x = 0 /\\ y = 0\nNext == LET m == y IN (y' = 1 /\\ UNCHANGED m /\\ x' = x)\n====",
      config: "INIT Init\nNEXT Next",
      coverage: 1,
      onProgress: (progress) => {
        if (progress.kind === "warning") warnings.push(progress.text);
      },
    });
    expect(warnings).toEqual([
      "The variable y was changed while it is specified as UNCHANGED at\nline 5, col 44 to line 5, col 44 of module M",
    ]);
  });

  // Deviation from TLC: TLC's all-assigned path evaluates UNCHANGED x as FALSE and deadlocks without the warning.
  it.each([
    [
      "VARIABLE x\nInit == x = 0\nNext == x' = 1 /\\ UNCHANGED x",
      "line 5, col 29 to line 5, col 29 of module M",
    ],
    [
      "VARIABLES x, y\nInit == x = 0 /\\ y = 1\nNext == x' = 1 /\\ y' = 2 /\\ UNCHANGED x",
      "line 5, col 39 to line 5, col 39 of module M",
    ],
  ])(
    "warns about a changed variable under UNCHANGED after the step assigns every variable, unlike TLC: %s",
    async (definitions, location) => {
      const getOutcome = async (maxSetSize: number | undefined, coverage?: number) => {
        const warnings: string[] = [];
        const result = await check({
          source: `---- MODULE M ----\nEXTENDS Naturals\n${definitions}\n====`,
          config: "INIT Init\nNEXT Next",
          maxSetSize,
          coverage,
          onProgress: (progress) => {
            if (progress.kind === "warning") warnings.push(progress.text);
          },
        });
        return [result.status, warnings];
      };
      const expected = [
        "deadlock",
        [`The variable x was changed while it is specified as UNCHANGED at\n${location}`],
      ];
      expect(await getOutcome(undefined)).toEqual(expected);
      expect(await getOutcome(1_000_000)).toEqual(expected);
      expect(await getOutcome(undefined, 1)).toEqual(expected);
    },
  );

  it.each([
    [
      "c' = 1 - c /\\ b' = b /\\ UNCHANGED <<a, (LET m == c IN m)>> /\\ a' = a",
      "line 5, col 49 to line 5, col 63",
    ],
    [
      "c' = 1 - c /\\ b' = b /\\ (LET t == <<a, <<c>>>> IN UNCHANGED t) /\\ a' = a",
      "line 5, col 50 to line 5, col 50",
    ],
    [
      "c' = 1 - c /\\ UNCHANGED <<a, <<b, (LET m == c IN m)>>>> /\\ a' = a",
      "line 5, col 44 to line 5, col 58",
    ],
  ])(
    "warns about a changed variable in an UNCHANGED tuple's element after the step assigns every variable, as TLC's Tool#getNextStatesAllAssigned does: %s",
    async (next, location) => {
      const getOutcome = async (maxSetSize: number | undefined) => {
        const warnings: string[] = [];
        const result = await check({
          source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLES a, b, c\nInit == a = 0 /\\ b = 0 /\\ c = 0\nNext == ${next}\n====`,
          config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
          maxSetSize,
          onProgress: (progress) => {
            if (progress.kind === "warning") warnings.push(progress.text);
          },
        });
        return [result.failure, result.generatedStates, result.distinctStates, warnings];
      };
      const expected = [
        undefined,
        1,
        1,
        [
          `The variable c was changed while it is specified as UNCHANGED at\n${location} of module M`,
        ],
      ];
      expect(await getOutcome(undefined)).toEqual(expected);
      expect(await getOutcome(1_000_000)).toEqual(expected);
    },
  );

  it.each([
    [
      "VARIABLE x\nInit == x = 0\nNext == x' = {1} /\\ UNCHANGED x",
      "{1}",
      [
        "Line 5, column 9 to line 5, column 31 in M",
        "Line 5, column 9 to line 5, column 16 in M",
        "Line 5, column 21 to line 5, column 31 in M",
      ],
    ],
    [
      "VARIABLES x, y\nInit == x = 0 /\\ y = 0\nNext == x' = {1} /\\ UNCHANGED x /\\ y' = 0",
      "{1}",
      [
        "Line 5, column 9 to line 5, column 41 in M",
        "Line 5, column 9 to line 5, column 31 in M",
        "Line 5, column 9 to line 5, column 16 in M",
        "Line 5, column 21 to line 5, column 31 in M",
        "Line 5, column 31 to line 5, column 31 in M",
      ],
    ],
    [
      "VARIABLES x, y\nInit == x = 0 /\\ y = 0\nNext == LET U(v) == UNCHANGED v IN x' = {1} /\\ U(x) /\\ y' = 0",
      "{1}",
      [
        "Line 5, column 36 to line 5, column 61 in M",
        "Line 5, column 36 to line 5, column 51 in M",
        "Line 5, column 36 to line 5, column 43 in M",
        "Line 5, column 48 to line 5, column 51 in M",
        "Line 5, column 21 to line 5, column 31 in M",
        "Line 5, column 31 to line 5, column 31 in M",
      ],
    ],
    [
      "VARIABLES x, y\nInit == x = 0 /\\ y = 0\nNext == x' = {1} /\\ UNCHANGED <<y, x>> /\\ y' = 0",
      "{1}",
      [
        "Line 5, column 9 to line 5, column 48 in M",
        "Line 5, column 9 to line 5, column 38 in M",
        "Line 5, column 9 to line 5, column 16 in M",
        "Line 5, column 21 to line 5, column 38 in M",
        "Line 5, column 31 to line 5, column 38 in M",
        "Line 5, column 33 to line 5, column 33 in M",
        "Line 5, column 36 to line 5, column 36 in M",
      ],
    ],
    [
      "VARIABLES x, y\nInit == x = 0 /\\ y = 0\nNext == x' = \"a\" /\\ y' = 0 /\\ UNCHANGED x",
      '"a"',
      [
        "Line 5, column 9 to line 5, column 41 in M",
        "Line 5, column 9 to line 5, column 26 in M",
        "Line 5, column 9 to line 5, column 16 in M",
        "Line 5, column 21 to line 5, column 26 in M",
        "Line 5, column 31 to line 5, column 41 in M",
      ],
    ],
    [
      "VARIABLES x, y\nInit == x = {0} /\\ y = 0\nNext == x' = {{\"a\"}} /\\ UNCHANGED x /\\ y' = 0",
      '{"a"}',
      [
        "Line 5, column 9 to line 5, column 45 in M",
        "Line 5, column 9 to line 5, column 35 in M",
        "Line 5, column 9 to line 5, column 20 in M",
        "Line 5, column 25 to line 5, column 35 in M",
        "Line 5, column 35 to line 5, column 35 in M",
      ],
    ],
  ])(
    "compares a variable's value with its successor's under UNCHANGED, as TLC's Tool#processUnchangedImplVar calls val0.equals(val1): %s",
    async (definitions, successor, callStack) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, FiniteSets, TLC\n${definitions}\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect(result.failure?.message).toBe(
        getRuntimeException(
          `Attempted to check equality of integer 0 with non-integer:\n${successor}`,
        ),
      );
      expect(formatCallStackLines(result)).toEqual(callStack);
      expect(result.failure?.fingerprint).toBeUndefined();
    },
  );

  it("compares the value under a predicate's UNCHANGED with its successor's on TLC's path, as TLC's eval of UNCHANGED does", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers, FiniteSets, TLC\nVARIABLE x\nInit == x = 0\nNext == x' = {1} /\\ ~UNCHANGED x\n====",
      config: "INIT Init\nNEXT Next",
    });
    expect(result.failure?.message).toBe(
      getRuntimeException("Attempted to check equality of integer 0 with non-integer:\n{1}"),
    );
    expect(formatCallStackLines(result)).toEqual([
      "Line 5, column 9 to line 5, column 32 in M",
      "Line 5, column 9 to line 5, column 16 in M",
      "Line 5, column 21 to line 5, column 32 in M",
      "Line 5, column 22 to line 5, column 32 in M",
    ]);
  });

  it("evaluates the expression under a predicate's UNCHANGED before its successor, as TLC's eval of UNCHANGED does", async () => {
    const printed: string[] = [];
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers, FiniteSets, TLC\nVARIABLE x\nInit == x = 0\nNext == x' = (x + 1) % 2 /\\ ~UNCHANGED Print(x, x)\n====",
      config: "INIT Init\nNEXT Next",
      onPrint: (text) => printed.push(text),
    });
    expect(result.status).toBe("success");
    expect(printed).toEqual(["0  0", "1  1", "1  1", "0  0"]);
  });

  it.each([
    [
      "x' = {1} /\\ ~UNCHANGED <<x, x>>",
      "{1}",
      [
        "Line 5, column 9 to line 5, column 39 in M",
        "Line 5, column 9 to line 5, column 16 in M",
        "Line 5, column 21 to line 5, column 39 in M",
        "Line 5, column 22 to line 5, column 39 in M",
        "Line 5, column 32 to line 5, column 39 in M",
      ],
    ],
    [
      'x\' = "a" /\\ ~UNCHANGED {x}',
      '"a"',
      [
        "Line 5, column 9 to line 5, column 34 in M",
        "Line 5, column 9 to line 5, column 16 in M",
        "Line 5, column 21 to line 5, column 34 in M",
        "Line 5, column 22 to line 5, column 34 in M",
        "Line 5, column 32 to line 5, column 34 in M",
      ],
    ],
    [
      'x\' = "a" /\\ UNCHANGED {x}',
      '"a"',
      [
        "Line 5, column 9 to line 5, column 33 in M",
        "Line 5, column 9 to line 5, column 16 in M",
        "Line 5, column 21 to line 5, column 33 in M",
        "Line 5, column 31 to line 5, column 33 in M",
      ],
    ],
    [
      "x' = {1} /\\ UNCHANGED <<x, x>>",
      "{1}",
      [
        "Line 5, column 9 to line 5, column 38 in M",
        "Line 5, column 9 to line 5, column 16 in M",
        "Line 5, column 21 to line 5, column 38 in M",
        "Line 5, column 31 to line 5, column 38 in M",
      ],
    ],
    [
      "x' = <<1>> /\\ UNCHANGED <<x>>",
      "<<1>>",
      [
        "Line 5, column 9 to line 5, column 37 in M",
        "Line 5, column 9 to line 5, column 18 in M",
        "Line 5, column 23 to line 5, column 37 in M",
        "Line 5, column 33 to line 5, column 37 in M",
      ],
    ],
  ])(
    "frames the value a predicate's UNCHANGED compares with its successor's, as TLC's equals heads the FingerprintException with it: %s",
    async (next, successor, callStack) => {
      const reason = `Attempted to check equality of integer 0 with non-integer:\n${successor}`;
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, FiniteSets, TLC\nVARIABLE x\nInit == x = 0\nNext == ${next}\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect(result.failure?.message).toBe(getRuntimeException(reason));
      expect(formatCallStackLines(result)).toEqual(callStack);
      expect(result.failure?.fingerprint?.reason).toBe(reason);
    },
  );

  it.each([
    [
      "UNCHANGED of a tuple with an impure element",
      "LET m == <<x, RandomElement({y})>> IN (y' = y /\\ UNCHANGED m)",
      0,
      [2, 1, 1],
    ],
    [
      "UNCHANGED of a tuple with an impure element under -coverage",
      "LET m == <<x, RandomElement({y})>> IN (y' = y /\\ UNCHANGED m)",
      1,
      [2, 1, 1],
    ],
    ["a prime under -coverage", "LET m == x IN (m' = 1 - x /\\ UNCHANGED y)", 1, [3, 2, 2]],
    ["an equality under -coverage", "LET m == x' IN (m = 1 - x /\\ UNCHANGED y)", 1, [3, 2, 2]],
  ])(
    "finds the variables of a LET definition it evaluates at each reference in %s, as TLC looks through the definition",
    async (_title, next, coverage, counts) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLES x, y\nInit == x = 0 /\\ y = 0\nNext == ${next}\n====`,
        config: "INIT Init\nNEXT Next",
        coverage: coverage || undefined,
      });
      expect([result.failure, result.generatedStates, result.distinctStates, result.depth]).toEqual(
        [undefined, ...counts],
      );
    },
  );

  it("applies a function without computing the values it isn't applied to as TLC does", async () => {
    const result = await checkSteps(
      "G(n) == [k \\in {1, 2} |-> 10 \\div (k - n)]\nStep == x' = G(2)[1]",
      "INIT Init\nNEXT Step",
    );
    expect([result.failure, result.generatedStates, result.distinctStates]).toEqual([
      undefined,
      3,
      2,
    ]);
  });

  it("prints a function it can't compute in applying it outside its domain like TLC", async () => {
    const result = await checkSteps(
      "G(n) == [k \\in {1, 2} |-> 10 \\div (k - n)]\nStep == x' = G(1)[3]",
      "INIT Init\nNEXT Step",
    );
    expect(result.failure?.message).toBe(
      "TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: In applying the function\n[k \\in {1, 2} |-> <expression line 6, col 27 to line 6, col 41 of module M>],\nthe first argument is:\n3\nwhich is not in its domain.\n",
    );
  });

  it.each([
    [
      "Step == [k \\in {1, 2} |-> x' = k][3]",
      "[k \\in {1, 2} |-> <expression line 6, col 27 to line 6, col 32 of module M>],\nthe first argument is:\n3which is not in its domain.\nline 6, col 9 to line 6, col 33 of module M",
    ],
    [
      "Step == [k \\in {1}, <<a, b>> \\in {<<1, 2>>} |-> x' = a][1, <<3, 4>>]",
      "[k \\in {1}, <<a, b>> \\in {<<1, 2>>} |-> <expression line 6, col 49 to line 6, col 54 of module M>],\nthe argument number 2 is:\n<<3, 4>>\nwhich is not in its domain.\nline 6, col 9 to line 6, col 55 of module M",
    ],
  ])(
    "applies a function outside its domain in an action as TLC does in %j",
    async (step, message) => {
      const result = await checkSteps(step, "INIT Init\nNEXT Step");
      expect(result.failure?.message).toBe(
        `TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: In applying the function\n${message}`,
      );
    },
  );

  it.each(["5", "[a |-> 1]"])(
    "applies a function of two arguments to %s in an action as TLC does",
    async (argument) => {
      const result = await checkSteps(
        `Step == [k \\in {1}, j \\in {2} |-> x' = k][${argument}]`,
        "INIT Init\nNEXT Step",
      );
      expect([
        result.failure?.message,
        new Set(
          result.failure?.callStack?.map((expression) => expression.location.range?.end.column),
        ),
      ]).toEqual([
        `${UNEXPECTED_EXCEPTION}Attempted to apply a function to an argument not in its domain.\nline 6, col 9 to line 6, col 41 of module M`,
        new Set([43 + argument.length]),
      ]);
    },
  );

  it.each([
    [
      "a lazy function",
      "VARIABLE x\nInit == x = 0\nNext == x' = x + [i \\in 0..2, j \\in 1..2 |-> i][1 \\div x, 1]",
      "INIT Init\nNEXT Next",
      [
        "Line 5, column 9 to line 5, column 60 in M",
        "Line 5, column 14 to line 5, column 60 in M",
        "Line 5, column 18 to line 5, column 60 in M",
        "Line 5, column 18 to line 5, column 60 in M",
        "Line 5, column 49 to line 5, column 56 in M",
      ],
    ],
    [
      "a function a state holds",
      "VARIABLES x, f\nInit == x = 0 /\\ f = [i \\in 0..2, j \\in 1..2 |-> i + j]\nNext == x' = x + f[1, 1 \\div x] /\\ UNCHANGED f",
      "INIT Init\nNEXT Next",
      [
        "Line 5, column 9 to line 5, column 46 in M",
        "Line 5, column 9 to line 5, column 31 in M",
        "Line 5, column 14 to line 5, column 31 in M",
        "Line 5, column 18 to line 5, column 31 in M",
        "Line 5, column 18 to line 5, column 31 in M",
        "Line 5, column 23 to line 5, column 30 in M",
      ],
    ],
    [
      "a lazy function applied as an action",
      "VARIABLE x\nInit == x = 0\nNext == [i \\in 0..2, j \\in 1..2 |-> x' = x + i][1 \\div x, 1]",
      "INIT Init\nNEXT Next",
      [
        "Line 5, column 9 to line 5, column 60 in M",
        "Line 5, column 9 to line 5, column 60 in M",
        "Line 5, column 49 to line 5, column 56 in M",
      ],
    ],
    [
      "an invariant",
      "VARIABLES x, f\nInit == x = 0 /\\ f = [i \\in 0..2, j \\in 1..2 |-> i + j]\nNext == x' = x /\\ UNCHANGED f\nInv == f[1, 1 \\div x] > 0",
      "INIT Init\nNEXT Next\nINVARIANT Inv",
      [
        "Line 4, column 9 to line 4, column 55 in M",
        "Line 4, column 9 to line 4, column 13 in M",
        "Line 4, column 18 to line 4, column 55 in M",
        "Line 6, column 8 to line 6, column 25 in M",
        "Line 6, column 8 to line 6, column 21 in M",
        "Line 6, column 8 to line 6, column 21 in M",
        "Line 6, column 13 to line 6, column 20 in M",
      ],
    ],
    [
      "a recursive function",
      "VARIABLE x\nInit == x = 0\nNext == x' = (LET g[n \\in 0..3, m \\in 1..2] == IF n = 0 THEN m ELSE g[n - 1, m \\div x] IN g[2, 1])",
      "INIT Init\nNEXT Next",
      [
        "Line 5, column 9 to line 5, column 98 in M",
        "Line 5, column 15 to line 5, column 97 in M",
        "Line 5, column 91 to line 5, column 97 in M",
        "Line 5, column 48 to line 5, column 86 in M",
        "Line 5, column 69 to line 5, column 86 in M",
        "Line 5, column 69 to line 5, column 86 in M",
        "Line 5, column 78 to line 5, column 85 in M",
      ],
    ],
  ])(
    "frames the arguments of f[a, b] that fail in %s at the application's location, as TLC's call stack holds SANY's $Tuple",
    async (_title, definitions, config, callStack) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\n${definitions}\n====`,
        config,
      });
      expect(result.failure?.message).toBe("The second argument of \\div is 0.");
      expect(formatCallStackLines(result)).toEqual(callStack);
    },
  );

  it.each([
    [
      "<<1>>",
      "[k \\in {1}, j \\in {2} |-> <expression line 6, col 35 to line 6, col 40 of module M>],\nthe argument list is:\n<<1>>\nwhich does not match its formal parameter.\n",
    ],
    [
      "<<1, 2, 3>>",
      "[k \\in {1}, j \\in {2} |-> <expression line 6, col 35 to line 6, col 40 of module M>],\nthe argument list is:\n<<1, 2, 3>>\nwhich does not match its formal parameter.\n",
    ],
  ])("rejects %s for a function of two arguments in an action", async (argument, message) => {
    const result = await checkSteps(
      `Step == [k \\in {1}, j \\in {2} |-> x' = k][${argument}]`,
      "INIT Init\nNEXT Step",
    );
    expect(result.failure?.message).toBe(
      `${UNEXPECTED_EXCEPTION}In applying the function\n${message}`,
    );
  });

  it.each([
    ["[k \\in {1}, j \\in {2} |-> k + j]", "<<1, 2, 3>>", "(<<1, 2>> :> 3)"],
    [
      "[<<a, b>> \\in {<<1, 2>>}, c \\in {3} |-> a + b + c]",
      "<<<<1, 2>>>>",
      "(<<<<1, 2>>, 3>> :> 6)",
    ],
    [
      "[<<a, b>> \\in {<<1, 2>>}, c \\in {3} |-> a + b + c]",
      "<<<<1, 2>>, 3, 4>>",
      "(<<<<1, 2>>, 3>> :> 6)",
    ],
  ])(
    "rejects applying %s to the argument list %s of the wrong length",
    async (fcn, argument, shown) => {
      const result = await checkModule(`ASSUME PrintT(${fcn}[${argument}])`);
      expect(result.violation?.message).toBe(
        `In applying the function\n${shown},\nthe argument list is:\n${argument}\nwhich does not match its formal parameter.\n`,
      );
    },
  );

  it.each([
    [
      'ASSUME [<<a>> \\in {"x"} |-> 1]["x"] = 1',
      '[<<a>> \\in {"x"} |-> <expression 1>],\nthe first argument is:\n"x"',
    ],
    [
      "ASSUME (LET f[<<a>> \\in {1}] == a IN f[1]) = 1",
      "[<<a>> \\in {1} |-> <expression line 6, col 33 to line 6, col 33 of module M>],\nthe first argument is:\n1",
    ],
  ])("rejects a first argument that doesn't match its tuple pattern in %s", async (body, shown) => {
    const result = await checkModule(body);
    expect(result.violation?.message).toBe(
      `In applying the function\n${shown}\nwhich does not match its formal parameter.\n`,
    );
  });

  it("rejects a first argument that doesn't match its tuple pattern in an action", async () => {
    const result = await checkSteps(
      "Step == x' = [<<a>> \\in {1} |-> a][1]",
      "INIT Init\nNEXT Step",
    );
    expect(result.failure?.message).toBe(
      `${UNEXPECTED_EXCEPTION}In applying the function\n[<<a>> \\in {1} |-> <expression line 6, col 33 to line 6, col 33 of module M>],\nthe first argument is:\n1\nwhich does not match its formal parameter.\n`,
    );
  });

  it("rejects a first argument shorter than its tuple pattern, where TLC dereferences the null FcnLambdaValue#apply returns", async () => {
    const result = await checkModule("ASSUME [<<a, b>> \\in {<<1>>} |-> a][<<1>>] = 1");
    expect(result.violation?.message).toBe(
      "In applying the function\n[<<a, b>> \\in {<<1>>} |-> <expression line 6, col 34 to line 6, col 34 of module M>],\nthe first argument is:\n<<1>>\nwhich does not match its formal parameter.\n",
    );
  });

  it.each([
    "\\E <<a, b>> \\in {[i \\in {1, 2} |-> i]} : a = 1",
    "\\A <<a, b>> \\in {[i \\in {1, 2} |-> i]} : a = 1",
    "\\E <<a, b>> \\in [1..2 -> {3}] : a = 3",
    "{a + b : <<a, b>> \\in {[i \\in {1, 2} |-> i]}} = {3}",
    "{<<a, b>> \\in {[i \\in {1, 2} |-> i]} : a = 1} = {<<1, 2>>}",
    "[<<a, b>> \\in {[i \\in {1, 2} |-> i]} |-> a + b] = (<<1, 2>> :> 3)",
  ])("binds a function on 1..n to the tuple pattern of the assumption %s", async (assumption) => {
    const result = await checkModule(`ASSUME ${assumption}`);
    expect([result.status, result.violation?.message]).toEqual(["success", undefined]);
  });

  it.each([
    ["[<<a>> \\in {TRUE} |-> 1]", "line 6, col 18 to line 6, col 18 of module M"],
    ["{<<a>> \\in {TRUE} : TRUE}", "line 6, col 18 to line 6, col 18 of module M"],
    ["[<<a>> \\in {<<1, 2>>} |-> a]", "line 6, col 18 to line 6, col 18 of module M"],
    ["[<<a, b>> \\in {<<1>>} |-> a]", "line 6, col 18 to line 6, col 18 of module M"],
    ["{<<a>> \\in {<<1, 2>>} : a = 1}", "line 6, col 18 to line 6, col 18 of module M"],
    ["[<<>> \\in {<<1>>} |-> 1]", ""],
  ])(
    "rejects an element that doesn't match the tuple pattern of %s, where TLC casts it to TupleValue without checking its length",
    async (expression, location) => {
      const result = await checkModule(`ASSUME PrintT(${expression})`);
      expect(result.violation?.message).toBe(
        `Argument mismatch in operator application.${location}`,
      );
    },
  );

  it.each([
    "\\E <<a, b>> \\in {[i \\in {1, 2} |-> i]} : x' = a + b",
    "x' = 3 /\\ {<<a, b>> \\in {[i \\in {1, 2} |-> i]} : a = 1} # {}",
    "x' = 3 /\\ ENABLED (\\E <<a, b>> \\in {[i \\in {1, 2} |-> i]} : x' = a)",
  ])("binds a function on 1..n to the tuple pattern of the action %s", async (action) => {
    const result = await checkSteps(`Step == ${action}`, "INIT Init\nNEXT Step");
    expect([result.status, result.distinctStates]).toEqual(["success", 2]);
  });

  it.each([
    [
      "Step == <<1>>[1] /\\ UNCHANGED x",
      "INIT Init\nNEXT Step",
      `${UNEXPECTED_EXCEPTION}In computing next states, TLC expected a boolean expression,\nbut didn't find one.\nline 6, col 9 to line 6, col 16 of module M`,
    ],
    [
      "Step == 1[1] /\\ UNCHANGED x",
      "INIT Init\nNEXT Step",
      `${UNEXPECTED_EXCEPTION}In computing next states, a non-function (an integer) was applied as a function.\nline 6, col 9 to line 6, col 12 of module M`,
    ],
    [
      "Start == [k \\in {1} |-> x = 0][1]",
      "INIT Start\nNEXT Next",
      "In evaluation, the identifier x is either undefined or not an operator.\nline 6, col 25 to line 6, col 25 of module M",
    ],
  ])("applies the value of a function in %j as TLC does", async (definitions, config, message) => {
    const result = await checkSteps(definitions, config);
    expect(result.failure?.message).toBe(message);
  });

  it("computes a function definition that isn't recursive at once as TLC does", async () => {
    const result = await checkSteps(
      "F[k \\in {1}] == x = 0\nStart == F[1]",
      "INIT Start\nNEXT Next",
    );
    expect(result.failure?.message).toBe(
      "In evaluation, the identifier x is either undefined or not an operator.\nline 6, col 17 to line 6, col 17 of module M",
    );
  });

  it.each([
    ["Start == x = [k \\in {1, 2} |-> 0]\nStep == x' = x /\\ x[3] = 0", "Start", "<<0, 0>>"],
    ["Step == x' = [k \\in {1, 2} |-> 1] /\\ x'[3] = 0", "Init", "<<1, 1>>"],
  ])(
    "applies a function built over a set enumeration as the record TLC builds for %j",
    async (definitions, init, value) => {
      const result = await checkSteps(definitions, `INIT ${init}\nNEXT Step`);
      expect(result.failure?.message).toBe(
        `TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: Attempted to apply function:\n${value}\nto argument 3, which is not in the domain of the function.`,
      );
    },
  );

  it.each([
    [
      "Start == x = [k \\in SUBSET {1} |-> 0]\nStep == x' = x /\\ x[{2}] = 0",
      "Start",
      ": Attempted to apply function:\n({} :> 0 @@ {1} :> 0)\nto argument {2}, which is not in the domain of the function.",
    ],
    [
      "Step == x' = [k \\in SUBSET {1} |-> 1] /\\ x'[{2}] = 0",
      "Init",
      ": In applying the function\n({} :> 1 @@ {1} :> 1),\nthe first argument is:\n{2}\nwhich is not in its domain.\n",
    ],
  ])(
    "applies a function as TLC does once it fingerprints it in %j",
    async (definitions, init, message) => {
      const result = await checkSteps(definitions, `INIT ${init}\nNEXT Step`);
      expect(result.failure?.message).toBe(
        `TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n${message}`,
      );
    },
  );

  it("reports a non-function applied as a function in computing next states like TLC", async () => {
    const result = await checkSteps(
      "Step == x' = (IF x = 0 THEN [k \\in {1, 2} |-> k] ELSE 0)[1]",
      "INIT Init\nNEXT Step",
    );
    expect(result.failure?.message).toBe(
      "TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: A non-function (an integer) was applied as a function.\nline 6, col 14 to line 6, col 59 of module M",
    );
  });

  it("reports a set TLC can't enumerate in computing next states like TLC", async () => {
    const result = await checkSteps("Step == x' \\in Nat", "INIT Init\nNEXT Step");
    expect(result.failure?.message).toBe(
      "TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: In computing next states, the right side of \\IN is not enumerable.\nline 6, col 9 to line 6, col 18 of module M",
    );
  });

  it.each([
    ["Nat", "TLC has found a state in which the value of a variable contains Nat", undefined],
    ["{Nat}", "TLC has found a state in which the value of a variable contains Nat", 1],
    ["SUBSET Nat", "Attempted to compute the number of elements in the overridden value Nat.", 1],
    [
      "{n \\in Nat : n > 1}",
      "Attempted to enumerate { x \\in S : p(x) } when S:\nNat\nis not enumerable",
      undefined,
    ],
  ])(
    "fails to fingerprint an initial state x = %s like TLC",
    async (expression, message, sources) => {
      const result = await checkSteps(`Start == x = ${expression}`, "INIT Start\nNEXT Next");
      expect(result.failure?.message).toBe(message);
      expect(result.failure?.fingerprint?.sources.length).toBe(sources);
      expect([result.generatedStates, result.distinctStates, result.failure?.exitCode]).toEqual([
        1, 0, 75,
      ]);
    },
  );

  it("prints a set filter it can't enumerate as its bound and the location of its predicate", async () => {
    const result = await checkSteps("Start == x = {n \\in Nat : n > 1}", "INIT Start\nNEXT Next");
    expect(result.failure?.initialState?.x && formatValue(result.failure.initialState.x)).toBe(
      "{n \\in Nat : <expression line 6, col 27 to line 6, col 31 of module M> }",
    );
  });

  it("prints a set filter whose predicate is a numeral as the numeral, like TLC", async () => {
    const result = await checkSteps("Start == x = {n \\in Nat : 1}", "INIT Start\nNEXT Next");
    expect(result.failure?.initialState?.x && formatValue(result.failure.initialState.x)).toBe(
      "{n \\in Nat : <expression 1> }",
    );
  });

  it("fingerprints only the states in the model like TLC", async () => {
    const result = await checkSteps(
      "Start == x = SUBSET Nat\nC == x \\in {}",
      "INIT Start\nNEXT Next\nCONSTRAINT C",
    );
    expect([result.status, result.generatedStates, result.distinctStates]).toEqual([
      "success",
      1,
      0,
    ]);
  });

  it.each([undefined, 1])(
    "fails again as it formats a successor whose SUBSET it can't enumerate, with coverage %j, as TLC's StatePrinter does",
    async (coverage) => {
      const result = await check({
        source:
          "---- MODULE M ----\nEXTENDS Naturals\nVARIABLES f, n\nInit == n = 1 /\\ f = [i \\in 0..0 |-> 0]\nNext == n < 3 /\\ n' = n + 1 /\\ \\E g \\in [0..n -> 0..1] : f' = SUBSET g\n====",
        config: "INIT Init\nNEXT Next",
        coverage,
      });
      expect(result.failure?.message).toBe(
        `${UNEXPECTED_EXCEPTION}Attempted to compute the value of an expression of form\nSUBSET S, but S is a non-enumerable value:\n(0 :> 0 @@ 1 :> 0)`,
      );
      expect(result.failure?.traceFailure?.message).toBe(result.failure?.message);
    },
  );

  it("fails again as it prints a successor it can't fingerprint", async () => {
    const result = await checkSteps(
      "Step == x' = IF x = 1 THEN {Nat} ELSE x + 1",
      "INIT Init\nNEXT Step",
    );
    expect(result.failure?.message).toBe(
      `${UNEXPECTED_EXCEPTION}TLC has found a state in which the value of a variable contains Nat`,
    );
    expect(result.failure?.traceFailure?.message).toBe(result.failure?.message);
    expect(getFailureSummary(result)).toEqual(["error", ["0", "1"], [3, 2, 0, 2], 75]);
  });

  it("evaluates a failing VIEW again as it prints the successor, after the first error enumerated a recursive function, like TLC", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nPow2[n \\in 0..4] == IF n = 0 THEN 1 ELSE 2 * Pow2[n - 1]\nBad == IF x = 1 THEN Pow2[8] ELSE 0\nInit == x = 0\nNext == x' = 1 \\/ x' = 2\nView == <<PrintT(<<\"view\", x>>), x, Bad>>\n====",
      config: "INIT Init\nNEXT Next\nVIEW View",
    });
    expect([
      result.failure?.message,
      result.failure?.traceFailure?.message,
      result.failure?.traceFailure?.output,
    ]).toEqual([
      `${UNEXPECTED_EXCEPTION}In applying the function\n(0 :> 1 @@ 1 :> 2 @@ 2 :> 4 @@ 3 :> 8 @@ 4 :> 16),\nthe first argument is:\n8\nwhich is not in its domain.\n`,
      `${UNEXPECTED_EXCEPTION}Attempted to apply function:\n(0 :> 1 @@ 1 :> 2 @@ 2 :> 4 @@ 3 :> 8 @@ 4 :> 16)\nto argument 8, which is not in the domain of the function.`,
      ['<<"view", 1>>'],
    ]);
  });

  it.each([
    ["x = 1", [["0", "1"]], ['<<"alias", 1, 1>>', '<<"view", 1>>']],
    [
      "x = 2",
      [
        ["0", "1"],
        ["1", "2"],
      ],
      ['<<"alias", 2, 2>>', '<<"view", 2>>'],
    ],
  ])(
    "evaluates the ALIAS of each step against the successor whose VIEW fails at %s, as TLC's TLCTrace prints the trace to it",
    async (failing, states, output) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nPow2[n \\in 0..4] == IF n = 0 THEN 1 ELSE 2 * Pow2[n - 1]\nInit == x = 0\nNext == x < 3 /\\ x' = x + 1\nView == <<PrintT(<<"view", x>>), x, IF ${failing} THEN Pow2[8] ELSE 0>>\nAlias == [x |-> x, next |-> x', p |-> PrintT(<<"alias", x, x'>>)]\n====`,
        config: "INIT Init\nNEXT Next\nVIEW View\nALIAS Alias\nCHECK_DEADLOCK FALSE",
        onPrint: () => {},
      });
      expect([
        result.failure?.trace.map((step) => [
          formatValue(step.state.x),
          formatValue(step.state.next),
        ]),
        result.failure?.traceFailure?.output,
      ]).toEqual([states, output]);
    },
  );

  it("prints a successor whose VIEW fails when the alias binds no variable, as TLC's StatePrinter then skips its fingerprint", async () => {
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nPow2[n \\in 0..4] == IF n = 0 THEN 1 ELSE 2 * Pow2[n - 1]\nInit == x = 0\nNext == x < 3 /\\ x' = x + 1\nView == <<PrintT(<<"view", x>>), x, IF x = 2 THEN Pow2[8] ELSE 0>>\nAlias == [next |-> x', p |-> PrintT(<<"alias", x, x'>>)]\n====`,
      config: "INIT Init\nNEXT Next\nVIEW View\nALIAS Alias\nCHECK_DEADLOCK FALSE",
      onPrint: () => {},
    });
    expect([
      result.failure?.trace.map((step) => [formatValue(step.state.next), step.aliasOutput]),
      result.failure?.traceFailure,
    ]).toEqual([
      [
        ["1", ['<<"alias", 0, 1>>']],
        ["2", ['<<"alias", 1, 2>>']],
        ["2", ['<<"alias", 2, 2>>']],
      ],
      undefined,
    ]);
  });

  it("stops the trace at a successor whose VIEW fails on the equal values its alias rebuilds, as TLC's StatePrinter fingerprints them", async () => {
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS Integers, FiniteSets, TLC\nVARIABLE s\nPow2[n \\in 0..4] == IF n = 0 THEN 1 ELSE 2 * Pow2[n - 1]\nInit == s = {0}\nNext == Cardinality(s) < 3 /\\ s' = s \\cup {Cardinality(s)}\nView == <<PrintT(<<"view", s>>), s, IF Cardinality(s) = 3 THEN Pow2[8] ELSE 0>>\nAlias == [s |-> {e : e \\in s}]\n====`,
      config: "INIT Init\nNEXT Next\nVIEW View\nALIAS Alias\nCHECK_DEADLOCK FALSE",
      onPrint: () => {},
    });
    expect([
      result.failure?.trace.map((step) => formatValue(step.state.s)),
      result.failure?.traceFailure?.message,
    ]).toEqual([
      ["{0}", "{0, 1}"],
      expect.stringContaining("to argument 8, which is not in the domain of the function."),
    ]);
  });

  it.each([
    ["VIEW", 'View == <<PrintT(<<"view", x>>), Fails(x)>>', "", ['<<"view", 0>>', '<<"view", 1>>']],
    [
      "PROPERTY",
      'View == <<PrintT(<<"view", x>>), x>>\nProp == [][Fails(x\')]_x',
      "\nPROPERTY Prop",
      ['<<"view", 0>>', '<<"view", 1>>'],
    ],
    [
      "CONSTRAINT",
      'View == <<PrintT(<<"view", x>>), x>>\nConstr == Fails(x)',
      "\nCONSTRAINT Constr",
      ['<<"view", 0>>'],
    ],
  ])(
    "evaluates the VIEW of a successor that fails its %s only as TLC fingerprints it before the error",
    async (_kind, definitions, config, printed) => {
      const lines: string[] = [];
      await check({
        source: `---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nPow2[n \\in 0..4] == IF n = 0 THEN 1 ELSE 2 * Pow2[n - 1]\nFails(v) == IF v = 1 THEN Pow2[8] > 0 ELSE TRUE\nInit == x = 0\nNext == x' = 1 \\/ x' = 2\n${definitions}\n====`,
        config: `INIT Init\nNEXT Next\nVIEW View${config}`,
        onPrint: (line) => lines.push(line),
      });
      expect(lines).toEqual(printed);
    },
  );

  it.each([
    ["master" as const, "tlc2.tool.EvalException\n: The second argument"],
    ["1.7.4" as const, "java.lang.RuntimeException\n: tlc2.tool.EvalException: The second"],
  ])("fails to fingerprint a function whose body fails in TLC %s", async (version, wrapped) => {
    const result = await checkSteps(
      "Step == x' = [k \\in SUBSET {1} |-> 1 \\div 0]",
      "INIT Init\nNEXT Step",
      version,
    );
    const failure = result.failure;
    expect(failure?.traceFailure?.message ?? failure?.message).toContain(wrapped);
    expect([result.generatedStates, failure?.exitCode]).toEqual([2, 255]);
  });

  it("doesn't force a function TLC builds lazily in a disabled action", async () => {
    const result = await checkSteps(
      "Step == x' = [k \\in SUBSET {1} |-> 1 \\div 0] /\\ FALSE",
      "INIT Init\nNEXT Step",
    );
    expect([result.status, result.failure]).toEqual(["deadlock", undefined]);
  });

  it.each(["INVARIANT", "CONSTRAINT"])(
    "fails at a non-boolean conjunct of %s P as the conjunction does",
    async (kind) => {
      const result = await checkSteps(
        "P == /\\ x < 3\n     /\\ IF x = 1 THEN 1 ELSE TRUE",
        `INIT Init\nNEXT Next\n${kind} P`,
      );
      expect(result.failure?.message).toContain(
        "A non-boolean expression (an integer) was used as a formula in a conjunction.\nline 7, col 9 to line 7, col 33 of module M",
      );
    },
  );

  it.each([
    ["/\\", "K", "conjunction"],
    ["/\\", "3", "conjunction"],
    ["\\/", "K", "disjunction"],
    ["\\/", "3", "disjunction"],
  ])(
    "reports a non-boolean %s junct that an INSTANCE substitutes with %s where the instanced module writes it",
    async (junction, substitute, form) => {
      const result = await check({
        source: `---- MODULE M ----\nCONSTANT K\nVARIABLE x\n---- MODULE I ----\nCONSTANT L\nVARIABLE y\nBad == ${junction} L\n       ${junction} y = 0\n====\nT == INSTANCE I WITH y <- x, L <- ${substitute}\nInit == x = 0\nNext == UNCHANGED x\nInv == T!Bad\n====`,
        config: "CONSTANT K = 3\nINIT Init\nNEXT Next\nINVARIANT Inv",
      });
      expect(result.failure?.message).toBe(
        `A non-boolean expression (an integer) was used as a formula in a ${form}.\nline 7, col 11 to line 7, col 11 of module M`,
      );
    },
  );

  it.each([
    [
      "a defined record",
      "h == [a |-> 3, b |-> 2, c |-> 1]\nASSUME",
      'Attempted to enumerate S \\cup T when S:\n"c"\nand T:\n"d"\nare not both enumerable',
    ],
    [
      "a LET record",
      "ASSUME LET h == [a |-> 3, b |-> 2, c |-> 1] IN",
      'Attempted to check equality of string "a" with non-string:\n"c" \\cup "d"',
    ],
  ])(
    "searches the DOMAIN of %s as TLC's SetEnumValue#member does",
    async (_name, prefix, message) => {
      const result = await check({
        source: `---- MODULE M ----\n${prefix} ("c" \\cup "d") \\in DOMAIN h\n====`,
        config: "",
      });
      expect(result.violation?.message).toBe(message);
    },
  );

  it.each([
    ["h = h", "DOMAIN h"],
    ["h \\in {h}", "DOMAIN h"],
    ["h = h", "DOMAIN [h EXCEPT !.a = 0]"],
  ])(
    "searches the DOMAIN of a record after %s as a sorted set in %s, as TLC's RecordValue#equals sorts it",
    async (comparison, domain) => {
      const result = await check({
        source: `---- MODULE M ----\nASSUME LET h == [a |-> 3, b |-> 2, c |-> 1] IN (${comparison}) /\\ (("c" \\cup "d") \\in ${domain})\n====`,
        config: "",
      });
      expect(result.violation?.message).toBe(
        'Attempted to enumerate S \\cup T when S:\n"c"\nand T:\n"d"\nare not both enumerable',
      );
    },
  );

  it("searches the DOMAIN of a record that TLC fingerprinted in a state as a sorted set", async () => {
    const result = await check({
      source:
        '---- MODULE M ----\nVARIABLE h\nInit == h = [c |-> 3, a |-> 1, b |-> 2]\nNext == UNCHANGED h\nInv == ("c" \\cup "d") \\in DOMAIN h\n====',
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
    });
    expect(result.failure?.message).toContain(
      'Attempted to enumerate S \\cup T when S:\n"c"\nand T:\n"d"\nare not both enumerable',
    );
  });

  it.each([
    ["x /\\ TRUE", 255],
    ['Assert(FALSE, "a")', 14],
  ])(
    "reports a success to the summary and exits with the status of %s when the replay of the next state doesn't fail again",
    async (failing, exitCode) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0 /\\ TLCSet(1, 0)\nNext == TLCSet(1, TLCGet(1) + 1) /\\ x' = IF TLCGet(1) = 1 THEN ${failing} ELSE x\n====`,
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      });
      expect([
        result.failure?.callStack,
        result.outDegrees && getOutDegreeSummary(result.outDegrees),
        result.failure?.exitCode,
      ]).toEqual([
        undefined,
        "The average outdegree of the complete state graph is 0 (minimum is 0, the maximum 0 and the 95th percentile is 0).",
        exitCode,
      ]);
    },
  );

  it.each([
    [
      "checks the postconditions of a deadlocked failed state",
      'Init == x = 0 /\\ TLCSet(1, 0) /\\ PrintT(<<"i", TLCGet(1)>>)\nNext == TLCSet(1, TLCGet(1) + 1) /\\ PrintT(<<"n", TLCGet(1)>>) /\\ x\' = IF TLCGet(1) = 1 THEN (x /\\ TRUE) ELSE x\nPost == PrintT(<<"post", TLCGet(1)>>)',
      "INIT Init\nNEXT Next\nPOSTCONDITION Post",
      ['<<"i", 0>>', '<<"post", 0>>'],
      ['<<"n", 1>>'],
      75,
    ],
    [
      "rebuilds the trace to a successor that fails a constraint",
      'Init == x = 0 /\\ TLCSet(1, 0)\nNext == x < 3 /\\ \\E b \\in {1, 2} : TLCSet(1, TLCGet(1) + 1) /\\ x\' = x + b\nC == PrintT(<<"c", x, TLCGet(1)>>) /\\ IF x = 3 /\\ TLCGet(1) \\in {5, 6} THEN 1 \\in 2 ELSE TRUE',
      "INIT Init\nNEXT Next\nCONSTRAINT C\nCHECK_DEADLOCK FALSE",
      [],
      ['<<"c", 3, 6>>'],
      75,
    ],
    [
      "rebuilds the trace to a successor that fails an invariant",
      'Init == x = 0 /\\ TLCSet(1, 0)\nNext == x < 3 /\\ \\E b \\in {1, 2} : TLCSet(1, TLCGet(1) + 1) /\\ PrintT(<<"n", x, TLCGet(1)>>) /\\ x\' = IF TLCGet(1) = 8 THEN (x /\\ TRUE) ELSE x + b\nInv == IF x = 4 /\\ TLCGet(1) = 6 THEN 1 \\in 2 ELSE TRUE',
      "INIT Init\nNEXT Next\nINVARIANT Inv\nCHECK_DEADLOCK FALSE",
      [],
      ['<<"n", 2, 5>>', '<<"n", 2, 6>>'],
      76,
    ],
  ])(
    "%s before TLC's ModelChecker replays the next state",
    async (_title, definitions, config, traceOutput, trailingOutput, exitCode) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\n${definitions}\n====`,
        config,
        onPrint: () => {},
      });
      expect([
        result.failure?.traceOutput,
        result.failure?.trailingOutput,
        result.failure?.exitCode,
      ]).toEqual([traceOutput, trailingOutput, exitCode]);
    },
  );

  it("evaluates the VIEW once for each successor as TLC's ModelChecker replays the next state", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nNext == x' = 1 \\/ x' = 2\nView == <<PrintT(<<\"view\", x>>), x>>\nInv == IF x = 1 THEN 1 \\in 2 ELSE TRUE\n====",
      config: "INIT Init\nNEXT Next\nVIEW View\nINVARIANT Inv",
      onPrint: () => {},
    });
    expect([result.failure?.trailingOutput, result.failure?.exitCode]).toEqual([
      ['<<"view", 1>>', '<<"view", 2>>'],
      76,
    ]);
  });

  it("keeps the initial state of a failed step as it is, as TLC's TLCTrace prints it without generating the initial states again", async () => {
    const result = await check({
      source:
        '---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0 /\\ TLCSet(1, 0)\nNext == \\E b \\in {1, 2} : TLCSet(1, TLCGet(1) + 1) /\\ PrintT(<<"n", b, TLCGet(1)>>) /\\ x\' = x + b\nC == IF x = 2 /\\ TLCGet(1) \\in {2, 6} THEN 1 \\in 2 ELSE TRUE\n====',
      config: "INIT Init\nNEXT Next\nCONSTRAINT C",
      onPrint: () => {},
    });
    expect([
      result.failure?.trace.map((step) => step.output),
      result.failure?.trailingOutput,
      result.failure?.exitCode,
    ]).toEqual([[[], ['<<"n", 1, 3>>', '<<"n", 2, 4>>']], ['<<"n", 1, 5>>', '<<"n", 2, 6>>'], 75]);
  });

  it("prints what the replay of a failed constraint prints after the trace", async () => {
    const result = await checkSteps(
      'C == PrintT(<<"c", x>>) /\\ (IF x = 2 THEN 1 \\in 2 ELSE TRUE)',
      "INIT Init\nNEXT Next\nCONSTRAINT C",
    );
    expect(result.failure?.trace.map((step) => formatValue(step.state.x))).toEqual(["0", "1", "2"]);
    expect(result.failure?.trailingOutput).toEqual(['<<"c", 2>>']);
  });

  it.each([
    ["INVARIANT", "P == x < 2 \\/ 1 \\div 0 = 0"],
    ["PROPERTY", "P == [][x' < 2 \\/ 1 \\div 0 = 0]_x"],
  ])(
    "prints only the replay after the trace when %s P fails to evaluate",
    async (kind, innerCheck) => {
      const result = await checkSteps(
        `Step == Next /\\ PrintT(<<"s", x>>)\nSpec == Init /\\ [][Step]_x\n${innerCheck}`,
        `SPECIFICATION Spec\n${kind} P`,
      );
      expect([result.failure?.traceOutput, result.failure?.trailingOutput]).toEqual([
        [],
        ['<<"s", 1>>'],
      ]);
    },
  );

  it.each([
    ["Fail \\/ Shown", "", [['<<"s", 0>>'], []]],
    ["Fail \\/ Shown", "CHECK_DEADLOCK FALSE", [[], []]],
    ["Shown \\/ Fail", "", [[], ['<<"s", 1>>']]],
  ])(
    "prints the output of the trace again after %s fails only as TLC finds the state deadlocked (%s)",
    async (step, config, expected) => {
      const result = await checkSteps(
        `Shown == PrintT(<<"s", x>>) /\\ Next\nFail == x = 1 /\\ x' = 1 /\\ 1\nStep == ${step}`,
        `INIT Init\nNEXT Step\n${config}`,
      );
      expect([result.failure?.traceOutput, result.failure?.trailingOutput ?? []]).toEqual(expected);
    },
  );

  it("leaves out the state an action property fails on from the behavior graph in TLC 1.7.4", async () => {
    const result = await checkSteps(
      `Step == Next /\\ PrintT(<<"s", x>>)\nSpec == Init /\\ [][Step]_x /\\ WF_x(Step)\nP == [][x' < 2 \\/ 1 \\div 0 = 0]_x\nL == <>(x = 3)`,
      "SPECIFICATION Spec\nPROPERTY P\nPROPERTY L",
      "1.7.4",
    );
    expect(result.failure?.trailingOutput).toEqual(['<<"s", 1>>']);
  });

  it.each(["1.7.4" as const, undefined])(
    "names an action property that fails to evaluate in TLC %s",
    async (version) => {
      const result = await checkSteps(
        "P == [][1 \\div (2 - x) >= 0]_x\nSpec == Init /\\ [][Next]_x",
        "SPECIFICATION Spec\nPROPERTY P",
        version,
      );
      expect(result.failure?.message).toBe(
        "Evaluating action property P failed.\nThe second argument of \\div is 0.",
      );
      expect(getFailureSummary(result)).toEqual(["error", ["0", "1", "2", "3"], [4, 4, 0, 4], 255]);
    },
  );

  it.each(["P", "Q"])(
    "exits 13 when action property %s fails and the behavior graph then fails on the state, as TLC's Worker keeps the code doNextEvalFailed stored",
    async (property) => {
      const result = await checkSteps(
        'Spec == Init /\\ [][Next]_x /\\ WF_x(Next /\\ 1 \\div x > 0)\nP == [][x\' = "a" \\/ x = "a"]_x\nQ == [][Assert(x\' # 1, "boom")]_x\nL == <>(x = 3)',
        `SPECIFICATION Spec\nPROPERTY ${property}\nPROPERTY L`,
      );
      expect([result.failure?.message.split("\n")[0], result.failure?.exitCode]).toEqual([
        `Evaluating action property ${property} failed.`,
        13,
      ]);
    },
  );

  it("reports the behavior up to a state whose successors fail to evaluate", async () => {
    const result = await checkSteps(
      'Step == Next /\\ Assert(x < 1, "boom")',
      "INIT Init\nNEXT Step",
    );
    expect(result.failure?.message).toBe(
      'The first argument of Assert evaluated to FALSE; the second argument was:\n"boom"',
    );
    expect(getFailureSummary(result)).toEqual(["error", ["0", "1"], [2, 2, 0, 2], 14]);
  });

  it("reports a check that is not a boolean at the location of its predicate", async () => {
    const getMessage = async (definitions: string, config: string) =>
      (await checkSteps(definitions, `INIT Init\nNEXT Next\n${config}`)).failure?.message;
    expect(await getMessage("Inv == x + 1", "INVARIANT Inv")).toBe(
      "TLC expected a boolean value, but did not find one. line 6, col 8 to line 6, col 12 of module M",
    );
    expect(await getMessage("Inv == 1", "INVARIANT Inv")).toBe(
      "TLC expected a boolean value, but did not find one. 1",
    );
    expect(await getMessage("C == x' + 1", "ACTION_CONSTRAINT C")).toBe(
      "TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: TLC expected a boolean value, but did not find one. line 6, col 6 to line 6, col 11 of module M",
    );
    expect(await getMessage("C == (x' + 1)", "ACTION_CONSTRAINT C")).toBe(
      "TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: TLC expected a boolean value, but did not find one. line 6, col 7 to line 6, col 12 of module M",
    );
    const property = await checkSteps(
      "Spec == Init /\\ [][Next]_x\nP == [][x' + 1]_x",
      "SPECIFICATION Spec\nPROPERTY P",
    );
    expect(property.failure?.message).toBe(
      "Evaluating action property P failed.\nAttempted to evaluate an expression of form [A]_e, but A was not a boolean.\nline 7, col 8 to line 7, col 17 of module M",
    );
  });

  it.each([
    ["D == x + 1\nInv == D", "INIT Init\nNEXT Next\nINVARIANT Inv", 7, 8],
    ["D == x + 1\nInv == D", "INIT Init\nNEXT Next\nCONSTRAINT Inv", 7, 8],
    ["D == x + 1\nSpec == Init /\\ [][Next]_x\nP == [](D)", "SPECIFICATION Spec\nPROPERTY P", 8, 9],
    [
      "D == x + 1\nSpec == Init /\\ [][Next]_x\nP == [](D) /\\ [](x \\in Nat)",
      "SPECIFICATION Spec\nPROPERTY P",
      8,
      9,
    ],
    ["f[a \\in {1}] == x = 0\nInv == f", "INIT Init\nNEXT Next\nINVARIANT Inv", 7, 8],
    [
      "f[a \\in {1}] == x = 0\nSpec == Init /\\ [][Next]_x\nP == [](f)",
      "SPECIFICATION Spec\nPROPERTY P",
      8,
      9,
    ],
  ])(
    "reports a non-boolean reference that %j checks at the reference, as TLC evaluates it as written",
    async (definitions, config, line, column) => {
      expect((await checkSteps(definitions, config)).failure?.message).toBe(
        `TLC expected a boolean value, but did not find one. line ${line}, col ${column} to line ${line}, col ${column} of module M`,
      );
    },
  );

  it.each([
    ["f[a \\in {1}] == x = 0", "INIT Init\nNEXT Next\nINVARIANT f", false, 6, 21],
    ["f[a \\in {1}] == x = 0", "INIT Init\nNEXT Next\nCONSTRAINT f", false, 6, 21],
    [
      "f[a \\in {1}] == x = 0\nSpec == Init /\\ [][Next]_x",
      "SPECIFICATION Spec\nPROPERTY f",
      false,
      6,
      21,
    ],
    [
      "f[a \\in {1}] == x = 0\nSpec == Init /\\ [][Next]_x\nP == f /\\ x \\in Nat",
      "SPECIFICATION Spec\nPROPERTY P",
      false,
      6,
      21,
    ],
    [
      "f[a \\in {1}] == x = 0\nSpec == Init /\\ [][Next]_x /\\ f",
      "SPECIFICATION Spec",
      true,
      6,
      21,
    ],
    [
      "CONSTANT N\nf[a \\in {1}] == TRUE",
      "INIT Init\nNEXT Next\nINVARIANT N\nCONSTANT N <- f",
      false,
      7,
      20,
    ],
    [
      "CONSTANT N\nf[a \\in {1}] == TRUE",
      "INIT Init\nNEXT Next\nCONSTRAINT N\nCONSTANT N <- f",
      false,
      7,
      20,
    ],
    [
      "CONSTANT N\nf[a \\in {1}] == TRUE\nSpec == Init /\\ [][Next]_x",
      "SPECIFICATION Spec\nPROPERTY N\nCONSTANT N <- f",
      false,
      7,
      20,
    ],
    [
      "CONSTANT N\nf[a \\in {1}] == TRUE\nSpec == Init /\\ [][Next]_x /\\ N",
      "SPECIFICATION Spec\nCONSTANT N <- f",
      true,
      7,
      20,
    ],
    ["CONSTANT N\nf[a \\in {1}] == TRUE", "SPECIFICATION N\nCONSTANT N <- f", true, 7, 20],
  ])(
    "checks the function definition %j reaches under %j as its construction, as TLC's OpDefNode has it for a body",
    async (definitions, config, isInitial, line, column) => {
      const location = `line ${line}, col 1 to line ${line}, col ${column} of module M`;
      expect((await checkSteps(definitions, config)).failure?.message).toBe(
        isInitial
          ? `In computing initial states, TLC expected a boolean expression,\nbut instead found <<TRUE>>.\n${location}`
          : `TLC expected a boolean value, but did not find one. ${location}`,
      );
    },
  );

  it("names the initial state a check fails on unless a standard module fails", async () => {
    const config = "INIT Init\nNEXT Next\nINVARIANT Inv";
    const core = await checkSteps("Inv == (CHOOSE y \\in {} : TRUE) = x", config);
    const standard = await checkSteps("Inv == 1 \\div x = 0", config);
    expect(core.failure?.initialState).toEqual({ x: 0 });
    expect(getFailureSummary(core)).toEqual(["error", [], [1, 1, 1, 1], 75]);
    expect(standard.failure?.initialState).toBeUndefined();
    expect(getFailureSummary(standard)).toEqual(["error", [], [1, 1, 1, 1], 75]);
  });

  it("checks only the assumptions of a model without variables or an initial predicate", async () => {
    const result = await check({ source: "---- MODULE M ----\nASSUME TRUE\n====", config: "" });
    expect(result.status).toBe("success");
    expect([result.generatedStates, result.distinctStates, result.depth]).toEqual([0, 0, 0]);
    await expect(
      check({ source: "---- MODULE M ----\nVARIABLE x\n====", config: "" }),
    ).rejects.toThrow(TlaConfigError);
  });

  it("reports an assumption that fails to evaluate and skips axioms", async () => {
    const result = await checkModule("AXIOM 1 = 2\nASSUME CHOOSE n \\in {} : TRUE");
    expect(result.status).toBe("assumption-violation");
    expect(result.violation?.name).toBe("line 7, col 8 to line 7, col 29 of module M");
    expect(result.violation?.message).toMatch(
      /^Attempted to compute the value of an expression of form\nCHOOSE x \\in S: P/,
    );
  });

  it("words arithmetic, sequence, and membership errors like TLC", async () => {
    const cases = [
      ["1 \\div 0 = 0", "The second argument of \\div is 0."],
      ["1 % 0 = 0", "The second argument of % should be a positive number, but instead it is:\n0"],
      [
        "2 ^ (-1) = 0",
        "The second argument of ^ should be a natural number, but instead it is:\n-1",
      ],
      ["0 ^ 0 = 0", "0^0 is undefined."],
      ["2147483647 + 1 = 0", "Overflow when computing 2147483647+1"],
      ["-2147483647 - 2 = 0", "Overflow when computing -2147483647-2"],
      ["65536 * 65536 = 0", "Overflow when computing 65536*65536"],
      ["2 ^ 31 = 0", "Overflow when computing 2^31"],
      ["-(-2147483647 - 1) = 0", "Overflow when computing --2147483648"],
      ["(-2147483647 - 1) \\div (-1) = 0", "Overflow when computing -2147483648 \\div -1"],
      ['"a" < 1', 'The first argument of < should be an integer, but instead it is:\n"a"'],
      ['1 >= "a"', 'The second argument of >= should be an integer, but instead it is:\n"a"'],
      [
        "1 /\\ (TRUE)",
        "Attempted to evaluate an expression of form P /\\ Q when P was\nan integer.\nline 6, col 8 to line 6, col 18 of module M",
      ],
      [
        "FALSE \\/ (1) \\/ TRUE",
        "Attempted to evaluate an expression of form P \\/ Q when Q was\nan integer.\nline 6, col 8 to line 6, col 19 of module M",
      ],
      ["Head(<<>>) = 0", "Attempted to apply Head to the empty sequence."],
      ["Tail(<<>>) = 0", "Attempted to apply Tail to the empty sequence."],
      ["Len(1) = 0", "The argument of Len should be a sequence, but instead it is:\n1"],
      [
        "Append(1, 2) = 0",
        "Evaluating an expression of the form Append(s, v) when s is not a sequence:\n1",
      ],
      [
        "1 \\o <<1>> = 0",
        "Evaluating an expression of the form s \\o t when s is not a sequence:\n1",
      ],
      [
        '"ab" \\o <<1>> = 0',
        "Evaluating an expression of the form t \\o s when s is not a string:\n<<1>>",
      ],
      [
        "SubSeq(<<1, 2>>, 1, 3) = <<>>",
        "The third argument of SubSeq must be in the domain of its first argument:\n<<1, 2>>\n, but instead it is\n3",
      ],
      [
        "SubSeq(<<>>, 1, 1) = <<>>",
        "The second argument of SubSeq must be in the domain of its first argument:\n<<>>\n, but instead it is\n1",
      ],
      [
        "SelectSeq(<<1>>, LAMBDA e: 1) = <<>>",
        "The second argument of SelectSeq should be a boolean-valued operator, but instead it is:\n<Operator LAMBDA>",
      ],
      [
        "SelectSeq(<<<<1>>>>, Tail) = <<>>",
        "The second argument of SelectSeq should be a boolean-valued operator, but instead it is:\n<Java Method: public static tlc2.value.impl.Value tlc2.module.Sequences.Tail(tlc2.value.impl.Value)>",
      ],
      ["Cardinality(Nat) = 0", "Attempted to compute cardinality of the value\nNat"],
      ...[
        ['"a" + 1 = 0', "Plus", "StringValue"],
        ['1 \\div "a" = 0', "Divide", "StringValue"],
        ["{1} * 2 = 0", "Times", "SetEnumValue"],
        ["2 % <<1>> = 0", "Mod", "TupleValue"],
        ["2 ^ [a |-> 1] = 0", "Expt", "RecordValue"],
        ["1 - TRUE = 0", "Minus", "BoolValue"],
        ["Nat + 1 = 0", "Plus", "UserValue"],
        ["[{1} -> {1}] + 1 = 0", "Plus", "SetOfFcnsValue"],
        ["({1} \\X {1}) + 1 = 0", "Plus", "SetOfTuplesValue"],
        ["[e \\in Nat |-> e] + 1 = 0", "Plus", "FcnLambdaValue"],
      ].map((item) => [
        item[0],
        `Attempted to apply the operator overridden by the Java method\npublic static tlc2.value.impl.IntValue tlc2.module.Integers.${item[1]}(tlc2.value.impl.IntValue,tlc2.value.impl.IntValue),\nbut it produced the following error:\nCannot cast tlc2.value.impl.${item[2]} to tlc2.value.impl.IntValue`,
      ]),
      [
        '1 .. "a" = {}',
        "Attempted to apply the operator overridden by the Java method\npublic static tlc2.value.impl.IntervalValue tlc2.module.Integers.DotDot(tlc2.value.impl.IntValue,tlc2.value.impl.IntValue),\nbut it produced the following error:\nCannot cast tlc2.value.impl.StringValue to tlc2.value.impl.IntValue",
      ],
      [
        '-"a" = 0',
        "Attempted to apply the operator overridden by the Java method\npublic static tlc2.value.impl.IntValue tlc2.module.Integers.Neg(tlc2.value.impl.IntValue),\nbut it produced the following error:\nCannot cast tlc2.value.impl.StringValue to tlc2.value.impl.IntValue",
      ],
      [
        "IsFiniteSet(UNION UNION {{3}, {r \\in SUBSET {{1}, {2}} : TRUE}})",
        "Attempted to apply the operator overridden by the Java method\npublic static tlc2.value.IBoolValue tlc2.module.FiniteSets.IsFiniteSet(tlc2.value.impl.Value),\nbut it produced the following error:\nAttempted to check if the integer 3 is a finite set.",
      ],
      [
        'IsFiniteSet("a")',
        'Attempted to apply the operator overridden by the Java method\npublic static tlc2.value.IBoolValue tlc2.module.FiniteSets.IsFiniteSet(tlc2.value.impl.Value),\nbut it produced the following error:\nAttempted to check if the string "a" is a finite set.',
      ],
      ['"a" \\in Nat', 'Attempted to check if the value:\n"a"\nis an element of Nat.'],
      ['"a" \\in 1..2', 'Attempted to check if the value:\n"a"\nis in the integer interval 1..2'],
      ["1 \\in TRUE", "Attempted to check if the value:\n1\nis an element of the boolean TRUE"],
      ["1 \\in [a |-> 1]", "Attempted to check if element:\n1\nis in the record:\n[a |-> 1]"],
      ["1 \\in <<1>>", "Attempted to check set membership in a tuple value."],
      [
        "(SUBSET 0)..2 = {}",
        "Attempted to apply the operator overridden by the Java method\npublic static tlc2.value.impl.IntervalValue tlc2.module.Integers.DotDot(tlc2.value.impl.IntValue,tlc2.value.impl.IntValue),\nbut it produced the following error:\nCannot cast tlc2.value.impl.SubsetValue to tlc2.value.impl.IntValue",
      ],
      ["SUBSET 0 = {}", "Attempted to compute the number of elements in the integer 0."],
      ['SUBSET "a" = {}', 'Attempted to compute the number of elements in the string "a".'],
      [
        "SUBSET <<1, 2>> = {}",
        "Attempted to compute the value of an expression of form\nSUBSET S, but S is a non-enumerable value:\n<<1, 2>>",
      ],
      [
        "1 \\in [{1} -> {2}]",
        "Attempted to check if \n1\nwhich is not a TLC function value, is in the set of functions:\n{<<2>>}",
      ],
      ["{{}} \\cup {1} = {}", "Attempted to check equality of the set {} with the value:\n1"],
      ["{1} \\ {{}} = {}", "Attempted to check equality of the set {} with the value:\n1"],
      ["{{}} \\cap {1} = {}", "Attempted to check equality of integer 1 with non-integer:\n{}"],
      [
        "0 \\in SUBSET {1}",
        "Attempted to check if the non-enumerable value\n0\nis element of\n{{}, {1}}",
      ],
      [
        "Nat \\in SUBSET Nat",
        "Attempted to check if the non-enumerable value\nNat\nis element of\nSUBSET Nat",
      ],
      [
        "{1, 2} \\subseteq 0",
        "Attempted to check if the value:\n1\nis an element of the integer 0",
      ],
      [
        "{1} \\subseteq [a |-> 1]",
        "Attempted to check if element:\n1\nis in the record:\n[a |-> 1]",
      ],
      ["{} \\subseteq 0", undefined],
      [
        "({1} \\cup {e \\in {1} \\cup TRUE : TRUE}) \\subseteq {}",
        "Attempted to enumerate S \\cup T when S:\n{1}\nand T:\nTRUE\nare not both enumerable",
      ],
    ];
    const messages = await Promise.all(
      cases.map(async (item) => (await checkModule(`ASSUME ${item[0]}`)).violation?.message),
    );
    expect(messages).toEqual(cases.map((item) => item[1]));
  });

  it("fails a Java override of no arguments that a <- applies to some, like TLC", async () => {
    const getError = (signature: string) =>
      getJavaError(
        `value.impl.Value tlc2.module.${signature}()`,
        "cannot convert MethodHandle()Value to (Value[])Value",
      );
    const one = "CONSTANT F(_)\nASSUME PrintT(F(1))";
    const cases = [
      ["Naturals, TLC", one, "F <- Nat", getError("Naturals.Nat")],
      [ALL_MODULES, one, "F <- Int", getError("Integers.Int")],
      [
        "Integers, Sequences, FiniteSets, TLC",
        "Op(a) == a\nASSUME PrintT(Op(1))",
        "Op <- STRING",
        getError("Strings.STRING"),
      ],
      [ALL_MODULES, one, "F <- EmptyBag", getError("Bags.EmptyBag")],
      [
        ALL_MODULES,
        "CONSTANT F(_)\nASSUME PrintT(F(1) = 1)",
        "F <- JavaTime",
        getError("TLC.JavaTime"),
      ],
      [ALL_MODULES, one, "F <- Any", getError("TLC.Any")],
      [
        ALL_MODULES,
        "CONSTANT F(_)\nAp(Op(_)) == Op(1)\nASSUME PrintT(Ap(F))",
        "F <- Nat",
        getError("Integers.Nat"),
      ],
    ];
    expect(await getOverrideMessages(cases)).toEqual(cases.map((item) => item[3]));
  });

  it("checks the number of arguments an arithmetic Java override gets from a <-, like TLC", async () => {
    const integers = "tlc2.value.impl.IntValue,tlc2.value.impl.IntValue";
    const one = "CONSTANT F(_)\nASSUME PrintT(F(1))";
    const cases = [
      [
        "Naturals, TLC",
        one,
        "F <- +",
        getJavaError(
          `value.impl.IntValue tlc2.module.Naturals.Plus(${integers})`,
          "array is not of length 2",
        ),
      ],
      [
        "Naturals, TLC",
        one,
        "F <- ..",
        getJavaError(
          `value.impl.IntervalValue tlc2.module.Naturals.DotDot(${integers})`,
          "array is not of length 2",
        ),
      ],
      [
        "Integers, TLC",
        "CONSTANT F(_, _)\nASSUME PrintT(F(1, 2))",
        "F <- -.",
        getJavaError(
          "value.impl.IntValue tlc2.module.Integers.Neg(tlc2.value.impl.IntValue)",
          "array is not of length 1",
        ),
      ],
    ];
    expect(await getOverrideMessages(cases)).toEqual(cases.map((item) => item[3]));
  });

  it("applies the Java override that a <- gives a name of no arguments to none, like TLC", async () => {
    const getError = (signature: string, result: string) =>
      getJavaError(signature, `handle's method type (IValue[])${result} but found ()Value`);
    const none = "CONSTANT N\nASSUME PrintT(N)";
    const value = "tlc2.value.impl.Value";
    const lengthCall = `value.impl.IntValue tlc2.module.Sequences.Len(${value})`;
    const cases = [
      [ALL_MODULES, none, "N <- Len", getError(lengthCall, "IntValue")],
      [
        ALL_MODULES,
        none,
        "N <- Head",
        getError(`value.impl.Value tlc2.module.Sequences.Head(${value})`, "Value"),
      ],
      [
        ALL_MODULES,
        none,
        "N <- IsFiniteSet",
        getError(`value.IBoolValue tlc2.module.FiniteSets.IsFiniteSet(${value})`, "IBoolValue"),
      ],
      [
        ALL_MODULES,
        none,
        "N <- ToJson",
        getError(
          "value.impl.StringValue tlc2.module.Json.toJson(tlc2.value.IValue) throws java.io.IOException",
          "StringValue",
        ),
      ],
      [
        ALL_MODULES,
        none,
        "N <- JsonDeserialize",
        getError(
          "value.IValue tlc2.module.Json.deserialize(tlc2.value.impl.StringValue) throws java.io.IOException",
          "IValue",
        ),
      ],
      [
        ALL_MODULES,
        none,
        "N <- ..",
        getError(
          "value.impl.IntervalValue tlc2.module.Integers.DotDot(tlc2.value.impl.IntValue,tlc2.value.impl.IntValue)",
          "IntervalValue",
        ),
      ],
      [
        ALL_MODULES,
        none,
        "N <- >",
        getError(`value.impl.BoolValue tlc2.module.Integers.GT(${value},${value})`, "BoolValue"),
      ],
      [
        "Integers, Sequences, FiniteSets, TLC",
        "Op == 1\nASSUME PrintT(Op)",
        "Op <- Len",
        getError(lengthCall, "IntValue"),
      ],
    ];
    expect(await getOverrideMessages(cases)).toEqual(cases.map((item) => item[3]));
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS ${ALL_MODULES}\nCONSTANT N\nVARIABLE x\nInit == x = N\nNext == x' = x\n====`,
      config: "INIT Init\nNEXT Next\nCONSTANT N <- Len",
    });
    expect([result.failure?.message, formatCallStackLines(result)]).toEqual([
      getError(lengthCall, "IntValue"),
      ["Line 5, column 9 to line 5, column 13 in M", "Line 5, column 13 to line 5, column 13 in M"],
    ]);
    expect((await checkModule("CONSTANT N\nASSUME TRUE", "CONSTANT N <- Len")).status).toBe(
      "success",
    );
  });

  it("names the return type of a synchronized Java override applied to no arguments, like TLC", async () => {
    const getError = (method: string, result: string) =>
      `Attempted to apply the operator overridden by the Java method\npublic static synchronized tlc2.value.impl.${result} tlc2.module.TLCExt.${method}(tlc2.value.impl.Value),\nbut it produced the following error:\nhandle's method type (IValue[])${result} but found ()Value`;
    const none = "CONSTANT N\nASSUME PrintT(N)";
    const cases = [
      ["TLC, TLCExt", none, "N <- TLCFP", getError("tlcFingerprint", "IntValue")],
      ["TLC, TLCExt", none, "N <- TLCModelValue", getError("tlcModelValue", "Value")],
    ];
    expect(await getOverrideMessages(cases)).toEqual(cases.map((item) => item[3]));
  });

  it.each([
    ['[{} -> {1, "a"}]', 'string "a" with non-string:\n1'],
    ['[{1, "a"} -> {}]', 'string "a" with non-string:\n1'],
    ['{1, "a"} \\X {}', 'string "a" with non-string:\n1'],
    ['[f : {1, "a"}, g : {}]', 'string "a" with non-string:\n1'],
    ['SUBSET {{2, "b"}, {1, "a"}}', 'string "b" with non-string:\n2'],
  ])("sorts every set in %s before TLCFP fingerprints it, like TLC", async (set, comparison) => {
    const result = await checkModule(`T == INSTANCE TLCExt\nASSUME T!TLCFP(${set}) = 0`);
    expect(result.violation?.message).toBe(
      `Attempted to apply the operator overridden by the Java method\npublic static synchronized tlc2.value.impl.IntValue tlc2.module.TLCExt.tlcFingerprint(tlc2.value.impl.Value),\nbut it produced the following error:\nAttempted to compare ${comparison}`,
    );
  });

  it.each([
    ["1.7.4" as const, "Append(v, s)"],
    [undefined, "Append(s, v)"],
  ])("words a failed Append like TLC %s", async (version, form) => {
    const result = await check({
      source: "---- MODULE M ----\nEXTENDS Sequences\nASSUME Append(1, 2) = 0\n====",
      config: "",
      version,
    });
    expect(result.violation?.message).toBe(
      `Evaluating an expression of the form ${form} when s is not a sequence:\n1`,
    );
  });

  const EXPECTED_BOOLEAN = "TLC expected a boolean expression,\nbut instead found";

  it.each([
    ["x = 0 /\\ 3", "x' = x", `In computing initial states, ${EXPECTED_BOOLEAN} 3.\n3`],
    [
      "x = 0 /\\ Op(x)",
      "x' = x",
      `In computing initial states, ${EXPECTED_BOOLEAN} 1.\nline 5, col 18 to line 5, col 22 of module M`,
    ],
    [
      "x = 0",
      "x' = x /\\ (0 \\div 3)",
      `In computing next states, ${EXPECTED_BOOLEAN} 0.\nline 6, col 20 to line 6, col 27 of module M`,
    ],
    ["x = 0", "x' = x /\\ \\b11", `In computing next states, ${EXPECTED_BOOLEAN} 3.\n\\b11`],
    ["3 /\\ x = 0", "x' = x", "The init state relation is not a boolean expression.\n3"],
    ["x = 0", "3 /\\ x' = x", "The next state relation is not a boolean expression.\n3"],
  ])("words a conjunct of %s or %s that isn't a boolean like TLC", async (init, next, message) => {
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nOp(a) == a + 1\nInit == ${init}\nNext == ${next}\n====`,
      config: "INIT Init\nNEXT Next",
    });
    expect(result.failure?.message).toContain(message);
  });

  it.each([
    [
      "CASE 1 -> x = 0",
      "x' = x",
      "In computing initial states, a non-boolean expression (an integer) was used as a guard condition of a CASE.\nline 5, col 19 to line 5, col 23 of module M",
    ],
    [
      "CASE FALSE -> x = 0",
      "x' = x",
      "In computing initial states, TLC encountered a CASE with no conditions true.\nline 5, col 9 to line 5, col 27 of module M",
    ],
    [
      "x = 0",
      "CASE 1 -> x' = x",
      "In computing next states, a non-boolean expression (an integer) was used as a guard condition of a CASE.\nline 6, col 19 to line 6, col 24 of module M",
    ],
    [
      "IF 1 THEN x = 0 ELSE x = 1",
      "x' = x",
      "In computing initial states, a non-boolean expression (an integer) was used as the condition of an IF.\nline 5, col 9 to line 5, col 34 of module M",
    ],
    [
      "x = 0",
      "IF 1 THEN x' = 0 ELSE x' = 1",
      "In computing next states, a non-boolean expression (an integer) was used as the condition of an IF.line 6, col 9 to line 6, col 36 of module M",
    ],
    [
      "x \\in Nat",
      "x' = x",
      "In computing initial states, the right side of \\IN is not enumerable.\nline 5, col 9 to line 5, col 17 of module M",
    ],
  ])("words a failed CASE, IF or \\IN in %s or %s like TLC", async (init, next, message) => {
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nOp(a) == a + 1\nInit == ${init}\nNext == ${next}\n====`,
      config: "INIT Init\nNEXT Next",
    });
    expect(result.failure?.message).toContain(message);
  });

  it.each([
    [
      "CASE x -> x' = x",
      "In computing ENABLED, a non-boolean expression(an integer) was used as a guard condition of a CASE.\nline 5, col 16 to line 5, col 21 of module M",
    ],
    [
      "IF x THEN x' = x ELSE x' = 1",
      "In computing ENABLED, a non-boolean expression(an integer) was used as the guard condition of an IF.\nline 5, col 6 to line 5, col 33 of module M",
    ],
    [
      "x' \\in Nat",
      "The right side of \\IN is not enumerable.\nline 5, col 6 to line 5, col 15 of module M",
    ],
  ])("words a failed %s in a fair action like TLC", async (action, message) => {
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nA == ${action}\nSpec == Init /\\ [][x' = x]_x /\\ WF_x(A)\nP == <>(x = 0)\n====`,
      config: "SPECIFICATION Spec\nPROPERTY P",
    });
    expect(result.failure?.message).toContain(message);
  });

  it.each([
    [
      "Start == x \\in Nat /\\ x < 1\nNext == Up",
      "INIT Start\nNEXT Next",
      "In computing initial states, the right side of \\IN is not enumerable.\nline 6, col 10 to line 6, col 18 of module M",
    ],
    [
      "Next == x' \\in Nat /\\ x' < 1",
      "INIT Init\nNEXT Next",
      "In computing next states, the right side of \\IN is not enumerable.\nline 6, col 9 to line 6, col 18 of module M",
    ],
    [
      "Next == \\E s \\in {Nat} : x' \\in s",
      "INIT Init\nNEXT Next",
      "In computing next states, the right side of \\IN is not enumerable.\nline 6, col 26 to line 6, col 33 of module M",
    ],
    [
      "Next == Up\nInv == ENABLED (x' \\in Nat)",
      "INIT Init\nNEXT Next\nINVARIANT Inv",
      "The right side of \\IN is not enumerable.\nline 7, col 17 to line 7, col 26 of module M",
    ],
  ])(
    "words a set it can't enumerate in %j under coverage like TLC",
    async (definitions, config, message) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nUp == x < 2 /\\ x' = x + 1\n${definitions}\n====`,
        config: `${config}\nCHECK_DEADLOCK FALSE`,
        coverage: 1,
      });
      expect(result.failure?.message).toContain(message);
    },
  );

  it.each([
    ["3", "Attempted to compute ENABLED on a non-boolean expression.\n3"],
    [
      "x + 3",
      `In computing ENABLED, ${EXPECTED_BOOLEAN} 3.\nline 5, col 31 to line 5, col 35 of module M`,
    ],
  ])("words a conjunct of a fair action that is %s like TLC", async (value, message) => {
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nA == x' = x /\\ (IF x = 0 THEN ${value} ELSE TRUE)\nSpec == Init /\\ [][x' = x]_x /\\ WF_x(A)\nP == <>(x = 0)\n====`,
      config: "SPECIFICATION Spec\nPROPERTY P",
    });
    expect(result.failure?.message).toContain(message);
  });

  it.each([
    [
      "an invariant",
      "Inv == ENABLED (y' = 1 - y /\\ UNCHANGED (IF z = 2 THEN 0 ELSE x))",
      "INIT Init\nNEXT Next\nINVARIANT Inv",
      "z",
      75,
      undefined,
    ],
    [
      "an invariant under coverage",
      "Inv == ENABLED (y' = 1 - y /\\ UNCHANGED (IF z = 2 THEN 0 ELSE x))",
      "INIT Init\nNEXT Next\nINVARIANT Inv",
      "z",
      75,
      1,
    ],
    [
      "a fair action",
      "A == y' = y /\\ UNCHANGED (x + 1)\nSpec == Init /\\ [][Next]_<<x, y, z>> /\\ WF_<<x, y, z>>(A)\nProp == <>(x = 5)",
      "SPECIFICATION Spec\nPROPERTY Prop",
      "x",
      255,
      undefined,
    ],
  ])(
    "words an unassigned variable under UNCHANGED of an expression in ENABLED in %s like TLC",
    async (_place, definitions, config, variable, exitCode, coverage) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLES x, y, z\nInit == x = 0 /\\ y = 0 /\\ z = 0\nNext == x' = 1 - x /\\ UNCHANGED <<y, z>>\n${definitions}\n====`,
        config,
        coverage,
      });
      expect([result.failure?.message, result.failure?.exitCode]).toEqual([
        expect.stringContaining(
          `The action formula A appearing in a WF_v(A) or SF_v(A) operator does not specify the primed value of the variable ${variable} occurring in the state formula v.\n`,
        ),
        exitCode,
      ]);
    },
  );

  it.each([
    ["", undefined],
    [" under -coverage", 1],
  ])(
    "compares an application under UNCHANGED in ENABLED without a warning once the step assigns its variables%s, as TLC's Tool#enabledUnchanged does",
    async (_title, coverage) => {
      const warnings: string[] = [];
      const result = await check({
        source:
          "---- MODULE M ----\nEXTENDS Integers\nVARIABLES x, y\nInit == x = 0 /\\ y = 0\nNext == x' = 1 - x /\\ UNCHANGED y\nOp(v) == v\nInv == ENABLED (x' = 1 /\\ UNCHANGED Op(x))\n====",
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
        coverage,
        onProgress: (progress) => {
          if (progress.kind === "warning") warnings.push(progress.text);
        },
      });
      expect([result.status, warnings]).toEqual(["invariant-violation", []]);
    },
  );

  it.each([
    ["", undefined],
    [" under -coverage", 1],
  ])(
    "keeps the body of an application under UNCHANGED in ENABLED unchanged where the step leaves its variable unassigned%s, unlike TLC",
    async (_title, coverage) => {
      const result = await check({
        source:
          "---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == x' = x\nOp(v) == v\nInv == ENABLED (UNCHANGED Op(x))\n====",
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
        coverage,
      });
      expect([result.failure, result.generatedStates, result.distinctStates]).toEqual([
        undefined,
        2,
        1,
      ]);
    },
  );

  it.each([
    [
      "a guard",
      "VARIABLES x, y\nInit == x = 0 /\\ y = 0\nA == y = 0 /\\ x' = 1 /\\ y' = 1\nNext == x' = 1 /\\ (ENABLED A)'",
      "line 4, col 6 to line 4, col 6",
      [
        "Line 5, column 9 to line 5, column 30 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 30 in M",
        "Line 5, column 20 to line 5, column 28 in M",
        "Line 5, column 28 to line 5, column 28 in M",
        "Line 4, column 6 to line 4, column 30 in M",
        "Line 4, column 6 to line 4, column 20 in M",
        "Line 4, column 6 to line 4, column 10 in M",
        "Line 4, column 6 to line 4, column 6 in M",
      ],
    ],
    [
      "the bound of \\E",
      "VARIABLES x, y\nInit == x = 0 /\\ y = 0\nA == \\E v \\in {y} : x' = v /\\ y' = v\nNext == x' = 1 /\\ (ENABLED A)'",
      "line 4, col 16 to line 4, col 16",
      [
        "Line 5, column 9 to line 5, column 30 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 30 in M",
        "Line 5, column 20 to line 5, column 28 in M",
        "Line 5, column 28 to line 5, column 28 in M",
        "Line 4, column 6 to line 4, column 36 in M",
        "Line 4, column 15 to line 4, column 17 in M",
        "Line 4, column 16 to line 4, column 16 in M",
      ],
    ],
    [
      "UNCHANGED",
      "VARIABLES x, y\nInit == x = 0 /\\ y = 0\nA == x' = 1 /\\ UNCHANGED y\nNext == x' = 1 /\\ (ENABLED A)'",
      "line 4, col 26 to line 4, col 26",
      [
        "Line 5, column 9 to line 5, column 30 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 30 in M",
        "Line 5, column 20 to line 5, column 28 in M",
        "Line 5, column 28 to line 5, column 28 in M",
        "Line 4, column 6 to line 4, column 26 in M",
        "Line 4, column 6 to line 4, column 11 in M",
        "Line 4, column 16 to line 4, column 26 in M",
        "Line 4, column 26 to line 4, column 26 in M",
      ],
    ],
    [
      "UNCHANGED of a tuple",
      "VARIABLES x, y\nInit == x = 0 /\\ y = 0\nA == UNCHANGED <<x, y>>\nNext == x' = 1 /\\ (ENABLED A)'",
      "line 4, col 21 to line 4, col 21",
      [
        "Line 5, column 9 to line 5, column 30 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 30 in M",
        "Line 5, column 20 to line 5, column 28 in M",
        "Line 5, column 28 to line 5, column 28 in M",
        "Line 4, column 6 to line 4, column 23 in M",
        "Line 4, column 16 to line 4, column 23 in M",
        "Line 4, column 18 to line 4, column 18 in M",
        "Line 4, column 21 to line 4, column 21 in M",
      ],
    ],
    [
      "UNCHANGED of an operator parameter",
      "VARIABLES x, y\nInit == x = 0 /\\ y = 0\nA(v) == x' = 1 /\\ UNCHANGED v\nNext == x' = 1 /\\ (ENABLED A(y))'",
      "line 5, col 30 to line 5, col 30",
      [
        "Line 5, column 9 to line 5, column 33 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 33 in M",
        "Line 5, column 20 to line 5, column 31 in M",
        "Line 5, column 28 to line 5, column 31 in M",
        "Line 4, column 9 to line 4, column 29 in M",
        "Line 4, column 9 to line 4, column 14 in M",
        "Line 4, column 19 to line 4, column 29 in M",
        "Line 4, column 29 to line 4, column 29 in M",
        "Line 5, column 30 to line 5, column 30 in M",
      ],
    ],
    [
      "UNCHANGED of a definition",
      "EXTENDS Naturals\nVARIABLES x, y\nOp == y\nInit == x = 0 /\\ y = 0\nA == UNCHANGED <<x, Op>>\nNext == x' = 1 /\\ (ENABLED A)'",
      "line 4, col 7 to line 4, col 7",
      [
        "Line 7, column 9 to line 7, column 30 in M",
        "Line 7, column 9 to line 7, column 14 in M",
        "Line 7, column 19 to line 7, column 30 in M",
        "Line 7, column 20 to line 7, column 28 in M",
        "Line 7, column 28 to line 7, column 28 in M",
        "Line 6, column 6 to line 6, column 24 in M",
        "Line 6, column 16 to line 6, column 24 in M",
        "Line 6, column 18 to line 6, column 18 in M",
        "Line 6, column 21 to line 6, column 22 in M",
        "Line 4, column 7 to line 4, column 7 in M",
      ],
    ],
  ])(
    "fails ENABLED on a successor without y where %s reads y, as TLC's Tool#enabled does",
    async (_title, body, location, callStack) => {
      const result = await check({
        source: `---- MODULE M ----\n${body}\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect([
        result.failure?.message,
        formatCallStackLines(result),
        [result.generatedStates, result.distinctStates],
        result.failure?.exitCode,
      ]).toEqual([
        `${UNEXPECTED_EXCEPTION}In evaluation, the identifier y is either undefined or not an operator.\n${location} of module M`,
        callStack,
        [1, 1],
        75,
      ]);
    },
  );

  it("evaluates ENABLED on a successor without y where the action never reads y, as TLC's Tool#enabled does", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nVARIABLES x, y\nInit == x = 0 /\\ y = 0\nA == x = 1 /\\ x' = 1 /\\ y' = 1\nNext == x' = 1 /\\ (ENABLED A)'\n====",
      config: "INIT Init\nNEXT Next",
    });
    expect([
      result.failure?.message,
      result.failure?.trace.map((step) => [formatValue(step.state.x), formatValue(step.state.y)]),
      [result.generatedStates, result.distinctStates],
      result.failure?.exitCode,
    ]).toEqual([
      "Successor state is not completely specified by the next-state action. The following variable is not defined: y.\n",
      [
        ["0", "0"],
        ["1", "null"],
      ],
      [2, 1],
      75,
    ]);
  });

  it("ends the replay of an invariant that fails at an incomplete successor, as TLC's ModelChecker#doNext does", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLES x, y\nInit == x = 0 /\\ y = 0\nNext == x' \\in 0..5 /\\ (IF x' = 2 THEN TRUE ELSE y' = 0)\nInv == x # 1 \\/ 1 \\div 0 = 1\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
    });
    expect([
      formatCallStackLines(result),
      [result.generatedStates, result.distinctStates],
      result.failure?.exitCode,
    ]).toEqual([undefined, [3, 2], 76]);
  });

  it("evaluates ENABLED in the initial predicate on the variables it has assigned, as TLC does", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nVARIABLES x, y\nInit == x = 0 /\\ ENABLED (x' = x) /\\ y = 0\nNext == UNCHANGED <<x, y>>\n====",
      config: "INIT Init\nNEXT Next",
    });
    expect([result.status, result.generatedStates, result.distinctStates]).toEqual([
      "success",
      2,
      1,
    ]);
  });

  const checkFairPrint = (action: string, config: string, version: TlcVersion) =>
    check({
      source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nA == PrintT(x) /\\ ${action}\nSpec == Init /\\ [][A]_x /\\ WF_x(A)\nP == [](x = 0 => <>(x = 1))\nInv == x < 1\n====`,
      config: `SPECIFICATION Spec\nPROPERTY P\n${config}`,
      version,
    });

  it.each([
    ["1.7.4", 4],
    ["master", 5],
  ] as const)(
    "evaluates the action of ENABLED on a counterexample as TLC %s does",
    async (version, count) => {
      const prints: string[] = [];
      const result = await check({
        source:
          '---- MODULE M ----\nEXTENDS TLC\nVARIABLE y\nInit == y = 0\nA == y\' = 0 /\\ PrintT("A")\nNext == A\nProp == [](ENABLED A => <>FALSE)\n====',
        config: "INIT Init\nNEXT Next\nPROPERTY Prop",
        version,
        onPrint: (text) => prints.push(text),
      });
      expect([...prints, ...(result.violation?.trace[0].output ?? [])]).toHaveLength(count);
    },
  );

  it.each(["INVARIANT Bad", "CONSTRAINT Bad", "ACTION_CONSTRAINT BadA", "PROPERTY Prop"])(
    "evaluates a failing %s once under coverage before the replay, as TLC does",
    async (configLine) => {
      const prints: string[] = [];
      const result = await check({
        source:
          '---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE v\nInit == v = 0\nNext == v\' = 1 - v\nBad == PrintT("a") /\\ v \\div 0 = 1\nBadA == PrintT("a") /\\ v\' \\div 0 = 1\nProp == [][BadA]_v\n====',
        config: `INIT Init\nNEXT Next\n${configLine}`,
        coverage: 1,
        onPrint: (text) => prints.push(text),
      });
      expect([prints, result.failure?.trailingOutput]).toEqual([['"a"'], ['"a"']]);
    },
  );

  it("reports the error of the evaluation under coverage of a failing invariant, before printing a recursive function makes TLC enumerate it", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers\nVARIABLE v\nfib[n \\in 0..3] == IF n < 2 THEN n ELSE fib[n - 1] + fib[n - 2]\nInit == v = 0\nNext == UNCHANGED v\nInv == v = 0 /\\ fib[7] = 1\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      coverage: 1,
    });
    expect(result.failure?.message).toBe(
      "In applying the function\n(0 :> 0 @@ 1 :> 1 @@ 2 :> 1 @@ 3 :> 2),\nthe first argument is:\n7\nwhich is not in its domain.\n",
    );
  });

  it("sorts the left set of \\subseteq under coverage, as TLC does", async () => {
    const result = await check({
      source:
        '---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x\' = x /\\ \\E v \\in {{"b", "a"}} : v \\subseteq {"a", "b"} /\\ 3 \\in v\n====',
      config: "INIT Init\nNEXT Next",
      coverage: 1,
    });
    expect(result.failure?.message).toBe(
      'TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: Attempted to compare integer 3 with non-integer:\n"b"',
    );
  });

  it("adds a state to the behavior graph after a violation by a successor it never stored", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nVARIABLE x\nInit == x = 0\nA == x' = 0\nNext == A \\/ x' = 1\nSpec == Init /\\ [][Next]_x\nInv == x # 1\nLive == [](ENABLED A => <>FALSE)\n====",
      config: "SPECIFICATION Spec\nINVARIANT Inv\nPROPERTY Live",
    });
    expect([result.status, result.violation?.name]).toEqual(["invariant-violation", "Inv"]);
  });

  it("replays the next states when adding a state to the behavior graph fails to fingerprint", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nA == (\\E k \\in {1} \\cup SUBSET 3 : TRUE) /\\ x' = x\nSpec == Init /\\ [][A]_x /\\ SF_x(A)\nLive == <>(x = 0)\n====",
      config: "SPECIFICATION Spec\nPROPERTY Live",
    });
    expect([result.failure?.exitCode, result.failure?.fingerprint?.reason]).toEqual([
      75,
      "Attempted to compute the number of elements in the integer 3.",
    ]);
  });

  it.each([
    [
      undefined,
      [
        "",
        "Line 10, column 15 to line 10, column 48 in M",
        "Line 10, column 27 to line 10, column 48 in M",
      ],
    ],
    [
      1,
      [
        "Line 10, column 15 to line 10, column 48 in M",
        "Line 10, column 27 to line 10, column 48 in M",
      ],
    ],
  ])(
    "reports the call stack of an action constraint that fails as the behavior graph expands a state again with coverage %s, as TableauLiveChecker#addNextState checks it once Tool#getNextStates returns",
    async (coverage, callStack) => {
      const result = await check({
        source:
          "---- MODULE M ----\nEXTENDS TLC\nVARIABLES active, detected\nvars == <<active, detected>>\nInit == active = FALSE /\\ detected = FALSE\nDetect == ~active /\\ detected' = TRUE /\\ UNCHANGED active\nSpec == Init /\\ [][Detect]_vars\nQuiescence == [](~active => []~active)\nLive == ~active ~> detected\nConstraint == ~active' => CHOOSE x \\in {} : TRUE\n====",
        config: "SPECIFICATION Spec\nPROPERTIES Quiescence Live\nACTION_CONSTRAINT Constraint",
        coverage,
      });
      expect([result.failure?.exitCode, formatCallStackLines(result)]).toEqual([255, callStack]);
    },
  );

  it("prints an action constraint after the successors of its action as the behavior graph expands a state again, as TableauLiveChecker#addNextState checks it once Tool#getNextStates returns", async () => {
    const prints: string[] = [];
    await check({
      source:
        '---- MODULE M ----\nEXTENDS TLC, Naturals\nVARIABLES active, detected\nvars == <<active, detected>>\nInit == active = FALSE /\\ detected = 0\nDetect == ~active /\\ detected = 0 /\\ \\E v \\in {1, 2} : PrintT(<<"a", v>>) /\\ detected\' = v /\\ UNCHANGED active\nSpec == Init /\\ [][Detect]_vars\nQuiescence == [](~active => []~active)\nLive == ~active ~> detected > 0\nConstraint == PrintT(<<"c", detected\'>>)\n====',
      config:
        "SPECIFICATION Spec\nPROPERTIES Quiescence Live\nACTION_CONSTRAINT Constraint\nCHECK_DEADLOCK FALSE",
      onPrint: (text) => prints.push(text),
    });
    const expanded = ['<<"a", 1>>', '<<"a", 2>>', '<<"c", 1>>', '<<"c", 2>>'];
    expect(prints).toEqual([
      '<<"a", 1>>',
      '<<"c", 1>>',
      '<<"a", 2>>',
      '<<"c", 2>>',
      ...expanded,
      ...expanded,
    ]);
  });

  it.each([
    ["master", 9],
    ["1.7.4", 6],
  ] as const)(
    "prints what adding a state whose next states fail to the behavior graph prints in TLC %s",
    async (version, count) => {
      const result = await checkFairPrint("(x' = 1 \\/ x' = 1 \\div 0)", "", version);
      expect(result.failure?.trailingOutput).toEqual(Array.from({ length: count }, () => "0"));
    },
  );

  it.each([
    [
      "an invariant violation",
      "master",
      "INVARIANT Inv",
      [["0"], ["0", "0", "0", "0", "0", "0", "0"]],
    ],
    ["an invariant violation", "1.7.4", "INVARIANT Inv", [[], undefined]],
    ["a deadlock", "master", "", [["0", "1"], ["2"]]],
    ["a deadlock", "1.7.4", "", [[], ["2"]]],
  ] as const)(
    "prints what adding a state to the behavior graph prints after %s in TLC %s",
    async (_title, version, config, expected) => {
      const result = await checkFairPrint("x < 2 /\\ x' = x + 1", config, version);
      expect([result.violation?.traceOutput, result.violation?.trailingOutput]).toEqual(expected);
    },
  );

  it.each([
    ["master", "[i \\in 1..2 |-> i]", 'y["a"]', 'integer domain to the non-integer argument "a"'],
    [
      "master",
      "(1 :> 2 @@ 3 :> 4)",
      'y["a"]',
      'check equality of integer 1 with non-integer:\n"a"',
    ],
    [
      "master",
      "[i \\in {2 * k : k \\in 1..40} |-> i]",
      'y["a"]',
      'Attempted to compare integer 40 with non-integer:\n"a"',
    ],
    ["master", "<<1, 2>>", 'y["a"]', 'Attempted to access tuple at a non integral index: "a"'],
    ["master", "[a |-> 1]", "y[1]", "Attempted to access record by a non-string argument: 1"],
    ["master", "<<1, 2>>", "[y EXCEPT ![1][1] = 2]", "apply EXCEPT construct to the value 1."],
    ["master", "{1, 2}", "y.a", 'Attempted to select field "a" from a non-record value {1, 2}'],
    ["master", "<<1, 2>>", "y.a", 'integer domain to the non-integer argument "a"'],
    ["1.7.4", "<<1, 2>>", "y.a", 'integer domain to the non-integer argument "a"'],
    [
      "1.7.4",
      "[i \\in 1..2 |-> i]",
      'y["a"]',
      'check equality of integer 1 with non-integer:\n"a"',
    ],
    [
      "1.7.4",
      "[i \\in {2 * k : k \\in 1..40} |-> i]",
      'y["a"]',
      'check equality of integer 2 with non-integer:\n"a"',
    ],
    [
      "1.7.4",
      "<<1, 2>>",
      '[y EXCEPT !["a"] = 1]',
      'Attempted to apply tuple to a non-integer argument "a".',
    ],
    [
      "1.7.4",
      "[a |-> 1]",
      "[y EXCEPT ![1] = 1]",
      "Attempted to apply record to a non-string argument 1.",
    ],
  ] as const)(
    "words a key of the wrong type in TLC %s for y = %s and x' = %s like TLC",
    async (version, value, next, message) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLES x, y\nInit == x = 0 /\\ y = ${value}\nNext == x' = ${next} /\\ UNCHANGED y\n====`,
        config: "INIT Init\nNEXT Next",
        version,
      });
      expect(result.failure?.message).toContain(message);
    },
  );

  it("enumerates SUBSET of a function with an empty domain as {{}} like TLC", async () => {
    const result = await checkModule("ASSUME SUBSET <<>> = {{}}");
    expect(result.status).toBe("success");
  });

  it.each([
    [true, "Integers"],
    [false, "Naturals"],
  ])(
    "names the Java class of .. by whether TLC records a trace (%s)",
    async (isTraceRecorded, module) => {
      const result = await check({
        source: '---- MODULE M ----\nEXTENDS Naturals\nASSUME 1 .. "a" = {}\n====',
        config: "",
        traceSpec: isTraceRecorded ? { module: "M_TTrace", traceFile: "M_TTrace.bin" } : undefined,
      });
      expect(result.violation?.message).toContain(`tlc2.module.${module}.DotDot`);
    },
  );

  // Deviation from TLC: Naturals#Divide rounds some negative quotients toward 0 and wraps on overflow, where tla-ts floors and reports the overflow as Integers#Divide does.
  it.each([
    [false, "Naturals", ["<<-1, -1, -2>>"]],
    [true, "Naturals", ["<<-1, -1, -2>>"]],
    [false, "Integers", ["<<-1, -1, -2>>"]],
  ])(
    "divides negative integers as TLC does when it records a trace (%s) for a spec of %s",
    async (isTraceRecorded, module, quotients) => {
      const printed: string[] = [];
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS ${module}, TLC\nASSUME PrintT(<<1 \\div (0 - 2), (0 - 1) \\div 2, (0 - 3) \\div 2>>)\nASSUME PrintT((0 - 2147483647 - 1) \\div (0 - 1))\n====`,
        config: "",
        traceSpec: isTraceRecorded ? { module: "M_TTrace", traceFile: "M_TTrace.bin" } : undefined,
        onPrint: (text) => printed.push(text),
      });
      expect([printed, result.violation?.message]).toEqual([
        quotients,
        "Overflow when computing -2147483648 \\div -1",
      ]);
    },
  );

  it.each([
    [
      "\\A m \\in R : TRUE",
      'TLC encountered a non-enumerable quantifier bound\n[ type |-> "resp",\n  src |-> "s1",\n  dst |-> "s2",\n  correlation |-> [type |-> "req", src |-> "s2", dst |-> "s1", n |-> 0] ].\nline 4, col 17 to line 4, col 17 of module M',
    ],
    [
      "\\E m \\in {1} \\X R : TRUE",
      'Shouldn\'t call isEmpty() on value [ type |-> "resp",\n  src |-> "s1",\n  dst |-> "s2",\n  correlation |-> [type |-> "req", src |-> "s2", dst |-> "s1", n |-> 0] ]',
    ],
  ])(
    "pretty-prints the long record in the failure of %s as TLC's Values#ppr does",
    async (assumption, message) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nR == [type |-> "resp", src |-> "s1", dst |-> "s2", correlation |-> [type |-> "req", src |-> "s2", dst |-> "s1", n |-> 0]]\nASSUME ${assumption}\n====`,
        config: "",
      });
      expect(result.violation?.message).toBe(message);
    },
  );

  it("locates IF, CHOOSE, conjunction, DOMAIN, and field errors like TLC", async () => {
    const cases = [
      [
        "ASSUME IF 1 THEN TRUE ELSE FALSE",
        "A non-boolean expression (an integer) was used as the condition of an IF.\nline 6, col 8 to line 6, col 32 of module M",
      ],
      [
        "ASSUME CHOOSE e \\in {} : TRUE",
        "Attempted to compute the value of an expression of form\nCHOOSE x \\in S: P, but no element of S satisfied P.\nline 6, col 8 to line 6, col 29 of module M",
      ],
      [
        "ASSUME CHOOSE e \\in Seq({1}) : TRUE",
        "Attempted to compute the value of an expression of\nform CHOOSE x \\in S: P, but S was not enumerable.\nline 6, col 8 to line 6, col 35 of module M",
      ],
      ["ASSUME \\A e \\in 1 : TRUE", "TLC encountered a non-enumerable quantifier bound\n1.\n1"],
      [
        "ASSUME {e \\in 1 : TRUE} = {}",
        "Attempted to enumerate { x \\in S : p(x) } when S:\n1\nis not enumerable",
      ],
      [
        "ASSUME CASE 1 -> TRUE",
        "A non-boolean expression (an integer) was used as a condition of a CASE. 1",
      ],
      [
        "ASSUME CHOOSE e \\in 3 : TRUE",
        "Attempted to compute the value of an expression of\nform CHOOSE x \\in S: P, but S was not enumerable.\nline 6, col 8 to line 6, col 28 of module M",
      ],
      [
        "ASSUME 1 /\\ TRUE",
        "Attempted to evaluate an expression of form P /\\ Q when P was\nan integer.\nline 6, col 8 to line 6, col 16 of module M",
      ],
      [
        "ASSUME TRUE /\\ 1 /\\ TRUE",
        "Attempted to evaluate an expression of form P /\\ Q when Q was\nan integer.\nline 6, col 8 to line 6, col 16 of module M",
      ],
      [
        "ASSUME\n    /\\ TRUE\n    /\\ {1}",
        "A non-boolean expression (a set of the form {e1, ... ,eN}) was used as a formula in a conjunction.\nline 8, col 8 to line 8, col 10 of module M",
      ],
      [
        "ASSUME\n    /\\ TRUE\n    /\\ 1",
        "A non-boolean expression (an integer) was used as a formula in a conjunction.\n1",
      ],
      [
        "ASSUME DOMAIN 1 = {}",
        "Attempted to apply the operator DOMAIN to a non-function\n(an integer)\nline 6, col 8 to line 6, col 15 of module M",
      ],
      [
        "ASSUME [a |-> 1].b = 0",
        'Attempted to select nonexistent field "b" from the record\n[a |-> 1]\nline 6, col 8 to line 6, col 18 of module M',
      ],
    ];
    const messages = await Promise.all(
      cases.map(async (item) => (await checkModule(item[0])).violation?.message),
    );
    expect(messages).toEqual(cases.map((item) => item[1]));
  });

  it("treats a function as a finite set like TLC", async () => {
    expect((await checkModule("ASSUME IsFiniteSet(<<1>>) /\\ IsFiniteSet([a |-> 1])")).status).toBe(
      "success",
    );
  });

  it("reports an argument outside the domain of a function construction like TLC", async () => {
    const pairs = [
      -12, -11, -10, -9, -8, -7, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11,
    ]
      .map((key) => `${key} :> ${key} @@\n  `)
      .join("");
    expect((await checkModule("ASSUME [n \\in -12..12 |-> n][13] = 0")).violation?.message).toBe(
      `In applying the function\n( ${pairs}12 :> 12 ),\nthe first argument is:\n13\nwhich is not in its domain.\n`,
    );
    expect((await checkModule('ASSUME [n \\in {"a"} |-> n]["b"] = 0')).violation?.message).toBe(
      'In applying the function\n[a |-> "a"],\nthe first argument is:\n"b"\nwhich is not in its domain.\n',
    );
  });

  it.each([
    [
      "[y, s \\in 0 |-> 0]",
      "Attempted to compute the number of elements in the integer 0.",
      undefined,
    ],
    [
      "[y \\in {}, s \\in 0 |-> 0]",
      "Attempted to compute the number of elements in the integer 0.",
      undefined,
    ],
    [
      '[y \\in {1}, s \\in "ab", t \\in 0 |-> 0]',
      'Attempted to compute the number of elements in the string "ab".',
      undefined,
    ],
    [
      "[y, s \\in 1..46341 |-> 0]",
      undefined,
      "Overflow when computing the number of elements in:\ny \\in 1..46341",
    ],
    [
      "[y \\in 1..46341, <<a, b>> \\in (1..46341) \\X {1} |-> 0]",
      "Overflow when computing the number of elements in:\ny \\in 1..46341, <<a, b>> \\in (1..46341 \\X {1})",
      undefined,
    ],
  ])("sizes each bound set of %s as TLC's FcnParams#size does", async (fcn, message, reason) => {
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE v\nInit == v = ${fcn}\nNext == UNCHANGED v\n====`,
      config: "INIT Init\nNEXT Next",
    });
    expect([
      result.failure?.exitCode,
      reason === undefined ? result.failure?.message : result.failure?.fingerprint?.reason,
    ]).toEqual([75, message ?? reason]);
  });

  it.each([
    ["[y, s \\in <<>> |-> 0]", "The domains of the parameters must be enumerable."],
    ["[y \\in <<>>, s \\in {} |-> 0]", "The domains of the parameters must be enumerable."],
    ["[y \\in {}, s \\in <<>> |-> 0]", undefined],
  ])(
    "checks the bound sets of %s in turn up to an empty one, as FcnParams$Enumerator does",
    async (fcn, message) => {
      const result = await check({
        source: `---- MODULE M ----\nVARIABLE v\nInit == v = ${fcn}\nNext == UNCHANGED v\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect(result.failure?.message).toBe(message);
    },
  );

  it("names the union it cannot enumerate, where TLC prints its enumerator's Java identity", async () => {
    const result = await checkModule("ASSUME \\A z \\in UNION <<{1}, Nat>> : TRUE");
    expect(result.violation?.message).toBe(
      "Attempted to enumerate the nonenumerable set:\nUNION(<<{1}, Nat>>)",
    );
  });

  it("keeps only the frames of the failing evaluation when a filter over a product fails to fingerprint", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Sequences\nVARIABLE x\nInit == x = {<<y, s>> \\in {1} \\X {1} : Len(<<>>) = 0 /\\ Len(0) = 1}\nNext == UNCHANGED x\n====",
      config: "INIT Init\nNEXT Next",
    });
    expect([result.failure?.message, formatCallStackLines(result)]).toEqual([
      "The argument of Len should be a sequence, but instead it is:\n0",
      [
        "Line 4, column 9 to line 4, column 67 in M",
        "Line 4, column 40 to line 4, column 66 in M",
        "Line 4, column 57 to line 4, column 66 in M",
        "Line 4, column 57 to line 4, column 62 in M",
      ],
    ]);
  });

  it.each(["<<1>>[0, Cardinality(0)]", "[a |-> 1][Cardinality(0), 0]"])(
    "reports an error in the arguments of %s while it evaluates them, as TLC does",
    async (application) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS FiniteSets\nVARIABLE x\nInit == x = ${application}\nNext == UNCHANGED x\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect([result.failure?.message, result.failure?.fingerprint]).toEqual([
        "Attempted to compute cardinality of the value\n0",
        undefined,
      ]);
    },
  );

  it("names no source for a number, where TLC names the last expression that produced the same number", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nVARIABLE x\nInit == x = <<DOMAIN [y \\in 3 |-> 0], \\E T \\in SUBSET 3 : TRUE>>\nNext == UNCHANGED x\n====",
      config: "INIT Init\nNEXT Next",
    });
    expect([result.failure?.fingerprint?.reason, formatCallStackLines(result)]).toEqual([
      "Attempted to compute the number of elements in the integer 3.",
      [
        "Line 3, column 9 to line 3, column 64 in M",
        "Line 3, column 13 to line 3, column 64 in M",
        "Line 3, column 39 to line 3, column 62 in M",
        "Line 3, column 48 to line 3, column 55 in M",
      ],
    ]);
  });

  it.each([
    ["\\E T \\in SUBSET 0 : TRUE", "Attempted to compute the number of elements in the integer 0."],
    [
      "\\E T \\in SUBSET <<1, 2>> : TRUE",
      "Attempted to compute the value of an expression of form\nSUBSET S, but S is a non-enumerable value:\n<<1, 2>>",
    ],
    ["{Cardinality(T) : T \\in SUBSET <<>>} = {0}", undefined],
  ])(
    "enumerates SUBSET in %s as SubsetValue#elementsNormalized does",
    async (assumption, message) => {
      const result = await checkModule(`ASSUME ${assumption}`);
      expect(result.violation?.message).toBe(message);
    },
  );

  it.each([
    ["([k |-> x + 2] :> 1) @@ ([k |-> x + 1] :> 1)", "([k |-> 1] :> 1 @@ [k |-> 2] :> 1)"],
    ["[b |-> x, a |-> 1]", "[b |-> 0, a |-> 1]"],
  ])("prints the SUBSET base %s as FcnRcdValue#size leaves it", async (base, printed) => {
    const result = await checkSteps(
      `F == ${base}\nInv == \\E T \\in SUBSET F : TRUE`,
      "INIT Init\nNEXT Next\nINVARIANT Inv",
    );
    expect(result.failure?.message).toBe(
      `Attempted to compute the value of an expression of form\nSUBSET S, but S is a non-enumerable value:\n${printed}`,
    );
  });

  it.each(["\\E a \\in {1} :", "LET a == 1 IN"])(
    "prints a record an EXCEPT stores in written order under %s, as TLC's takeExcept leaves it",
    async (binder) => {
      const result = await check({
        source: `---- MODULE M ----\nCONSTANT T\nVARIABLE r\nInit == r = [t \\in T |-> <<>>]\nNext == \\E t \\in T : ${binder} r' \\subseteq [r EXCEPT ![t] = [b |-> 1, a |-> 2]]\n====`,
        config: "CONSTANT T = {t1, t2}\nINIT Init\nNEXT Next",
      });
      expect(result.failure?.message).toBe(
        `${UNEXPECTED_EXCEPTION}Attempted to compute the value of an expression of form\nSUBSET S, but S is a non-enumerable value:\n(t1 :> [b |-> 1, a |-> 2] @@ t2 :> <<>>)`,
      );
    },
  );

  it("reports an overflowing cardinality without enumerating the set", async () => {
    const result = await checkModule("ASSUME Cardinality(SUBSET (1..31)) > 0");
    expect(result.violation?.message).toBe(
      "Attempted to apply the operator overridden by the Java method\npublic static tlc2.value.impl.IntValue tlc2.module.FiniteSets.Cardinality(tlc2.value.impl.Value),\nbut it produced the following error:\nOverflow when computing the number of elements in:\nSUBSET (1..31)",
    );
  });

  it("sizes an interval RandomElement draws from as TLC's IntervalValue#randomElement does", async () => {
    const result = await checkModule("ASSUME RandomElement(0..2147483647) >= 0");
    expect(result.violation?.message).toBe(
      "Attempted to apply the operator overridden by the Java method\npublic static tlc2.value.impl.Value tlc2.module.TLC.RandomElement(tlc2.value.impl.Value),\nbut it produced the following error:\nSize of interval value exceeds the maximum representable size (32bits): 0..2147483647.",
    );
  });

  it("wraps a failure inside an operator that another operator's Java method calls", async () => {
    const result = await checkModule(
      "ASSUME SelectSeq(<<1>>, LAMBDA e : Cardinality(SUBSET (1..31)) > e) = <<>>",
    );
    expect(result.violation?.message).toBe(
      "Attempted to apply the operator overridden by the Java method\npublic static tlc2.value.impl.Value tlc2.module.Sequences.SelectSeq(tlc2.value.impl.Value,tlc2.value.impl.Value),\nbut it produced the following error:\nAttempted to apply the operator overridden by the Java method\npublic static tlc2.value.impl.IntValue tlc2.module.FiniteSets.Cardinality(tlc2.value.impl.Value),\nbut it produced the following error:\nOverflow when computing the number of elements in:\nSUBSET (1..31)",
    );
  });

  it("checks membership in a set enumeration TLC can't sort element by element", async () => {
    const result = await checkModule(
      'ASSUME 1 \\in {1, "a"}\nASSUME [e \\in {1, "a"} |-> e][1] = 1\nASSUME "a" \\in {1, "a"}',
    );
    expect(result.violation?.message).toBe(
      'Attempted to check equality of integer 1 with non-integer:\n"a"',
    );
  });

  it("shows a record in the order the spec writes it until TLC sorts it", async () => {
    const prints: string[] = [];
    await check({
      source:
        '---- MODULE M ----\nEXTENDS TLC\nASSUME PrintT([fld2 |-> 0])\nASSUME PrintT(ToString([fld1 |-> 1, fld2 |-> 2]))\nASSUME PrintT(ToString(("fld1" :> 1) @@ ("fld3" :> 3) @@ ("fld2" :> 2)))\nASSUME PrintT([fld1 |-> 1, fld2 |-> 2])\n====',
      config: "",
      onPrint: (text) => prints.push(text),
    });
    expect(prints.slice(1)).toEqual([
      '"[fld1 |-> 1, fld2 |-> 2]"',
      '"[fld1 |-> 1, fld3 |-> 3, fld2 |-> 2]"',
      "[fld2 |-> 2, fld1 |-> 1]",
    ]);
  });

  it("sorts a record TLC compares with itself and the records inside it", async () => {
    const prints: string[] = [];
    await check({
      source:
        "---- MODULE M ----\nEXTENDS TLC\nASSUME PrintT([fld2 |-> 0])\nASSUME PrintT(ToString(LET r == <<[fld1 |-> 1, fld2 |-> 2]>> IN IF r = r THEN r ELSE r))\n====",
      config: "",
      onPrint: (text) => prints.push(text),
    });
    expect(prints.slice(1)).toEqual(['"<<[fld2 |-> 2, fld1 |-> 1]>>"']);
  });

  it("fails on a set that mixes types in a value TLC compares with itself", async () => {
    const messages = await Promise.all(
      [
        ['ASSUME PrintT(LET D == <<{1, "a"}>> IN D = D)', ""],
        ['ASSUME PrintT(LET D == [a |-> {1, "a"}] IN D = D)', ""],
        ['ASSUME PrintT(LET D == {{1, "a"}} IN D = D)', ""],
        ['ASSUME PrintT(LET D == SUBSET {1, "a"} IN D = D)', ""],
        ['ASSUME PrintT(LET D == [{1, "a"} -> {1}] IN D = D)', ""],
        ['ASSUME PrintT(LET D == {1, "a"} \\X {1} IN D = D)', ""],
        ['ASSUME PrintT(LET D == {1, "a"} IN D \\in {D})', ""],
        ['D == {1, "a"}\nASSUME PrintT(D = D)', ""],
        ["Def == 3\nASSUME PrintT(Def = Def)", 'CONSTANT Def = {{1, "a"}}'],
        ['ASSUME PrintT(LET D == {1, "a"} IN UNION {{D}, {D}})', ""],
        ['ASSUME PrintT(LET D == {1, "a"} IN Cardinality({D, D}))', ""],
      ].map(async (item) => (await checkModule(item[0], item[1])).violation?.message),
    );
    const message = 'Attempted to compare string "a" with non-string:\n1';
    expect(messages).toEqual([
      ...Array(10).fill(message),
      getJavaError(
        "value.impl.IntValue tlc2.module.FiniteSets.Cardinality(tlc2.value.impl.Value)",
        message,
      ),
    ]);
  });

  it("starts a check without the values an earlier check made", async () => {
    const earlier = await checkModule(
      'CONSTANT C\nASSUME \\E s \\in {{1, "a"}} : C \\notin {1}',
      "CONSTANT C = t_a",
    );
    const later = await checkModule("ASSUME LET D == [{} -> {[n \\in Nat |-> n]}] IN D = D");
    expect([earlier.violation?.message, later.status]).toEqual([
      "Attempted to check equality of the typed model value t_a and the non-model value\n1",
      "success",
    ]);
  });

  it("stops at an empty set of functions, records or tuples TLC compares with itself", async () => {
    const statuses = await Promise.all(
      [
        'ASSUME LET F == [{} -> {1, "a"}] IN F = F',
        'ASSUME LET F == [{1, "a"} -> {}] IN F = F',
        'ASSUME LET F == [a : {}, b : {1, "a"}] IN F = F',
        'ASSUME LET F == [b : {1, "a"}, a : {}] IN F = F',
        'ASSUME LET F == {} \\X {1, "a"} IN F = F',
        'ASSUME LET F == {1, "a"} \\X {} IN F = F',
        'ASSUME LET F == <<[{} -> {1, "a"}]>> IN F = F',
        'ASSUME LET F == [{1, "a"} -> {}] IN {F} = {F}',
        'ASSUME LET F == [{} -> {1, "a"}] IN F \\in {F}',
        'ASSUME LET F == [{} -> {1, "a"}] IN F # F => FALSE',
        'ASSUME LET F == [{} -> {1, "a"}] IN Cardinality({F, F}) = 1',
        'ASSUME LET F == [{1, "a"} -> {}] IN Cardinality({F, F}) = 1',
      ].map(
        async (assumption) => (await checkModule(`ASSUME 1 \\in {1, "a"}\n${assumption}`)).status,
      ),
    );
    expect(statuses).toEqual(Array(12).fill("success"));
  });

  it("evaluates a function over Nat in a value TLC compares with itself", async () => {
    const messages = await Promise.all(
      [
        "ASSUME LET D == <<[n \\in Nat |-> n]>> IN D = D",
        "ASSUME LET D == <<1, [n \\in Nat |-> n]>> IN D = D",
        "ASSUME LET D == {[n \\in Nat |-> n]} IN D = D",
        "ASSUME LET D == [a |-> [n \\in Nat |-> n]] IN D = D",
        "ASSUME LET D == [k \\in {1, 2} |-> [n \\in Nat |-> n]] IN D = D",
        "ASSUME LET D == <<[n \\in Nat |-> n]>> IN D \\in {D}",
        "ASSUME LET D == <<[n \\in Nat |-> n]>> IN D # D => FALSE",
        "ASSUME LET D == <<{n \\in Nat : n > 2}>> IN D = D",
        "ASSUME LET D == <<[n \\in Nat |-> n]>> IN Cardinality({D, D}) = 1",
      ].map(async (assumption) => (await checkModule(assumption)).violation?.message),
    );
    const message = "Attempted to compute the number of elements in the overridden value Nat.";
    expect(messages).toEqual([
      ...Array(7).fill(message),
      "Attempted to enumerate { x \\in S : p(x) } when S:\nNat\nis not enumerable",
      getJavaError(
        "value.impl.IntValue tlc2.module.FiniteSets.Cardinality(tlc2.value.impl.Value)",
        message,
      ),
    ]);
  });

  it("compares the base of a Seq(S) TLC compares with itself", async () => {
    const messages = await Promise.all(
      [
        "ASSUME LET Q == Seq({[n \\in Nat |-> n]}) IN Q = Q",
        "ASSUME LET Q == <<Seq({[n \\in Nat |-> n]})>> IN Q = Q",
        "ASSUME LET Q == Seq({[n \\in Nat |-> n]}) IN Q \\in {Q}",
        "ASSUME LET Q == Seq({[n \\in Nat |-> n]}) IN Q # Q => FALSE",
        'ASSUME LET Q == {Seq({1, "a"})} IN Q = Q',
        'ASSUME LET Q == Seq(SUBSET {1, "a"}) IN Q = Q',
        'ASSUME LET Q == Seq([a : {}, b : {1, "a"}]) IN Q = Q',
        "ASSUME LET Q == Seq(Nat) IN Q = Q",
      ].map(async (assumption) => (await checkModule(assumption)).violation?.message),
    );
    expect(messages).toEqual([
      ...Array(4).fill("Attempted to compute the number of elements in the overridden value Nat."),
      ...Array(2).fill('Attempted to compare string "a" with non-string:\n1'),
      undefined,
      undefined,
    ]);
  });

  it("sorts a TLCEval argument only outside an instance that substitutes", async () => {
    const inner =
      '---- MODULE Inner ----\nEXTENDS TLC\nCONSTANT K\nMixed == 1 \\in TLCEval({1, "a"})\n====';
    const instanced = await check({
      source: "---- MODULE M ----\nEXTENDS TLC\nINSTANCE Inner WITH K <- 1\nASSUME Mixed\n====",
      config: "",
      loadModule: (name) => (name === "Inner" ? inner : undefined),
    });
    expect(instanced.status).toBe("success");
    const direct = await checkModule('ASSUME 1 \\in TLCEval({1, "a"})');
    expect(direct.violation?.message).toBe(
      'Attempted to apply the operator overridden by the Java method\npublic static tlc2.value.impl.Value tlc2.module.TLCEval.tlcEval(tlc2.tool.impl.Tool,tla2sany.semantic.ExprOrOpArgNode[],tlc2.util.Context,tlc2.tool.TLCState,tlc2.tool.TLCState,int,tlc2.tool.coverage.CostModel),\nbut it produced the following error:\nAttempted to compare string "a" with non-string:\n1',
    );
  });

  it("evaluates a TLCEval argument that reads a variable SANY ignores in the state", async () => {
    const prints: string[] = [];
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS TLC\nVARIABLE v\nInit == v = 0\nNext == UNCHANGED v\nInv == TLCEval(Print(v, TRUE))\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      onPrint: (text) => prints.push(text),
    });
    expect([result.status, prints]).toEqual(["success", ["0  TRUE"]]);
  });

  it.each([
    [
      "TLCEval(<<5, 6>>)[6]",
      "Attempted to apply function:\n<<5, 6>>\nto argument 6, which is not in the domain of the function.",
    ],
    [
      "TLCEval([a |-> 1]).b",
      'Attempted to apply function:\n[a |-> 1]\nto argument "b", which is not in the domain of the function.',
    ],
    [
      'TLCEval(<<5, 6>>)["a"]',
      'Attempted to apply function with integer domain to the non-integer argument "a"',
    ],
  ])("applies %s as the plain function TLCEval makes", async (expression, message) => {
    expect((await checkModule(`ASSUME PrintT(${expression})`)).violation?.message).toBe(message);
  });

  it.each([
    ['"s" \\in TLCEval({3, 1, 2})', 'Attempted to compare string "s" with non-string:\n2'],
    ['"s" \\in TLCEval(<<{3, 1, 2}>>)[1]', 'Attempted to compare string "s" with non-string:\n2'],
    [
      '{"s"} \\in TLCEval(<<SUBSET {3, 1, 2}>>)[1]',
      'Attempted to compare string "s" with non-string:\n2',
    ],
    [
      '[a |-> "s"] \\in TLCEval(<<[a : {3, 1, 2}]>>)[1]',
      'Attempted to compare string "s" with non-string:\n2',
    ],
    [
      '<<"s", 0>> \\in TLCEval(<<{3, 1, 2} \\X {0}>>)[1]',
      'Attempted to compare string "s" with non-string:\n2',
    ],
    [
      '[n \\in {3, 1, 2} |-> "s"] \\in TLCEval(<<[{3, 1, 2} -> {0}]>>)[1]',
      'Attempted to compare string "s" with non-string:\n0',
    ],
    [
      '\\A s \\in TLCEval({<<{3, 1, 2}>>}) : "s" \\in s[1]',
      'Attempted to compare string "s" with non-string:\n2',
    ],
    [
      'TLCEval((3 :> 1) @@ (1 :> 2) @@ (2 :> 3))["s"] = 1',
      'Attempted to check equality of integer 1 with non-integer:\n"s"',
    ],
    [
      'TLCEval([a |-> (3 :> 1) @@ (1 :> 2) @@ (2 :> 3)]).a["s"] = 1',
      'Attempted to check equality of integer 1 with non-integer:\n"s"',
    ],
  ])(
    "normalizes every part of the constant value of %s as TLCEval#tlcEvalConst does",
    async (expression, message) => {
      expect((await checkModule(`ASSUME ${expression}`)).violation?.message).toBe(message);
    },
  );

  it.each([
    "Cardinality({[f |-> S], [f |-> {7}]}) = 2",
    "Cardinality({[f |-> [g |-> S]], [f |-> [g |-> {7}]]}) = 2",
    "Cardinality({(S :> 1), ({7} :> 1)}) = 2",
    "Cardinality({<<S, 1>>, <<{0, 2}, 1>>, <<{0, 2}, 1>>}) = 1",
    "Cardinality(SUBSET {[f |-> S], [f |-> {7}]}) = 4",
    "{[f |-> 1, g |-> S], [f |-> 1, g |-> {7}]} # {}",
    "(CHOOSE member \\in {S, {7}} : TRUE) # {}",
    "(CHOOSE member \\in {[f |-> S], [f |-> {7}]} : TRUE).f # {}",
  ])("sorts the sets that TLC's ValueVec#sort compares in %s", async (expression) => {
    const result = await checkModule(`ASSUME LET S == {2, 0} IN (${expression}) /\\ "b" \\in S`);
    expect(result.violation?.message).toBe('Attempted to compare string "b" with non-string:\n2');
  });

  it("normalizes a record set that TLC's ValueVec#sort compares with another", async () => {
    const result = await check({
      source:
        '---- MODULE M ----\nEXTENDS Integers, FiniteSets, TLC\nCONSTANTS m1, m2\nASSUME Cardinality({<<0, [a : {(m2 :> 1 @@ m1 :> 0)}, b : {1, 0}]>>, <<0, [a : {"p", "q"}, b : {1}]>>}) = 2\n====',
      config: "CONSTANTS m1 = m1 m2 = m2",
    });
    expect(result.violation?.message).toBe(
      'Attempted to apply the operator overridden by the Java method\npublic static tlc2.value.impl.IntValue tlc2.module.FiniteSets.Cardinality(tlc2.value.impl.Value),\nbut it produced the following error:\nAttempted to compare string "p" with non-string:\n(m1 :> 0 @@ m2 :> 1)',
    );
  });

  it.each([
    ["TLCEval([a |-> [n \\in {1, 2} |-> PrintT(n)]]).a[1]", ["1", "2"], undefined],
    ["\\A i \\in {1} : TLCEval([a |-> [n \\in {1, 2} |-> PrintT(n)]]).a[1]", ["1"], undefined],
    ["LET g == TLCEval(<<[n \\in {1, 2} |-> PrintT(n)]>>) IN g[1][1]", ["1", "2"], undefined],
    [
      'TLCEval(<<[n \\in {3, 1, 2} |-> n]>>)[1]["s"] = 1',
      [],
      'Attempted to check equality of integer 1 with non-integer:\n"s"',
    ],
    [
      'TLCEval([a |-> [n \\in {3, 1, 2} |-> n]]).a["s"] = 1',
      [],
      'Attempted to check equality of integer 1 with non-integer:\n"s"',
    ],
  ])(
    "builds the functions of a constant TLCEval argument that %s applies, as TLC clears KeepLazy",
    async (expression, printed, message) => {
      const prints: string[] = [];
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS TLC\nASSUME ${expression}\n====`,
        config: "",
        onPrint: (text) => prints.push(text),
      });
      expect([prints, result.violation?.message]).toEqual([printed, message]);
    },
  );

  it("evaluates a constant TLCEval argument once for every state", async () => {
    const prints: string[] = [];
    const result = await check({
      source:
        '---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nInit == x = 0\nNext == x < 2 /\\ x\' = x + 1\nInv == x >= 0 /\\ TLCEval(Print("b", TRUE))\n====',
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      onPrint: (text) => prints.push(text),
    });
    expect([result.status, prints]).toEqual(["deadlock", ['"b"  TRUE']]);
  });

  it("evaluates a constant TLCEval argument again under a bound name", async () => {
    const prints: string[] = [];
    await check({
      source:
        '---- MODULE M ----\nEXTENDS Integers, TLC\nASSUME \\A i \\in 1..3 : TLCEval(Print("a", 7)) = 7\n====',
      config: "",
      onPrint: (text) => prints.push(text),
    });
    expect(prints).toEqual(['"a"  7', '"a"  7', '"a"  7']);
  });

  it("evaluates a constant TLCEval argument once under a LET of operators with parameters, but again under an operator argument", async () => {
    const prints: string[] = [];
    await check({
      source:
        '---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nOp(G(_)) == TLCEval(Print(G("o"), TRUE))\nInit == x = 0\nNext == x < 2 /\\ x\' = x + 1\nInv == x >= 0 /\\ LET F(a) == a IN TLCEval(Print(F("l"), TRUE)) /\\ Op(F)\n====',
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      onPrint: (text) => prints.push(text),
    });
    expect(prints).toEqual(['"l"  TRUE', '"o"  TRUE', '"o"  TRUE', '"o"  TRUE']);
  });

  it("evaluates a constant TLCEval argument again in an operator without parameters called under a bound name, whose context TLC passes on", async () => {
    const prints: string[] = [];
    await check({
      source:
        '---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nD == TLCEval(Print("d", TRUE)) /\\ x >= 0\nD2 == D\nInit == x = 0\nNext == x < 2 /\\ x\' = x + 1\nInv == /\\ \\A i \\in 1..2 : D\n       /\\ \\A i \\in 1..2 : D2\n       /\\ D\n====',
      config: "INIT Init\nNEXT Next\nINVARIANT Inv\nCHECK_DEADLOCK FALSE",
      onPrint: (text) => prints.push(text),
    });
    expect(prints).toEqual(Array.from({ length: 13 }, () => '"d"  TRUE'));
  });

  it("evaluates a constant TLCEval argument again in a selection or CASE under a bound name, whose context TLC passes on", async () => {
    const prints: string[] = [];
    await check({
      source:
        '---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nE == TLCEval(Print("e", TRUE)) /\\ TRUE\nInit == x = 0\nNext == x < 2 /\\ x\' = x + 1\nInv == /\\ \\A i \\in 1..2 : E!1 /\\ x >= 0\n       /\\ \\A i \\in 1..2 : CASE x >= 0 -> TLCEval(Print("c", TRUE))\n====',
      config: "INIT Init\nNEXT Next\nINVARIANT Inv\nCHECK_DEADLOCK FALSE",
      onPrint: (text) => prints.push(text),
    });
    expect(prints).toEqual([
      '"e"  TRUE',
      ...Array.from({ length: 3 }, () => [
        '"e"  TRUE',
        '"e"  TRUE',
        '"c"  TRUE',
        '"c"  TRUE',
      ]).flat(),
    ]);
  });

  it("caches a constant TLCEval argument in the first LET definition without parameters only, whose context TLC leaves empty", async () => {
    const prints: string[] = [];
    await check({
      source:
        '---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nL == LET a == TLCEval(Print("a", TRUE))\n         b == TLCEval(Print("b", TRUE))\n     IN a /\\ b /\\ x >= 0\nInit == x = 0\nNext == x < 2 /\\ x\' = x + 1\nInv == L\n====',
      config: "INIT Init\nNEXT Next\nINVARIANT Inv\nCHECK_DEADLOCK FALSE",
      onPrint: (text) => prints.push(text),
    });
    expect(prints).toEqual(['"a"  TRUE', '"b"  TRUE', '"b"  TRUE', '"b"  TRUE']);
  });

  it("caches a constant TLCEval argument in the first LET definition without parameters after a RECURSIVE operator, which TLC leaves out of the context", async () => {
    const prints: string[] = [];
    await check({
      source:
        '---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nL == LET RECURSIVE r(_)\n         r(n) == IF n = 0 THEN 0 ELSE r(n - 1)\n         a == TLCEval(Print("a", TRUE))\n         b == TLCEval(Print("b", TRUE))\n     IN a /\\ b /\\ r(1) = 0 /\\ x >= 0\nInit == x = 0\nNext == x < 2 /\\ x\' = x + 1\nInv == L\n====',
      config: "INIT Init\nNEXT Next\nINVARIANT Inv\nCHECK_DEADLOCK FALSE",
      onPrint: (text) => prints.push(text),
    });
    expect(prints).toEqual(['"a"  TRUE', '"b"  TRUE', '"b"  TRUE', '"b"  TRUE']);
  });

  it("caches a constant TLCEval argument in the first LET definition without parameters before a RECURSIVE operator, which TLC finds by its definition", async () => {
    const prints: string[] = [];
    await check({
      source:
        '---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nL == LET a == TLCEval(Print("a", TRUE))\n         b == TLCEval(Print("b", TRUE))\n         RECURSIVE r(_)\n         r(n) == IF n = 0 THEN 0 ELSE r(n - 1)\n         c == TLCEval(Print("c", TRUE))\n     IN a /\\ b /\\ c /\\ r(1) = 0 /\\ x >= 0\nInit == x = 0\nNext == x < 2 /\\ x\' = x + 1\nInv == L\n====',
      config: "INIT Init\nNEXT Next\nINVARIANT Inv\nCHECK_DEADLOCK FALSE",
      onPrint: (text) => prints.push(text),
    });
    expect(prints).toEqual([
      '"a"  TRUE',
      '"b"  TRUE',
      '"c"  TRUE',
      '"b"  TRUE',
      '"c"  TRUE',
      '"b"  TRUE',
      '"c"  TRUE',
    ]);
  });

  it("evaluates a LET definition without parameters that calls a RECURSIVE operator defined after it, as TLC does", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = LET RECURSIVE f(_)\n                c == f(2)\n                f(n) == IF n = 0 THEN 0 ELSE f(n - 1) + 1\n            IN c\nNext == UNCHANGED x\n====",
      config: "INIT Init\nNEXT Next",
    });
    expect([result.status, result.generatedStates, result.distinctStates]).toEqual([
      "success",
      2,
      1,
    ]);
  });

  it("rejects EXCEPT at an argument that is not a tuple of a lazy function of two arguments", async () => {
    const pairs = [1, 2].flatMap((first) =>
      [0, 1, 2, 3, 4].map((second) => `<<${first}, ${second}>> :> 100`),
    );
    expect(
      (
        await checkModule(
          "ASSUME PrintT([[a \\in {1, 2}, b \\in 0..4 |-> 100] EXCEPT ![5] = 0][<<1, 1>>])",
        )
      ).violation?.message,
    ).toBe(
      `In applying the function\n( ${pairs.join(" @@\n  ")} ),\nthe argument list is:\n5\nwhich does not match its formal parameter.\n`,
    );
  });

  it.each([
    [
      "[[v \\in {Kc2, Ku1} |-> 0] EXCEPT ![Ka1] = 1]",
      ["error", "Attempted to check equality of the differently-typed model values c_2 and a_1"],
    ],
    [
      "(CHOOSE f \\in [{Kc2, Ku1} -> {0}] : TRUE)[Ka1]",
      ["error", "Attempted to check equality of the differently-typed model values c_2 and a_1"],
    ],
    ["[[v \\in {Ka2, Ku1} |-> 0] EXCEPT ![Ka1] = 1]", ["success", undefined]],
  ])(
    "checks the key of %s against each key of the function as TLC's FcnRcdValue#select does",
    async (value, expected) => {
      const result = await check({
        source: `---- MODULE M ----\nCONSTANTS Ka1, Ku1, Ka2, Kc2\nVARIABLE x\nInit == x = ${value}\nNext == UNCHANGED x\n====`,
        config: "CONSTANTS\nKa1 = a_1\nKu1 = u1\nKa2 = a_2\nKc2 = c_2\nINIT Init\nNEXT Next",
      });
      expect([result.status, result.failure?.message]).toEqual(expected);
    },
  );

  it.each([
    ['PrintT("a") /\\ PrintT("b") /\\ x + 1', ['"a"', '"b"']],
    ['Print("p", x + 1)', ['"p"  1']],
  ])("evaluates the invariant %s once when it is not boolean", async (body, texts) => {
    const prints: string[] = [];
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nInit == x = 0\nNext == UNCHANGED x\nInv == ${body}\n====`,
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      onPrint: (text) => prints.push(text),
    });
    expect([result.status, prints]).toEqual(["error", texts]);
  });

  it("rejects a mistyped membership outside an assumption", async () => {
    const result = await check({
      source:
        '---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = "a" /\\ x \\in Nat\nNext == x\' = x\n====',
      config: "INIT Init\nNEXT Next",
    });
    expect(result.status).toBe("error");
  });

  it("treats untyped model values as outside built-in sets", async () => {
    const result = await checkModule(
      'CONSTANT m\nASSUME ~(m \\in Nat) /\\ ~(m \\in Int) /\\ ~(m \\in STRING) /\\ ~(m \\in 1..3) /\\ ~(m \\in Seq({1}))\nASSUME ~("a" \\in 3..1)',
      "CONSTANT m = m",
    );
    expect(result.status).toBe("success");
  });

  it.each([
    [
      "S \\cap T",
      "CONSTANTS S, T\nASSUME S \\cap T = {}",
      "CONSTANTS S = {__x, __y} T = {m1, {m2}}",
      "Attempted to compare the typed model value __x and non-model value\n{m2}",
    ],
    [
      "T \\cap S",
      "CONSTANTS S, T\nASSUME T \\cap S = {}",
      "CONSTANTS S = {__x, __y} T = {m1, {m2}}",
      "Attempted to compare the typed model value __y and the non-model value\n{m2}",
    ],
    [
      "a normalized set",
      "CONSTANTS T, C\nASSUME C \\notin T",
      "CONSTANTS C = __x T = {m1, {m2}}",
      "Attempted to compare the typed model value __x and non-model value\n{m2}",
    ],
    [
      "S \\ T",
      "CONSTANTS S, D, E\nASSUME S \\ {D, E} = S",
      "CONSTANTS S = {t_a, m1} D = m1 E = 1",
      "Attempted to check equality of the typed model value t_a and the non-model value\n1",
    ],
    [
      "a set of integers",
      "CONSTANTS C, D\nASSUME 6 \\in {C, D, 5, 6, 7}",
      "CONSTANTS C = t_a D = m2",
      "Attempted to check equality of typed model value t_a and non-model value\n6",
    ],
    [
      "a union",
      "CONSTANTS C, D, E, F\nASSUME C \\notin {D, E} \\cup {F}",
      "CONSTANTS C = x_1 D = m1 E = m2 F = t_a",
      "Attempted to check equality of the differently-typed model values t_a and x_1",
    ],
  ])(
    "compares the elements of %s with a typed model value like TLC",
    async (_name, body, config, message) => {
      const result = await checkModule(body, config);
      expect([result.status, result.violation?.message]).toEqual(["assumption-violation", message]);
    },
  );

  it.each([
    [
      "[v \\in {Kc1, Ku1, Ka1} |-> 0]",
      ["error", "Attempted to compare the differently-typed model values c_1 and a_1"],
    ],
    [
      "[v \\in {Kc1, Ku1, Ka1}, w \\in {1} |-> 0]",
      ["error", "Attempted to compare the differently-typed model values c_1 and a_1"],
    ],
    ["{Kc1, Ku1, Ka1}", ["success", undefined]],
  ])(
    "compares the first key of %s with each other key as TLC's FcnRcdValue#sort does",
    async (value, expected) => {
      const result = await check({
        source: `---- MODULE M ----\nCONSTANTS Kc1, Ku1, Ka1\nVARIABLE x\nInit == x = ${value}\nNext == UNCHANGED x\n====`,
        config: "CONSTANTS\nKc1 = c_1\nKu1 = u1\nKa1 = a_1\nINIT Init\nNEXT Next",
      });
      expect([result.status, result.failure?.message]).toEqual(expected);
    },
  );

  it.each([
    [
      "<<C, D>> # (C :> 1) @@ (D :> 2)",
      "CONSTANTS C = zz D = m3",
      "Attempted to compare an integer with non-integer:\nzz.",
    ],
    [
      "[i \\in 1..2 |-> i] # (C :> 1) @@ (D :> 2)",
      "CONSTANTS C = m1 D = m2",
      "Attempted to compare an integer with non-integer:\nm1.",
    ],
    [
      "[a |-> 1, b |-> 2] # (C :> 1) @@ (D :> 2)",
      "CONSTANTS C = m1 D = m2",
      "Attempted to check equality of record:\n[a |-> 1, b |-> 2]\nwith non-record\n(m1 :> 1 @@ m2 :> 2)",
    ],
    [
      "Cardinality({<<1, 2>>, (C :> 1) @@ (D :> 2)}) = 2",
      "CONSTANTS C = m1 D = m2",
      getJavaError(
        "value.impl.IntValue tlc2.module.FiniteSets.Cardinality(tlc2.value.impl.Value)",
        "Attempted to compare integer with non-integer\nm1.",
      ),
    ],
    [
      "Cardinality({(C :> 1) @@ (D :> 2), <<1, 2>>}) = 2",
      "CONSTANTS C = m1 D = m2",
      getJavaError(
        "value.impl.IntValue tlc2.module.FiniteSets.Cardinality(tlc2.value.impl.Value)",
        "Attempted to compare integer with non-integer:\nm1.",
      ),
    ],
  ])("compares the model value keys in %s like TLC", async (assumption, config, message) => {
    const result = await checkModule(`CONSTANTS C, D\nASSUME ${assumption}`, config);
    expect([result.status, result.violation?.message]).toEqual(["assumption-violation", message]);
  });

  it.each([
    ["(TRUE \\X {1}) # m", "assumption-violation", "Shouldn't call isEmpty() on value TRUE"],
    [
      "({1} \\cup TRUE) = m",
      "assumption-violation",
      "Attempted to enumerate S \\cup T when S:\n{1}\nand T:\nTRUE\nare not both enumerable",
    ],
    [
      "SUBSET (1..40) # m",
      "assumption-violation",
      "Overflow when computing the number of elements in:\nSUBSET (1..40)",
    ],
    ["({1} \\X {2}) # m", "success", undefined],
  ])(
    "enumerates the set in %s before it compares it with a model value, as TLC's convertAndCache does",
    async (assumption, status, message) => {
      const result = await checkModule(`CONSTANT m\nASSUME ${assumption}`, "CONSTANT m = m");
      expect([result.status, result.violation?.message]).toEqual([status, message]);
    },
  );

  it("compares a function of a set of integers with model value keys like TLC", async () => {
    const result = await checkModule(
      "CONSTANTS C, D\nASSUME [i \\in {1, 2} |-> i] # (C :> 1) @@ (D :> 2)",
      "CONSTANTS C = m1 D = m2",
    );
    expect(result.status).toBe("success");
  });

  it.each([
    ["Cardinality({D, STRING}) = 2", "success", undefined],
    ["STRING # D", "success", undefined],
    ["D \\notin {Int}", "success", undefined],
    [
      "{D, STRING, {C, 1}} = {}",
      "assumption-violation",
      "Attempted to compare the set {a_, 1} with the value:\nSTRING",
    ],
  ])(
    "orders an overridden set after a typed model value in %s like TLC",
    async (assumption, status, message) => {
      const result = await checkModule(
        `CONSTANTS C, D\nASSUME ${assumption}`,
        "CONSTANTS C = a_ D = t_a",
      );
      expect([result.status, result.violation?.message]).toEqual([status, message]);
    },
  );

  it("prints a function in the order TLC sorts it in as it checks it against a record", async () => {
    const result = await checkModule(
      "CONSTANTS C, D\nASSUME (D :> 1) @@ (C :> 2) \\in {[a |-> 1, b |-> 2], <<1, 2>>}",
      'CONSTANTS C = Mb D = "s"',
    );
    expect([result.status, result.violation?.message]).toEqual([
      "assumption-violation",
      'Attempted to check equality of record:\n[a |-> 1, b |-> 2]\nwith non-record\n(Mb :> 2 @@ "s" :> 1)',
    ]);
  });

  it.each([
    ["(C :> 0)", "(m1 :> 0)"],
    ['(C :> 0) @@ ("b" :> 0)', '(m1 :> 0 @@ "b" :> 0)'],
  ])(
    "prints a record in the order it was written as it fails to check it against %s, as TLC does",
    async (other, printed) => {
      const result = await checkModule(
        `CONSTANTS C, D\nB == [b |-> 0]\nASSUME [a |-> 1, b |-> 0] = ${other}`,
        "CONSTANTS C = m1 D = m2",
      );
      expect([result.status, result.violation?.message]).toEqual([
        "assumption-violation",
        `Attempted to check equality of record:\n[a |-> 1, b |-> 0]\nwith non-record\n${printed}`,
      ]);
    },
  );

  it.each(["SYMMETRY Perms", "PROPERTY Live"])(
    "prints a successor's record in the order it was written as its constraint fails under %s, as TLC checks a constraint before it fingerprints the state",
    async (setting) => {
      const result = await check({
        source:
          "---- MODULE M ----\nEXTENDS Naturals, TLC\nCONSTANT Procs\nVARIABLES pc, last\nPerms == Permutations(Procs)\nInit == pc = [p \\in Procs |-> 0] /\\ last = [who |-> CHOOSE p \\in Procs : TRUE, step |-> 0]\nNext == \\E p \\in Procs : pc[p] = 0 /\\ pc' = [pc EXCEPT ![p] = 1] /\\ last' = [who |-> p, p |-> last.step + 1]\nC == last.step < 4\nLive == <>(pc = pc)\n====",
        config: `CONSTANT Procs = {p1, p2}\nINIT Init\nNEXT Next\nCONSTRAINT C\n${setting}`,
      });
      expect(result.failure?.message).toBe(
        `${UNEXPECTED_EXCEPTION}Attempted to select nonexistent field "step" from the record\n[who |-> p1, p |-> 1]\nline 8, col 6 to line 8, col 14 of module M`,
      );
    },
  );

  it.each([
    [
      '{"a", "b"}',
      'Attempted to check equality of string "a" with non-string:\n0',
      "Line 7, column 10 to line 7, column 19 in M",
    ],
    [
      "0 \\cup 3",
      "Attempted to check if the value:\n0\nis an element of the integer 0",
      "Line 7, column 10 to line 7, column 17 in M",
    ],
  ])(
    "evaluates the body of %s that a configuration substitutes for a constant on each reference, as TLC's Tool#lookup does",
    async (body, message, source) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nCONSTANT Other\nVARIABLE count\nInit == count = 0\nNext == count < 2 /\\ count' = count + 1\nSmall == ${body}\nInv == count \\in Other\n====`,
        config: "CONSTANT Other <- Small\nINIT Init\nNEXT Next\nINVARIANT Inv",
      });
      expect([
        result.failure?.message,
        result.failure?.fingerprint?.reason,
        formatCallStackLines(result),
      ]).toEqual([
        message,
        message,
        [
          "Line 5, column 9 to line 5, column 17 in M",
          "Line 8, column 8 to line 8, column 22 in M",
          source,
        ],
      ]);
    },
  );

  it.each(['"a" \\in Nat', "1 \\in STRING", "{} \\in 1..4", "FALSE \\in Int"])(
    "rejects %s",
    async (membership) => {
      const result = await checkModule(`ASSUME ${membership}`);
      expect(result.status).toBe("assumption-violation");
      expect(result.violation?.message).toMatch(/^Attempted to check if the value/);
    },
  );

  it.each([
    ["1 \\in TRUE", "Attempted to check if the value:\n1\nis an element of the boolean TRUE"],
    ["1 \\notin 5", "Attempted to check if the value:\n1\nis an element of the integer 5"],
    ['1 \\in "abc"', 'Attempted to check if the value:\n1\nis an element of the string "abc"'],
    ["1 \\in m", "Attempted to check if the value:\n1\nis an element of the model value m"],
    ["1 \\in <<1, 2>>", "Attempted to check set membership in a tuple value."],
    ["1 \\in [a |-> 1]", "Attempted to check if element:\n1\nis in the record:\n[a |-> 1]"],
  ])("words %s like TLC", async (membership, message) => {
    const result = await checkModule(`CONSTANT m\nASSUME ${membership}`, "CONSTANT m = m");
    expect(result.status).toBe("assumption-violation");
    expect(result.violation?.message).toBe(message);
  });

  it("reports a failing TLCGet as a failure of its Java method like TLC", async () => {
    const signature =
      "public static tlc2.value.impl.Value tlc2.module.TLCGetSet.TLCGetEval(tlc2.tool.impl.Tool,tla2sany.semantic.ExprOrOpArgNode[],tlc2.util.Context,tlc2.tool.TLCState,tlc2.tool.TLCState,int,tlc2.tool.coverage.CostModel)";
    const cases = [
      ["TLCGet(42)", "TLCGet(42) was undefined."],
      ['TLCGet("nope")', "TLCGet(nope) was undefined."],
      [
        "TLCGet(<<1>>)",
        "The argument of TLCGet should be a nonnegative integer, but instead it is:\n<<1>>",
      ],
    ];
    const results = await Promise.all(
      cases.map((item) =>
        check({
          source: `---- MODULE M ----\nEXTENDS TLC\nVARIABLE x\nInit == x = ${item[0]}\nNext == UNCHANGED x\n====`,
          config: "INIT Init\nNEXT Next",
        }),
      ),
    );
    expect(results.map((result) => [result.failure?.message, result.failure?.exitCode])).toEqual(
      cases.map((item) => [
        `Attempted to apply the operator overridden by the Java method\n${signature},\nbut it produced the following error:\n${item[1]}`,
        75,
      ]),
    );
  });

  it("reports action composition as unsupported like TLC", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nVARIABLE x\nInit == x = 0\nNext == x' = 1\nInv == ENABLED (Next \\cdot Next)\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
    });
    expect([result.failure?.message, result.failure?.exitCode]).toEqual([
      "The current version of TLC does not support action composition.  An incomplete implementation can be enabled via the tlc2.tool.impl.Tool.cdot=true java property.",
      75,
    ]);
  });

  it("reports a stack overflow in the next-state relation like TLC", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nRECURSIVE R(_)\nR(n) == R(n + 1)\nInit == x = 0\nNext == x' = R(0)\n====",
      config: "INIT Init\nNEXT Next",
    });
    expect(result.failure?.message).toBe(STACK_OVERFLOW_MESSAGE);
    expect(result.failure?.trace.map((step) => step.state.x)).toEqual([0]);
  });

  it.each([
    ["Next == Step(R(0))", 3],
    ["Next == Step(R(0)) \\/ Step(1)", 5],
    ["Next == LET Move(n) == Step(n) IN Move(R(0))", 3],
  ])(
    "takes a call whose unread argument overflows the stack as one action, like TLC's getActionsAppl (%s)",
    async (next, generatedStates) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nRECURSIVE R(_)\nR(n) == R(n + 1)\nStep(n) == x < 2 /\\ x' = (IF x > 5 THEN n ELSE x + 1)\nInit == x = 0\n${next}\n====`,
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      });
      expect([result.status, result.generatedStates]).toEqual(["success", generatedStates]);
    },
  );

  // Deviation from TLC: Tool#getActionsAppl hangs on these, as it catches the overflow at every level.
  it.each([
    "RECURSIVE Next\nNext == Next \\/ x' = x \\/ Next",
    "RECURSIVE N(_)\nN(n) == \\E i \\in {1, 2} : N(n + i)\nNext == N(0)",
  ])(
    "reports the stack overflow of a next-state relation that calls itself twice (%s)",
    async (next) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\n${next}\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect(result.failure?.message).toBe(STACK_OVERFLOW_MESSAGE);
      expect(result.failure?.trace.map((step) => step.state.x)).toEqual([0]);
    },
  );

  // Deviation from TLC: Spec#getPrimedVar and getVar call themselves for each definition, which overflows the stack.
  it("assigns a variable that Init and Next name through 20,000 definitions", async () => {
    const chain = Array.from(
      { length: 20_000 },
      (_value, index) => `D${index} == D${index + 1}`,
    ).reverse();
    const getResult = (invariant: string) =>
      check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nD20000 == x\n${chain.join("\n")}\nInit == D0 = 0\nNext == D0' = (x + 1) % 3\nInv == ${invariant}\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      });
    const passed = await getResult("x < 3");
    expect([passed.status, passed.distinctStates]).toEqual(["success", 3]);
    const violated = await getResult("x < 2");
    expect(violated.status).toBe("invariant-violation");
    expect(violated.violation?.trace.map((step) => step.state.x)).toEqual([0, 1, 2]);
  });

  it("evaluates a deep recursion whose calls, or LET operators that make them, end its body", async () => {
    const getResult = (definitions: string, value: string) =>
      check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\n${definitions}\nInit == x = ${value}\nNext == UNCHANGED x\nInv == x = 100000\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      });
    const global = await getResult(
      "RECURSIVE Count(_)\nCount(n) == IF n < 100000 THEN LET m == n + 1 IN Count(m) ELSE n",
      "Count(0)",
    );
    const local = await getResult(
      "",
      "LET RECURSIVE Count(_)\n        Count(n) == LET Step(m) == Count(m + 1) IN IF n = 99999 THEN n ELSE Step(n)\n    IN  Count(0)",
    );
    expect([global.status, global.distinctStates]).toEqual(["success", 1]);
    expect(local.status).toBe("invariant-violation");
  });

  it("evaluates a deep recursion of an operator that an operator argument names", async () => {
    const getResult = (body: string) =>
      check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nRECURSIVE Count(_)\nCount(n) == IF n < 100000 THEN Count(n + 1) ELSE n\nApply(F(_), v) == F(v)\nTwice(n) == LET Add(m) == m + n IN Add(Add(0))\nInit == x = ${body}\nNext == UNCHANGED x\nInv == x = 100000\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      });
    const counted = await getResult("Apply(Count, 0)");
    expect([counted.status, counted.distinctStates]).toEqual(["success", 1]);
    const added = await getResult("Apply(Twice, 50000)");
    expect([added.status, added.distinctStates]).toEqual(["success", 1]);
    const other = await getResult("Apply(Twice, 49999)");
    expect(other.status).toBe("invariant-violation");
  });

  it("enters each LET operator once where the branches of a recursion's body all reach it", async () => {
    const getResult = (limit: number, depth: number) => {
      const joins = Array.from(
        { length: depth },
        (_value, index) => `J${index + 1}(m) == IF m % 2 = 0 THEN J${index}(m) ELSE J${index}(m)`,
      ).join("\n      ");
      return check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nRECURSIVE Count(_)\nCount(n) ==\n  LET J0(m) == IF m = ${limit} THEN m ELSE Count(m + 1)\n      ${joins}\n  IN  J${depth}(n)\nInit == x = Count(0)\nNext == UNCHANGED x\nInv == x = ${limit}\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      });
    };
    const counted = await getResult(1000, 24);
    expect([counted.status, counted.distinctStates]).toEqual(["success", 1]);
    const overflowed = await getResult(1 << 21, 1);
    expect(overflowed.failure?.message).toContain("StackOverflowError");
  });

  describe.each([
    ["A", "RECURSIVE A\nA == A"],
    ["A", "RECURSIVE A\nRECURSIVE B\nA == B\nB == A"],
    ["A", "RECURSIVE A\nA == LET one == 1 IN A"],
    ["(LET RECURSIVE A\n             A == A IN A)", ""],
    [
      "I!A",
      "---- MODULE Inner ----\nVARIABLE y\nRECURSIVE A\nA == A\n====\nI == INSTANCE Inner WITH y <- x",
    ],
  ])(
    "overflows the stack where %j only refers to itself by %j, as TLC does, in",
    (name, definitions) => {
      it.each([
        ["the initial predicate", `${name} = 0`, "x' = x", "TRUE", 75],
        ["an assignment", "x = 0", `${name}' = 1`, "TRUE", 255],
        ["a membership", "x = 0", `${name}' \\in {1, 2}`, "TRUE", 255],
        ["UNCHANGED", "x = 0", `UNCHANGED ${name}`, "TRUE", 255],
        ["ENABLED", "x = 0", "x' = x", `ENABLED (${name}' = 1)`, 75],
      ])("%s", async (_title, init, next, invariant, exitCode) => {
        const result = await check({
          source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\n${definitions}\nInit == ${init}\nNext == ${next}\nInv == ${invariant}\n====`,
          config: "INIT Init\nNEXT Next\nINVARIANT Inv",
        });
        expect([result.failure?.message, result.failure?.exitCode]).toEqual([
          STACK_OVERFLOW_MESSAGE,
          exitCode,
        ]);
      });
    },
  );

  it.each(["A' = 1", "A = 1"])(
    "overflows the stack where A only refers to itself in the step %s under -coverage, as TLC does",
    async (next) => {
      const checking = check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nRECURSIVE A\nA == A\nInit == x = 0\nNext == ${next}\n====`,
        config: "INIT Init\nNEXT Next",
        coverage: 1,
      });
      await expect(checking).rejects.toThrow(STACK_OVERFLOW_MESSAGE);
    },
  );

  it("reports an invariant that runs out of memory on a successor as TLC's ModelChecker#doNextFailed does", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x < 1 /\\ x' = x + 1\nInv == x = 0 \\/ [i \\in 1 .. 134217729 |-> x] # <<>>\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
    });
    expect([result.failure?.code, result.failure?.message, getFailureSummary(result)]).toEqual([
      1001,
      "Java ran out of memory.  Running Java with a larger memory allocation\npool (heap) may fix this.  But it won't help if some state has an enormous\nnumber of successor states, or if TLC must compute the value of a huge set.",
      ["error", ["0"], [2, 2, 0, 2], 255],
    ]);
  });

  it("goes on past an initial state that runs out of memory to one that violates the invariant, as TLC's DoInitFunctor does", async () => {
    const reported: number[] = [];
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x \\in {0, 1}\nNext == UNCHANGED x\nInv == IF x = 0 THEN [i \\in 1 .. 134217729 |-> x] # <<>> ELSE FALSE\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      onProgress: (progress) => {
        if (progress.kind === "failure") reported.push(progress.failure.code);
      },
    });
    expect([
      reported,
      result.status,
      result.violation?.trace.map((step) => formatValue(step.state.x)),
    ]).toEqual([[1002], "invariant-violation", ["1"]]);
  });

  it.each([
    ["DOMAIN [k \\in {1} |-> F][1] = 1..3", "error"],
    ["LET g == [k \\in {1} |-> F] IN DOMAIN g[1] # {}", "error"],
    ["LET g[k \\in {1}] == F IN \\E v \\in {g[1]} : TRUE", "error"],
    ["LET g == [k \\in {1} |-> F] IN g[1][1] = 1", "success"],
    ["LET g == [k \\in {1} |-> F] IN g[g[1][1]][1] = 1", "success"],
  ])(
    "builds a function the body of an applied function constructs in %s as TLC's FcnLambdaValue#apply does under its caller's control",
    async (predicate, status) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nF == [e \\in 1..3 |-> IF e = 2 THEN e + {} ELSE e]\nInit == x = 0\nNext == x' = 1 /\\ ${predicate}\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect([result.failure?.message, getFailureSummary(result)]).toEqual(
        status === "error"
          ? [
              `${UNEXPECTED_EXCEPTION}${getJavaError(
                "value.impl.IntValue tlc2.module.Naturals.Plus(tlc2.value.impl.IntValue,tlc2.value.impl.IntValue)",
                "Cannot cast tlc2.value.impl.SetEnumValue to tlc2.value.impl.IntValue",
              )}`,
              ["error", ["0"], [1, 1, 0, 1], 75],
            ]
          : [undefined, ["success", undefined, [3, 2, 0, 2], undefined]],
      );
    },
  );

  it.each([
    "x' = x /\\ PrintT(RandomElement([{} -> {x, FALSE}]))",
    "x' = x /\\ PrintT(RandomElement([l:Nat, r:{x,FALSE}]))",
    "x' = x /\\ PrintT(RandomElement(Nat \\X {x,FALSE}))",
    "x' = x /\\ PrintT(RandomElement([l:[{} -> {x,FALSE}],r:Nat]))",
    "x' = x /\\ PrintT(RandomElement([{} -> [l:{x, FALSE}]]))",
  ])("normalizes all components before drawing a random element in %s", async (next) => {
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nInit == x = 0\nNext == ${next}\n====`,
      config: "INIT Init\nNEXT Next",
      seed: 0n,
    });
    expect([result.failure?.message, getFailureSummary(result)]).toEqual([
      `${UNEXPECTED_EXCEPTION}${getJavaError(
        "value.impl.Value tlc2.module.TLC.RandomElement(tlc2.value.impl.Value)",
        "Attempted to compare boolean FALSE with non-boolean:\n0",
      )}`,
      ["error", ["0"], [1, 1, 0, 1], 75],
    ]);
  });

  it.each([
    [
      "x' = x /\\ PrintT(IsFiniteSet(Permutations(((SUBSET (x..30)) \\X Nat))))",
      "Attempted to enumerate a set of the form s1 \\X s2 ... \\X sn,\nbut can't enumerate s1:\nNat",
    ],
    [
      "x' = x /\\ PrintT(IsFiniteSet(Permutations(([l:SUBSET (x..30),r:Nat]))))",
      "Attempted to enumerate a set of the form [l1 : v1, ..., ln : vn],\nbut can't enumerate the value of the `r' field:\nNat",
    ],
    [
      "x' = x /\\ PrintT(IsFiniteSet(Permutations(([Nat -> SUBSET (x..30)]))))",
      "Attempted to enumerate a set of the form [D -> R],but the domain D:\nNat\ncannot be enumerated.",
    ],
  ])(
    "reports the invalid product component before sizing a power set in %s",
    async (next, reason) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, FiniteSets, TLC\nVARIABLE x\nInit == x = 0\nNext == ${next}\n====`,
        config: "INIT Init\nNEXT Next",
        coverage: 1,
      });
      expect([result.failure?.message, getFailureSummary(result)]).toEqual([
        `${UNEXPECTED_EXCEPTION}${getJavaError(
          "value.impl.Value tlc2.module.TLC.Permutations(tlc2.value.impl.Value)",
          reason,
        )}`,
        ["error", ["0"], [1, 1, 0, 1], 75],
      ]);
    },
  );

  it("reports the allocation failure when the permutations cannot fit in a value array", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers, FiniteSets, TLC\nVARIABLE x\nInit == x = 0\nNext == x' = x /\\ PrintT(Cardinality(Permutations(1..12)))\n====",
      config: "INIT Init\nNEXT Next",
    });
    expect([result.failure?.message, getFailureSummary(result)]).toEqual([
      `${UNEXPECTED_EXCEPTION}${getJavaError(
        "value.impl.Value tlc2.module.TLC.Permutations(tlc2.value.impl.Value)",
        "Java heap space",
      )}`,
      ["error", ["0"], [1, 1, 0, 1], 75],
    ]);
  });

  it.each([
    "[a : 1..2147483647, b : 1..10]",
    "(1..2147483647) \\X (1..3)",
    "[1..2 -> 1..2147483647]",
  ])(
    "fails at -maxSetSize to fingerprint a filter of %s, whose interval TLC's elements() counts through without building",
    async (set) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = {r \\in ${set} : TRUE}\nNext == x' = x\n====`,
        config: "INIT Init\nNEXT Next",
        maxSetSize: 10,
      });
      expect([result.failure?.message, getFailureSummary(result)]).toEqual([
        "Attempted to construct a set with too many elements (>10).",
        ["error", [], [1, 0, 0, 1], 75],
      ]);
    },
  );

  it("fails at -maxSetSize to fingerprint UNION SUBSET (1..40) as TLC's UnionValue#toSetEnum collects its first elements", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = UNION SUBSET (1..40)\nNext == x' = x\n====",
      config: "INIT Init\nNEXT Next",
      maxSetSize: 10,
    });
    expect([result.failure?.message, getFailureSummary(result)]).toEqual([
      "Attempted to construct a set with too many elements (>10).",
      ["error", [], [1, 0, 0, 1], 75],
    ]);
  });

  it.each([
    ["\\E f \\in [1 .. 40 -> 1 .. 3] : f[1] = x", { x: 0 }, [3, 1, 1, 1]],
    ["x = 0 \\/ (\\E f \\in [1 .. 40 -> 1 .. 3] : TRUE)", { x: 1 }, [3, 2, 2, 1]],
    ["IF x = 1 THEN \\E f \\in [1 .. 40 -> 1 .. 3] : TRUE ELSE x # 2", { x: 1 }, [3, 2, 2, 1]],
  ])(
    "counts the initial states after one whose invariant %s fails at -maxSetSize, as TLC's DoInitFunctor does",
    async (invariant, initialState, counts) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x \\in {0, 1, 2}\nNext == x' = x\nInv == ${invariant}\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      });
      expect([
        result.failure?.message,
        result.failure?.initialState,
        formatCallStackLines(result),
        getFailureSummary(result),
      ]).toEqual([
        "Attempted to construct a set with too many elements (>1000000).",
        initialState,
        [],
        ["error", [], counts, 75],
      ]);
    },
  );

  it("swallows a constant invariant that runs out of memory at startup and reports it at each initial state, as TLC's SpecProcessor#processConstantDefns and DoInitFunctor do", async () => {
    const reported: number[] = [];
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x \\in {0, 1}\nNext == UNCHANGED x\nInv == [i \\in 1 .. 134217729 |-> i] # <<>>\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      onProgress: (progress) => {
        if (progress.kind === "failure") reported.push(progress.failure.code);
      },
    });
    expect([
      reported,
      result.failure?.code,
      result.failure?.message,
      result.failure?.exitCode,
      result.failure?.statistics,
    ]).toEqual([
      [1002, 1002],
      1002,
      "Out Of Memory. There are probably too many initial states.",
      255,
      "omitted",
    ]);
  });

  it.each(["i", "x", "0", '"a"'])(
    "runs out of memory without evaluating the body %s at each of 2147483647 elements, as TLC's FcnLambdaValue#toFcnRcd does",
    async (body) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == UNCHANGED x\nInv == [i \\in 1 .. 2147483647 |-> ${body}] # <<>>\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      });
      expect([result.failure?.code, result.failure?.message]).toEqual([
        1002,
        "Out Of Memory. There are probably too many initial states.",
      ]);
    },
  );

  it.each(["DOMAIN [i \\in 1 .. 2147483647 |-> y] # {}", "[i \\in 1 .. 2147483647 |-> y] # <<>>"])(
    "reports the variable without a value in %s, where TLC runs out of memory",
    async (conjunct) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLES x, y\nInit == x = 0 /\\ ${conjunct} /\\ y = 0\nNext == UNCHANGED <<x, y>>\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect(result.failure?.message).toContain("the identifier y is either undefined");
    },
  );

  it("reports a successor the next-state relation leaves incomplete like TLC", async () => {
    const getResult = (next: string) =>
      check({
        source: `---- MODULE M ----\nVARIABLES x, y, z\nInit == x = 0 /\\ y = 0 /\\ z = 0\nA1 == x' = 1\nA2 == x' = 2 /\\ y' = 2 /\\ z' = 2\nNext == ${next}\n====`,
        config: "INIT Init\nNEXT Next",
      });
    const single = await getResult("x' = 1 /\\ y' = 1");
    expect([single.failure?.message, single.failure?.exitCode, single.generatedStates]).toEqual([
      "Successor state is not completely specified by the next-state action. The following variable is not defined: z.\n",
      75,
      2,
    ]);
    const several = await getResult("A1 \\/ A2");
    expect(several.failure?.message).toBe(
      "Successor state is not completely specified by action A1 of the next-state relation. The following variables are not defined: y, z.\n",
    );
    expect(several.failure?.trace.map((step) => [step.label, formatValue(step.state.y)])).toEqual([
      [undefined, "0"],
      ["A1 line 4, col 7 to line 4, col 12 of module M", "null"],
    ]);
  });

  it.each([
    ["", {}],
    [" with coverage", { coverage: 1 }],
    [" with two workers", { workers: 2 }],
  ])(
    "prints the violating step of an action that leaves a later successor incomplete%s, as TLC does",
    async (_title, options) => {
      const result = await check({
        source:
          "---- MODULE M ----\nVARIABLES x, y\nInit == x = 0 /\\ y = 0\nA1 == x' = 1 /\\ y' = 1\nA2 == x' = 2\nNext == IF TRUE THEN A1 \\/ A2 ELSE FALSE\nInv == x = 0\n====",
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
        ...options,
      });
      expect([
        result.status,
        result.failure,
        result.violation?.trace.map((step) => [
          step.label,
          formatValue(step.state.x),
          formatValue(step.state.y),
        ]),
      ]).toEqual([
        "invariant-violation",
        undefined,
        [
          [undefined, "0", "0"],
          ["Next line 6, col 9 to line 6, col 40 of module M", "1", "1"],
        ],
      ]);
    },
  );

  it.each([
    [
      "an instance with parameters",
      "VARIABLES x, y\nI == INSTANCE Mid",
      "(\\E i \\in {1} : I!A(i))",
      "I!A",
      "y",
    ],
    ["an instance", "VARIABLES x, y\nI == INSTANCE Mid", "I!B", "I!B", "x"],
    ["EXTENDS", "EXTENDS Mid", "(\\E i \\in {1} : A(i))", "A", "y"],
  ])(
    "names an incomplete action from %s as TLC does",
    async (_title, head, action, name, missing) => {
      const result = await check({
        source: `---- MODULE M ----\n${head}\nC == x' = 2 /\\ y' = 2\nInit == x = 0 /\\ y = 0\nNext == ${action} \\/ C\n====`,
        config: "INIT Init\nNEXT Next",
        loadModule: (module) =>
          module === "Mid"
            ? "---- MODULE Mid ----\nVARIABLES x, y\nA(i) == x' = i\nB == y' = 1\n===="
            : undefined,
      });
      expect(result.failure?.message).toBe(
        `Successor state is not completely specified by action ${name} of the next-state relation. The following variable is not defined: ${missing}.\n`,
      );
    },
  );

  it.each([
    [
      "Stp \\/ (LET q == x' = 1 IN q)",
      "q",
      "variable is not defined: y",
      "q line 7, col 26 to line 7, col 31 of module M",
    ],
    [
      "Stp \\/ (LET q == x' = 1 \\/ y' = 1 IN q)",
      "q",
      "variable is not defined: y",
      "q line 7, col 26 to line 7, col 31 of module M",
    ],
    [
      "Stp \\/ (LET q == LET r == x' = 1 IN r IN q)",
      "r",
      "variable is not defined: y",
      "r line 7, col 35 to line 7, col 40 of module M",
    ],
    [
      "LetP(TRUE)",
      "q",
      "variables are not defined: x, y",
      "q line 5, col 33 to line 5, col 33 of module M",
    ],
  ])(
    "names the incomplete action of Next == %s by TLC's split action",
    async (next, name, missing, label) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLES x, y\nStp == x < 2 /\\ x' = x + 1 /\\ y' = y\nLetP(p) == LET q == p IN Stp \\/ q\nInit == x = 0 /\\ y = 0\nNext == ${next}\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect([
        result.failure?.message,
        result.failure?.trace.map((step) => step.label),
        result.generatedStates,
      ]).toEqual([
        `Successor state is not completely specified by action ${name} of the next-state relation. The following ${missing}.\n`,
        [undefined, label],
        3,
      ]);
    },
  );

  it("stops at a successor the next-state relation leaves incomplete under -continue", async () => {
    const result = await check({
      source: "---- MODULE M ----\nVARIABLES x, y\nInit == x = 0 /\\ y = 0\nNext == x' = 1\n====",
      config: "INIT Init\nNEXT Next",
      isContinued: true,
    });
    expect([result.failure?.message, result.failure?.exitCode, result.generatedStates]).toEqual([
      "Successor state is not completely specified by the next-state action. The following variable is not defined: y.\n",
      75,
      2,
    ]);
  });

  it.each([
    [
      "a record written in the other order",
      "[a |-> 0, b |-> TRUE]",
      "[b |-> FALSE, a |-> 1]",
      "[a |-> 1, b |-> FALSE]",
      undefined,
    ],
    [
      "a record written in the order Init doesn't use",
      "[b |-> TRUE, a |-> 0]",
      "[a |-> 1, b |-> FALSE]",
      "[b |-> FALSE, a |-> 1]",
      undefined,
    ],
    [
      "a record in a set",
      "[a |-> 0, b |-> 0]",
      "{[b |-> 1, a |-> 2]}",
      "{[a |-> 2, b |-> 1]}",
      undefined,
    ],
    [
      "a record in a function's domain",
      "[a |-> 0, b |-> 0]",
      "[e \\in {[b |-> 1, a |-> 2]} |-> 0]",
      "([a |-> 2, b |-> 1] :> 0)",
      undefined,
    ],
    [
      "a record under -coverage",
      "[a |-> 0, b |-> TRUE]",
      "[b |-> FALSE, a |-> 1]",
      "[a |-> 1, b |-> FALSE]",
      1,
    ],
  ])(
    "sorts %s in an incomplete successor as TLC's Tool#getState does",
    async (_title, init, next, expected, coverage) => {
      const result = await check({
        source: `---- MODULE M ----\nVARIABLES x, r\nInit == x = 0 /\\ r = ${init}\nNext == r' = ${next}\n====`,
        config: "INIT Init\nNEXT Next",
        coverage,
      });
      expect(result.failure?.trace.map((step) => formatValue(step.state.r))).toEqual([
        init,
        expected,
      ]);
    },
  );

  it.each([
    ["", undefined],
    [" under -coverage", 1],
  ])(
    "sorts the ALIAS of an incomplete successor but not the ALIAS before it%s, like TLC",
    async (_title, coverage) => {
      const result = await check({
        source:
          "---- MODULE M ----\nVARIABLES x, r\nInit == x = 0 /\\ r = [a |-> 0, b |-> TRUE]\nNext == r' = [b |-> FALSE, a |-> 1]\nAlias == [r |-> r, n |-> r']\n====",
        config: "INIT Init\nNEXT Next\nALIAS Alias",
        coverage,
      });
      expect(
        result.failure?.trace.map((step) => [formatValue(step.state.r), formatValue(step.state.n)]),
      ).toEqual([
        ["[a |-> 0, b |-> TRUE]", "[b |-> FALSE, a |-> 1]"],
        ["[a |-> 1, b |-> FALSE]", "[a |-> 1, b |-> FALSE]"],
      ]);
    },
  );

  // Deviation from TLC: Tool#getState doesn't find a successor that it can't compare, so TLCTrace#printTrace throws a NullPointerException.
  it("reports an incomplete successor whose values can't be compared", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nVARIABLES x, r\nInit == x = 0 /\\ r = 0\nNext == r' = {1} \\X {1, {1}}\n====",
      config: "INIT Init\nNEXT Next",
    });
    expect([
      result.failure?.message,
      result.failure?.trace.map((step) => formatValue(step.state.x)),
      result.failure?.exitCode,
    ]).toEqual([
      "Successor state is not completely specified by the next-state action. The following variable is not defined: x.\n",
      ["0", "null"],
      75,
    ]);
  });

  // Deviation from TLC: TLCState#equals fails on a function of Nat, so TLCTrace#printTrace throws a NullPointerException.
  it("prints an incomplete successor that holds a function of Nat", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLES x, r\nInit == x = 0 /\\ r = [a |-> 0, b |-> TRUE]\nNext == r' = [i \\in Nat |-> [b |-> i, a |-> 0]]\n====",
      config: "INIT Init\nNEXT Next",
    });
    expect([
      result.failure?.message,
      result.failure?.trace.map((step) => formatValue(step.state.r)),
    ]).toEqual([
      "Successor state is not completely specified by the next-state action. The following variable is not defined: x.\n",
      [
        "[a |-> 0, b |-> TRUE]",
        "[i \\in Nat |-> <expression line 5, col 29 to line 5, col 46 of module M>]",
      ],
    ]);
  });

  it("prints what finding the action of an incomplete successor prints, and nothing after the trace, like TLC", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLES x, y\nInit == x = 0 /\\ y = 0\nA == PrintT(<<\"a\", x>>) /\\ x' = x + 1 /\\ (x > 0 \\/ y' = 0)\nNext == A\n====",
      config: "INIT Init\nNEXT Next",
      onPrint: () => {},
    });
    expect([
      result.failure?.trace.map((step) => [formatValue(step.state.x), step.output]),
      result.failure?.traceOutput ?? [],
      result.failure?.trailingOutput ?? [],
    ]).toEqual([
      [
        ["0", []],
        ["1", ['<<"a", 0>>']],
        ["2", ['<<"a", 1>>']],
      ],
      [],
      [],
    ]);
  });

  it("fails as it prints an incomplete successor when another branch of its action fails, like TLC", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nVARIABLES x, y\nInit == x = 0 /\\ y = 0\nNext == x' = 1 /\\ (x = 0 \\/ <<x>>[2] = 0)\n====",
      config: "INIT Init\nNEXT Next",
    });
    expect([
      result.failure?.trace.map((step) => formatValue(step.state.x)),
      result.failure?.traceFailure?.message,
      result.failure?.exitCode,
    ]).toEqual([
      ["0"],
      `${UNEXPECTED_EXCEPTION}Attempted to access index 2 of tuple\n<<0>>\nwhich is out of bounds.`,
      75,
    ]);
  });

  it.each([
    [
      "a successor it can't fingerprint",
      'VARIABLE x\nInit == x = 0\nA == PrintT(<<"a", x>>) /\\ x \\in 0..1 /\\ x\' = x + 5\nB == PrintT(<<"b", x>>) /\\ x\' = IF x = 1 THEN [k \\in SUBSET {1} |-> 1 \\div 0] ELSE x + 1\nNext == A \\/ B',
      ['<<"a", 1>>'],
    ],
    [
      "an incomplete successor",
      'VARIABLES x, y\nInit == x = 0 /\\ y = 0\nNext == PrintT(<<"n", x>>) /\\ x\' = 1 /\\ (x = 0 \\/ <<x>>[2] = 0)',
      ['<<"n", 0>>'],
    ],
  ])(
    "keeps what the spec prints as TLC fails to print %s, like TLC",
    async (_name, definitions, expected) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, TLC\n${definitions}\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect(result.failure?.traceFailure?.output).toEqual(expected);
    },
  );

  it("reports the failure of a successor it can't compare as it rebuilds the step, where TLC skips the successor and reports a TLC bug(5)", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == x' = IF x = 1 THEN {1} \\X 2 ELSE x + 1\n====",
      config: "INIT Init\nNEXT Next",
    });
    expect([
      result.failure?.trace.map((step) => formatValue(step.state.x)),
      result.failure?.traceFailure?.message,
      result.failure?.fingerprint?.reason,
      result.failure?.exitCode,
    ]).toEqual([
      ["0", "1"],
      `${UNEXPECTED_EXCEPTION}Shouldn't call isEmpty() on value 2`,
      "Shouldn't call isEmpty() on value 2",
      75,
    ]);
  });

  it.each([
    ["(x[1] = 0 /\\ x' = <<1, {Any}>>) \\/ (x[1] = 1 /\\ x' = <<2, x[2]>>)", ["<<0, 0>>"]],
    ["(x[1] = 0 /\\ x' = <<1, [a |-> Any]>>) \\/ (x[1] = 1 /\\ x' = <<2, x[2]>>)", ["<<0, 0>>"]],
    ["(x[1] = 0 /\\ x' = <<1, <<Any>>>>) \\/ (x[1] = 1 /\\ x' = <<2, x[2]>>)", ["<<0, 0>>"]],
    ["(x[1] = 0 /\\ x' = <<1, 0>>) \\/ (x[1] = 1 /\\ x' = <<2, {Any}>>)", ["<<0, 0>>", "<<1, 0>>"]],
    [
      "(x[1] = 0 /\\ x' = <<1, 0>>) \\/ (x[1] = 1 /\\ x' = <<2, SUBSET {Any}>>)",
      ["<<0, 0>>", "<<1, 0>>"],
    ],
    [
      "(x[1] = 0 /\\ x' = <<1, 0>>) \\/ (x[1] = 1 /\\ x' = <<2, 0>>) \\/ (x[1] = 1 /\\ x' = <<2, {Any}>>)",
      ["<<0, 0>>", "<<1, 0>>"],
    ],
  ])(
    "reports the comparison of ANY as it rebuilds the step %s, as TLC's Tool#getState lets the EvalException of AnySet#compareTo through",
    async (next, trace) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nInit == x = <<0, 0>>\nNext == ${next}\n====`,
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      });
      expect([
        result.failure?.trace.map((step) => formatValue(step.state.x)),
        result.failure?.traceFailure?.message,
        result.failure?.fingerprint?.reason,
        result.failure?.exitCode,
      ]).toEqual([
        trace,
        `${UNEXPECTED_EVAL_EXCEPTION}Attempted to compare ANY with the value\nANY`,
        "TLC has found a state in which the value of a variable contains ANY",
        75,
      ]);
    },
  );

  it.each([
    ["(x[1] = 0 /\\ x' = <<1, 0>>) \\/ (x[1] = 1 /\\ x' = <<2, 0>>)", ["<<0, 0>>", "<<1, 0>>"]],
    ["(x[1] = 0 /\\ x' = <<1, 0>>) \\/ (x[1] = 1 /\\ x' = <<2, \"s\">>)", ["<<0, 0>>", "<<1, 0>>"]],
    ["x[1] = 0 /\\ x' = <<2, 0>>", ["<<0, 0>>"]],
  ])(
    "skips the successor of %s whose comparison with <<2, {Nat}>> throws as it rebuilds the step, as TLC's Tool#getState does",
    async (next, trace) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nInit == x = <<0, 0>>\nNext == (${next}) \\/ (x[1] = ${trace.length - 1} /\\ x' = <<2, {Nat}>>)\n====`,
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      });
      expect([
        result.failure?.trace.map((step) => formatValue(step.state.x)),
        result.failure?.traceFailure?.message,
        result.failure?.exitCode,
      ]).toEqual([
        trace,
        `${UNEXPECTED_EXCEPTION}TLC has found a state in which the value of a variable contains Nat`,
        75,
      ]);
    },
  );

  it.each([
    [
      "x' = {r \\in SUBSET (1 .. 4) : PrintT(r)}",
      [
        "{}",
        "{1}",
        "{2}",
        "{3}",
        "{4}",
        "{1, 2}",
        "{1, 3}",
        "{1, 4}",
        "{2, 3}",
        "{2, 4}",
        "{3, 4}",
      ],
    ],
    [
      "x' = {r \\in SUBSET (1 .. 4) : PrintT(r)} \\cup {{9}}",
      ["{}", "{1}", "{2}", "{3}", "{4}", "{1, 2}", "{1, 3}", "{1, 4}", "{2, 3}", "{2, 4}"],
    ],
  ])(
    "prints a filter's output once as the trace looks for the step to a state past -maxSetSize, as TLC does: %s",
    async (next, printed) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nInit == x = {}\nNext == ${next}\n====`,
        config: "INIT Init\nNEXT Next",
        maxSetSize: 10,
        onPrint: () => undefined,
      });
      expect(result.failure?.traceFailure?.output).toEqual(printed);
    },
  );

  it.each([
    [
      "x' = {r \\in SUBSET {1, 2} : PrintT(r) /\\ (r # {2} \\/ 1 \\div 0 = 1)} \\X {7}",
      ["{}", "{}", "{}", "{1}", "{2}"],
    ],
    [
      "x' = {7} \\X {r \\in SUBSET {1, 2} : PrintT(r) /\\ (r # {2} \\/ 1 \\div 0 = 1)}",
      ["{}", "{}", "{}", "{1}", "{2}"],
    ],
    [
      "x' = [a : {r \\in SUBSET {1, 2} : PrintT(r) /\\ (r # {2} \\/ 1 \\div 0 = 1)}]",
      ["{}", "{}", "{}", "{1}", "{2}"],
    ],
    [
      "x' = [a : {7}, b : {r \\in SUBSET {1, 2} : PrintT(r) /\\ (r # {2} \\/ 1 \\div 0 = 1)}]",
      ["{}", "{}", "{}", "{1}", "{2}"],
    ],
  ])(
    "compares a product part by part as the trace looks for the step to a state it can't fingerprint, as TLC does: %s",
    async (next, printed) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nInit == x = 0\nNext == ${next}\n====`,
        config: "INIT Init\nNEXT Next",
        onPrint: () => undefined,
      });
      expect(result.failure?.traceFailure?.output).toEqual(printed);
    },
  );

  it("stops rebuilding the step at the first successor whose comparison passes -maxSetSize, as TLC's Tool#getState lets the WrongInvocationException through", async () => {
    const prints: string[] = [];
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = {}\nNext == \\E n \\in 1..3 : PrintT(n) /\\ x' = {[1..3 -> 0..3] \\cup {1}}\n====",
      config: "INIT Init\nNEXT Next",
      maxSetSize: 20,
      onPrint: (text) => prints.push(text),
    });
    expect([
      prints,
      result.failure?.traceFailure?.output,
      result.failure?.trailingOutput,
      result.failure?.traceFailure?.message,
    ]).toEqual([
      ["1"],
      ["1"],
      ["1"],
      "TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a util.WrongInvocationException\n: Attempted to construct a set with too many elements (>20).",
    ]);
  });

  it.each([
    "<<1, 1>> = [p \\in (0..4) \\X (0..4) |-> 0]",
    "<<1>> = [p \\in [a : 1..25] |-> 0]",
    "x[[p \\in (0..4) \\X (0..4) |-> 0]] = 0",
  ])(
    "fails at -maxSetSize in %s as TLC's TupleValue converts the function with toTuple, which collects a domain other than an interval",
    async (expression) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = [q \\in {<<1, 1>>, <<1, 2>>} |-> 0]\nNext == x' = x /\\ PrintT(${expression})\n====`,
        config: "INIT Init\nNEXT Next",
        maxSetSize: 10,
      });
      expect([result.failure?.message, getFailureSummary(result)]).toEqual([
        "TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a util.WrongInvocationException\n: Attempted to construct a set with too many elements (>10).",
        ["error", ["(<<1, 1>> :> 0 @@ <<1, 2>> :> 0)"], [1, 1, 0, 1], 75],
      ]);
    },
  );

  it.each([
    [
      "(x[1] = 1 /\\ x' = <<2, {Nat}, 1>>)",
      ["<<0, 0, 0>>", "<<1, 0, 0>>", "<<2, {Nat}, 1>>"],
      undefined,
    ],
    [
      "(x[1] = 1 /\\ x' = <<2, 0, 0>>) \\/ (x[1] = 1 /\\ x' = <<2, SUBSET {Any}, 1>>)",
      ["<<0, 0, 0>>", "<<1, 0, 0>>"],
      `${UNEXPECTED_EVAL_EXCEPTION}Attempted to compare ANY with the value\nANY`,
    ],
  ])(
    "rebuilds the violating step %s under a VIEW by comparing the state it can't fingerprint, as TLC's Tool#getState does",
    async (next, trace, traceFailure) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nV == <<x[1], x[3]>>\nInv == x[3] = 0\nInit == x = <<0, 0, 0>>\nNext == (x[1] = 0 /\\ x' = <<1, 0, 0>>) \\/ ${next}\n====`,
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE\nVIEW V\nINVARIANT Inv",
      });
      expect([
        result.status,
        result.violation?.trace.map((step) => formatValue(step.state.x)),
        result.violation?.traceFailure?.message,
      ]).toEqual(["invariant-violation", trace, traceFailure]);
    },
  );

  it("rebuilds the violating step to a successor it can't compare under a VIEW, where TLC's Tool#getState skips it and reports a TLC bug(5)", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nV == <<x[1], x[3]>>\nInv == x[3] = 0\nInit == x = <<0, 0, 0>>\nNext == (x[1] = 0 /\\ x' = <<1, 0, 0>>) \\/ (x[1] = 1 /\\ x' = <<2, {k \\in Nat : k > 2}, 1>>)\n====",
      config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE\nVIEW V\nINVARIANT Inv",
    });
    expect([result.status, result.violation?.trace.length, result.violation?.traceFailure]).toEqual(
      ["invariant-violation", 3, undefined],
    );
  });

  it("reports the failure of the VIEW as the second error when it can't compare the successor that holds [k \\in Nat |-> k], where TLC's Tool#getState skips it and TLC reports a NullPointerException", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nV == IF x[1] = 1 THEN 1 \\div 0 ELSE 0\nInit == x = <<0, 0>>\nNext == x' = <<1, [k \\in Nat |-> k]>>\n====",
      config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE\nVIEW V",
    });
    expect([
      result.failure?.trace.map((step) => formatValue(step.state.x)),
      result.failure?.traceFailure?.message,
    ]).toEqual([["<<0, 0>>"], `${UNEXPECTED_EVAL_EXCEPTION}The second argument of \\div is 0.`]);
  });

  it.each([
    ["INVARIANT Check", "Check == 1 \\div y.a > 0", "Evaluating invariant Check failed.\n"],
    ["CONSTRAINT Check", "Check == 1 \\div y.a > 0", ""],
    [
      "PROPERTY Check",
      "Check == [][1 \\div y'.a > 0]_y",
      "Evaluating action property Check failed.\n",
    ],
  ])(
    "reports the failure of %s and then the failure to rebuild its step, as TLC's ModelChecker#printTraceAndStop does",
    async (section, definition, headline) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE y\nInit == y = [a |-> 1]\nNext == y' \\in {r \\in [a : 0..2] : 10 \\div (r.a - 2) # 99}\n${definition}\n====`,
        config: `INIT Init\nNEXT Next\n${section}`,
      });
      expect([
        result.failure?.message,
        result.failure?.trace.map((step) => formatValue(step.state.y)),
        result.failure?.traceFailure?.message,
        result.failure?.exitCode,
      ]).toEqual([
        `${headline}The second argument of \\div is 0.`,
        ["[a |-> 1]"],
        `${UNEXPECTED_EVAL_EXCEPTION}The second argument of \\div is 0.`,
        255,
      ]);
    },
  );

  // Deviation from TLC: TLC prints "Too many possible next states for the last state in the trace." after x = 1.
  it("rebuilds a step from a state with more successors than -maxSetSize, where TLC's Tool#getState fails", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers\nVARIABLES x, y\nInit == x = 0 /\\ y = 0\nNext == x < 3 /\\ x' = x + 1 /\\ y' \\in [{1, 2} -> SUBSET (1..(x + 1))]\nInv == x < 3\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv\nCHECK_DEADLOCK FALSE",
      maxSetSize: 10,
    });
    expect([
      result.status,
      result.violation?.trace.map(
        (step) => `${formatValue(step.state.x)} ${formatValue(step.state.y)}`,
      ),
      result.violation?.traceFailure,
      [result.generatedStates, result.distinctStates, result.queuedStates],
    ]).toEqual([
      "invariant-violation",
      ["0 0", "1 <<{}, {}>>", "2 <<{}, {}>>", "3 <<{}, {}>>"],
      undefined,
      [70, 22, 15],
    ]);
  });

  // Deviation from TLC: TLC prints "Too many possible next states for the last state in the trace." after x = 0, and the frames of Next where Inv fails to evaluate.
  it.each([
    ["0..2000000000", "x = 0", "invariant-violation", ["0", "1"], undefined],
    ["[1..40 -> {0, 1}]", "x = 0", "error", ["0", "0"], ["7:8-12"]],
    ["SUBSET (1..60)", "x = 0", "error", ["0", "{}"], ["7:8-12"]],
  ])(
    "rebuilds the step to a successor in %s that fails %s without listing the whole set",
    async (set, invariant, status, values, frames) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == x = 0 /\\ x' \\in ${set}\n\nInv == ${invariant}\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      });
      const trace = result.violation?.trace ?? result.failure?.trace;
      expect([
        result.status,
        trace?.map((step) => formatValue(step.state.x).replaceAll(/<<|, .*/g, "")),
        result.failure?.callStack?.map((expression) => {
          const range = expression.location.range;
          return range && `${range.start.line}:${range.start.column}-${range.end.column}`;
        }),
      ]).toEqual([status, values, frames]);
    },
  );

  // Deviation from TLC: TLC prints the frames 5:10-43 and 5:38-43 of the action whose successors pass -maxSetSize in its replay.
  it("prints the frames of the error it replays, where TLC's replay overflows an earlier action's successors past -maxSetSize", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == (\\E e \\in (x + 1)..(x + 3) : x' = e) \\/ (x' = CHOOSE e \\in {x} : e > 5)\n====",
      config: "INIT Init\nNEXT Next",
      maxSetSize: 2,
    });
    const ranges = result.failure?.callStack?.map((expression) => {
      const range = expression.location.range;
      return range && `${range.start.line}:${range.start.column}-${range.end.column}`;
    });
    expect([
      [...new Set(ranges)],
      [result.generatedStates, result.distinctStates, result.queuedStates],
      result.failure?.exitCode,
    ]).toEqual([["5:50-78", "5:55-78"], [4, 4, 3], 75]);
  });

  it("records where the liveness check of a state fails after a successor of it is left incomplete, like TLC", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nVARIABLES x, z\nInit == x = 0 /\\ z = FALSE\nA0 == x' = 0\nA1 == x' = 0\nNext == A0 \\/ A1\nSpec == Init /\\ [][Next]_<<x, z>> /\\ WF_<<x, z>>(A1)\nProp == []<>z\n====",
      config: "SPECIFICATION Spec\nPROPERTY Prop",
    });
    const ranges = result.failure?.callStack?.map((expression) => {
      const range = expression.location.range;
      return range && `${range.start.line}:${range.start.column}-${range.end.column}`;
    });
    expect(result.failure?.code).toBe(2109);
    expect([...new Set(ranges)]).toEqual(["7:50-51", "5:7-12", "7:41-48", "7:46-46"]);
  });

  it("records where the liveness check fails as it generates again the successors of a state left incomplete, like TLC", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Sequences\nVARIABLES x, z\nInit == x = <<0>> /\\ z = 0\nA0 == x' = x\nA1 == x' = x /\\ (Tail(x) /\\ TRUE) /\\ z' = z\nNext == A0 \\/ A1\nSpec == Init /\\ [][Next]_<<x, z>>\nProp == [](z = 0 => (z = 0 ~> x = <<>>))\nConstraint == x' /= x\n====",
      config: "SPECIFICATION Spec\nPROPERTY Prop\nACTION_CONSTRAINT Constraint",
    });
    const ranges = result.failure?.callStack?.map((expression) => {
      const range = expression.location.range;
      return range && `${range.start.line}:${range.start.column}-${range.end.column}`;
    });
    expect(result.failure?.code).toBe(2109);
    expect([...new Set(ranges)]).toEqual(["6:7-43", "6:7-33", "6:7-12", "6:18-32", "6:18-24"]);
  });

  it("evaluates the temporal properties again as TLC reruns the liveness check of a state whose successors fail", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals, Sequences, TLC\nVARIABLES x, y\nInit == x = 1 /\\ y = 1\nNext == Head(<<>>) = 1 /\\ x' = x /\\ y' = y\nSpec == Init /\\ [][Next]_<<x, y>>\nFirst == [](x + y < 4 \\/ [](PrintT(<<\"first\", x>>)))\nSecond == [](y = 2) \\/ [](y <= 1)\n====",
      config: "SPECIFICATION Spec\nPROPERTY First\nPROPERTY Second",
    });
    expect([result.failure?.exitCode, result.failure?.trailingOutput]).toEqual([
      255,
      ['<<"first", 1>>', '<<"first", 1>>'],
    ]);
  });

  it("checks a violating state's liveness once when a successor TLC generates again is incomplete", async () => {
    const result = await check({
      source:
        '---- MODULE M ----\nEXTENDS Naturals, Sequences, TLC\nVARIABLES x, y\nInit == x = 0 /\\ y = 0\nMove == PrintT("move") /\\ x\' = 2 /\\ y\' = y\nLose == PrintT("lose") /\\ y\' = y\nNext == Move \\/ Lose\nSpec == Init /\\ [][Next]_<<x, y>> /\\ WF_<<x, y>>(Next)\nProp == [](x < 1 => [](y <= 1))\nInv == x = y\n====',
      config: "SPECIFICATION Spec\nPROPERTY Prop\nINVARIANT Inv",
    });
    const violation = result.violation;
    expect(result.status).toBe("invariant-violation");
    expect([...(violation?.traceOutput ?? []), ...(violation?.trailingOutput ?? [])]).toEqual([
      '"move"',
      '"move"',
      '"move"',
      '"move"',
      '"move"',
      '"move"',
      '"move"',
      '"move"',
      '"lose"',
    ]);
  });

  it("records AssertError's message after the expression it catches the failure of, as TLC evaluates it then", async () => {
    const result = await check({
      source:
        '---- MODULE M ----\nEXTENDS Naturals, TLCExt\nVARIABLE x\nInit == x = 0\nNext == x\' = x /\\ AssertError("m", 1 \\div 0) = 0\n====',
      config: "INIT Init\nNEXT Next",
    });
    const ranges = result.failure?.callStack?.flatMap((expression) => {
      const range = expression.location.range;
      return range
        ? [`${range.start.line}:${range.start.column}-${range.end.line}:${range.end.column}`]
        : [];
    });
    expect(ranges?.filter((range, index) => range !== ranges[index - 1])).toEqual([
      "5:9-5:48",
      "5:9-5:14",
      "5:19-5:48",
      "5:19-5:44",
      "5:36-5:43",
      "5:31-5:33",
      "5:48-5:48",
    ]);
  });

  it("ends the call stack at an AssertError that caught a value's failure, as TLC's rerun fails there", async () => {
    const result = await check({
      source:
        '---- MODULE M ----\nEXTENDS Integers, TLC, TLCExt\nVARIABLE v\nInit == v = 0\nNext == /\\ AssertError("Attempted to compare string \\"a\\" with non-string:\\n1", {1, "a"} = {2, "b"})\n        /\\ v\' = 1 \\div 0\n====',
      config: "INIT Init\nNEXT Next",
    });
    const ranges = result.failure?.callStack?.flatMap((expression) => {
      const range = expression.location.range;
      return range
        ? [`${range.start.line}:${range.start.column}-${range.end.line}:${range.end.column}`]
        : [];
    });
    expect([
      result.failure?.message,
      result.failure?.fingerprint,
      ranges?.filter((range, index) => range !== ranges[index - 1]),
    ]).toEqual([
      "The second argument of \\div is 0.",
      undefined,
      ["5:9-6:24", "5:12-5:100", "5:81-5:99", "5:81-5:88"],
    ]);
  });

  it("records a value that fails to fingerprint inside a Java method as a nested expression, as TLC's MethodValue rethrows it", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers, Sequences\nVARIABLE x\nInit == x = 0\nNext == SelectSeq(<<1>>, LAMBDA k : {x} = <<x>>) = <<>> /\\ x' = x\n====",
      config: "INIT Init\nNEXT Next",
    });
    const ranges = result.failure?.callStack?.flatMap((expression) => {
      const range = expression.location.range;
      return range ? [`${range.start.line}:${range.start.column}-${range.end.column}`] : [];
    });
    expect([
      result.failure?.fingerprint,
      ranges?.filter((range, index) => range !== ranges[index - 1]),
    ]).toEqual([undefined, ["5:9-65", "5:9-55", "5:9-48", "5:37-47", "5:37-39"]]);
  });

  it("records the frames in Randomization of an error in TestRandomSetOfSubsets, which TLC evaluates from its definition", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers, Randomization\nVARIABLE x\nInit == x = 0\nNext == x' = x\nInv == <<TestRandomSetOfSubsets(x - 1, 2, {1})>> /= <<>>\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
    });
    const ranges = result.failure?.callStack?.flatMap((expression) => {
      const range = expression.location.range;
      return range
        ? [
            `${range.module} ${range.start.line}:${range.start.column}-${range.end.line}:${range.end.column}`,
          ]
        : [];
    });
    expect([
      result.failure?.fingerprint?.reason,
      ranges?.filter((range, index) => range !== ranges[index - 1]),
    ]).toEqual([
      "The first argument of RandomSetOfSubsets should be a nonnegative integer, but instead it is:\n-1",
      [
        "M 4:9-4:13",
        "M 6:8-6:56",
        "M 6:8-6:48",
        "M 6:10-6:46",
        "Randomization 62:15-62:71",
        "Randomization 62:31-62:70",
        "Randomization 62:43-62:69",
      ],
    ]);
  });

  it("records the frames in Bags of an error in SubBag, which TLC evaluates from its definition", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals, Bags\nVARIABLE x\nInit == x = 0\nNext == x' = x /\\ SubBag(x) = {}\n====",
      config: "INIT Init\nNEXT Next",
    });
    const ranges = result.failure?.callStack?.flatMap((expression) => {
      const range = expression.location.range;
      return range
        ? [
            `${range.module} ${range.start.line}:${range.start.column}-${range.end.line}:${range.end.column}`,
          ]
        : [];
    });
    expect([
      result.failure?.message,
      ranges?.filter((range, index) => range !== ranges[index - 1]),
    ]).toEqual([
      "TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: Attempted to apply the operator DOMAIN to a non-function\n(an integer)\nline 106, col 58 to line 106, col 65 of module Bags",
      [
        "M 5:9-5:32",
        "M 5:9-5:14",
        "M 5:19-5:32",
        "M 5:19-5:27",
        "Bags 97:3-110:11",
        "Bags 110:6-110:11",
        "Bags 110:6-110:8",
        "Bags 106:7-109:68",
        "Bags 106:18-106:66",
        "Bags 106:24-106:66",
        "Bags 106:51-106:65",
        "Bags 106:58-106:65",
      ],
    ]);
  });

  it.each([
    [
      "L == INSTANCE Inner WITH c <- TRUE",
      "L!G(1)",
      [
        "M 6:9-6:19",
        "M 6:14-6:19",
        "M 4:1-4:34",
        "Inner 5:9-5:16",
        "Inner 5:9-5:12",
        "Inner 4:9-4:13",
      ],
    ],
    [
      "L(p) == INSTANCE Inner WITH c <- p",
      "L(TRUE)!h[2]",
      ["M 6:9-6:25", "M 6:14-6:25", "Inner 6:20-6:24"],
    ],
    [
      "L == INSTANCE Inner WITH c <- TRUE",
      "L!H",
      [
        "M 6:9-6:16",
        "M 6:14-6:16",
        "M 4:1-4:34",
        "Inner 7:6-7:13",
        "Inner 7:6-7:9",
        "Inner 6:20-6:24",
      ],
    ],
    [
      "L == INSTANCE Inner WITH c <- TRUE",
      "L!K!1",
      ["M 6:9-6:18", "M 6:14-6:18", "M 4:1-4:34", "Inner 8:7-8:11"],
    ],
    [
      "L == INSTANCE Inner WITH c <- TRUE",
      "L!G(1)!1",
      ["M 6:9-6:21", "M 6:14-6:21", "M 4:1-4:34", "Inner 5:9-5:12", "Inner 4:9-4:13"],
    ],
    [
      "L == INSTANCE Inner WITH c <- TRUE",
      "L!k[1]",
      [
        "M 6:9-6:19",
        "M 6:14-6:19",
        "M 6:14-6:16",
        "M 4:1-4:34",
        "Inner 9:1-9:24",
        "Inner 9:9-9:18",
        "Inner 9:13-9:17",
      ],
    ],
  ])(
    "records the substitutions of %s where its name reaches %s, not in the calls and functions it reaches, like TLC",
    async (instance, reference, expected) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\n${instance}\nInit == x = 0\nNext == x' = ${reference}\n====`,
        config: "INIT Init\nNEXT Next",
        loadModule: (name) =>
          name === "Inner"
            ? "---- MODULE Inner ----\nEXTENDS Naturals\nCONSTANT c\nF(a) == a + c\nG(a) == F(a) + 1\nh[z \\in {1, 2}] == z + c\nH == h[1] + 1\nK == {c + 1, 2}\nk[z \\in {1, c + 1}] == z\n===="
            : undefined,
      });
      const ranges = result.failure?.callStack?.flatMap((expression) => {
        const range = expression.location.range;
        return range
          ? [
              `${range.module} ${range.start.line}:${range.start.column}-${range.end.line}:${range.end.column}`,
            ]
          : [];
      });
      expect(ranges?.filter((range, index) => range !== ranges[index - 1])).toEqual(expected);
    },
  );

  it.each([
    [
      "LET L == INSTANCE Pure WITH c <- 1 \\div 0, Op <- F IN x' = L!E3",
      [
        "Line 10, column 63 to line 10, column 71 in M",
        "Line 10, column 68 to line 10, column 71 in M",
        "Line 10, column 13 to line 10, column 58 in M",
        "Line 6, column 7 to line 6, column 11 in Pure",
        "Line 6, column 7 to line 6, column 7 in Pure",
        "Line 10, column 42 to line 10, column 49 in M",
      ],
    ],
    [
      "LET L(w) == INSTANCE Pure WITH c <- w \\div 0, Op <- F IN x' = L(1)!E3",
      [
        "Line 10, column 66 to line 10, column 77 in M",
        "Line 10, column 71 to line 10, column 77 in M",
        "Line 10, column 13 to line 10, column 61 in M",
        "Line 6, column 7 to line 6, column 11 in Pure",
        "Line 6, column 7 to line 6, column 7 in Pure",
        "Line 10, column 45 to line 10, column 52 in M",
      ],
    ],
    [
      "LET L(w) == INSTANCE Pure WITH c <- w, Op <- F IN x' = L(Bad(1))!E3",
      [
        "Line 10, column 59 to line 10, column 75 in M",
        "Line 10, column 64 to line 10, column 75 in M",
        "Line 10, column 13 to line 10, column 54 in M",
        "Line 6, column 7 to line 6, column 11 in Pure",
        "Line 6, column 7 to line 6, column 7 in Pure",
        "Line 10, column 45 to line 10, column 45 in M",
        "Line 10, column 66 to line 10, column 71 in M",
        "Line 5, column 11 to line 5, column 18 in M",
      ],
    ],
    [
      "LET L == INSTANCE Pure WITH c <- 1, Op <- Bad IN x' = L!E",
      [
        "Line 10, column 58 to line 10, column 65 in M",
        "Line 10, column 63 to line 10, column 65 in M",
        "Line 10, column 13 to line 10, column 53 in M",
        "Line 5, column 6 to line 5, column 10 in Pure",
        "Line 5, column 11 to line 5, column 18 in M",
      ],
    ],
    [
      "LET L(w) == INSTANCE Pure WITH c <- w, Op <- Bad IN x' = L(1)!E",
      [
        "Line 10, column 61 to line 10, column 71 in M",
        "Line 10, column 66 to line 10, column 71 in M",
        "Line 10, column 13 to line 10, column 56 in M",
        "Line 5, column 6 to line 5, column 10 in Pure",
        "Line 5, column 11 to line 5, column 18 in M",
      ],
    ],
    [
      "x' = Ap(EB!1)",
      [
        "Line 10, column 9 to line 10, column 21 in M",
        "Line 10, column 14 to line 10, column 21 in M",
        "Line 6, column 13 to line 6, column 16 in M",
        "Line 5, column 11 to line 5, column 18 in M",
      ],
    ],
    [
      "x' = LET EL == HB(Bad) IN Ap(EL!1)",
      [
        "Line 10, column 9 to line 10, column 42 in M",
        "Line 10, column 14 to line 10, column 42 in M",
        "Line 10, column 35 to line 10, column 42 in M",
        "Line 6, column 13 to line 6, column 16 in M",
        "Line 5, column 11 to line 5, column 18 in M",
      ],
    ],
    [
      "LET L(w) == INSTANCE Pure WITH c <- 1, Op <- LAMBDA a : a \\div w IN x' = L(0)!E4",
      [
        "Line 10, column 77 to line 10, column 88 in M",
        "Line 10, column 82 to line 10, column 88 in M",
        "Line 10, column 13 to line 10, column 72 in M",
        "Line 7, column 7 to line 7, column 11 in Pure",
        "Line 4, column 12 to line 4, column 15 in Pure",
        "Line 10, column 65 to line 10, column 72 in M",
      ],
    ],
  ])(
    "records no frame for the reference to a LET instance's substitute or a selected operator argument in %s, as TLC has none",
    async (next, expected) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nF(a) == a + 1\nBad(a) == a \\div 0\nAp(K(_)) == K(5)\nHB(K(_)) == K(7)\nEB == HB(Bad)\nInit == x = 0\nNext == ${next}\n====`,
        config: "INIT Init\nNEXT Next",
        loadModule: (name) =>
          name === "Pure"
            ? "---- MODULE Pure ----\nEXTENDS Naturals\nCONSTANT c, Op(_)\nH(K(_)) == K(c)\nE == Op(c)\nE3 == c + 1\nE4 == H(Op)\n===="
            : undefined,
      });
      expect(formatCallStackLines(result)?.filter((line) => line !== "")).toEqual(expected);
    },
  );

  it.each([
    [
      "x' = P(0)!E",
      [
        "Line 6, column 9 to line 6, column 19 in M",
        "Line 6, column 14 to line 6, column 19 in M",
        "Line 4, column 1 to line 4, column 30 in M",
        "Line 6, column 6 to line 6, column 9 in Q",
        "Line 5, column 12 to line 5, column 15 in Q",
        "Line 4, column 9 to line 4, column 16 in Q",
      ],
    ],
    [
      "LET L(w) == INSTANCE Q WITH c <- w IN x' = L(0)!E",
      [
        "Line 6, column 47 to line 6, column 57 in M",
        "Line 6, column 52 to line 6, column 57 in M",
        "Line 6, column 13 to line 6, column 42 in M",
        "Line 6, column 6 to line 6, column 9 in Q",
        "Line 5, column 12 to line 5, column 15 in Q",
        "Line 4, column 9 to line 4, column 16 in Q",
      ],
    ],
  ])(
    "records no frame for an operator argument of a parameterized instance in %s, as TLC has none",
    async (next, expected) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nP(w) == INSTANCE Q WITH c <- w\nInit == x = 0\nNext == ${next}\n====`,
        config: "INIT Init\nNEXT Next",
        loadModule: (name) =>
          name === "Q"
            ? "---- MODULE Q ----\nEXTENDS Naturals\nCONSTANT c\nD(a) == a \\div c\nH(K(_)) == K(5)\nE == H(D)\n===="
            : undefined,
      });
      expect(formatCallStackLines(result)?.filter((line) => line !== "")).toEqual(expected);
    },
  );

  it.each([
    [
      "LET L == INSTANCE Q WITH c <- 1 IN x' = L!Len(1 \\div 0)",
      [
        "Line 5, column 44 to line 5, column 63 in M",
        "Line 5, column 49 to line 5, column 63 in M",
        "Line 5, column 55 to line 5, column 62 in M",
      ],
    ],
    [
      "LET L(w) == INSTANCE Q WITH c <- w IN x' = L(1)!Len(1 \\div 0)",
      [
        "Line 5, column 47 to line 5, column 69 in M",
        "Line 5, column 52 to line 5, column 69 in M",
        "Line 5, column 61 to line 5, column 68 in M",
      ],
    ],
  ])(
    "records no frame for the alias of a standard operator in %s, as TLC has none",
    async (next, expected) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nNext == ${next}\n====`,
        config: "INIT Init\nNEXT Next",
        loadModule: (name) =>
          name === "Q"
            ? "---- MODULE Q ----\nEXTENDS Sequences\nCONSTANT c\nE == c\n===="
            : undefined,
      });
      expect(formatCallStackLines(result)?.filter((line) => line !== "")).toEqual(expected);
    },
  );

  it("starts the trace of an action through a LET instance with parameters at the instance, as TLC's action is its SubstInNode", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == LET L(w) == INSTANCE C WITH k <- 1 \\div w, v <- x IN L(0)!Inc\n====",
      config: "INIT Init\nNEXT Next",
      loadModule: (name) =>
        name === "C"
          ? "---- MODULE C ----\nEXTENDS Naturals\nCONSTANT k\nVARIABLE v\nInc == v' = v + k\n===="
          : undefined,
    });
    expect(formatCallStackLines(result)?.filter((line) => line !== "")).toEqual([
      "Line 5, column 13 to line 5, column 57 in M",
      "Line 5, column 8 to line 5, column 17 in C",
      "Line 5, column 13 to line 5, column 17 in C",
      "Line 5, column 17 to line 5, column 17 in C",
      "Line 5, column 42 to line 5, column 49 in M",
    ]);
  });

  const SCOPED_MODULES = new Map([
    [
      "Q",
      "---- MODULE Q ----\nEXTENDS Naturals\nCONSTANT c\nD(a) == a + c\nG(a) == D(a)\nLim == 1\nUse == 10 \\div Lim\n====",
    ],
    [
      "R",
      "---- MODULE R ----\nEXTENDS Naturals\nVARIABLE v\nNG == LET L == INSTANCE Q WITH c <- 1 IN v' = L!G(1)\nNU == LET L == INSTANCE Q WITH c <- 1 IN v' = L!Use\n====",
    ],
    [
      "Q2",
      "---- MODULE Q2 ----\nEXTENDS Naturals\nCONSTANT e\nK == INSTANCE Q WITH c <- e\nH(a) == K!G(a)\n====",
    ],
  ]);

  const checkScopedOverride = (definition: string, next: string, override: string) =>
    check({
      source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nDiv(a) == a \\div 0\n${definition}\nInit == x = 0\nNext == ${next}\n====`,
      config: `INIT Init\nNEXT Next\nCONSTANT ${override}`,
      loadModule: (name) => SCOPED_MODULES.get(name),
    });

  it.each([
    [
      "Pad == 0",
      "LET L == INSTANCE Q WITH c <- 1 IN x' = L!G(1)",
      "D <- [Q] Div",
      [
        "Line 7, column 44 to line 7, column 54 in M",
        "Line 7, column 49 to line 7, column 54 in M",
        "Line 7, column 13 to line 7, column 39 in M",
        "Line 5, column 9 to line 5, column 12 in Q",
        "Line 4, column 11 to line 4, column 18 in M",
      ],
    ],
    [
      "Pad == 0",
      "LET L == INSTANCE Q WITH c <- 1 IN x' = L!D(1)",
      "D <- [Q] Div",
      [
        "Line 7, column 44 to line 7, column 54 in M",
        "Line 7, column 49 to line 7, column 54 in M",
        "Line 4, column 11 to line 4, column 18 in M",
      ],
    ],
    [
      "Pad == 0",
      "LET L(w) == INSTANCE Q WITH c <- w IN x' = L(1)!G(1)",
      "D <- [Q] Div",
      [
        "Line 7, column 47 to line 7, column 60 in M",
        "Line 7, column 52 to line 7, column 60 in M",
        "Line 7, column 13 to line 7, column 42 in M",
        "Line 5, column 9 to line 5, column 12 in Q",
        "Line 4, column 11 to line 4, column 18 in M",
      ],
    ],
    [
      "I == INSTANCE R WITH v <- x",
      "I!NG",
      "D <- [Q] Div",
      [
        "Line 5, column 1 to line 5, column 27 in M",
        "Line 4, column 7 to line 4, column 52 in R",
        "Line 4, column 42 to line 4, column 52 in R",
        "Line 4, column 47 to line 4, column 52 in R",
        "Line 4, column 11 to line 4, column 37 in R",
        "Line 5, column 9 to line 5, column 12 in Q",
        "Line 4, column 11 to line 4, column 18 in M",
      ],
    ],
    [
      "Pad == 0",
      "LET L == INSTANCE Q2 WITH e <- 1 IN x' = L!H(1)",
      "D <- [Q] Div",
      [
        "Line 7, column 45 to line 7, column 55 in M",
        "Line 7, column 50 to line 7, column 55 in M",
        "Line 7, column 13 to line 7, column 40 in M",
        "Line 5, column 9 to line 5, column 14 in Q2",
        "Line 4, column 1 to line 4, column 27 in Q2",
        "Line 5, column 9 to line 5, column 12 in Q",
        "Line 4, column 11 to line 4, column 18 in M",
      ],
    ],
    [
      "Pad == 0",
      "LET L == INSTANCE Q WITH c <- 1 IN x' = L!Use",
      "Lim = [Q] 0",
      [
        "Line 7, column 44 to line 7, column 53 in M",
        "Line 7, column 49 to line 7, column 53 in M",
        "Line 7, column 13 to line 7, column 39 in M",
        "Line 7, column 8 to line 7, column 18 in Q",
      ],
    ],
    [
      "Pad == 0",
      "LET L(w) == INSTANCE Q WITH c <- w IN x' = L(1)!Use",
      "Lim = [Q] 0",
      [
        "Line 7, column 47 to line 7, column 59 in M",
        "Line 7, column 52 to line 7, column 59 in M",
        "Line 7, column 13 to line 7, column 42 in M",
        "Line 7, column 8 to line 7, column 18 in Q",
      ],
    ],
    [
      "I == INSTANCE R WITH v <- x",
      "I!NU",
      "Lim = [Q] 0",
      [
        "Line 5, column 1 to line 5, column 27 in M",
        "Line 5, column 7 to line 5, column 51 in R",
        "Line 5, column 42 to line 5, column 51 in R",
        "Line 5, column 47 to line 5, column 51 in R",
        "Line 5, column 11 to line 5, column 37 in R",
        "Line 7, column 8 to line 7, column 18 in Q",
      ],
    ],
  ])(
    "applies a scoped override to the copy a LET instance makes, through %s and %s, as TLC's lookup finds it under the SubstInNode",
    async (definition, next, override, expected) => {
      const result = await checkScopedOverride(definition, next, override);
      expect([
        result.failure?.message,
        formatCallStackLines(result)?.filter((line) => line !== ""),
      ]).toEqual(["The second argument of \\div is 0.", expected]);
    },
  );

  it("keeps a PROPERTY's call to a scoped override through an instance in the stack, as TLC's processConfigProps doesn't expand it", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nCap(a) == a <= 3\nI == INSTANCE Sub WITH v <- x\nInit == x = 0\nNext == x' = x\nInv == I!Ok(x)\n====",
      config: "INIT Init\nNEXT Next\nCONSTANT Cap(1) = TRUE\nOk <- [Sub] Cap\nPROPERTY Inv",
      loadModule: (name) =>
        name === "Sub"
          ? "---- MODULE Sub ----\nEXTENDS Naturals\nVARIABLE v\nOk(a) == a <= 3\n===="
          : undefined,
    });
    expect(formatCallStackLines(result)?.filter((line) => line !== "")).toEqual([
      "Line 6, column 9 to line 6, column 13 in M",
      "Line 8, column 8 to line 8, column 14 in M",
    ]);
  });

  it("passes a scoped override only the arguments of its own definition through an instance with parameters, where TLC crashes", async () => {
    const moduleResult = await checkScopedOverride(
      "L(w) == INSTANCE Q WITH c <- w",
      "x' = L(1)!D(1)",
      "D <- [Q] Div",
    );
    const letResult = await checkScopedOverride(
      "Pad == 0",
      "LET L(w) == INSTANCE Q WITH c <- w IN x' = L(1)!D(1)",
      "D <- [Q] Div",
    );
    expect(
      [moduleResult, letResult].map((result) => [
        result.failure?.message,
        formatCallStackLines(result)?.filter((line) => line !== ""),
      ]),
    ).toEqual([
      [
        "The second argument of \\div is 0.",
        [
          "Line 7, column 9 to line 7, column 22 in M",
          "Line 7, column 14 to line 7, column 22 in M",
          "Line 4, column 11 to line 4, column 18 in M",
        ],
      ],
      [
        "The second argument of \\div is 0.",
        [
          "Line 7, column 47 to line 7, column 60 in M",
          "Line 7, column 52 to line 7, column 60 in M",
          "Line 4, column 11 to line 4, column 18 in M",
        ],
      ],
    ]);
  });

  it.each([
    [
      "L == INSTANCE Q WITH c <- 1",
      "x' = L!G(1)",
      [
        "Line 7, column 9 to line 7, column 19 in M",
        "Line 7, column 14 to line 7, column 19 in M",
        "Line 5, column 1 to line 5, column 27 in M",
        "Line 5, column 9 to line 5, column 12 in Q",
        "Line 4, column 11 to line 4, column 18 in M",
      ],
    ],
    [
      "L(w) == INSTANCE Q WITH c <- w",
      "x' = L(1)!G(1)",
      [
        "Line 7, column 9 to line 7, column 22 in M",
        "Line 7, column 14 to line 7, column 22 in M",
        "Line 5, column 1 to line 5, column 30 in M",
        "Line 5, column 9 to line 5, column 12 in Q",
        "Line 4, column 11 to line 4, column 18 in M",
      ],
    ],
  ])(
    "records no frame for the alias a scoped override makes of a module-level instance's copy, through %s and %s, as TLC has none",
    async (definition, next, expected) => {
      const result = await checkScopedOverride(definition, next, "D <- [Q] Div");
      expect([
        result.failure?.message,
        formatCallStackLines(result)?.filter((line) => line !== ""),
      ]).toEqual(["The second argument of \\div is 0.", expected]);
    },
  );

  it("records no frame for a selected operator argument in the action it assigns, as TLC has none", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nAp2(K(_)) == \\E i \\in {1, 2} : K(i)\nBad(i) == x' = i + {1}\nH(K(_)) == K(7)\nEB == H(Bad)\nInit == x = 0\nNext == Ap2(EB!1)\n====",
      config: "INIT Init\nNEXT Next",
    });
    expect(formatCallStackLines(result)?.filter((line) => line !== "")).toEqual([
      "Line 9, column 9 to line 9, column 17 in M",
      "Line 4, column 14 to line 4, column 35 in M",
      "Line 4, column 32 to line 4, column 35 in M",
      "Line 5, column 11 to line 5, column 22 in M",
      "Line 5, column 16 to line 5, column 22 in M",
    ]);
  });

  it.each([
    [
      "I == INSTANCE Inner WITH N <- 3",
      "I!f[x + 5]",
      "Attempted to apply function:\n<<2, 4, 6>>\nto argument 5, which is not in the domain of the function.",
    ],
    [
      "I(n) == INSTANCE Inner WITH N <- n",
      "I(3)!f[x + 5]",
      "In applying the function\n<<2, 4, 6>>,\nthe first argument is:\n5\nwhich is not in its domain.\n",
    ],
  ])(
    "applies the function %s defines through %s as TLC does",
    async (instance, reference, message) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\n${instance}\nInit == x = 0\nNext == x' = ${reference}\n====`,
        config: "INIT Init\nNEXT Next",
        loadModule: (name) =>
          name === "Inner"
            ? "---- MODULE Inner ----\nEXTENDS Naturals\nCONSTANT N\nf[i \\in 1..N] == i * 2\n===="
            : undefined,
      });
      expect(result.failure?.message).toBe(
        `TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: ${message}`,
      );
    },
  );

  it.each([
    [
      'Assert(FALSE, "bound")',
      'The first argument of Assert evaluated to FALSE; the second argument was:\n"bound"',
    ],
    ["<<x>>[3] = 0", "Attempted to access index 3 of tuple\n<<1>>\nwhich is out of bounds."],
  ])(
    "exits with TLC's general error code when its rerun of the initial states stops at a violation before %s fails again",
    async (failure, message) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLES x, y\nInit == x \\in 0..1 /\\ y \\in {0, 1} /\\ (x = 0 \\/ ${failure})\nNext == UNCHANGED <<x, y>>\nInv == y = 0\nView == x\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv\nVIEW View",
      });
      expect([result.failure?.message, result.failure?.exitCode]).toEqual([message, 255]);
    },
  );

  it("exits with the code of the error the liveness check of an initial state fails with, as TLC's rerun finds that state seen", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nVARIABLES x, y\nInit == x = 0 /\\ y = 0\nA == x' = CHOOSE t \\in {0, 1} : t /= x /\\ UNCHANGED y\nSpec == Init /\\ [][A]_<<x, y>>\nProp == <>(ENABLED A)\n====",
      config: "SPECIFICATION Spec\nPROPERTY Prop",
    });
    expect([result.failure?.message, result.failure?.exitCode]).toEqual([
      "In evaluation, the identifier y is either undefined or not an operator.\nline 4, col 53 to line 4, col 53 of module M",
      151,
    ]);
  });

  it("reports a value where the initial or next-state relation expects a formula like TLC", async () => {
    const getFailure = async (init: string, next: string) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == ${init}\nNext == ${next}\n====`,
        config: "INIT Init\nNEXT Next",
      });
      return [result.failure?.message, result.failure?.exitCode];
    };
    expect(await getFailure("x = 0 /\\ x + 3", "x' = x")).toEqual([
      "In computing initial states, TLC expected a boolean expression,\nbut instead found 3.\nline 4, col 18 to line 4, col 22 of module M",
      75,
    ]);
    expect(await getFailure("x = 0", "x' = 1 /\\ x + 2")).toEqual([
      `${UNEXPECTED_EXCEPTION}In computing next states, TLC expected a boolean expression,\nbut instead found 2.\nline 5, col 19 to line 5, col 23 of module M`,
      75,
    ]);
    const error = await getFailure("x = 0", "3").catch((innerError: unknown) => innerError);
    expect(error).toEqual(
      new TlaEvaluationError(
        `${UNEXPECTED_EXCEPTION}The next state relation is not a boolean expression.\n3`,
      ),
    );
    expect(error instanceof Error && getExitCode(error)).toBe(255);
  });

  it.each([
    [
      "Bad",
      `${UNEXPECTED_EXCEPTION}In computing next states, TLC expected a boolean expression,\nbut instead found 0..3.\nline 5, col 8 to line 5, col 11 of module M`,
      [undefined],
      ["Line 5, column 8 to line 5, column 11 in M"],
    ],
    [
      "T",
      "Successor state is not completely specified by action TRUE of the next-state relation. The following variable is not defined: x.\n",
      [undefined, "TRUE line 6, col 6 to line 6, col 9 of module M"],
      undefined,
    ],
  ])(
    "enters the body of %s for an action the configuration substitutes it for, as TLC's lookup gives Tool#getNextStatesAppl its OpDefNode",
    async (substitute, message, labels, callStack) => {
      const result = await check({
        source:
          "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nBad == 0..3\nT == TRUE\nFoo == x' = 7\nNext == x' = 1 \\/ Foo\n====",
        config: `INIT Init\nNEXT Next\nCONSTANT Foo <- ${substitute}`,
      });
      expect([
        result.failure?.message,
        result.failure?.trace.map((step) => step.label),
        formatCallStackLines(result),
      ]).toEqual([message, labels, callStack]);
    },
  );

  it.each([
    [
      "x = 0",
      "x + 2 /\\ x' = 1",
      `${UNEXPECTED_EXCEPTION}In computing next states, TLC expected a boolean expression,\nbut instead found 2.\nline 5, col 9 to line 5, col 13 of module M`,
    ],
    [
      "x = 0",
      "x' = 1 /\\ x + 2",
      `${UNEXPECTED_EXCEPTION}In computing next states, TLC expected a boolean expression,\nbut instead found 2.\nline 5, col 19 to line 5, col 23 of module M`,
    ],
    [
      "x = 0",
      "IF x THEN x' = 1 ELSE x' = 2",
      `${UNEXPECTED_EXCEPTION}In computing next states, a non-boolean expression (an integer) was used as the condition of an IF.line 5, col 9 to line 5, col 36 of module M`,
    ],
    [
      "x = 0",
      "CASE x -> x' = 1 [] OTHER -> x' = 2",
      `${UNEXPECTED_EXCEPTION}In computing next states, a non-boolean expression (an integer) was used as a guard condition of a CASE.\nline 5, col 19 to line 5, col 24 of module M`,
    ],
    [
      "x = 0",
      "CASE x = 1 -> x' = 1",
      `${UNEXPECTED_EXCEPTION}In computing next states, TLC encountered a CASE with no conditions true.\nline 5, col 9 to line 5, col 28 of module M`,
    ],
    [
      "x = 0",
      "x => x' = 1",
      `${UNEXPECTED_EXCEPTION}In computing next states of a predicate of the form P => Q, P was\nan integer.\nline 5, col 9 to line 5, col 19 of module M`,
    ],
    [
      "x = 0",
      "3 /\\ x' = 1",
      `${UNEXPECTED_EXCEPTION}The next state relation is not a boolean expression.\n3`,
    ],
    [
      "IF 1 THEN x = 0 ELSE x = 1",
      "x' = x",
      "In computing initial states, a non-boolean expression (an integer) was used as the condition of an IF.\nline 4, col 9 to line 4, col 34 of module M",
    ],
    [
      "CASE 1 -> x = 0 [] OTHER -> x = 1",
      "x' = x",
      "In computing initial states, a non-boolean expression (an integer) was used as a guard condition of a CASE.\nline 4, col 19 to line 4, col 23 of module M",
    ],
    [
      "1 => x = 0",
      "x' = x",
      "In computing initial states of a predicate of form P => Q, P was an integer\n.line 4, col 9 to line 4, col 18 of module M",
    ],
    [
      "x = 0 /\\ x + 3",
      "x' = x",
      "In computing initial states, TLC expected a boolean expression,\nbut instead found 3.\nline 4, col 18 to line 4, col 22 of module M",
    ],
  ])(
    "reports Init == %s and Next == %s under -coverage as without it, like TLC",
    async (init, next, message) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == ${init}\nNext == ${next}\n====`,
        config: "INIT Init\nNEXT Next",
        coverage: 1,
      });
      expect([result.failure?.message, result.failure?.exitCode]).toEqual([message, 75]);
    },
  );

  it("reports a failing constraint on a successor like a failure of the next-state relation", async () => {
    const getFailure = async (constraint: string, config: string) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x' = x + 1\nC == ${constraint}\n====`,
        config: `INIT Init\nNEXT Next\n${config} C`,
      });
      return [result.failure?.message, result.failure?.exitCode, result.failure?.trace.length];
    };
    expect(await getFailure("x < 1 \\/ x[1] = 0", "CONSTRAINT")).toEqual([
      `${UNEXPECTED_EXCEPTION}A non-function (an integer) was applied as a function.\nline 6, col 15 to line 6, col 18 of module M`,
      75,
      2,
    ]);
    expect(await getFailure("x' < 1 \\/ x[1] = 0", "ACTION_CONSTRAINT")).toEqual([
      `${UNEXPECTED_EXCEPTION}A non-function (an integer) was applied as a function.\nline 6, col 16 to line 6, col 19 of module M`,
      75,
      2,
    ]);
  });

  it("reports a successor it cannot fingerprint as a failure of the state it expands", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == x' = SUBSET (SUBSET (1..32))\n====",
      config: "INIT Init\nNEXT Next",
    });
    expect([
      result.failure?.message,
      result.failure?.exitCode,
      result.failure?.trace.length,
    ]).toEqual([
      `${UNEXPECTED_EXCEPTION}Overflow when computing the number of elements in:\nSUBSET (1..32)`,
      75,
      1,
    ]);
  });

  it("reports a SUBSET too large to enumerate like TLC", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = SUBSET (SUBSET (1..36))\nNext == x' = x\n====",
      config: "INIT Init\nNEXT Next",
    });
    expect([result.failure?.message, result.failure?.exitCode]).toEqual([
      "Overflow when computing the number of elements in:\nSUBSET (1..36)",
      75,
    ]);
  });

  it.each([
    ["[a : 1..11, b : 1..10]", "[a: 1..11, b: 1..10]"],
    ["(1..8) \\X (1..5)", "(1..8 \\X 1..5)"],
    ["[1..2 -> 1..7]", "[1..2 -> 1..7]"],
  ])(
    "reports the overflow of SUBSET %s before its base passes -maxSetSize, as SubsetValue#toSetEnum takes size() first",
    async (base, printed) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = SUBSET (${base})\nNext == x' = x\n====`,
        config: "INIT Init\nNEXT Next",
        maxSetSize: 20,
      });
      expect(result.failure?.message).toBe(
        `Overflow when computing the number of elements in:\nSUBSET ${printed}`,
      );
    },
  );

  it("reports a variable read before the initial predicate assigns it like TLC", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nVARIABLES x, y\nInit == y = x /\\ x = 0\nNext == UNCHANGED <<x, y>>\n====",
      config: "INIT Init\nNEXT Next",
    });
    expect([result.failure?.message, result.failure?.exitCode]).toEqual([
      "In evaluation, the identifier x is either undefined or not an operator.\nline 3, col 13 to line 3, col 13 of module M",
      75,
    ]);
  });

  it.each([
    ["Init == x /\\ x = FALSE", "line 3, col 9 to line 3, col 9"],
    ["Init == LET z == x IN z /\\ x = FALSE", "line 3, col 18 to line 3, col 18"],
    ["Foo == x\nInit == Foo /\\ x = FALSE", "line 3, col 8 to line 3, col 8"],
  ])(
    "reports an unassigned variable taken as a conjunct of the initial predicate in %j as the declaration TLC finds",
    async (definitions, range) => {
      const result = await check({
        source: `---- MODULE M ----\nVARIABLE x\n${definitions}\nNext == UNCHANGED x\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect([result.failure?.message, result.failure?.exitCode]).toEqual([
        `In computing initial states, TLC expected a boolean expression,\nbut instead found line 2, col 10 to line 2, col 10 of module M.\n${range} of module M`,
        75,
      ]);
    },
  );

  it.each([undefined, 1])(
    "reports a variable unassigned in the state that a primed ENABLED reads as the declaration TLC finds (coverage %s)",
    async (coverage) => {
      const result = await check({
        source:
          "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nC == ENABLED x\nInit == x = 0\nNext == x < 2 /\\ C' /\\ x' = x + 1\n====",
        config: "INIT Init\nNEXT Next",
        coverage,
      });
      expect([result.failure?.message, result.failure?.exitCode]).toEqual([
        "TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: In computing ENABLED, TLC expected a boolean expression,\nbut instead found line 3, col 10 to line 3, col 10 of module M.\nline 4, col 14 to line 4, col 14 of module M",
        75,
      ]);
    },
  );

  it("reports a variable that the root module declares again as the declaration of the module it extends, which SANY keeps", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Inner\nVARIABLES x, flag\nInit == x = 0 /\\ flag\nNext == UNCHANGED <<x, flag>>\n====",
      config: "INIT Init\nNEXT Next",
      loadModule: (name) =>
        name === "Inner"
          ? "---- MODULE Inner ----\nEXTENDS Naturals\nVARIABLES x, flag\n===="
          : undefined,
    });
    expect([result.failure?.message, result.failure?.exitCode]).toEqual([
      "In computing initial states, TLC expected a boolean expression,\nbut instead found line 3, col 14 to line 3, col 17 of module Inner.\nline 4, col 18 to line 4, col 21 of module M",
      75,
    ]);
  });

  it.each([
    [
      "x = 0 /\\ \\A i \\in {1, 2, 3} : IF i = 1 THEN y = 0 ELSE {i}",
      "@!@!@STARTMSG 2247:0 @!@!@\nIn computing initial states, TLC expected a boolean expression,\nbut instead found {3}.\nline 4, col 39 to line 4, col 66 of module M\n@!@!@ENDMSG 2247 @!@!@",
    ],
    [
      "y = 0 /\\ {y} /\\ x = 0",
      "In computing initial states, TLC expected a boolean expression,\nbut instead found {0}.\nline 4, col 18 to line 4, col 20 of module M",
    ],
    [
      "y = 0 /\\ x = 0 /\\ {y}",
      "@!@!@STARTMSG 2247:0 @!@!@\nIn computing initial states, TLC expected a boolean expression,\nbut instead found {0}.\nline 4, col 27 to line 4, col 29 of module M\n@!@!@ENDMSG 2247 @!@!@",
    ],
  ])(
    "frames the non-boolean initial predicate %s in -tool mode only where TLC evaluates it with every variable assigned",
    async (init, toolMessage) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLES x, y\nInit == ${init}\nNext == UNCHANGED <<x, y>>\n====`,
        config: "INIT Init\nNEXT Next",
        isTool: true,
      });
      expect(result.failure?.toolMessage).toBe(toolMessage);
    },
  );

  it("reports a variable drawn from a set it can't enumerate like TLC", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x \\in Nat\nNext == UNCHANGED x\n====",
      config: "INIT Init\nNEXT Next",
    });
    expect(result.failure?.message).toBe(
      "In computing initial states, the right side of \\IN is not enumerable.\nline 4, col 9 to line 4, col 17 of module M",
    );
    expect(result.failure?.exitCode).toBe(75);
  });

  it("reports a CASE with no true guard in the initial predicate like TLC", async () => {
    const result = await check({
      source: "---- MODULE M ----\nVARIABLE x\nInit == CASE FALSE -> x = 0\nNext == x' = x\n====",
      config: "INIT Init\nNEXT Next",
    });
    expect([result.failure?.message, result.failure?.exitCode]).toEqual([
      "In computing initial states, TLC encountered a CASE with no conditions true.\nline 3, col 9 to line 3, col 27 of module M",
      75,
    ]);
  });

  it("reports a failure of the next-state relation as an unexpected exception like TLC", async () => {
    const results = await Promise.all(
      ["x' = CHOOSE n \\in {} : TRUE", "x' = 1 \\div 0"].map((next) =>
        check({
          source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == ${next}\n====`,
          config: "INIT Init\nNEXT Next",
        }),
      ),
    );
    expect(results.map((result) => [result.failure?.message, result.failure?.exitCode])).toEqual([
      [
        `${UNEXPECTED_EXCEPTION}Attempted to compute the value of an expression of form\nCHOOSE x \\in S: P, but no element of S satisfied P.\nline 5, col 14 to line 5, col 35 of module M`,
        75,
      ],
      ["The second argument of \\div is 0.", 255],
    ]);
  });

  it("stops a CHOOSE whose predicate ignores its element at the first element that fails it", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x' = CHOOSE n \\in 7..2147483647 : 1..3 = {}\n====",
      config: "INIT Init\nNEXT Next",
    });
    expect(result.failure?.message).toBe(
      `${UNEXPECTED_EXCEPTION}Attempted to compute the value of an expression of form\nCHOOSE x \\in S: P, but no element of S satisfied P.\nline 5, col 14 to line 5, col 51 of module M`,
    );
  });

  it.each<[string, string[], string | undefined]>([
    ["[{1} -> {s \\in SUBSET (1..40) : TRUE}] = [{2} -> {}]", ["FALSE"], undefined],
    ["[a : {s \\in SUBSET (1..40) : TRUE}] = [b : {}]", ["FALSE"], undefined],
    [
      "{1} \\X {s \\in (SUBSET (1..40)) \\cap (SUBSET (1..40)) : TRUE} = {1} \\X {}",
      ["FALSE"],
      undefined,
    ],
    [
      "SUBSET (1..40) = {{}}",
      [],
      "Overflow when computing the number of elements in:\nSUBSET (1..40)",
    ],
  ])(
    "reads a SUBSET under -coverage without sizing it, as TLC's SubsetValue#elements does: %s",
    async (expression, printed, message) => {
      const lines: string[] = [];
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, TLC\nASSUME PrintT(${expression})\n====`,
        config: "",
        coverage: 1,
        onPrint: (text) => lines.push(text),
      });
      expect([lines, result.violation?.message]).toEqual([printed, message]);
    },
  );

  it("quantifies over a power set too large to build in TLC's order, like TLC", async () => {
    const result = await checkModule(
      [
        "ASSUME \\E s \\in SUBSET (1..40) : Cardinality(s) = 2",
        "ASSUME ~\\A s \\in SUBSET (1..40) : Cardinality(s) < 1",
        "ASSUME (CHOOSE s \\in SUBSET (1..40) : Cardinality(s) = 1) = {1}",
        "ASSUME (CHOOSE s \\in SUBSET (1..32) : Cardinality(s) = 2 /\\ 5 \\in s) = {1, 5}",
      ].join("\n"),
    );
    expect(result.failure).toBeUndefined();
    expect(result.violation).toBeUndefined();
  });

  it("quantifies over a power set too large to build in an operator it calls again, like TLC", async () => {
    const result = await checkModule(
      [
        "Some(n) == \\E s \\in SUBSET (1..40) : Cardinality(s) = 1 /\\ n \\in s",
        "All(n) == \\A s \\in SUBSET (1..40) : Cardinality(s) < n",
        "Pick(n) == CHOOSE s \\in SUBSET (1..40) : n \\in s",
        "ASSUME Some(1) /\\ Some(2) /\\ Some(3)",
        "ASSUME ~All(1) /\\ ~All(2) /\\ ~All(3)",
        "ASSUME Pick(1) = {1} /\\ Pick(2) = {2} /\\ Pick(3) = {3}",
      ].join("\n"),
    );
    expect(result.failure).toBeUndefined();
    expect(result.violation).toBeUndefined();
  });

  it("fails on a state holding a set it can't enumerate to fingerprint, like TLC", async () => {
    const results = await Promise.all(
      [
        ["Nat", "UNCHANGED x"],
        ["{}", "x' = SUBSET Nat"],
      ].map((item) =>
        check({
          source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = ${item[0]}\nNext == ${item[1]}\n====`,
          config: "INIT Init\nNEXT Next",
        }),
      ),
    );
    expect(
      results.map((result) => [
        result.failure?.message,
        result.failure?.exitCode,
        result.failure?.trace.length,
      ]),
    ).toEqual([
      ["TLC has found a state in which the value of a variable contains Nat", 75, 0],
      [
        "TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: Attempted to compute the number of elements in the overridden value Nat.",
        75,
        1,
      ],
    ]);
  });

  it("applies a set operator to a value that isn't a set until it needs its elements, like TLC", async () => {
    const result = await checkModule(
      [
        "ASSUME 1 \\in ({1} \\cup 0)",
        "ASSUME 1 \\in (0 \\cup {1})",
        'ASSUME 1 \\in ((1..2) \\cup "a")',
        "ASSUME ({} \\cup 0) = 0",
        "ASSUME ({} \\cap 0) = {}",
      ].join("\n"),
    );
    expect(result.failure).toBeUndefined();
    expect(result.violation).toBeUndefined();
    const messages = await Promise.all(
      ["2 \\in ({1} \\cup 0)", "1 \\in (0 \\ {1})", "Cardinality({1} \\cup 0) = 1"].map(
        async (expression) => (await checkModule(`ASSUME ${expression}`)).violation?.message,
      ),
    );
    expect(messages).toEqual([
      "Attempted to check if the value:\n2\nis an element of the integer 0",
      "Attempted to check if the value:\n1\nis an element of the integer 0",
      "Attempted to apply the operator overridden by the Java method\npublic static tlc2.value.impl.IntValue tlc2.module.FiniteSets.Cardinality(tlc2.value.impl.Value),\nbut it produced the following error:\nAttempted to enumerate S \\cup T when S:\n{1}\nand T:\n0\nare not both enumerable",
    ]);
  });

  it("names the Java class of Naturals in an arithmetic error unless the spec loads Integers, like TLC", async () => {
    const cases = [
      ["Naturals", "Naturals"],
      ["Naturals, Sequences", "Naturals"],
      ["Naturals, Integers", "Integers"],
      ["Naturals, TLCExt", "Integers"],
    ];
    const messages = await Promise.all(
      cases.map(
        async (item) =>
          (
            await check({
              source: `---- MODULE M ----\nEXTENDS ${item[0]}\nASSUME 1 + "a" = 1\n====`,
              config: "",
            })
          ).violation?.message,
      ),
    );
    expect(messages).toEqual(
      cases.map(
        (item) =>
          `Attempted to apply the operator overridden by the Java method\npublic static tlc2.value.impl.IntValue tlc2.module.${item[1]}.Plus(tlc2.value.impl.IntValue,tlc2.value.impl.IntValue),\nbut it produced the following error:\nCannot cast tlc2.value.impl.StringValue to tlc2.value.impl.IntValue`,
      ),
    );
  });

  it("locates IF, CHOOSE, conjunction, DOMAIN, application, and field errors like TLC", async () => {
    const cases = [
      [
        "ASSUME IF 1 THEN TRUE ELSE FALSE",
        "A non-boolean expression (an integer) was used as the condition of an IF.\nline 6, col 8 to line 6, col 32 of module M",
      ],
      [
        "ASSUME CHOOSE e \\in {} : TRUE",
        "Attempted to compute the value of an expression of form\nCHOOSE x \\in S: P, but no element of S satisfied P.\nline 6, col 8 to line 6, col 29 of module M",
      ],
      [
        "ASSUME 1 /\\ TRUE",
        "Attempted to evaluate an expression of form P /\\ Q when P was\nan integer.\nline 6, col 8 to line 6, col 16 of module M",
      ],
      [
        "ASSUME TRUE /\\ 1 /\\ TRUE",
        "Attempted to evaluate an expression of form P /\\ Q when Q was\nan integer.\nline 6, col 8 to line 6, col 16 of module M",
      ],
      [
        "ASSUME\n    /\\ TRUE\n    /\\ {1}",
        "A non-boolean expression (a set of the form {e1, ... ,eN}) was used as a formula in a conjunction.\nline 8, col 8 to line 8, col 10 of module M",
      ],
      [
        "ASSUME\n    /\\ TRUE\n    /\\ 1",
        "A non-boolean expression (an integer) was used as a formula in a conjunction.\n1",
      ],
      [
        "ASSUME DOMAIN 1 = {}",
        "Attempted to apply the operator DOMAIN to a non-function\n(an integer)\nline 6, col 8 to line 6, col 15 of module M",
      ],
      [
        "ASSUME [a |-> 1].b = 0",
        'Attempted to select nonexistent field "b" from the record\n[a |-> 1]\nline 6, col 8 to line 6, col 18 of module M',
      ],
      [
        "ASSUME 3[1] = 0",
        "A non-function (an integer) was applied as a function.\nline 6, col 8 to line 6, col 11 of module M",
      ],
      [
        'ASSUME "ab"[1, 2] = 0',
        "A non-function (a string) was applied as a function.\nline 6, col 8 to line 6, col 17 of module M",
      ],
      [
        "ASSUME {1}.b = 0",
        'Attempted to select field "b" from a non-record value {1}\nline 6, col 8 to line 6, col 12 of module M',
      ],
    ];
    const messages = await Promise.all(
      cases.map(async (item) => (await checkModule(item[0])).violation?.message),
    );
    expect(messages).toEqual(cases.map((item) => item[1]));
  });

  it("reports an argument outside the domain of a tuple, record, or function like TLC", async () => {
    const cases = [
      ["<<1, 2>>[3]", "Attempted to access index 3 of tuple\n<<1, 2>>\nwhich is out of bounds."],
      ['<<1, 2>>["a"]', 'Attempted to access tuple at a non integral index: "a"'],
      ["[a |-> 1][2]", "Attempted to access record by a non-string argument: 2"],
      ['[a |-> 1]["b"]', "Attempted to access nonexistent field 'b' of record\n[a |-> 1]"],
      [
        "(1 :> 2)[3]",
        "Attempted to apply function:\n<<2>>\nto argument 3, which is not in the domain of the function.",
      ],
      ["<<>>.b", 'Attempted to apply function with integer domain to the non-integer argument "b"'],
      [
        "[n \\in 0..2 |-> n].b",
        'Attempted to apply function with integer domain to the non-integer argument "b"',
      ],
      [
        "[n \\in {} |-> n].b",
        'Attempted to apply function:\n<<>>\nto argument "b", which is not in the domain of the function.',
      ],
    ];
    const messages = await Promise.all(
      cases.map(async (item) => (await checkModule(`ASSUME ${item[0]} = 0`)).violation?.message),
    );
    expect(messages).toEqual(cases.map((item) => item[1]));
  });

  it("applies a recursive function as its table once an error message has printed it, like TLC", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers\nfib[n \\in 0..3] == IF n < 2 THEN n ELSE fib[n - 1] + fib[n - 2]\nFoo == fib[7] = 1\nASSUME Foo\n====",
      config: "",
    });
    expect(result.violation?.message).toBe(
      "Attempted to apply function:\n(0 :> 0 @@ 1 :> 1 @@ 2 :> 1 @@ 3 :> 2)\nto argument 7, which is not in the domain of the function.",
    );
  });

  it("evaluates a function over a domain TLC keeps lazy only where it is applied", async () => {
    const prints: string[] = [];
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers, FiniteSets, TLC\nASSUME PrintT([b |-> 0])\nASSUME PrintT([s \\in SUBSET {1} |-> 1 \\div Cardinality(s)][{1}])\nASSUME PrintT([v \\in {0} |-> [a |-> 1, b |-> 2]])\nASSUME PrintT([v \\in SUBSET {0} |-> [a |-> 1, b |-> 2]])\nASSUME PrintT([v \\in {0} \\X {1} |-> [a |-> 1, b |-> 2]])\n====",
      config: "",
      onPrint: (text) => prints.push(text),
    });
    expect(result.status).toBe("success");
    expect(prints.slice(1)).toEqual([
      "1",
      "(0 :> [b |-> 2, a |-> 1])",
      "({} :> [a |-> 1, b |-> 2] @@ {0} :> [a |-> 1, b |-> 2])",
      "(<<0, 1>> :> [a |-> 1, b |-> 2])",
    ]);
  });

  it.each([
    ["[a |-> {<<1>>, 0}][1]", "Attempted to access record by a non-string argument: 1"],
    ["<<{<<1>>, 0}>>[<<1>>]", "Attempted to access tuple at a non integral index: <<1>>"],
    [
      "[[a |-> {<<1>>, 0}] EXCEPT ![1] = 5]",
      "Attempted to access record by a non-string argument: 1",
    ],
    [
      '[<<{<<1>>, 0}>> EXCEPT !["a"] = 5]',
      'Attempted to access tuple at a non integral index: "a"',
    ],
  ])(
    "reports the bad argument of %s without sorting the set inside, as the message doesn't show the function",
    async (value, message) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == x' = ${value}\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect(result.failure?.message).toBe(`${UNEXPECTED_EXCEPTION}${message}`);
    },
  );

  it.each([
    [
      "[e \\in {1, 2} |-> {<<1>>, 0}][5]",
      "In applying the function\n[e \\in {1, 2} |-> <expression line 5, col 32 to line 5, col 41 of module M>],\nthe first argument is:\n5\nwhich is not in its domain.\n",
    ],
    [
      "[e, g \\in {1} |-> {<<1>>, 0}][5]",
      "In applying the function\n[e \\in {1} |-> <expression line 5, col 32 to line 5, col 41 of module M>],\nthe argument list is:\n5\nwhich does not match its formal parameter.\n",
    ],
    [
      "<<[e \\in {3, 4} |-> {<<1>>, 0}]>>[5]",
      "Attempted to access index 5 of tuple\n<<[e \\in {3, 4} |-> <expression line 5, col 34 to line 5, col 43 of module M>]>>\nwhich is out of bounds.",
    ],
    [
      "[e \\in {3} |-> [g \\in {3} |-> {<<1>>, 0}]][5]",
      "In applying the function\n(3 :> [g \\in {3} |-> <expression line 5, col 44 to line 5, col 53 of module M>]),\nthe first argument is:\n5\nwhich is not in its domain.\n",
    ],
  ])(
    "shows the lazy form of a function whose values can't be printed in the error of %s, without the text TLC leaves before it",
    async (value, message) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == x' = ${value}\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect(result.failure?.message).toBe(`${UNEXPECTED_EXCEPTION}${message}`);
    },
  );

  it.each([
    [
      "{{<<1>>, 0}}.q",
      [
        "Line 5, column 9 to line 5, column 27 in M",
        "Line 5, column 14 to line 5, column 27 in M",
        "Line 5, column 14 to line 5, column 25 in M",
        "Line 5, column 15 to line 5, column 24 in M",
      ],
    ],
    [
      "{e \\in {{<<1>>, 0}} : TRUE}.q",
      [
        "Line 5, column 9 to line 5, column 42 in M",
        "Line 5, column 14 to line 5, column 42 in M",
        "Line 5, column 14 to line 5, column 40 in M",
        "Line 5, column 22 to line 5, column 31 in M",
      ],
    ],
    [
      "<<{{<<1>>, 0}}>>[7]",
      [
        "Line 5, column 9 to line 5, column 32 in M",
        "Line 5, column 14 to line 5, column 32 in M",
        "Line 5, column 14 to line 5, column 29 in M",
        "Line 5, column 16 to line 5, column 27 in M",
        "Line 5, column 17 to line 5, column 26 in M",
      ],
    ],
  ])(
    "blames every set around the unsortable one when the error of %s can't print it, like TLC's SetEnumValue#toString",
    async (value, callStack) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == x' = ${value}\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect(formatCallStackLines(result)).toEqual(callStack);
    },
  );

  it.each([
    [
      "SUBSET (SUBSET {{<<1>>, 0}})",
      [
        "line 6, col 17 to line 6, col 44 of module M",
        "line 6, col 25 to line 6, col 43 of module M",
        "line 6, col 32 to line 6, col 43 of module M",
        "line 6, col 33 to line 6, col 42 of module M",
      ],
    ],
    [
      "[{1} -> SUBSET {{<<1>>, 0}}]",
      [
        "line 6, col 17 to line 6, col 44 of module M",
        "line 6, col 25 to line 6, col 43 of module M",
        "line 6, col 32 to line 6, col 43 of module M",
        "line 6, col 33 to line 6, col 42 of module M",
      ],
    ],
    [
      "[a : SUBSET {{<<1>>, 0}}]",
      [
        "line 6, col 17 to line 6, col 41 of module M",
        "line 6, col 22 to line 6, col 40 of module M",
        "line 6, col 29 to line 6, col 40 of module M",
        "line 6, col 30 to line 6, col 39 of module M",
      ],
    ],
    [
      "(SUBSET {{<<1>>, 0}}) \\X {1}",
      [
        "line 6, col 17 to line 6, col 44 of module M",
        "line 6, col 18 to line 6, col 36 of module M",
        "line 6, col 25 to line 6, col 36 of module M",
        "line 6, col 26 to line 6, col 35 of module M",
      ],
    ],
  ])(
    "names every set inside %s when it can't be compared with itself, as TLC's equals does",
    async (value, sources) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == UNCHANGED x\nInv == LET y == ${value} IN y = y\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      });
      expect(formatFingerprintLines(result)).toEqual(sources);
    },
  );

  it.each([
    ["Nat :> {<<1>>, 0}", "TLC has found a state in which the value of a variable contains Nat"],
    [
      "Seq({1}) :> {<<1>>, 0}",
      "TLC has found a state in which the value of a variable contains Seq({1})",
    ],
    [
      "[e \\in Nat |-> e] :> {<<1>>, 0}",
      "Attempted to compute the number of elements in the overridden value Nat.",
    ],
  ])(
    "blames the key of %s before its value, as TLC's FcnRcdValue#fingerPrint does",
    async (value, message) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, Sequences, TLC\nVARIABLE x\nInit == x = 0\nNext == x' = ${value}\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect(result.failure?.message).toBe(`${UNEXPECTED_EXCEPTION}${message}`);
    },
  );

  it.each([
    [
      "[{{<<1>>, 0}} -> {{<<1>>, 0}}]",
      [
        "line 5, col 14 to line 5, col 43 of module M",
        "line 5, col 32 to line 5, col 41 of module M",
      ],
    ],
    [
      "[{e \\in {{<<1>>, 0}} : TRUE} -> {e \\in {{<<1>>, 0}} : TRUE}]",
      [
        "line 5, col 14 to line 5, col 73 of module M",
        "line 5, col 54 to line 5, col 63 of module M",
      ],
    ],
    [
      "[[{1} -> {{<<1>>, 0}}] -> [{1} -> {{<<1>>, 0}}]]",
      [
        "line 5, col 14 to line 5, col 61 of module M",
        "line 5, col 49 to line 5, col 58 of module M",
      ],
    ],
  ])(
    "blames the range of %s before its domain, as TLC's FcnRcdValue#deepNormalize does",
    async (value, sources) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, Sequences, TLC\nVARIABLE x\nInit == x = 0\nNext == x' = ${value}\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect(formatFingerprintLines(result)).toEqual(sources);
    },
  );

  it.each([
    [
      "{e \\in {{<<1>>, 0}} : TRUE} \\cup [{1} -> {{<<1>>, 0}}]",
      [
        "line 5, col 14 to line 5, col 67 of module M",
        "line 5, col 22 to line 5, col 31 of module M",
      ],
    ],
    [
      "[{1} -> {{<<1>>, 0}}] \\cup [a : {{<<1>>, 0}}]",
      [
        "line 5, col 14 to line 5, col 58 of module M",
        "line 5, col 23 to line 5, col 32 of module M",
      ],
    ],
    [
      "(SUBSET {{<<1>>, 0}}) \\X (SUBSET {{<<1>>, 0}})",
      [
        "line 5, col 14 to line 5, col 59 of module M",
        "line 5, col 48 to line 5, col 57 of module M",
      ],
    ],
    [
      "[SUBSET {{<<1>>, 0}} -> SUBSET {{<<1>>, 0}}]",
      [
        "line 5, col 14 to line 5, col 57 of module M",
        "line 5, col 46 to line 5, col 55 of module M",
      ],
    ],
    [
      "{e \\in {3, 4} : e > 3} \\cup SUBSET {{<<1>>, 0}}",
      [
        "line 5, col 14 to line 5, col 60 of module M",
        "line 5, col 50 to line 5, col 59 of module M",
      ],
    ],
  ])(
    "normalizes the elements of %s before it sorts them, as TLC's convertAndCache does",
    async (value, sources) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, Sequences, TLC\nVARIABLE x\nInit == x = 0\nNext == x' = ${value}\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect(formatFingerprintLines(result)).toEqual(sources);
      expect(result.failure?.message).toBe(
        `${UNEXPECTED_EXCEPTION}Attempted to compare integer 0 with non-integer:\n<<1>>`,
      );
    },
  );

  it.each([
    [
      "LET y == [{1} -> {{<<1>>, 0}}] \\cup [a : {{<<1>>, 0}}] IN y = y",
      [
        "Line 4, column 9 to line 4, column 13 in M",
        "Line 6, column 8 to line 6, column 70 in M",
        "Line 6, column 66 to line 6, column 70 in M",
        "Line 6, column 17 to line 6, column 61 in M",
        "Line 6, column 26 to line 6, column 35 in M",
      ],
    ],
    [
      "([{1} -> {{<<1>>, 0}}] \\cup [a : {{<<1>>, 0}}]) = {1}",
      [
        "Line 4, column 9 to line 4, column 13 in M",
        "Line 6, column 8 to line 6, column 60 in M",
        "Line 6, column 9 to line 6, column 53 in M",
        "Line 6, column 18 to line 6, column 27 in M",
      ],
    ],
    [
      "LET y == {e \\in {3, 4} : e > 3} \\cup SUBSET {{<<1>>, 0}} IN y = y",
      [
        "Line 4, column 9 to line 4, column 13 in M",
        "Line 6, column 8 to line 6, column 72 in M",
        "Line 6, column 68 to line 6, column 72 in M",
        "Line 6, column 17 to line 6, column 63 in M",
        "Line 6, column 53 to line 6, column 62 in M",
      ],
    ],
  ])(
    "normalizes the elements of the union in %s before it compares it, as TLC's SetCupValue#equals does",
    async (invariant, frames) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == UNCHANGED x\nInv == ${invariant}\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      });
      expect([formatCallStackLines(result), result.failure?.fingerprint?.reason]).toEqual([
        frames,
        "Attempted to compare integer 0 with non-integer:\n<<1>>",
      ]);
    },
  );

  it("normalizes the elements of a union in the order TLC lists them", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == UNCHANGED x\nInv == (({{<<1>>, 0}} \\X {1}) \\cup [{1} -> {{<<2>>, 0}}]) = {1}\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
    });
    expect(formatCallStackLines(result)).toEqual([
      "Line 4, column 9 to line 4, column 13 in M",
      "Line 6, column 8 to line 6, column 63 in M",
      "Line 6, column 9 to line 6, column 56 in M",
      "Line 6, column 11 to line 6, column 20 in M",
    ]);
  });

  it.each([
    [
      "SUBSET ([{1} -> {{<<1>>, 0}}] \\cup [a : {{<<1>>, 0}}]) = {}",
      [
        "Line 4, column 9 to line 4, column 13 in M",
        "Line 6, column 8 to line 6, column 66 in M",
        "Line 6, column 8 to line 6, column 61 in M",
        "Line 6, column 16 to line 6, column 60 in M",
        "Line 6, column 25 to line 6, column 34 in M",
      ],
    ],
    [
      "\\E e \\in SUBSET ([{1} -> {{<<1>>, 0}}] \\cup [a : {{<<1>>, 0}}]) : FALSE",
      [
        "Line 4, column 9 to line 4, column 13 in M",
        "Line 6, column 8 to line 6, column 78 in M",
        "Line 6, column 17 to line 6, column 70 in M",
        "Line 6, column 25 to line 6, column 69 in M",
        "Line 6, column 34 to line 6, column 43 in M",
      ],
    ],
  ])(
    "names the union that %s sizes on the call stack, as TLC's SetCupValue#size does",
    async (invariant, frames) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, FiniteSets, Sequences\nVARIABLE x\nInit == x = 0\nNext == UNCHANGED x\nInv == ${invariant}\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      });
      expect(formatCallStackLines(result)).toEqual(frames);
    },
  );

  it.each([
    [
      "1..2 = (UNION {{1}, 2})",
      [
        "Line 4, column 9 to line 4, column 13 in M",
        "Line 6, column 8 to line 6, column 30 in M",
        "Line 6, column 16 to line 6, column 29 in M",
        "Line 6, column 22 to line 6, column 29 in M",
      ],
    ],
    [
      "SUBSET SUBSET [{<<1>>, 0} -> {1}] = {}",
      [
        "Line 4, column 9 to line 4, column 13 in M",
        "Line 6, column 8 to line 6, column 45 in M",
        "Line 6, column 8 to line 6, column 40 in M",
        "Line 6, column 15 to line 6, column 40 in M",
        "Line 6, column 22 to line 6, column 40 in M",
        "Line 6, column 23 to line 6, column 32 in M",
      ],
    ],
    [
      "[a : (UNION {{1}, 2})] = [a : (UNION {{1}, 2})]",
      [
        "Line 4, column 9 to line 4, column 13 in M",
        "Line 6, column 8 to line 6, column 54 in M",
        "Line 6, column 8 to line 6, column 29 in M",
        "Line 6, column 14 to line 6, column 27 in M",
        "Line 6, column 20 to line 6, column 27 in M",
      ],
    ],
  ])(
    "names each set that %s opens on the call stack under coverage too",
    async (invariant, frames) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, FiniteSets, Sequences\nVARIABLE x\nInit == x = 0\nNext == UNCHANGED x\nInv == ${invariant}\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
        coverage: 1,
      });
      expect(formatCallStackLines(result)).toEqual(frames);
    },
  );

  it.each([
    [
      "([e \\in Nat |-> e] \\cup {}) = 1",
      ["Line 4, column 9 to line 4, column 13 in M", "Line 6, column 8 to line 6, column 38 in M"],
    ],
    [
      "({} \\cup [e \\in Nat |-> e]) = [e \\in Nat |-> e]",
      ["Line 4, column 9 to line 4, column 13 in M", "Line 6, column 8 to line 6, column 54 in M"],
    ],
  ])(
    "leaves the lazy function in %s out of the call stack, since TLC's CallStackTool copies it",
    async (invariant, frames) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == UNCHANGED x\nInv == ${invariant}\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      });
      expect(formatCallStackLines(result)).toEqual(frames);
    },
  );

  const checkSetBound = (next: string, invariant: string) =>
    check({
      source: `---- MODULE M ----\nEXTENDS Integers, FiniteSets\nVARIABLE x\nInit == x = 0\nNext == ${next}\nInv == ${invariant}\n====`,
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      maxSetSize: 10,
    });

  it.each([
    [
      "\\E f \\in [1..2 -> 1..4] : x' = f",
      "TRUE",
      "TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a util.WrongInvocationException\n: Attempted to construct a set with too many elements (>10).",
      [],
      undefined,
    ],
    [
      "x' = x",
      "\\A r \\in [a : 1..4, b : 1..4] : r.a > 0",
      "Attempted to construct a set with too many elements (>10).",
      [],
      undefined,
    ],
    [
      "x' = x",
      "[a : 1..4, b : 1..4] # {}",
      "Attempted to construct a set with too many elements (>10).",
      [
        "Line 4, column 9 to line 4, column 13 in M",
        "Line 6, column 8 to line 6, column 32 in M",
        "Line 6, column 8 to line 6, column 27 in M",
      ],
      "Attempted to construct a set with too many elements (>10).",
    ],
    [
      "x' = x",
      "Cardinality({p \\in (1..4) \\X (1..4) : TRUE}) > 0",
      "Attempted to apply the operator overridden by the Java method\npublic static tlc2.value.impl.IntValue tlc2.module.FiniteSets.Cardinality(tlc2.value.impl.Value),\nbut it produced the following error:\nAttempted to construct a set with too many elements (>10).",
      [
        "Line 4, column 9 to line 4, column 13 in M",
        "Line 6, column 8 to line 6, column 55 in M",
        "Line 6, column 8 to line 6, column 51 in M",
      ],
      undefined,
    ],
    [
      "x' = x",
      "\\A t \\in (1..2) \\X [a : 1..3, b : 1..4] : TRUE",
      "Attempted to construct a set with too many elements (>10).",
      [],
      undefined,
    ],
    [
      "x' = x",
      "\\A f \\in [{1} -> {r \\in [a : 1..4, b : 1..4] : r.a < 4}] : TRUE",
      "Attempted to construct a set with too many elements (>10).",
      [],
      undefined,
    ],
    [
      "x' = x",
      "\\A s \\in SUBSET [a : 1..3, b : 1..4] : TRUE",
      "Attempted to construct a set with too many elements (>10).",
      [
        "Line 4, column 9 to line 4, column 13 in M",
        "Line 6, column 8 to line 6, column 50 in M",
        "Line 6, column 17 to line 6, column 43 in M",
      ],
      "Attempted to construct a set with too many elements (>10).",
    ],
    [
      "x' = x",
      "\\A r \\in [a : [1 .. 40 -> 1 .. 3], b : 1 .. 2] : TRUE",
      "Attempted to construct a set with too many elements (>10).",
      [],
      undefined,
    ],
    [
      "x' = x",
      "\\A f \\in [1 .. 2 -> [1 .. 40 -> 1 .. 3]] : TRUE",
      "Attempted to construct a set with too many elements (>10).",
      [],
      undefined,
    ],
    [
      "x' = x",
      "\\A t \\in [1 .. 40 -> 1 .. 3] \\X {0} : TRUE",
      "Attempted to construct a set with too many elements (>10).",
      [],
      undefined,
    ],
    [
      "x' = x",
      "\\A r \\in [a : [b : [1 .. 40 -> 1 .. 3]]] : TRUE",
      "Attempted to construct a set with too many elements (>10).",
      [],
      undefined,
    ],
    [
      "x' = x",
      "\\A r \\in [a : {f \\in [1 .. 40 -> 1 .. 3] : TRUE}] : TRUE",
      "Attempted to construct a set with too many elements (>10).",
      [],
      undefined,
    ],
    [
      "x' = x",
      "\\A r \\in [a : {f \\in [1 .. 40 -> 1 .. 3] : f[1] = 1}, b : 1 .. 2] : TRUE",
      "Attempted to construct a set with too many elements (>10).",
      [],
      undefined,
    ],
    [
      "x' = x",
      "\\A t \\in {f \\in [1 .. 40 -> 1 .. 3] : TRUE} \\X {0} : TRUE",
      "Attempted to construct a set with too many elements (>10).",
      [],
      undefined,
    ],
    [
      "x' = x",
      "\\A r \\in [a : {s \\in SUBSET (1 .. 40) : TRUE}] : TRUE",
      "Attempted to construct a set with too many elements (>10).",
      [],
      undefined,
    ],
    [
      "x' = x",
      "\\A f \\in UNION {[1 .. 40 -> 1 .. 3]} : TRUE",
      "Attempted to construct a set with too many elements (>10).",
      [],
      undefined,
    ],
    [
      "x' = x",
      "\\A r \\in [a : [1 .. 40 -> 1 .. 3], b : Nat] : TRUE",
      "Attempted to enumerate a set of the form [l1 : v1, ..., ln : vn],\nbut can't enumerate the value of the `b' field:\nNat",
      [
        "Line 4, column 9 to line 4, column 13 in M",
        "Line 6, column 8 to line 6, column 57 in M",
        "Line 6, column 17 to line 6, column 50 in M",
      ],
      "Attempted to enumerate a set of the form [l1 : v1, ..., ln : vn],\nbut can't enumerate the value of the `b' field:\nNat",
    ],
    [
      "x' = x",
      "[a : [1 .. 40 -> 1 .. 3]] # {}",
      "Attempted to construct a set with too many elements (>10).",
      [
        "Line 4, column 9 to line 4, column 13 in M",
        "Line 6, column 8 to line 6, column 37 in M",
        "Line 6, column 8 to line 6, column 32 in M",
      ],
      "Attempted to construct a set with too many elements (>10).",
    ],
  ])(
    "bounds the sets TLC's toSetEnum collects by -maxSetSize and pops the frames it doesn't fingerprint: %s, %s",
    async (next, invariant, message, callStack, reason) => {
      const result = await checkSetBound(next, invariant);
      expect(result.failure?.message).toBe(message);
      expect(formatCallStackLines(result)).toEqual(callStack);
      expect(result.failure?.fingerprint?.reason).toBe(reason);
      expect(result.failure?.exitCode).toBe(75);
    },
  );

  it.each([
    [
      "x' = [((SUBSET (1 .. 4)) \\cup {{9}}) -> {1}]",
      ["line 5, col 14 to line 5, col 52 of module M"],
    ],
    [
      "x' = [{1} -> ((SUBSET (1 .. 4)) \\cup {{9}})]",
      ["line 5, col 14 to line 5, col 52 of module M"],
    ],
    [
      "x' = [a : ((SUBSET (1 .. 4)) \\cap SUBSET (1 .. 5))]",
      ["line 5, col 14 to line 5, col 59 of module M"],
    ],
    ["x' = ((SUBSET (1 .. 4)) \\ {{9}}) \\X {1}", ["line 5, col 14 to line 5, col 47 of module M"]],
    [
      "x' = [((SUBSET (1 .. 4)) \\cup {{9}}) -> {1}] \\cup {1}",
      [
        "line 5, col 14 to line 5, col 61 of module M",
        "line 5, col 14 to line 5, col 52 of module M",
      ],
    ],
    ["x' = {r.b : r \\in [a : ((SUBSET (1 .. 4)) \\cup {{9}}), b : {1}]}", undefined],
  ])(
    "adds no frame for a set operation inside a product that passes -maxSetSize, as TLC's toSetEnum doesn't catch the failure: %s",
    async (next, sources) => {
      const result = await checkSetBound(next, "TRUE");
      expect(result.failure?.message).toContain(
        "Attempted to construct a set with too many elements (>10).",
      );
      expect(formatFingerprintLines(result)).toEqual(sources);
    },
  );

  const COMBINE_BOUND_FAILURE = `${UNEXPECTED_EXCEPTION}Attempted to apply the operator overridden by the Java method\npublic static tlc2.value.impl.Value tlc2.module.TLC.CombineFcn(tlc2.value.impl.Value,tlc2.value.impl.Value),\nbut it produced the following error:\nAttempted to construct a set with too many elements (>10).`;

  it.each([
    ["[i \\in 1 .. 10 |-> 0] @@ (11 :> 0)", COMBINE_BOUND_FAILURE, [1, 1, 1]],
    ["[i \\in 1 .. 11 |-> 0] @@ (1 :> 0)", COMBINE_BOUND_FAILURE, [1, 1, 1]],
    ["[i \\in 1 .. 9 |-> 0] @@ [i \\in 9 .. 11 |-> 0]", COMBINE_BOUND_FAILURE, [1, 1, 1]],
    ["[i \\in 1 .. 10 |-> 0] @@ (10 :> 0)", undefined, [2, 2, 2]],
  ])(
    "bounds %s by -maxSetSize as TLC's CombineFcn adds the domain of f and then the new keys of g",
    async (combined, message, counts) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nInit == x = 0\nNext == x = 0 /\\ (${combined})[1] = 0 /\\ x' = 1\n====`,
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
        maxSetSize: 10,
      });
      expect([
        result.failure?.message,
        [result.generatedStates, result.distinctStates, result.depth],
      ]).toEqual([message, counts]);
    },
  );

  const BOUND_EXCEPTION =
    "TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a util.WrongInvocationException\n: Attempted to construct a set with too many elements (>10).";
  const EQUALITY_EXCEPTION =
    "TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: Attempted to check equality of the set {} with the value:\n1";
  const getRuntimeException = (reason: string) =>
    `TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: ${reason}`;
  const COMPARE_REASON = 'Attempted to compare string "a" with non-string:\n1';

  it.each([
    [
      "x' = x /\\ \\A e \\in (((SUBSET {1, 2}) \\ {{}}) \\cup SUBSET (1..3)) : TRUE",
      BOUND_EXCEPTION,
      [],
    ],
    ["x' = x /\\ \\A e \\in ((SUBSET (1..4)) \\ {{}}) : TRUE", BOUND_EXCEPTION, []],
    [
      "x' = Cardinality(CHOOSE e \\in ((SUBSET (1..4)) \\cap SUBSET (1..4)) : TRUE)",
      BOUND_EXCEPTION,
      [],
    ],
    [
      "x' = x /\\ \\A e \\in ({s \\in SUBSET (1..2) : s = 1} \\ {{}}) : TRUE",
      EQUALITY_EXCEPTION,
      [
        "Line 5, column 9 to line 5, column 72 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 72 in M",
        "Line 5, column 52 to line 5, column 56 in M",
      ],
    ],
    [
      "x' = Cardinality(CHOOSE e \\in ({s \\in SUBSET (1..2) : s = 1} \\cup SUBSET {}) : TRUE)",
      EQUALITY_EXCEPTION,
      [
        "Line 5, column 9 to line 5, column 92 in M",
        "Line 5, column 14 to line 5, column 92 in M",
        "Line 5, column 26 to line 5, column 91 in M",
        "Line 5, column 63 to line 5, column 67 in M",
      ],
    ],
    [
      "x' = x /\\ \\A e \\in (Nat \\cap Int) : TRUE",
      "TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: Attempted to enumerate S \\cap T when neither S:\nNat\nnor T:\nInt\nis enumerable",
      [
        "Line 5, column 9 to line 5, column 48 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 48 in M",
        "Line 5, column 29 to line 5, column 40 in M",
      ],
      "Attempted to enumerate S \\cap T when neither S:\nNat\nnor T:\nInt\nis enumerable",
    ],
  ])(
    "frames a set operation for a quantifier or CHOOSE only as TLC's elements() opens it: %s",
    async (next, message, callStack, reason?: string) => {
      const result = await checkSetBound(next, "TRUE");
      expect(result.failure?.message).toBe(message);
      expect(formatCallStackLines(result)).toEqual(callStack);
      expect(result.failure?.fingerprint?.reason).toBe(reason);
    },
  );

  it.each([
    [
      "x' = x /\\ \\E e \\in (({s \\in SUBSET (1..2) : s = 1} \\cup SUBSET {}) \\ {{}}) : TRUE",
      [
        "Line 5, column 9 to line 5, column 89 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 89 in M",
        "Line 5, column 53 to line 5, column 57 in M",
      ],
    ],
    [
      "x' \\in (({s \\in SUBSET (1..2) : s = 1} \\cup SUBSET {}) \\ {{}})",
      ["Line 5, column 9 to line 5, column 70 in M", "Line 5, column 41 to line 5, column 45 in M"],
    ],
    [
      "x' \\in UNION {{s \\in SUBSET (1..2) : s = 1}}",
      ["Line 5, column 9 to line 5, column 52 in M", "Line 5, column 46 to line 5, column 50 in M"],
    ],
    [
      "x' = x /\\ \\A e \\in UNION {{s \\in SUBSET (1..2) : s = 1}} : TRUE",
      [
        "Line 5, column 9 to line 5, column 71 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 71 in M",
        "Line 5, column 58 to line 5, column 62 in M",
      ],
    ],
    [
      "x' = CHOOSE e \\in UNION {{s \\in SUBSET (1..2) : s = 1}} : TRUE",
      [
        "Line 5, column 9 to line 5, column 70 in M",
        "Line 5, column 14 to line 5, column 70 in M",
        "Line 5, column 57 to line 5, column 61 in M",
      ],
    ],
  ])(
    "streams UNION S and a set operation outside their frames, as TLC's nextElement does: %s",
    async (next, callStack) => {
      const result = await checkSetBound(next, "TRUE");
      expect(result.failure?.message).toBe(EQUALITY_EXCEPTION);
      expect(formatCallStackLines(result)).toEqual(callStack);
      expect(result.failure?.fingerprint).toBeUndefined();
    },
  );

  it.each([
    [
      'x\' \\in ({1} \\cup SUBSET {1, "a"})',
      [
        "Line 5, column 9 to line 5, column 41 in M",
        "Line 5, column 17 to line 5, column 40 in M",
        "Line 5, column 26 to line 5, column 40 in M",
        "Line 5, column 33 to line 5, column 40 in M",
      ],
    ],
    [
      'x\' \\in (({1} \\X {1, "a"}) \\ {})',
      [
        "Line 5, column 9 to line 5, column 39 in M",
        "Line 5, column 17 to line 5, column 38 in M",
        "Line 5, column 18 to line 5, column 32 in M",
        "Line 5, column 25 to line 5, column 32 in M",
      ],
    ],
    [
      'x\' \\in ([{1} -> {1, "a"}] \\ {})',
      [
        "Line 5, column 9 to line 5, column 39 in M",
        "Line 5, column 17 to line 5, column 38 in M",
        "Line 5, column 17 to line 5, column 33 in M",
        "Line 5, column 25 to line 5, column 32 in M",
      ],
    ],
    [
      'x\' \\in ([a : {1, "a"}] \\ {})',
      [
        "Line 5, column 9 to line 5, column 36 in M",
        "Line 5, column 17 to line 5, column 35 in M",
        "Line 5, column 17 to line 5, column 30 in M",
        "Line 5, column 22 to line 5, column 29 in M",
      ],
    ],
    [
      'x\' \\in ({s \\in SUBSET {1, "a"} : TRUE} \\ {})',
      [
        "Line 5, column 9 to line 5, column 52 in M",
        "Line 5, column 17 to line 5, column 51 in M",
        "Line 5, column 24 to line 5, column 38 in M",
        "Line 5, column 31 to line 5, column 38 in M",
      ],
    ],
    [
      'x\' \\in (((SUBSET {1, "a"}) \\cup {}) \\ {})',
      [
        "Line 5, column 9 to line 5, column 49 in M",
        "Line 5, column 17 to line 5, column 48 in M",
        "Line 5, column 18 to line 5, column 42 in M",
        "Line 5, column 26 to line 5, column 33 in M",
      ],
    ],
    [
      'x\' = x /\\ \\A e \\in ((SUBSET {1, "a"}) \\ {}) : TRUE',
      [
        "Line 5, column 9 to line 5, column 58 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 58 in M",
        "Line 5, column 29 to line 5, column 50 in M",
        "Line 5, column 30 to line 5, column 44 in M",
        "Line 5, column 37 to line 5, column 44 in M",
      ],
    ],
    [
      'x\' = CHOOSE e \\in UNION {SUBSET {1, "a"}} : TRUE',
      [
        "Line 5, column 9 to line 5, column 56 in M",
        "Line 5, column 14 to line 5, column 56 in M",
        "Line 5, column 27 to line 5, column 49 in M",
        "Line 5, column 34 to line 5, column 48 in M",
        "Line 5, column 41 to line 5, column 48 in M",
      ],
    ],
  ])(
    "frames the operands that TLC's elements() opens for a set operation or UNION: %s",
    async (next, callStack) => {
      const result = await checkSetBound(next, "TRUE");
      expect(formatCallStackLines(result)).toEqual(callStack);
      expect(result.failure?.fingerprint?.reason).toBe(
        'Attempted to compare string "a" with non-string:\n1',
      );
    },
  );

  it("opens no operand of an empty S \\X T, as TLC's elements() does", async () => {
    const result = await checkSetBound("x' \\in (({1, \"a\"} \\X {}) \\ {}) \\/ x' = 1", "TRUE");
    expect([result.status, result.generatedStates, result.distinctStates]).toEqual([
      "success",
      3,
      2,
    ]);
  });

  it.each([
    [
      'x\' = CHOOSE e \\in SUBSET {1, "a"} : TRUE',
      [
        "Line 5, column 9 to line 5, column 48 in M",
        "Line 5, column 14 to line 5, column 48 in M",
        "Line 5, column 27 to line 5, column 41 in M",
        "Line 5, column 34 to line 5, column 41 in M",
      ],
    ],
    [
      'x\' = CHOOSE e \\in [{1, "a"} -> {0}] : TRUE',
      [
        "Line 5, column 9 to line 5, column 50 in M",
        "Line 5, column 14 to line 5, column 50 in M",
        "Line 5, column 27 to line 5, column 43 in M",
        "Line 5, column 28 to line 5, column 35 in M",
      ],
    ],
    [
      'x\' = CHOOSE e \\in ({1, "a"} \\X {0}) : TRUE',
      [
        "Line 5, column 9 to line 5, column 50 in M",
        "Line 5, column 14 to line 5, column 50 in M",
        "Line 5, column 28 to line 5, column 42 in M",
        "Line 5, column 28 to line 5, column 35 in M",
      ],
    ],
    [
      'x\' = CHOOSE e \\in [a : {1, "a"}] : TRUE',
      [
        "Line 5, column 9 to line 5, column 47 in M",
        "Line 5, column 14 to line 5, column 47 in M",
        "Line 5, column 27 to line 5, column 40 in M",
        "Line 5, column 32 to line 5, column 39 in M",
      ],
    ],
    [
      'x\' = CHOOSE e \\in ((SUBSET {1}) \\ {1, "a"}) : TRUE',
      [
        "Line 5, column 9 to line 5, column 58 in M",
        "Line 5, column 14 to line 5, column 58 in M",
        "Line 5, column 28 to line 5, column 50 in M",
        "Line 5, column 43 to line 5, column 50 in M",
      ],
    ],
  ])("fingerprints the domain of CHOOSE as TLC's normalize does: %s", async (next, callStack) => {
    const result = await checkSetBound(next, "TRUE");
    expect(formatCallStackLines(result)).toEqual(callStack);
    expect(result.failure?.fingerprint?.reason).toBe(
      'Attempted to compare string "a" with non-string:\n1',
    );
  });

  it.each([
    [
      'x\' = x /\\ \\A e \\in ((SUBSET SUBSET {1, "a"}) \\ {}) : TRUE',
      [
        "Line 5, column 9 to line 5, column 65 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 65 in M",
        "Line 5, column 29 to line 5, column 57 in M",
        "Line 5, column 30 to line 5, column 51 in M",
        "Line 5, column 37 to line 5, column 51 in M",
        "Line 5, column 44 to line 5, column 51 in M",
      ],
    ],
    [
      'x\' = x /\\ \\A e \\in ((SUBSET [a : {1, "a"}]) \\ {}) : TRUE',
      [
        "Line 5, column 9 to line 5, column 64 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 64 in M",
        "Line 5, column 29 to line 5, column 56 in M",
        "Line 5, column 30 to line 5, column 50 in M",
        "Line 5, column 37 to line 5, column 50 in M",
        "Line 5, column 42 to line 5, column 49 in M",
      ],
    ],
    [
      'x\' = x /\\ \\A e \\in ((SUBSET ({1} \\X {1, "a"})) \\ {}) : TRUE',
      [
        "Line 5, column 9 to line 5, column 67 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 67 in M",
        "Line 5, column 29 to line 5, column 59 in M",
        "Line 5, column 30 to line 5, column 53 in M",
        "Line 5, column 38 to line 5, column 52 in M",
        "Line 5, column 45 to line 5, column 52 in M",
      ],
    ],
    [
      'x\' = x /\\ \\A e \\in ((SUBSET [{1} -> {1, "a"}]) \\ {}) : TRUE',
      [
        "Line 5, column 9 to line 5, column 67 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 67 in M",
        "Line 5, column 29 to line 5, column 59 in M",
        "Line 5, column 30 to line 5, column 53 in M",
        "Line 5, column 37 to line 5, column 53 in M",
        "Line 5, column 45 to line 5, column 52 in M",
      ],
    ],
    [
      'x\' \\in ((SUBSET SUBSET {1, "a"}) \\cup {})',
      [
        "Line 5, column 9 to line 5, column 49 in M",
        "Line 5, column 17 to line 5, column 48 in M",
        "Line 5, column 25 to line 5, column 39 in M",
        "Line 5, column 32 to line 5, column 39 in M",
      ],
    ],
    [
      'x\' = x /\\ \\A e \\in ((SUBSET [a : SUBSET {1, "a"}]) \\ {}) : TRUE',
      [
        "Line 5, column 9 to line 5, column 71 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 71 in M",
        "Line 5, column 29 to line 5, column 63 in M",
        "Line 5, column 30 to line 5, column 57 in M",
        "Line 5, column 37 to line 5, column 57 in M",
        "Line 5, column 42 to line 5, column 56 in M",
        "Line 5, column 49 to line 5, column 56 in M",
      ],
    ],
  ])("frames the sets that TLC's size() sizes for SUBSET S: %s", async (next, callStack) => {
    const result = await checkSetBound(next, "TRUE");
    expect(result.failure?.message).toBe(getRuntimeException(COMPARE_REASON));
    expect(formatCallStackLines(result)).toEqual(callStack);
    expect(result.failure?.fingerprint?.reason).toBe(COMPARE_REASON);
  });

  it.each([
    [
      'x\' = x /\\ ~(((1..2) \\cup SUBSET {1, "a"}) \\subseteq {})',
      COMPARE_REASON,
      [
        "Line 5, column 9 to line 5, column 63 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 63 in M",
        "Line 5, column 21 to line 5, column 62 in M",
        "Line 5, column 22 to line 5, column 48 in M",
        "Line 5, column 34 to line 5, column 48 in M",
        "Line 5, column 41 to line 5, column 48 in M",
      ],
    ],
    [
      'x\' = x /\\ ~(((1..2) \\cup [{1, "a"} -> {1}]) \\subseteq {})',
      COMPARE_REASON,
      [
        "Line 5, column 9 to line 5, column 65 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 65 in M",
        "Line 5, column 21 to line 5, column 64 in M",
        "Line 5, column 22 to line 5, column 50 in M",
        "Line 5, column 34 to line 5, column 50 in M",
        "Line 5, column 35 to line 5, column 42 in M",
      ],
    ],
    [
      'x\' = x /\\ ~(((1..2) \\cup [a : SUBSET {1, "a"}]) \\subseteq {})',
      COMPARE_REASON,
      [
        "Line 5, column 9 to line 5, column 69 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 69 in M",
        "Line 5, column 21 to line 5, column 68 in M",
        "Line 5, column 22 to line 5, column 54 in M",
        "Line 5, column 34 to line 5, column 54 in M",
        "Line 5, column 39 to line 5, column 53 in M",
        "Line 5, column 46 to line 5, column 53 in M",
      ],
    ],
    [
      'x\' = x /\\ ((((1..2) \\cup SUBSET {1, "a"}) \\X {1}) # ({} \\X {1}))',
      COMPARE_REASON,
      [
        "Line 5, column 9 to line 5, column 72 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 20 to line 5, column 71 in M",
        "Line 5, column 21 to line 5, column 56 in M",
        "Line 5, column 22 to line 5, column 48 in M",
        "Line 5, column 34 to line 5, column 48 in M",
        "Line 5, column 41 to line 5, column 48 in M",
      ],
    ],
    [
      'x\' = x /\\ ([{1} -> ((1..2) \\cup SUBSET {1, "a"})] # [{1} -> {}])',
      COMPARE_REASON,
      [
        "Line 5, column 9 to line 5, column 72 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 20 to line 5, column 71 in M",
        "Line 5, column 20 to line 5, column 57 in M",
        "Line 5, column 29 to line 5, column 55 in M",
        "Line 5, column 41 to line 5, column 55 in M",
        "Line 5, column 48 to line 5, column 55 in M",
      ],
    ],
    [
      'x\' = x /\\ ([a : ((1..2) \\cup [{1, "a"} -> {1}])] # [a : {}])',
      COMPARE_REASON,
      [
        "Line 5, column 9 to line 5, column 68 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 20 to line 5, column 67 in M",
        "Line 5, column 20 to line 5, column 56 in M",
        "Line 5, column 26 to line 5, column 54 in M",
        "Line 5, column 38 to line 5, column 54 in M",
        "Line 5, column 39 to line 5, column 46 in M",
      ],
    ],
  ])(
    "opens both operands of S \\cup T before it streams either, as TLC's elements() does: %s",
    async (next, reason, callStack) => {
      const result = await checkSetBound(next, "TRUE");
      expect(result.failure?.message).toBe(getRuntimeException(reason));
      expect(formatCallStackLines(result)).toEqual(callStack);
      expect(result.failure?.fingerprint?.reason).toBe(reason);
    },
  );

  it.each([
    [
      "x' = {r \\in SUBSET {1, 2} : PrintT(r) /\\ (r # {2} \\/ 1 \\div 0 = 1)} \\cup {{9}}",
      ["{}", "{1}", "{2}"],
      [
        "Line 5, column 37 to line 5, column 74 in M",
        "Line 5, column 51 to line 5, column 73 in M",
        "Line 5, column 62 to line 5, column 73 in M",
        "Line 5, column 62 to line 5, column 69 in M",
      ],
    ],
    [
      "x' = {r \\in SUBSET {1, 2} : PrintT(r) /\\ (r # {2} \\/ 1 \\div 0 = 1)} \\cap SUBSET (1 .. 5)",
      ["{}", "{1}", "{2}"],
      [
        "Line 5, column 37 to line 5, column 74 in M",
        "Line 5, column 51 to line 5, column 73 in M",
        "Line 5, column 62 to line 5, column 73 in M",
        "Line 5, column 62 to line 5, column 69 in M",
      ],
    ],
    [
      "x' = Cardinality({r \\in SUBSET {1, 2} : PrintT(r) /\\ (r # {2} \\/ 1 \\div 0 = 1)} \\ {{9}})",
      ["{}", "{1}", "{2}"],
      [
        "Line 5, column 9 to line 5, column 96 in M",
        "Line 5, column 14 to line 5, column 96 in M",
        "Line 5, column 49 to line 5, column 86 in M",
        "Line 5, column 63 to line 5, column 85 in M",
        "Line 5, column 74 to line 5, column 85 in M",
        "Line 5, column 74 to line 5, column 81 in M",
      ],
    ],
    [
      "x' = UNION {{r \\in SUBSET {1, 2} : PrintT(r) /\\ (r # {2} \\/ 1 \\div 0 = 1)}, {{9}}}",
      ["{}", "{1}", "{2}"],
      [
        "Line 5, column 44 to line 5, column 81 in M",
        "Line 5, column 58 to line 5, column 80 in M",
        "Line 5, column 69 to line 5, column 80 in M",
        "Line 5, column 69 to line 5, column 76 in M",
      ],
    ],
    [
      "x' = UNION {{{9}} \\cup {r \\in SUBSET {1, 2} : PrintT(r) /\\ (r # {2} \\/ 1 \\div 0 = 1)}, {{8}}}",
      ["{}", "{1}", "{2}"],
      [
        "Line 5, column 55 to line 5, column 92 in M",
        "Line 5, column 69 to line 5, column 91 in M",
        "Line 5, column 80 to line 5, column 91 in M",
        "Line 5, column 80 to line 5, column 87 in M",
      ],
    ],
    [
      "x' = (UNION {{r \\in SUBSET {1, 2} : PrintT(r) /\\ (r # {2} \\/ 1 \\div 0 = 1)}, {{9}}}) \\cup {{8}}",
      ["{}", "{1}", "{2}"],
      [
        "Line 5, column 45 to line 5, column 82 in M",
        "Line 5, column 59 to line 5, column 81 in M",
        "Line 5, column 70 to line 5, column 81 in M",
        "Line 5, column 70 to line 5, column 77 in M",
      ],
    ],
    [
      "x' = UNION {UNION {{r \\in SUBSET {1, 2} : PrintT(r) /\\ (r # {2} \\/ 1 \\div 0 = 1)}, {{9}}}, {{8}}}",
      ["{}", "{1}", "{2}"],
      [
        "Line 5, column 51 to line 5, column 88 in M",
        "Line 5, column 65 to line 5, column 87 in M",
        "Line 5, column 76 to line 5, column 87 in M",
        "Line 5, column 76 to line 5, column 83 in M",
      ],
    ],
  ])(
    "evaluates a filter that fails inside a set operation once per conversion under coverage, as TLC does: %s",
    async (next, printed, callStack) => {
      const prints: string[] = [];
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, FiniteSets, TLC\nVARIABLE x\nInit == x = 0\nNext == ${next}\n====`,
        config: "INIT Init\nNEXT Next",
        coverage: 1,
        onPrint: (text) => prints.push(text),
      });
      expect(prints).toEqual(printed);
      expect(formatCallStackLines(result)).toEqual(callStack);
    },
  );

  it.each([
    [
      'x\' = x /\\ \\A e \\in ((1..20) \\cup SUBSET {1, "a"}) : TRUE',
      COMPARE_REASON,
      [
        "Line 5, column 9 to line 5, column 64 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 64 in M",
        "Line 5, column 29 to line 5, column 56 in M",
        "Line 5, column 42 to line 5, column 56 in M",
        "Line 5, column 49 to line 5, column 56 in M",
      ],
    ],
    [
      'x\' = x /\\ \\A e \\in ((1..20) \\cup [{1, "a"} -> {1}]) : TRUE',
      COMPARE_REASON,
      [
        "Line 5, column 9 to line 5, column 66 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 66 in M",
        "Line 5, column 29 to line 5, column 58 in M",
        "Line 5, column 42 to line 5, column 58 in M",
        "Line 5, column 43 to line 5, column 50 in M",
      ],
    ],
    [
      'x\' = x /\\ \\A e \\in ((1..20) \\cup ({1} \\X {1, "a"})) : TRUE',
      COMPARE_REASON,
      [
        "Line 5, column 9 to line 5, column 66 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 66 in M",
        "Line 5, column 29 to line 5, column 58 in M",
        "Line 5, column 43 to line 5, column 57 in M",
        "Line 5, column 50 to line 5, column 57 in M",
      ],
    ],
    [
      'x\' = CHOOSE e \\in ((1..20) \\cup SUBSET {1, "a"}) : TRUE',
      COMPARE_REASON,
      [
        "Line 5, column 9 to line 5, column 63 in M",
        "Line 5, column 14 to line 5, column 63 in M",
        "Line 5, column 28 to line 5, column 55 in M",
        "Line 5, column 41 to line 5, column 55 in M",
        "Line 5, column 48 to line 5, column 55 in M",
      ],
    ],
    [
      'x\' = x /\\ \\A e \\in ((1..5) \\cup ((6..12) \\cup SUBSET {1, "a"})) : TRUE',
      COMPARE_REASON,
      [
        "Line 5, column 9 to line 5, column 78 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 78 in M",
        "Line 5, column 29 to line 5, column 70 in M",
        "Line 5, column 42 to line 5, column 69 in M",
        "Line 5, column 55 to line 5, column 69 in M",
        "Line 5, column 62 to line 5, column 69 in M",
      ],
    ],
    [
      'x\' = x /\\ \\A e \\in ((1..20) \\cup {t \\in SUBSET {1, "a"} : TRUE}) : TRUE',
      COMPARE_REASON,
      [
        "Line 5, column 9 to line 5, column 79 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 79 in M",
        "Line 5, column 29 to line 5, column 71 in M",
        "Line 5, column 49 to line 5, column 63 in M",
        "Line 5, column 56 to line 5, column 63 in M",
      ],
    ],
    [
      'x\' = x /\\ \\A e \\in ((1..20) \\cup [{1} -> SUBSET {1, "a"}]) : TRUE',
      COMPARE_REASON,
      [
        "Line 5, column 9 to line 5, column 73 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 73 in M",
        "Line 5, column 29 to line 5, column 65 in M",
        "Line 5, column 42 to line 5, column 65 in M",
        "Line 5, column 50 to line 5, column 64 in M",
        "Line 5, column 57 to line 5, column 64 in M",
      ],
    ],
    [
      "x' = x /\\ \\A e \\in ((1..20) \\cup SUBSET Nat) : TRUE",
      "Attempted to compute the number of elements in the overridden value Nat.",
      [
        "Line 5, column 9 to line 5, column 59 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 59 in M",
        "Line 5, column 29 to line 5, column 51 in M",
        "Line 5, column 42 to line 5, column 51 in M",
      ],
    ],
  ])(
    "opens both operands of S \\cup T before it collects them past -maxSetSize, as TLC's elements() does: %s",
    async (next, reason, callStack) => {
      const result = await checkSetBound(next, "TRUE");
      expect(result.failure?.message).toBe(getRuntimeException(reason));
      expect(formatCallStackLines(result)).toEqual(callStack);
      expect(result.failure?.fingerprint?.reason).toBe(reason);
    },
  );

  it.each([
    [
      "x' \\in ([Nat -> {1}] \\ {})",
      "Attempted to enumerate a set of the form [D -> R],but the domain D:\nNat\ncannot be enumerated.",
      [
        "Line 5, column 9 to line 5, column 34 in M",
        "Line 5, column 17 to line 5, column 33 in M",
        "Line 5, column 17 to line 5, column 28 in M",
      ],
    ],
    [
      "x' \\in ([{1} -> Nat] \\ {})",
      "Attempted to enumerate a set of the form [D -> R],but the range R:\nNat\ncannot be enumerated.",
      [
        "Line 5, column 9 to line 5, column 34 in M",
        "Line 5, column 17 to line 5, column 33 in M",
        "Line 5, column 17 to line 5, column 28 in M",
      ],
    ],
    [
      "x' \\in ([a : Nat] \\ {})",
      "Attempted to enumerate a set of the form [l1 : v1, ..., ln : vn],\nbut can't enumerate the value of the `a' field:\nNat",
      [
        "Line 5, column 9 to line 5, column 31 in M",
        "Line 5, column 17 to line 5, column 30 in M",
        "Line 5, column 17 to line 5, column 25 in M",
      ],
    ],
    [
      "x' \\in ((Nat \\X {1}) \\ {})",
      "Attempted to enumerate a set of the form s1 \\X s2 ... \\X sn,\nbut can't enumerate s0:\nNat",
      [
        "Line 5, column 9 to line 5, column 34 in M",
        "Line 5, column 17 to line 5, column 33 in M",
        "Line 5, column 18 to line 5, column 27 in M",
      ],
    ],
    [
      "x' = x /\\ \\E e \\in ([{1} -> Nat] \\ {}) : TRUE",
      "Attempted to enumerate a set of the form [D -> R],but the range R:\nNat\ncannot be enumerated.",
      [
        "Line 5, column 9 to line 5, column 53 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 53 in M",
        "Line 5, column 29 to line 5, column 45 in M",
        "Line 5, column 29 to line 5, column 40 in M",
      ],
    ],
    [
      "x' = x /\\ ~(((1..2) \\cup ({1} \\X Nat)) \\subseteq {})",
      "Attempted to enumerate a set of the form s1 \\X s2 ... \\X sn,\nbut can't enumerate s1:\nNat",
      [
        "Line 5, column 9 to line 5, column 60 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 60 in M",
        "Line 5, column 21 to line 5, column 59 in M",
        "Line 5, column 22 to line 5, column 45 in M",
        "Line 5, column 35 to line 5, column 44 in M",
      ],
    ],
  ])(
    "frames a component that can't be enumerated as TLC's elements() opens the set: %s",
    async (next, reason, callStack) => {
      const result = await checkSetBound(next, "TRUE");
      expect(result.failure?.message).toBe(getRuntimeException(reason));
      expect(formatCallStackLines(result)).toEqual(callStack);
      expect(result.failure?.fingerprint?.reason).toBe(reason);
    },
  );

  const INTERVAL_SIZE_REASON =
    "Size of interval value exceeds the maximum representable size (32bits): 0..2147483647.";

  it.each([
    [
      "x' = x /\\ ~(((1..2) \\cup SUBSET (0..2147483647)) \\subseteq {})",
      [
        "Line 5, column 9 to line 5, column 70 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 70 in M",
        "Line 5, column 21 to line 5, column 69 in M",
        "Line 5, column 22 to line 5, column 55 in M",
        "Line 5, column 34 to line 5, column 55 in M",
      ],
    ],
    [
      "x' = x /\\ \\A e \\in ((SUBSET (0..2147483647)) \\ {}) : TRUE",
      [
        "Line 5, column 9 to line 5, column 65 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 65 in M",
        "Line 5, column 29 to line 5, column 57 in M",
        "Line 5, column 30 to line 5, column 51 in M",
      ],
    ],
  ])(
    "sizes the interval under SUBSET S as TLC's elements() opens it: %s",
    async (next, callStack) => {
      const result = await checkSetBound(next, "TRUE");
      expect(result.failure?.message).toBe(getRuntimeException(INTERVAL_SIZE_REASON));
      expect(formatCallStackLines(result)).toEqual(callStack);
      expect(result.failure?.fingerprint?.reason).toBe(INTERVAL_SIZE_REASON);
    },
  );

  const PRINTED_FILTER = "{t \\in (1..3) \\X {0} : PrintT(t)}";
  const PRINTED_PASS = ["<<1, 0>>", "<<1, 0>>", "<<2, 0>>", "<<3, 0>>"];
  const PRINTED_RESETS = [
    "<<1, 0>>",
    "<<1, 0>>",
    "<<1, 0>>",
    "<<2, 0>>",
    "<<1, 0>>",
    "<<2, 0>>",
    "<<2, 0>>",
    "<<1, 0>>",
  ];
  const PRINTED_LATE_MATCH = [
    "<<1, 0>>",
    "<<2, 0>>",
    "<<3, 0>>",
    "<<1, 0>>",
    "<<2, 0>>",
    "<<3, 0>>",
  ];

  it.each([
    [`x' = Cardinality((1..2) \\cup [{1} -> ${PRINTED_FILTER}])`, PRINTED_PASS, PRINTED_PASS],
    [`x' = Cardinality((1..2) \\cup [a : ${PRINTED_FILTER}])`, PRINTED_PASS, PRINTED_PASS],
    [
      `x' = x /\\ ~(((1..2) \\cup [{1} -> ${PRINTED_FILTER}]) \\subseteq {})`,
      PRINTED_PASS.slice(0, 2),
      undefined,
    ],
    [
      `(TLCGet("level") = 1 /\\ x' \\in ((1..2) \\cup [{1} -> ${PRINTED_FILTER}])) \\/ (TLCGet("level") > 1 /\\ UNCHANGED x)`,
      PRINTED_PASS,
      undefined,
    ],
    [
      "x' = Cardinality((1..2) \\cup [{1, 2} -> {t \\in (1..2) \\X {0} : PrintT(t)}])",
      PRINTED_RESETS,
      PRINTED_RESETS,
    ],
    [
      "x' = Cardinality((1..2) \\cup [{1} -> {t \\in (1..3) \\X {0} : PrintT(t) /\\ t[1] = 3}])",
      PRINTED_LATE_MATCH,
      PRINTED_LATE_MATCH,
    ],
    [
      `x' = x /\\ \\E e \\in ({t \\in (1..2) \\X {0} : PrintT(t)} \\cup [{1} -> {u \\in (4..5) \\X {0} : PrintT(u)}]) : FALSE`,
      ["<<4, 0>>", "<<4, 0>>", "<<1, 0>>", "<<2, 0>>", "<<5, 0>>"],
      undefined,
    ],
  ])(
    "evaluates a filter under an operand of S \\cup T as TLC's enumerators do: %s",
    async (next, printed, trailingOutput) => {
      const lines: string[] = [];
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, FiniteSets, TLC\nVARIABLE x\nInit == x = 0\nNext == ${next}\n====`,
        config: "INIT Init\nNEXT Next",
        onPrint: (text) => lines.push(text),
      });
      expect([lines, result.failure?.trailingOutput]).toEqual([printed, trailingOutput]);
    },
  );

  const PRINTED_SELECTED = ["<<1, 0>>", "<<1, 0>>", "<<1, 0>>", "<<2, 0>>", "<<1, 0>>", "<<2, 0>>"];
  const PRINTED_CUP_RESETS = [
    "<<1, 0>>",
    "<<2, 0>>",
    "<<1, 0>>",
    "<<1, 0>>",
    "<<2, 0>>",
    "<<2, 0>>",
    "<<1, 0>>",
    "<<2, 0>>",
  ];
  const PRINTED_FILTER_RANGE = "{t \\in (1..2) \\X {0} : PrintT(t)}";
  const PRINTED_FILTER_PAIR = ["<<1, 0>>", "<<2, 0>>"];

  it.each([
    [
      `x' = x /\\ \\E e \\in [{1, 2} -> ${PRINTED_FILTER_RANGE} \\ {<<2, 0>>}] : FALSE`,
      PRINTED_SELECTED,
      undefined,
    ],
    [
      `x' = x /\\ \\E e \\in [{1, 2} -> ${PRINTED_FILTER_RANGE} \\cap ({1} \\X {0, 1})] : FALSE`,
      PRINTED_SELECTED,
      undefined,
    ],
    [
      `x' \\in [{1, 2} -> ${PRINTED_FILTER_RANGE} \\ {<<2, 0>>}]`,
      [...PRINTED_SELECTED, ...PRINTED_SELECTED],
      undefined,
    ],
    [
      `x' = x /\\ \\E e \\in [{1, 2} -> UNION {${PRINTED_FILTER_RANGE}}] : FALSE`,
      PRINTED_RESETS,
      undefined,
    ],
    [
      `x' = x /\\ \\E e \\in [{1, 2} -> ${PRINTED_FILTER_RANGE} \\cup {9}] : FALSE`,
      PRINTED_CUP_RESETS,
      PRINTED_CUP_RESETS,
    ],
    [
      `x' = x /\\ \\E f \\in [{1, 2} -> {t \\in (1..2) \\X {0} : t[1] > 1} \\cup {<<0, 0>>}] : PrintT(f) /\\ FALSE`,
      [
        "<<<<0, 0>>, <<0, 0>>>>",
        "<<<<0, 0>>, <<2, 0>>>>",
        "<<<<2, 0>>, <<0, 0>>>>",
        "<<<<2, 0>>, <<2, 0>>>>",
      ],
      undefined,
    ],
    [
      `LET P(t) == PrintT(t) IN x' = x /\\ \\E e \\in [{1, 2} -> {t \\in (1..2) \\X {0} : P(t)} \\ {<<2, 0>>}] : FALSE`,
      PRINTED_SELECTED,
      undefined,
    ],
    [
      `LET Filter(S, P(_)) == {t \\in S : P(t)} IN x' = x /\\ \\E e \\in [{1, 2} -> Filter((1..2) \\X {0}, LAMBDA t : PrintT(t)) \\ {<<2, 0>>}] : FALSE`,
      PRINTED_SELECTED,
      undefined,
    ],
    [
      `x' = x /\\ \\E e \\in [{1, 2} -> {h \\in [{1} -> {[s \\in SUBSET {1} |-> PrintT(s)]}] : h[1][{}]} \\ {}] : FALSE`,
      ["{}", "{}", "{}", "{}"],
      undefined,
    ],
  ])(
    "evaluates a filter under a component S \\cup T, S \\cap T, S \\ T or UNION S of [S -> T] as TLC's enumerators reset it: %s",
    async (next, printed, trailingOutput) => {
      const lines: string[] = [];
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, FiniteSets, TLC\nVARIABLE x\nInit == x = 0\nNext == ${next}\n====`,
        config: "INIT Init\nNEXT Next",
        onPrint: (text) => lines.push(text),
      });
      expect([lines, result.failure?.trailingOutput]).toEqual([printed, trailingOutput]);
    },
  );

  it("evaluates a filter under a component S \\ T of [S -> T] as TLC's enumerators reset it when its predicate prints through a LET operator that calls a definition", async () => {
    const lines: string[] = [];
    await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers, FiniteSets, TLC\nVARIABLE x\nShow(t) == PrintT(t)\nInit == x = 0\nNext == LET P(t) == Show(t) IN x' = x /\\ \\E e \\in [{1, 2} -> {t \\in (1..2) \\X {0} : P(t)} \\ {<<2, 0>>}] : FALSE\n====",
      config: "INIT Init\nNEXT Next",
      onPrint: (text) => lines.push(text),
    });
    expect(lines).toEqual(PRINTED_SELECTED);
  });

  it("fails where TLC's enumerator of S \\X T reaches a failure, past a pure filter that fails in a component S \\cup T", async () => {
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS Integers, FiniteSets, TLC\nVARIABLE x\nInit == x = 0\nNext == x' \\in (((1..2) \\cup {t \\in (1..2) \\X {0} : IF t[1] = 2 THEN 1 = "a" ELSE TRUE}) \\X SUBSET {1, "a"})\n====`,
      config: "INIT Init\nNEXT Next",
    });
    expect([
      result.failure?.fingerprint?.reason,
      result.failure?.fingerprint?.sources.map((source) => source.kind),
    ]).toEqual([
      'Attempted to compare string "a" with non-string:\n1',
      ["Product", "Apply", "SetEnumeration"],
    ]);
  });

  it("fails where TLC's enumerator of S \\X T reaches a failure, before a filter that prints through a LET operator in a component S \\cup T", async () => {
    const lines: string[] = [];
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS Integers, FiniteSets, TLC\nVARIABLE x\nInit == x = 0\nNext == LET P(t) == PrintT(t) IN x' \\in (((1..2) \\cup {t \\in (1..2) \\X {0} : P(t) /\\ IF t[1] = 2 THEN 1 = "a" ELSE TRUE}) \\X SUBSET {1, "a"})\n====`,
      config: "INIT Init\nNEXT Next",
      onPrint: (text) => lines.push(text),
    });
    expect([
      lines,
      result.failure?.fingerprint?.reason,
      result.failure?.fingerprint?.sources.map((source) => source.kind),
    ]).toEqual([
      [],
      'Attempted to compare string "a" with non-string:\n1',
      ["Product", "Apply", "SetEnumeration"],
    ]);
  });

  const PRINTED_TWICE = [...PRINTED_FILTER_PAIR, ...PRINTED_FILTER_PAIR];
  const PRINTED_FUNCTION_SET_TWICE = [...PRINTED_PASS, ...PRINTED_PASS];

  it.each([
    [
      `x' = x /\\ \\E e \\in UNION {[{1} -> ${PRINTED_FILTER}], {1}} : FALSE`,
      PRINTED_FUNCTION_SET_TWICE,
      PRINTED_FUNCTION_SET_TWICE,
    ],
    [
      `x' = x /\\ \\E e \\in UNION {${PRINTED_FILTER_RANGE}, {t \\in (3..4) \\X {0} : PrintT(t)}} : FALSE`,
      ["<<3, 0>>", "<<4, 0>>", ...PRINTED_TWICE],
      undefined,
    ],
    [
      `LET F == ${PRINTED_FILTER_RANGE} IN x' = x /\\ {F, {<<9, 0>>}} = {{<<9, 0>>}, F} /\\ \\E e \\in F : FALSE`,
      [...PRINTED_TWICE, ...PRINTED_TWICE],
      undefined,
    ],
    [
      `x' = x /\\ \\E S \\in {${PRINTED_FILTER_RANGE}, {<<9, 0>>}} : S # {<<1, 0>>} /\\ \\E e \\in S : FALSE`,
      PRINTED_TWICE,
      undefined,
    ],
    [
      `x' = x /\\ \\E e \\in [a : UNION {${PRINTED_FILTER_RANGE}, {<<5, 0>>}}, b : {t \\in (1..2) : PrintT(t)} \\ {2}] : FALSE`,
      ["1", "2", ...PRINTED_TWICE],
      undefined,
    ],
    [`x' = {${PRINTED_FILTER_RANGE}, {<<9, 0>>}}`, [...PRINTED_TWICE, ...PRINTED_TWICE], undefined],
    [
      `LET P(t) == PrintT(t) IN x' = x /\\ \\E S \\in {{t \\in (1..2) \\X {0} : P(t)}, {<<9, 0>>}} : S # {<<1, 0>>} /\\ \\E e \\in S : FALSE`,
      PRINTED_TWICE,
      undefined,
    ],
  ])(
    "sorts a set literal that holds a filter only when TLC normalizes it, and converts the filter again where TLC's toSetEnum keeps nothing: %s",
    async (next, printed, trailingOutput) => {
      const lines: string[] = [];
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, FiniteSets, TLC\nVARIABLE x\nInit == x = 0\nNext == ${next}\n====`,
        config: "INIT Init\nNEXT Next",
        onPrint: (text) => lines.push(text),
      });
      expect([lines, result.failure?.trailingOutput]).toEqual([printed, trailingOutput]);
    },
  );

  it("normalizes [S -> T] after it streams a component S \\cup T, as TLC's toSetEnum does", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == x' = x /\\ \\E e \\in [{1, 2} -> {9} \\cup {t \\in (1..2) \\X {0} : t[1] > 0}] : FALSE\n====",
      config: "INIT Init\nNEXT Next",
    });
    expect([result.failure?.message, result.failure?.fingerprint]).toEqual([
      getRuntimeException("Attempted to compare the function <<1, 0>> with the value:\n9"),
      undefined,
    ]);
    expect(formatCallStackLines(result)).toEqual([
      "Line 5, column 9 to line 5, column 88 in M",
      "Line 5, column 9 to line 5, column 14 in M",
      "Line 5, column 19 to line 5, column 88 in M",
    ]);
  });

  it.each([
    [
      "x' = x /\\ [a |-> x] \\notin [{x} -> {1}]",
      'Attempted to check equality of integer 0 with non-integer:\n"a"',
      [
        "Line 5, column 9 to line 5, column 47 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 47 in M",
        "Line 5, column 36 to line 5, column 47 in M",
        "Line 5, column 37 to line 5, column 39 in M",
      ],
    ],
    [
      "x' = x /\\ [a |-> x] \\notin ([{x} -> {1}] \\cup {})",
      'Attempted to check equality of integer 0 with non-integer:\n"a"',
      [
        "Line 5, column 9 to line 5, column 57 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 57 in M",
        "Line 5, column 37 to line 5, column 56 in M",
        "Line 5, column 38 to line 5, column 40 in M",
      ],
    ],
    [
      'x\' = x /\\ [k \\in {x} |-> 1] \\notin [{"a"} -> {1}]',
      'Attempted to check equality of string "a" with non-string:\n0',
      [
        "Line 5, column 9 to line 5, column 57 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 57 in M",
        "Line 5, column 44 to line 5, column 57 in M",
        "Line 5, column 45 to line 5, column 49 in M",
      ],
    ],
    [
      'x\' = x /\\ [{x} -> {1}] \\subseteq [{"a"} -> {1}]',
      'Attempted to check equality of string "a" with non-string:\n0',
      [
        "Line 5, column 9 to line 5, column 55 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 55 in M",
        "Line 5, column 19 to line 5, column 30 in M",
        "Line 5, column 42 to line 5, column 55 in M",
        "Line 5, column 43 to line 5, column 47 in M",
      ],
    ],
  ])(
    "frames the domain of [S -> T] that membership compares, as TLC's SetOfFcnsValue#member does: %s",
    async (next, reason, callStack) => {
      const result = await checkSetBound(next, "TRUE");
      expect(result.failure?.message).toBe(getRuntimeException(reason));
      expect(formatCallStackLines(result)).toEqual(callStack);
      expect(result.failure?.fingerprint?.reason).toBe(reason);
    },
  );

  it.each([
    [
      'x\' = x /\\ [{x} -> {1}] # [{"a"} -> {1}]',
      [
        "Line 5, column 9 to line 5, column 47 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 47 in M",
        "Line 5, column 19 to line 5, column 30 in M",
        "Line 5, column 20 to line 5, column 22 in M",
      ],
    ],
    [
      'x\' = x /\\ [{1} -> {x}] # [{1} -> {"a"}]',
      [
        "Line 5, column 9 to line 5, column 47 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 47 in M",
        "Line 5, column 19 to line 5, column 30 in M",
        "Line 5, column 27 to line 5, column 29 in M",
      ],
    ],
    [
      'x\' = x /\\ [a : {x}] # [a : {"a"}]',
      [
        "Line 5, column 9 to line 5, column 41 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 41 in M",
        "Line 5, column 19 to line 5, column 27 in M",
        "Line 5, column 24 to line 5, column 26 in M",
      ],
    ],
    [
      'x\' = x /\\ {x} \\X {1} # {"a"} \\X {1}',
      [
        "Line 5, column 9 to line 5, column 43 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 43 in M",
        "Line 5, column 19 to line 5, column 28 in M",
        "Line 5, column 19 to line 5, column 21 in M",
      ],
    ],
    [
      'x\' = x /\\ SUBSET {x} # SUBSET {"a"}',
      [
        "Line 5, column 9 to line 5, column 43 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 43 in M",
        "Line 5, column 19 to line 5, column 28 in M",
        "Line 5, column 26 to line 5, column 28 in M",
      ],
    ],
  ])(
    "compares and frames each component of two [S -> T], [a : S], S \\X T or SUBSET S as TLC's equals does: %s",
    async (next, callStack) => {
      const reason = 'Attempted to check equality of integer 0 with non-integer:\n"a"';
      const result = await checkSetBound(next, "TRUE");
      expect(result.failure?.message).toBe(getRuntimeException(reason));
      expect(formatCallStackLines(result)).toEqual(callStack);
      expect(result.failure?.fingerprint?.reason).toBe(reason);
    },
  );

  it.each([
    [
      "x' = x /\\ <<0, 1>> \\in [a : ([a : 0..x, b : Nat] \\cap [{x} -> {}])]",
      "Attempted to check if non-record\n<<0, 1>>\nis in the set of records:\n[a: ([a: 0..0, b: Nat]) \\cap ({})]",
      [
        "Line 5, column 9 to line 5, column 75 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 75 in M",
        "Line 5, column 32 to line 5, column 75 in M",
      ],
    ],
    [
      'x\' = x /\\ <<1, x>> \\notin SUBSET ([a : {"a", "b"}, b : {"a", "b"}] \\ {x, 1})',
      'Attempted to check if the non-enumerable value\n<<1, 0>>\nis element of\nSUBSET (({[a |-> "a", b |-> "a"], [a |-> "a", b |-> "b"], [a |-> "b", b |-> "a"], [a |-> "b", b |-> "b"]}) \\ ({0, 1}))',
      [
        "Line 5, column 9 to line 5, column 84 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 84 in M",
        "Line 5, column 35 to line 5, column 84 in M",
      ],
    ],
  ])(
    "drops the frames of a set that fails to expand as an error message prints it, as TLC's toString swallows the failure: %s",
    async (next, reason, callStack) => {
      const result = await checkSetBound(next, "TRUE");
      expect(result.failure?.message).toBe(getRuntimeException(reason));
      expect(formatCallStackLines(result)).toEqual(callStack);
      expect(result.failure?.fingerprint?.reason).toBe(reason);
    },
  );

  const OVERRIDDEN_UNION_REASON =
    'Attempted to compare overridden value Nat with non-overridden value:\n{"a", "b"}';
  const NON_RECORD_REASON =
    "Attempted to check if non-record\n{}\nis in the set of records:\n{[a |-> 1, b |-> 1], [a |-> 2, b |-> 1]}";

  it.each([
    [
      'x\' = x /\\ \\E e \\in {1} \\X UNION {{"a", "b"}, Nat} : TRUE',
      OVERRIDDEN_UNION_REASON,
      [
        "Line 5, column 9 to line 5, column 64 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 64 in M",
        "Line 5, column 28 to line 5, column 57 in M",
        "Line 5, column 35 to line 5, column 57 in M",
        "Line 5, column 41 to line 5, column 57 in M",
      ],
    ],
    [
      'x\' = x /\\ \\E e \\in [a : UNION {{"a", "b"}, Nat}] : TRUE',
      OVERRIDDEN_UNION_REASON,
      [
        "Line 5, column 9 to line 5, column 63 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 63 in M",
        "Line 5, column 28 to line 5, column 56 in M",
        "Line 5, column 33 to line 5, column 55 in M",
        "Line 5, column 39 to line 5, column 55 in M",
      ],
    ],
    [
      "x' = x /\\ [a : ((SUBSET {x}) \\ [a : {1, 2}, b : {1}])] # [{1} -> {1}]",
      NON_RECORD_REASON,
      [
        "Line 5, column 9 to line 5, column 77 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 77 in M",
        "Line 5, column 19 to line 5, column 62 in M",
        "Line 5, column 25 to line 5, column 60 in M",
        "Line 5, column 40 to line 5, column 60 in M",
      ],
    ],
    [
      "x' = x /\\ \\E e \\in [a : ((SUBSET {x}) \\ [a : {1, 2}, b : {1}])] : TRUE",
      NON_RECORD_REASON,
      [
        "Line 5, column 9 to line 5, column 78 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 78 in M",
        "Line 5, column 28 to line 5, column 71 in M",
        "Line 5, column 34 to line 5, column 69 in M",
        "Line 5, column 49 to line 5, column 69 in M",
      ],
    ],
  ])(
    "frames a component whose emptiness check fails, as TLC's Value#isEmpty does: %s",
    async (next, reason, callStack) => {
      const result = await checkSetBound(next, "TRUE");
      expect(result.failure?.message).toBe(getRuntimeException(reason));
      expect(formatCallStackLines(result)).toEqual(callStack);
      expect(result.failure?.fingerprint?.reason).toBe(reason);
    },
  );

  it.each<[string, string, string[]]>([
    [
      '({1, "v"} \\X [{1} -> {}]) \\cup 1 = {}',
      'Attempted to compare string "v" with non-string:\n1',
      [
        "Line 5, column 9 to line 5, column 55 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 55 in M",
        "Line 5, column 19 to line 5, column 50 in M",
        "Line 5, column 20 to line 5, column 42 in M",
        "Line 5, column 20 to line 5, column 27 in M",
      ],
    ],
    [
      '([{1} -> {e \\in {{8, "z"}} : TRUE}] \\X {<<1>>, 1}) \\cup 1 = {}',
      'Attempted to compare string "z" with non-string:\n8',
      [
        "Line 5, column 9 to line 5, column 80 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 80 in M",
        "Line 5, column 19 to line 5, column 75 in M",
        "Line 5, column 20 to line 5, column 67 in M",
        "Line 5, column 20 to line 5, column 53 in M",
        "Line 5, column 36 to line 5, column 43 in M",
      ],
    ],
  ])(
    "sizes neither set of a union with -coverage when one can't be enumerated, as TLC's SetCupValue does: %s",
    async (next, reason, callStack) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == x' = 0 /\\ ${next}\n====`,
        config: "INIT Init\nNEXT Next",
        coverage: 1,
      });
      expect([result.failure?.message, formatCallStackLines(result)]).toEqual([
        getRuntimeException(reason),
        callStack,
      ]);
    },
  );

  it.each<[string, string[]]>([
    [
      "((UNION SUBSET UNION {1}) \\cap {1}) # {}",
      [
        "Line 5, column 9 to line 5, column 58 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 58 in M",
        "Line 5, column 20 to line 5, column 52 in M",
        "Line 5, column 50 to line 5, column 52 in M",
        "Line 5, column 21 to line 5, column 42 in M",
        "Line 5, column 27 to line 5, column 42 in M",
        "Line 5, column 34 to line 5, column 42 in M",
      ],
    ],
    [
      "({1} \\cap UNION SUBSET UNION {1}) # {}",
      [
        "Line 5, column 9 to line 5, column 56 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 56 in M",
        "Line 5, column 20 to line 5, column 50 in M",
        "Line 5, column 20 to line 5, column 22 in M",
        "Line 5, column 29 to line 5, column 50 in M",
        "Line 5, column 35 to line 5, column 50 in M",
        "Line 5, column 42 to line 5, column 50 in M",
      ],
    ],
    [
      "({1, 2} \\ UNION SUBSET UNION {1}) # {}",
      [
        "Line 5, column 9 to line 5, column 56 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 56 in M",
        "Line 5, column 20 to line 5, column 50 in M",
        "Line 5, column 20 to line 5, column 25 in M",
        "Line 5, column 29 to line 5, column 50 in M",
        "Line 5, column 35 to line 5, column 50 in M",
        "Line 5, column 42 to line 5, column 50 in M",
      ],
    ],
  ])(
    "frames a UNION under coverage when its base fails to convert: %s",
    async (next, callStack) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == x' = 0 /\\ ${next}\n====`,
        config: "INIT Init\nNEXT Next",
        coverage: 1,
      });
      expect(formatCallStackLines(result)).toEqual(callStack);
    },
  );

  it.each<[string, string[]]>([
    [
      '\\E e \\in {{2, "s"}} \\X ({{3, "t"}} \\X {1, 2}) : e = e',
      [
        "Line 5, column 9 to line 5, column 71 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 71 in M",
        "Line 5, column 29 to line 5, column 36 in M",
      ],
    ],
    [
      '\\E e \\in [g : {{2, "s"}}, h : {{3, "t"}} \\X {1, 2}] : e = e',
      [
        "Line 5, column 9 to line 5, column 77 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 77 in M",
        "Line 5, column 34 to line 5, column 41 in M",
      ],
    ],
    [
      '{0 : e \\in {{2, "s"}} \\X ({{3, "t"}} \\X {1, 2})} = {0}',
      [
        "Line 5, column 9 to line 5, column 72 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 72 in M",
        "Line 5, column 19 to line 5, column 66 in M",
        "Line 5, column 31 to line 5, column 38 in M",
      ],
    ],
  ])(
    "compares the first part of the outer elements before a product inside them, as TLC's toSetEnum does: %s",
    async (next, callStack) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == x' = 0 /\\ ${next}\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect([result.failure?.message, formatCallStackLines(result)]).toEqual([
        'TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: Attempted to compare string "s" with non-string:\n2',
        callStack,
      ]);
    },
  );

  it.each<[string, string[]]>([
    [
      '[e \\in ({{2, "s"}} \\X {1, 2}) |-> 1] # <<1>>',
      [
        "Line 5, column 9 to line 5, column 62 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 62 in M",
        "Line 5, column 28 to line 5, column 35 in M",
      ],
    ],
    [
      '[e \\in [a : {{2, "s"}}, b : {1, 2}] |-> 1] # <<1>>',
      [
        "Line 5, column 9 to line 5, column 68 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 68 in M",
        "Line 5, column 32 to line 5, column 39 in M",
      ],
    ],
    [
      '[e \\in [{{2, "s"}} -> {1, 2}] |-> 1] # <<1>>',
      [
        "Line 5, column 9 to line 5, column 62 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 62 in M",
        "Line 5, column 28 to line 5, column 35 in M",
      ],
    ],
    [
      '[e \\in ({{2, "s"}} \\X {1, 2}) \\cup {} |-> 1] # <<1>>',
      [
        "Line 5, column 9 to line 5, column 70 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 70 in M",
        "Line 5, column 28 to line 5, column 35 in M",
      ],
    ],
    [
      '[e \\in ({<<{2, "s"}>>} \\X {1, 2}) |-> 1] # <<1>>',
      [
        "Line 5, column 9 to line 5, column 66 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 66 in M",
        "Line 5, column 28 to line 5, column 39 in M",
        "Line 5, column 30 to line 5, column 37 in M",
      ],
    ],
  ])(
    "sorts the keys of a function over a product as it converts it, as TLC's FcnLambdaValue#toFcnRcd does: %s",
    async (next, callStack) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == x' = 0 /\\ ${next}\n====`,
        config: "INIT Init\nNEXT Next",
      });
      expect([result.failure?.message, formatCallStackLines(result)]).toEqual([
        getRuntimeException('Attempted to compare string "s" with non-string:\n2'),
        callStack,
      ]);
    },
  );

  it("evaluates a function's body before it sorts the domain, as TLC's FcnLambdaValue#toFcnRcd does", async () => {
    const result = await check({
      source:
        '---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == x\' = 0 /\\ [e \\in ({{2, "s"}} \\X ([{1} -> {1}] \\X {1, 2})) |-> 1 + e] # 1\n====',
      config: "INIT Init\nNEXT Next",
    });
    expect([result.failure?.message, formatCallStackLines(result)]).toEqual([
      getRuntimeException(
        "Attempted to apply the operator overridden by the Java method\npublic static tlc2.value.impl.IntValue tlc2.module.Integers.Plus(tlc2.value.impl.IntValue,tlc2.value.impl.IntValue),\nbut it produced the following error:\nCannot cast tlc2.value.impl.TupleValue to tlc2.value.impl.IntValue",
      ),
      [
        "Line 5, column 9 to line 5, column 80 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 80 in M",
        "Line 5, column 71 to line 5, column 75 in M",
      ],
    ]);
  });

  it("frames only the product whose sort fails as TLC prints it, as SetOfTuplesValue#toString does", async () => {
    const result = await check({
      source:
        '---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == x\' = 0 /\\ 1 \\in ({1} \\X [{1} -> {{4, "u"}}] \\X {1, 2})\n====',
      config: "INIT Init\nNEXT Next",
    });
    expect([result.failure?.message, formatCallStackLines(result)]).toEqual([
      'TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.RuntimeException\n: Attempted to compare string "u" with non-string:\n4',
      [
        "Line 5, column 9 to line 5, column 62 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 62 in M",
        "Line 5, column 26 to line 5, column 61 in M",
        "Line 5, column 42 to line 5, column 49 in M",
      ],
    ]);
  });

  it.each<[string, string[]]>([
    [
      "({<<1>>} \\cap UNION SUBSET (1..2)) # {}",
      [
        "Line 5, column 9 to line 5, column 57 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 57 in M",
        "Line 5, column 20 to line 5, column 51 in M",
        "Line 5, column 20 to line 5, column 26 in M",
        "Line 5, column 33 to line 5, column 51 in M",
        "Line 5, column 21 to line 5, column 25 in M",
      ],
    ],
    [
      "{{1}} \\subseteq UNION SUBSET {1, 2}",
      [
        "Line 5, column 9 to line 5, column 53 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 53 in M",
        "Line 5, column 19 to line 5, column 23 in M",
        "Line 5, column 35 to line 5, column 53 in M",
        "Line 5, column 20 to line 5, column 22 in M",
      ],
    ],
    [
      '[a |-> "a"] \\in [a : UNION SUBSET {1, 2}]',
      [
        "Line 5, column 9 to line 5, column 59 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 59 in M",
        "Line 5, column 35 to line 5, column 59 in M",
        "Line 5, column 40 to line 5, column 58 in M",
      ],
    ],
  ])(
    "frames a UNION under coverage when the value fails to compare with a member of its set: %s",
    async (next, callStack) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == x' = 0 /\\ ${next}\n====`,
        config: "INIT Init\nNEXT Next",
        coverage: 1,
      });
      expect(formatCallStackLines(result)).toEqual(callStack);
    },
  );

  it.each([
    [
      "{({{<<1>>, 0}} \\X {1}) \\cup [{1} -> {{<<2>>, 0}}]} = 2",
      [
        "Line 4, column 9 to line 4, column 13 in M",
        "Line 6, column 8 to line 6, column 61 in M",
        "Line 6, column 8 to line 6, column 57 in M",
        "Line 6, column 9 to line 6, column 56 in M",
        "Line 6, column 10 to line 6, column 28 in M",
        "Line 6, column 11 to line 6, column 20 in M",
      ],
    ],
    [
      "<<{e \\in ({{<<1>>, 0}} \\X {1}) : TRUE}>> = 2",
      [
        "Line 4, column 9 to line 4, column 13 in M",
        "Line 6, column 8 to line 6, column 51 in M",
        "Line 6, column 8 to line 6, column 47 in M",
        "Line 6, column 18 to line 6, column 36 in M",
        "Line 6, column 19 to line 6, column 28 in M",
      ],
    ],
    [
      "{({{<<1>>, 0}} \\X {1}) \\ {}} = 2",
      [
        "Line 4, column 9 to line 4, column 13 in M",
        "Line 6, column 8 to line 6, column 39 in M",
        "Line 6, column 8 to line 6, column 35 in M",
        "Line 6, column 9 to line 6, column 34 in M",
        "Line 6, column 10 to line 6, column 28 in M",
        "Line 6, column 11 to line 6, column 20 in M",
      ],
    ],
  ])(
    "frames the operand of %s that can't be printed once the elements can't, as TLC's toString does",
    async (invariant, frames) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x = 0\nNext == UNCHANGED x\nInv == ${invariant}\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      });
      expect(formatCallStackLines(result)).toEqual(frames);
    },
  );

  it.each([
    [
      'x\' = x /\\ [a |-> x] \\notin SUBSET [{1} -> UNION {{1, "a"}, Nat}]',
      [
        "Line 5, column 9 to line 5, column 72 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 72 in M",
        "Line 5, column 36 to line 5, column 72 in M",
        "Line 5, column 43 to line 5, column 72 in M",
        "Line 5, column 51 to line 5, column 71 in M",
        "Line 5, column 57 to line 5, column 71 in M",
        "Line 5, column 58 to line 5, column 65 in M",
      ],
    ],
    [
      'x\' = x /\\ [a |-> 1] \\notin SUBSET [a : UNION {{1, "a"}, Nat}]',
      [
        "Line 5, column 9 to line 5, column 69 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 69 in M",
        "Line 5, column 36 to line 5, column 69 in M",
        "Line 5, column 43 to line 5, column 69 in M",
        "Line 5, column 48 to line 5, column 68 in M",
        "Line 5, column 54 to line 5, column 68 in M",
        "Line 5, column 55 to line 5, column 62 in M",
      ],
    ],
    [
      'x\' = x /\\ 1 \\notin SUBSET ({1} \\X UNION {{1, "a"}, Nat})',
      [
        "Line 5, column 9 to line 5, column 64 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 64 in M",
        "Line 5, column 28 to line 5, column 64 in M",
        "Line 5, column 36 to line 5, column 63 in M",
        "Line 5, column 43 to line 5, column 63 in M",
        "Line 5, column 49 to line 5, column 63 in M",
        "Line 5, column 50 to line 5, column 57 in M",
      ],
    ],
  ])(
    "frames each set an error message prints while printing it fails, as TLC's toString does: %s",
    async (next, callStack) => {
      const reason = 'Attempted to compare string "a" with non-string:\n1';
      const result = await checkSetBound(next, "TRUE");
      expect(result.failure?.message).toBe(getRuntimeException(reason));
      expect(formatCallStackLines(result)).toEqual(callStack);
      expect(result.failure?.fingerprint?.reason).toBe(reason);
    },
  );

  const INTEGER_REASON = 'Attempted to compare integer 1 with non-integer:\n"a"';
  const STRING_REASON = 'Attempted to compare string "a" with non-string:\n1';

  it.each([
    [
      'Seq({1}) = Seq({"a"})',
      INTEGER_REASON,
      [
        "Line 5, column 9 to line 5, column 39 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 39 in M",
        "Line 5, column 23 to line 5, column 25 in M",
      ],
    ],
    [
      'Seq({x}) = Seq({"a"})',
      'Attempted to compare integer 0 with non-integer:\n"a"',
      [
        "Line 5, column 9 to line 5, column 39 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 39 in M",
        "Line 5, column 23 to line 5, column 25 in M",
      ],
    ],
    [
      '{Seq({1}), Seq({"a"})} # {}',
      STRING_REASON,
      [
        "Line 5, column 9 to line 5, column 45 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 45 in M",
        "Line 5, column 19 to line 5, column 40 in M",
        "Line 5, column 34 to line 5, column 38 in M",
      ],
    ],
    [
      'Seq({1}) \\in {Seq({"a"})}',
      STRING_REASON,
      [
        "Line 5, column 9 to line 5, column 43 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 43 in M",
        "Line 5, column 32 to line 5, column 43 in M",
        "Line 5, column 37 to line 5, column 41 in M",
      ],
    ],
    [
      'Seq(Seq({1})) = Seq(Seq({"a"}))',
      INTEGER_REASON,
      [
        "Line 5, column 9 to line 5, column 49 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 49 in M",
        "Line 5, column 27 to line 5, column 29 in M",
      ],
    ],
    [
      "Seq({1}) = Seq(Nat)",
      "Attempted to compare the set {1} with the value:\nNat",
      [
        "Line 5, column 9 to line 5, column 37 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 37 in M",
        "Line 5, column 23 to line 5, column 25 in M",
      ],
    ],
    [
      '<<Seq({1})>> # <<Seq({"a"})>>',
      INTEGER_REASON,
      [
        "Line 5, column 9 to line 5, column 47 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 47 in M",
        "Line 5, column 19 to line 5, column 30 in M",
        "Line 5, column 25 to line 5, column 27 in M",
      ],
    ],
  ])(
    "compares the ranges of two Seq(S), as TLC's Sequences#compareTo does: x' = x /\\ %s",
    async (comparison, reason, callStack) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, Sequences, FiniteSets, TLC\nVARIABLE x\nInit == x = 0\nNext == x' = x /\\ ${comparison}\nInv == TRUE\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      });
      expect(result.failure?.message).toBe(getRuntimeException(reason));
      expect(formatCallStackLines(result)).toEqual(callStack);
      expect(result.failure?.fingerprint?.reason).toBe(reason);
    },
  );

  const RECORD_SET_ORDER_REASON = 'Attempted to compare integer 0 with non-integer:\n"a"';

  it.each([
    [
      'x\' = x /\\ \\E e \\in UNION {[a : {"a", "b"}], [a : {x, 1}]} : TRUE',
      RECORD_SET_ORDER_REASON,
      [
        "Line 5, column 9 to line 5, column 72 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 72 in M",
        "Line 5, column 28 to line 5, column 65 in M",
        "Line 5, column 34 to line 5, column 65 in M",
        "Line 5, column 53 to line 5, column 64 in M",
      ],
      RECORD_SET_ORDER_REASON,
    ],
    [
      'x\' = x /\\ UNION {[a : {"a", "b"}], [a : {x, 1}]} # {}',
      RECORD_SET_ORDER_REASON,
      [
        "Line 5, column 9 to line 5, column 61 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 61 in M",
        "Line 5, column 19 to line 5, column 56 in M",
        "Line 5, column 25 to line 5, column 56 in M",
        "Line 5, column 44 to line 5, column 55 in M",
      ],
      RECORD_SET_ORDER_REASON,
    ],
    [
      'x\' = x /\\ Cardinality(UNION {[a : {"a"}], [a : {x}]}) = 2',
      `Attempted to apply the operator overridden by the Java method\npublic static tlc2.value.impl.IntValue tlc2.module.FiniteSets.Cardinality(tlc2.value.impl.Value),\nbut it produced the following error:\n${RECORD_SET_ORDER_REASON}`,
      [
        "Line 5, column 9 to line 5, column 65 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 65 in M",
        "Line 5, column 19 to line 5, column 61 in M",
      ],
      undefined,
    ],
  ])(
    "orders two sets of records by their elements, as TLC's SetOfRcdsValue#compareTo does: %s",
    async (next, reason, callStack, fingerprintReason) => {
      const result = await checkSetBound(next, "TRUE");
      expect(result.failure?.message).toBe(getRuntimeException(reason));
      expect(formatCallStackLines(result)).toEqual(callStack);
      expect(result.failure?.fingerprint?.reason).toBe(fingerprintReason);
    },
  );

  const checkComparison = (comparison: string, onPrint?: (text: string) => void) =>
    check({
      source: `---- MODULE M ----\nEXTENDS Integers, FiniteSets, TLC\nVARIABLE x\nInit == x = 0\nNext == x' = x /\\ ${comparison}\nInv == TRUE\n====`,
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      onPrint,
    });

  it("orders two SUBSET S by their bases without enumerating them, as TLC's SubsetValue#compareTo does", async () => {
    const result = await checkComparison("{SUBSET (1..30), SUBSET (1..31)} # {}");
    expect(result.failure).toBeUndefined();
  });

  it.each([
    [
      '{SUBSET {x}, SUBSET {"a"}} # {}',
      'Attempted to compare string "a" with non-string:\n0',
      [
        "Line 5, column 9 to line 5, column 49 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 49 in M",
        "Line 5, column 19 to line 5, column 44 in M",
        "Line 5, column 32 to line 5, column 43 in M",
        "Line 5, column 39 to line 5, column 43 in M",
      ],
    ],
    [
      "{SUBSET Nat, SUBSET {1}} # {}",
      "Attempted to compare the set {1} with the value:\nNat",
      [
        "Line 5, column 9 to line 5, column 47 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 47 in M",
        "Line 5, column 19 to line 5, column 42 in M",
        "Line 5, column 32 to line 5, column 41 in M",
        "Line 5, column 39 to line 5, column 41 in M",
      ],
    ],
  ])(
    "frames the base two SUBSET S compare, as TLC's SubsetValue#compareTo does: x' = x /\\ %s",
    async (comparison, reason, callStack) => {
      const result = await checkComparison(comparison);
      expect(result.failure?.message).toBe(getRuntimeException(reason));
      expect(formatCallStackLines(result)).toEqual(callStack);
      expect(result.failure?.fingerprint?.reason).toBe(reason);
    },
  );

  it.each([
    [
      "(1..0) = (0..2147483647)",
      [
        "Line 5, column 9 to line 5, column 42 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 42 in M",
      ],
      undefined,
    ],
    [
      "(0..2147483647) # (1..2)",
      [
        "Line 5, column 9 to line 5, column 42 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 42 in M",
      ],
      undefined,
    ],
    [
      "LET S == 0..2147483647 IN S = S",
      [
        "Line 5, column 9 to line 5, column 49 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 49 in M",
        "Line 5, column 45 to line 5, column 49 in M",
      ],
      undefined,
    ],
    [
      "{0..2147483647, 1..2} # {}",
      [
        "Line 5, column 9 to line 5, column 44 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 44 in M",
        "Line 5, column 19 to line 5, column 39 in M",
      ],
      INTERVAL_SIZE_REASON,
    ],
    [
      "<<1..0>> = <<0..2147483647>>",
      [
        "Line 5, column 9 to line 5, column 46 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 46 in M",
        "Line 5, column 19 to line 5, column 26 in M",
      ],
      INTERVAL_SIZE_REASON,
    ],
    [
      "[1..2 -> {1}] = [0..2147483647 -> {1}]",
      [
        "Line 5, column 9 to line 5, column 56 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 56 in M",
        "Line 5, column 19 to line 5, column 31 in M",
      ],
      INTERVAL_SIZE_REASON,
    ],
    [
      "<<>> \\in [0..2147483647 -> {1}]",
      [
        "Line 5, column 9 to line 5, column 49 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 49 in M",
        "Line 5, column 28 to line 5, column 49 in M",
      ],
      INTERVAL_SIZE_REASON,
    ],
    [
      "\\E p \\in (0..2147483647) \\X {1} : TRUE",
      [
        "Line 5, column 9 to line 5, column 56 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 56 in M",
        "Line 5, column 28 to line 5, column 49 in M",
      ],
      INTERVAL_SIZE_REASON,
    ],
    [
      "\\E f \\in [0..2147483647 -> {1}] : TRUE",
      [
        "Line 5, column 9 to line 5, column 56 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 56 in M",
        "Line 5, column 28 to line 5, column 49 in M",
      ],
      INTERVAL_SIZE_REASON,
    ],
    [
      "\\E r \\in [a : 0..2147483647] : TRUE",
      [
        "Line 5, column 9 to line 5, column 53 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 53 in M",
        "Line 5, column 28 to line 5, column 46 in M",
      ],
      INTERVAL_SIZE_REASON,
    ],
  ])(
    "sizes an interval past 32 bits where TLC's IntervalValue#equals, compareTo or isEmpty does: x' = x /\\ %s",
    async (comparison, callStack, fingerprintReason) => {
      const result = await checkComparison(comparison);
      expect([
        result.failure?.message,
        formatCallStackLines(result),
        result.failure?.fingerprint?.reason,
        result.failure?.exitCode,
      ]).toEqual([getRuntimeException(INTERVAL_SIZE_REASON), callStack, fingerprintReason, 75]);
    },
  );

  it.each(["(1..2) # (0..2147483647)", "(0..2147483647) \\in SUBSET Int"])(
    "leaves an interval past 32 bits unsized where TLC does: x' = x /\\ %s",
    async (comparison) => {
      const result = await checkComparison(comparison);
      expect([result.failure, result.generatedStates, result.distinctStates]).toEqual([
        undefined,
        2,
        1,
      ]);
    },
  );

  it("applies a function to an interval past 32 bits without sizing it, as TLC's FcnRcdValue#select does", async () => {
    const result = await checkComparison("((1..2) :> 1)[0..2147483647] = 1");
    expect([result.failure?.message, formatCallStackLines(result)]).toEqual([
      getRuntimeException(
        "Attempted to apply function:\n(1..2 :> 1)\nto argument 0..2147483647, which is not in the domain of the function.",
      ),
      [
        "Line 5, column 9 to line 5, column 50 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 50 in M",
        "Line 5, column 19 to line 5, column 46 in M",
      ],
    ]);
  });

  const NAT_MEMBER_REASON = "Attempted to check if the value:\n<<1, 0>>\nis an element of Nat.";

  it.each([
    [
      "<<1, x>> \\notin {e \\in ({} \\cup Nat) : e # x}",
      "line 5, col 58 to line 5, col 62",
      [
        "Line 5, column 9 to line 5, column 63 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 63 in M",
        "Line 5, column 43 to line 5, column 53 in M",
      ],
    ],
    [
      "\\E s \\in {{e \\in ({} \\cup Nat) : e # x}} : <<1, x>> \\in s",
      "line 5, col 52 to line 5, col 56",
      [
        "Line 5, column 9 to line 5, column 75 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 75 in M",
        "Line 5, column 62 to line 5, column 75 in M",
        "Line 5, column 37 to line 5, column 47 in M",
      ],
    ],
  ])(
    "reports the base's failure under a filter's membership once the base frames it, as TLC's SetPredValue#member catches only an EvalException: x' = x /\\ %s",
    async (comparison, predicate, callStack) => {
      const result = await checkComparison(comparison);
      expect(result.failure?.message).toBe(
        getRuntimeException(
          `Cannot decide if element:\n<<1, 0>>\n is element of:\nNat\nand satisfies the predicate ${predicate} of module M`,
        ),
      );
      expect(formatCallStackLines(result)).toEqual(callStack);
      expect(result.failure?.fingerprint?.reason).toBe(NAT_MEMBER_REASON);
    },
  );

  const PRINTING_FILTER = 'LET Bad == {s \\in SUBSET {1, 2} : PrintT(<<"b", s>>) /\\ s # 1} IN';
  const UNEXPANDED_FILTER_REASON =
    "Attempted to check equality of the set {{s \\in {{}, {1}, {2}, {1, 2}} : <expression line 5, col 53 to line 5, col 79 of module M> }} with the value:\nSTRING";

  it("prints a set it compares with STRING as TLC's toString does, which leaves a filter that fails unexpanded", async () => {
    const printed: string[] = [];
    const result = await checkComparison(`${PRINTING_FILTER} {Bad} = STRING`, (text) =>
      printed.push(text),
    );
    expect(result.failure?.message).toBe(getRuntimeException(UNEXPANDED_FILTER_REASON));
    expect(result.failure?.fingerprint?.reason).toBe(UNEXPANDED_FILTER_REASON);
    expect([printed, result.failure?.trailingOutput]).toEqual([['<<"b", {}>>'], ['<<"b", {}>>']]);
  });

  it("keeps the call stack frozen at a failure an error message swallows, as TLC's CallStackTool does", async () => {
    const result = await checkComparison(`${PRINTING_FILTER} {Bad} = STRING`);
    expect(result.failure?.fingerprint?.reason).toBe(UNEXPANDED_FILTER_REASON);
    expect(formatCallStackLines(result)).toEqual([
      "Line 5, column 9 to line 5, column 98 in M",
      "Line 5, column 9 to line 5, column 14 in M",
      "Line 5, column 19 to line 5, column 98 in M",
      "Line 5, column 85 to line 5, column 98 in M",
      "Line 5, column 53 to line 5, column 79 in M",
      "Line 5, column 75 to line 5, column 79 in M",
    ]);
  });

  const SET_EQUALITY_REASON = "Attempted to check equality of the set {1} with the value:\n1";

  it.each([
    [
      "x' \\in (({1} \\X {s \\in SUBSET (1..2) : s = {} \\/ s = 1}) \\ {})",
      [
        "Line 5, column 9 to line 5, column 70 in M",
        "Line 5, column 48 to line 5, column 62 in M",
        "Line 5, column 58 to line 5, column 62 in M",
      ],
      undefined,
    ],
    [
      "x' \\in (([a : {s \\in SUBSET (1..2) : s = {} \\/ s = 1}]) \\cup {})",
      [
        "Line 5, column 9 to line 5, column 72 in M",
        "Line 5, column 46 to line 5, column 60 in M",
        "Line 5, column 56 to line 5, column 60 in M",
      ],
      undefined,
    ],
    [
      "x' \\in ([{1} -> {s \\in SUBSET (1..2) : s = {} \\/ s = 1}] \\ {})",
      [
        "Line 5, column 9 to line 5, column 70 in M",
        "Line 5, column 48 to line 5, column 62 in M",
        "Line 5, column 58 to line 5, column 62 in M",
      ],
      undefined,
    ],
    [
      "x' \\in ({1} \\X {s \\in SUBSET (1..2) : s = {} \\/ s = 1})",
      [
        "Line 5, column 9 to line 5, column 63 in M",
        "Line 5, column 47 to line 5, column 61 in M",
        "Line 5, column 57 to line 5, column 61 in M",
      ],
      undefined,
    ],
    [
      "x' = x /\\ \\E e \\in {t \\in ({1} \\X {s \\in SUBSET (1..2) : s = {} \\/ s = 1}) : TRUE} : TRUE",
      [
        "Line 5, column 9 to line 5, column 97 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 97 in M",
        "Line 5, column 66 to line 5, column 80 in M",
        "Line 5, column 76 to line 5, column 80 in M",
      ],
      undefined,
    ],
    [
      "x' \\in [{s \\in SUBSET (1..2) : s = {} \\/ s = 1} -> {1}]",
      [
        "Line 5, column 9 to line 5, column 63 in M",
        "Line 5, column 40 to line 5, column 54 in M",
        "Line 5, column 50 to line 5, column 54 in M",
      ],
      SET_EQUALITY_REASON,
    ],
  ])(
    "streams [S -> T], [a : S] and S \\X T outside their frames, as TLC's nextElement does: %s",
    async (next, callStack, reason) => {
      const result = await checkSetBound(next, "TRUE");
      expect(result.failure?.message).toBe(getRuntimeException(SET_EQUALITY_REASON));
      expect(formatCallStackLines(result)).toEqual(callStack);
      expect(result.failure?.fingerprint?.reason).toBe(reason);
    },
  );

  it.each([
    [
      "x' = x /\\ \\E e \\in ({1} \\X {s \\in SUBSET (1..2) : s = {} \\/ s = 1}) : TRUE",
      [
        "Line 5, column 9 to line 5, column 82 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 82 in M",
        "Line 5, column 59 to line 5, column 73 in M",
        "Line 5, column 69 to line 5, column 73 in M",
      ],
    ],
    [
      "x' = x /\\ \\E e \\in [{1} -> {s \\in SUBSET (1..2) : s = {} \\/ s = 1}] : TRUE",
      [
        "Line 5, column 9 to line 5, column 82 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 82 in M",
        "Line 5, column 59 to line 5, column 73 in M",
        "Line 5, column 69 to line 5, column 73 in M",
      ],
    ],
    [
      "x' = x /\\ \\E e \\in [a : {s \\in SUBSET (1..2) : s = {} \\/ s = 1}] : TRUE",
      [
        "Line 5, column 9 to line 5, column 79 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 79 in M",
        "Line 5, column 56 to line 5, column 70 in M",
        "Line 5, column 66 to line 5, column 70 in M",
      ],
    ],
    [
      "x' = CHOOSE e \\in ({1} \\X {s \\in SUBSET (1..2) : s = {} \\/ s = 1}) : TRUE",
      [
        "Line 5, column 9 to line 5, column 81 in M",
        "Line 5, column 14 to line 5, column 81 in M",
        "Line 5, column 58 to line 5, column 72 in M",
        "Line 5, column 68 to line 5, column 72 in M",
      ],
    ],
    [
      "x' = x /\\ \\E e \\in [a : {1}, b : {s \\in SUBSET (1..2) : s = {} \\/ s = 1}] : TRUE",
      [
        "Line 5, column 9 to line 5, column 88 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 88 in M",
        "Line 5, column 65 to line 5, column 79 in M",
        "Line 5, column 75 to line 5, column 79 in M",
      ],
    ],
    [
      "x' = x /\\ \\E e \\in [{1, 2} -> {s \\in SUBSET (1..2) : s = {} \\/ s = 1}] : TRUE",
      [
        "Line 5, column 9 to line 5, column 85 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 85 in M",
        "Line 5, column 62 to line 5, column 76 in M",
        "Line 5, column 72 to line 5, column 76 in M",
      ],
    ],
  ])(
    "collects [S -> T], [a : S] and S \\X T for a quantifier outside their frames, as TLC's toSetEnum does: %s",
    async (next, callStack) => {
      const result = await checkSetBound(next, "TRUE");
      expect(result.failure?.message).toBe(getRuntimeException(SET_EQUALITY_REASON));
      expect(formatCallStackLines(result)).toEqual(callStack);
      expect(result.failure?.fingerprint).toBeUndefined();
    },
  );

  it("streams S into UNION S past -maxSetSize, as TLC's UnionValue does", async () => {
    const result = await checkSetBound(
      "x' = Cardinality(UNION ((SUBSET {1}) \\cup ((SUBSET {2}) \\cup ((SUBSET {1}) \\cup ((SUBSET {2}) \\cup ((SUBSET {1}) \\cup SUBSET {2}))))))",
      "TRUE",
    );
    expect([result.status, result.generatedStates, result.distinctStates]).toEqual([
      "success",
      3,
      2,
    ]);
  });

  it.each([
    [
      "x' = x /\\ {UNION ((SUBSET (1..3)) \\cup SUBSET (1..3))} # {0}",
      [
        "Line 5, column 9 to line 5, column 68 in M",
        "Line 5, column 9 to line 5, column 14 in M",
        "Line 5, column 19 to line 5, column 68 in M",
        "Line 5, column 19 to line 5, column 62 in M",
        "Line 5, column 20 to line 5, column 61 in M",
      ],
      "Attempted to construct a set with too many elements (>10).",
    ],
    ["x' = x /\\ \\A e \\in UNION ((SUBSET (1..3)) \\cup SUBSET (1..3)) : TRUE", [], undefined],
  ])(
    "fails UNION S past -maxSetSize as TLC's UnionValue collects it: %s",
    async (next, callStack, reason) => {
      const result = await checkSetBound(next, "TRUE");
      expect(result.failure?.message).toBe(BOUND_EXCEPTION);
      expect(formatCallStackLines(result)).toEqual(callStack);
      expect(result.failure?.fingerprint?.reason).toBe(reason);
    },
  );

  it.each([
    ["x' \\in [a : {f \\in [1..2 -> 1..4] : TRUE}]", 273, 17],
    ["x' = [f \\in [1..2 -> 1..4] |-> 1]", 3, 2],
    [
      "x' = LET F[r \\in [a : 1..4, b : 1..4]] == IF r.a = 1 THEN 1 ELSE F[[a |-> 1, b |-> r.b]] IN F",
      3,
      2,
    ],
  ])(
    "streams the sets TLC's elements() enumerates past -maxSetSize: %s",
    async (next, generated, distinct) => {
      const result = await checkSetBound(next, "TRUE");
      expect([result.status, result.generatedStates, result.distinctStates]).toEqual([
        "success",
        generated,
        distinct,
      ]);
    },
  );

  it.each([
    [
      "\\A r \\in [a : SUBSET (1..40)] : TRUE",
      "Attempted to construct a set with too many elements (>1000000).",
    ],
    [
      "\\A f \\in [{1} -> SUBSET (1..40)] : TRUE",
      "Attempted to construct a set with too many elements (>1000000).",
    ],
    [
      "\\A r \\in [a : SUBSET (1..40), b : Nat] : TRUE",
      "Attempted to enumerate a set of the form [l1 : v1, ..., ln : vn],\nbut can't enumerate the value of the `b' field:\nNat",
    ],
    [
      "\\A r \\in {1} \\X (SUBSET (1..40)) \\X Nat : TRUE",
      "Attempted to enumerate a set of the form s1 \\X s2 ... \\X sn,\nbut can't enumerate s2:\nNat",
    ],
  ])(
    "streams SUBSET S into a product TLC collects, which fails before SUBSET S overflows: %s",
    async (assumption, message) => {
      const result = await checkModule(`ASSUME ${assumption}`);
      expect([result.status, result.violation?.message]).toEqual(["assumption-violation", message]);
    },
  );

  it("sizes the domain of a recursive function as TLC's FcnLambdaValue#toFcnRcd does, which bounds a filter by -maxSetSize", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers, FiniteSets\nVARIABLE x\nF[r \\in {s \\in [a : 1..4, b : 1..4] : TRUE}] == IF r.a = 1 THEN 1 ELSE F[[a |-> 1, b |-> r.b]]\nInit == x = 0\nNext == x' = F\n====",
      config: "INIT Init\nNEXT Next",
      maxSetSize: 10,
    });
    expect([
      result.failure?.message,
      formatCallStackLines(result),
      result.failure?.fingerprint,
      [result.generatedStates, result.distinctStates],
    ]).toEqual([
      "TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a util.WrongInvocationException\n: Attempted to construct a set with too many elements (>10).",
      [],
      undefined,
      [2, 1],
    ]);
  });

  it.each([
    ['{{"a"}, 1..2}', "3"],
    ['{{"a"}, 2..1}', "1"],
    ['{2..1, {"a"}}', "1"],
    ['{1..2} \\cup {{"a"}}', "3"],
  ])(
    "sorts the set that TLC compares with an interval of another size as it sorts %s",
    async (sets, element) => {
      const result = await checkModule(`ASSUME {set \\in ${sets} : ${element} \\in set} = {}`);
      expect(result.violation?.message ?? result.failure?.message).toContain(
        `Attempted to compare integer ${element} with non-integer:\n"a"`,
      );
    },
  );

  it.each([
    ["names itself", "IF depth = 0 THEN key ELSE table[depth - 1][key]"],
    ["doesn't", "key"],
  ])(
    "evaluates the function a recursive function returns at once, as SANY makes only the definition recursive, when its body %s",
    async (_description, body) => {
      const printed: string[] = [];
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\ntable[depth \\in Nat] == [key \\in {1, 2} |-> IF PrintT(<<depth, key>>) THEN ${body} ELSE 0]\nASSUME PrintT(<<DOMAIN table[0], PrintT("after")>>)\nInit == x = 0\nNext == x' = x\n====`,
        config: "INIT Init\nNEXT Next",
        onPrint: (line) => printed.push(line),
      });
      expect([result.status, printed]).toEqual([
        "success",
        ["<<0, 1>>", "<<0, 2>>", '"after"', "<<{1, 2}, TRUE>>"],
      ]);
    },
  );

  it("reports the failing body of the function a recursive function returns, as TLC's FcnLambdaValue#toFcnRcd does", async () => {
    const result = await checkModule(
      'ASSUME LET table[depth \\in Nat] == [key \\in {"a"} |-> IF depth = 0 THEN key \\in 0..3 ELSE table[depth - 1][key]] IN DOMAIN table[1] = {"a"}',
    );
    expect([result.status, result.failure?.message ?? result.violation?.message]).toEqual([
      "assumption-violation",
      'Attempted to check if the value:\n"a"\nis in the integer interval 0..3',
    ]);
  });

  it("replays a specification the configuration replaces with a constant, as TLC's defns holds the substitute's definition", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nVARIABLE x\nSpec == x = 0 /\\ [][x' = x]_x\nPair == <<1, 0>>\n====",
      config: "SPECIFICATION Spec\nCONSTANT Spec <- Pair",
    });
    expect([result.failure?.message, formatCallStackLines(result)]).toEqual([
      "In computing initial states, TLC expected a boolean expression,\nbut instead found <<1, 0>>.\nline 4, col 9 to line 4, col 16 of module M",
      ["Line 4, column 9 to line 4, column 16 in M"],
    ]);
  });

  it.each<[string, string, string, string[] | undefined]>([
    [
      'C = {m1, "s"}',
      "x \\in SUBSET C",
      'Evaluating invariant Inv failed.\nAttempted to check equality of string "s" with non-string:\n[a |-> 1]',
      undefined,
    ],
    [
      "C = {m1, 2, 1}",
      "x \\subseteq UNION {C, {}}",
      "Evaluating invariant Inv failed.\nAttempted to check equality of integer 2 with non-integer:\n[a |-> 1]",
      undefined,
    ],
    [
      'C = [M]{m1, "s"}',
      "x \\in SUBSET C",
      'Evaluating invariant Inv failed.\nAttempted to check equality of string "s" with non-string:\n[a |-> 1]',
      undefined,
    ],
    [
      'C = [M]{1, "s"}',
      "x \\in SUBSET {v \\in C : v = v}",
      'Attempted to compare string "s" with non-string:\n1',
      [
        "Line 6, column 9 to line 6, column 14 in M",
        "Line 8, column 8 to line 8, column 37 in M",
        "Line 8, column 14 to line 8, column 37 in M",
        "Line 8, column 21 to line 8, column 37 in M",
      ],
    ],
  ])(
    "reports the set that CONSTANT %s gives a definition unsorted and without a source in %s, as TLC does",
    async (assignment, invariant, message, callStack) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nCONSTANT m1\nC == {5}\nVARIABLE x\nInit == x = {}\nNext == x' = {[a |-> 1]}\nInv == ${invariant}\n====`,
        config: `CONSTANTS\nm1 = m1\n${assignment}\nINIT Init\nNEXT Next\nINVARIANT Inv`,
      });
      expect([
        result.failure?.message,
        result.failure?.fingerprint === undefined ? formatCallStackLines(result) : undefined,
      ]).toEqual([message, callStack]);
    },
  );

  it.each([
    [
      "a quantifier's bound",
      "\\A e \\in s : TRUE",
      "TLC encountered a non-enumerable quantifier bound\n5.\nline 7, col 15 to line 7, col 15 of module M",
    ],
    [
      "a CASE condition",
      "CASE s -> TRUE",
      "A non-boolean expression (an integer) was used as a condition of a CASE. line 7, col 11 to line 7, col 11 of module M",
    ],
    [
      "a filter's predicate",
      "{e \\in {1} : s} = {}",
      "Attempted to evaluate an expression of form {x \\in S : P(x)} when P was an integer.\nline 7, col 19 to line 7, col 19 of module M",
    ],
    [
      "a lazy filter's predicate",
      "1 \\in {e \\in Nat : s}",
      "The evaluation of predicate line 7, col 25 to line 7, col 25 of module M yielded non-Boolean value.",
    ],
    [
      "a lazy function's body",
      "[e \\in Nat |-> s][-1] = 1",
      "In applying the function\n[e \\in Nat |-> <expression line 7, col 21 to line 7, col 21 of module M>],\nthe first argument is:\n-1\nwhich is not in its domain.\n",
    ],
  ])(
    "names %s that an instance replaces by its place in the module of the instance, as TLC does",
    async (_operand, predicate, message) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\n---- MODULE B ----\nEXTENDS Integers\nVARIABLE s\nA == ${predicate}\n====\nI == INSTANCE B WITH s <- x\nInit == x = 5\nNext == x' = x\nInv == I!A\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      });
      expect(result.failure?.message).toBe(message);
    },
  );

  it.each([
    [
      "a quantifier's bound",
      "\\A e \\in Op(1) : TRUE",
      "TLC encountered a non-enumerable quantifier bound\n2.\nline 7, col 15 to line 7, col 19 of module M",
    ],
    [
      "a lazy function's body",
      "[e \\in Nat |-> Op(e)][-1] = 1",
      "In applying the function\n[e \\in Nat |-> <expression line 7, col 21 to line 7, col 25 of module M>],\nthe first argument is:\n-1\nwhich is not in its domain.\n",
    ],
    [
      "a lazy filter's predicate",
      "1 \\in {e \\in Nat : Op(e)}",
      "The evaluation of predicate line 7, col 25 to line 7, col 29 of module M yielded non-Boolean value.",
    ],
  ])(
    "names %s that calls an operator an instance replaces by a LAMBDA by the place of the call, as TLC does",
    async (_operand, predicate, message) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\n---- MODULE B ----\nEXTENDS Integers\nCONSTANT Op(_)\nA == ${predicate}\n====\nI == INSTANCE B WITH Op <- LAMBDA a : a + 1\nInit == x = 0\nNext == x' = x\nInv == I!A\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      });
      expect(result.failure?.message).toBe(message);
    },
  );

  it("names a function that an instance replaces by its place in the module of the instance when an EXCEPT misses its domain, as TLC does", async () => {
    const warnings: string[] = [];
    await check({
      source:
        "---- MODULE M ----\nVARIABLE x\n---- MODULE B ----\nVARIABLE s\nA == [s EXCEPT ![9] = 1] = s\n====\nI == INSTANCE B WITH s <- <<x>>\nInit == x = 0\nNext == x' = x\nInv == I!A\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      onProgress: (progress) => {
        if (progress.kind === "warning") warnings.push(progress.text);
      },
    });
    expect(warnings).toEqual([
      "The EXCEPT was applied to non-existing fields of the value at\nline 5, col 7 to line 5, col 7 of module M",
    ]);
  });
});
