import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  check,
  formatValue,
  parseModule,
  TlaConfigError,
  TlaEvaluationError,
  TlaSyntaxError,
} from "../../src";
import { createSanyError, UNEXPECTED_EXCEPTION } from "../../src/errors";
import { simulate } from "../../src/simulate";
import {
  checkFixture,
  formatCallStackLines,
  formatCoverage,
  getModuleLoader,
} from "./check-harness";

const DIRECTORY = join(import.meta.dirname, "../fixtures/instances");

const loadModule = getModuleLoader("instances");

const checkInstances = (configName: string, moduleName = "Instances") =>
  check({
    source: readFileSync(join(DIRECTORY, `${moduleName}.tla`), "utf8"),
    config: readFileSync(join(DIRECTORY, configName), "utf8"),
    loadModule,
  });

const SHADOWED_MODULES = new Map([
  [
    "N",
    "---- MODULE N ----\nEXTENDS Naturals, Sequences\nTwo == 2 + 2\nSmall == Nat \\cap {1}\nLength == Len(<<1, 2>>)\n====",
  ],
  ["Plus", "---- MODULE Plus ----\na + b == 99\n===="],
  ["Universe", "---- MODULE Universe ----\nCONSTANT Nat\n===="],
]);

const PRINTED_INSTANCE_MODULES = new Map([
  [
    "Pure4",
    "---- MODULE Pure4 ----\nEXTENDS Naturals\nCONSTANT c\nA == c + 1\nB == A + c\nA2(n) == c + n\nB2(n) == A2(n) + c\nE2 == c + c\n====",
  ],
  [
    "Pure3",
    "---- MODULE Pure3 ----\nEXTENDS Naturals\nCONSTANT c\nVARIABLE v\nGrd == c >= 0\nAct == v' = v + 1 /\\ Grd /\\ c >= 0\n====",
  ],
  [
    "Alias",
    "---- MODULE Alias ----\nEXTENDS Naturals\nCONSTANT c\nVARIABLE v\nVal == c + v\nAct == v' = Val /\\ c >= 0\n====",
  ],
]);

const ENABLED_MODULES = new Map([
  [
    "A",
    "---- MODULE A ----\nCONSTANT J\nVARIABLE w\nBase == INSTANCE B WITH K <- J, u <- w\nSame == Base!Same\n====",
  ],
  [
    "B",
    "---- MODULE B ----\nEXTENDS Integers\nCONSTANT K\nVARIABLE u\nPair == <<K, K>>\nStep == u' = u /\\ K = K\nMove(i) == u' = i /\\ K = K\nSame == ENABLED (u' = u /\\ K = K)\nPairs == ENABLED (u' = u /\\ Pair = Pair)\nSteps == ENABLED Step\nMoves == ENABLED (Move(1) /\\ Move(1))\nBoth == K = K /\\ ENABLED (u' = K /\\ u' = K)\n====",
  ],
]);

const ENABLED_INSTANCE = "I == INSTANCE B WITH K <- SUBSTITUTE, u <- x";

const createEnabledSource = (instance: string, invariant: string) =>
  `---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\n${instance}\nInit == x = 0\nNext == x' = (x + 1) % 3\nInv == ${invariant}\n====`;

const NESTED_CONSTANT_MODULES = new Map([
  [
    "L",
    "---- MODULE L ----\nEXTENDS Integers\nCONSTANT C\nTwice == <<C, C>>\nSame == C = C\nAdd(a) == C + a + C\n====",
  ],
  [
    "B",
    "---- MODULE B ----\nEXTENDS Integers\nCONSTANT K\nLib == INSTANCE L WITH C <- K\nMove == Lib!Twice = Lib!Twice\nPlus == Lib!Add(1) > 0\nLocal == LET Own == INSTANCE L WITH C <- K IN Own!Twice = Own!Twice\n====",
  ],
  [
    "A",
    "---- MODULE A ----\nEXTENDS Integers\nCONSTANT N\nBase == INSTANCE B WITH K <- N\nMove == Base!Move\n====",
  ],
]);

const PRINTED_INSTANCE = 'LET L == INSTANCE Pure4 WITH c <- IF PrintT(<<"c">>) THEN x ELSE 0 IN';

const PRINTED_PARAMETERIZED_INSTANCE =
  'LET L(k) == INSTANCE Pure4 WITH c <- IF PrintT(<<"c", k>>) THEN x + k ELSE 0 IN';

const OVERRIDDEN_MODULES = new Map([
  ["P", "---- MODULE P ----\nCONSTANT S\nNone == CHOOSE v \\in {1, 2} : v \\notin S\n===="],
  ["Q", "---- MODULE Q ----\nEXTENDS P\nval == None\n===="],
]);

const SELF_INSTANCING_MODULES = new Map([
  ["N", "---- MODULE N ----\nEXTENDS Naturals\nCONSTANT K\nD(a) == a + K\nE(a) == D(a) + 10\n===="],
  ["O", "---- MODULE O ----\nEXTENDS N\n===="],
]);

const DUPLICATE_VARIABLE_MODULES = new Map([
  ["P1", "---- MODULE P1 ----\nVARIABLE y\nf1 == y\n===="],
  ["P2", "---- MODULE P2 ----\nVARIABLE y\nf2 == y\n===="],
  ["M2", "---- MODULE M2 ----\nVARIABLE y, z\nI == INSTANCE Q WITH y <- z\n===="],
]);

const PRINTED_ACTION_INSTANCE =
  'LET L == INSTANCE Pure3 WITH c <- IF PrintT(<<"c">>) THEN 1 ELSE 0, v <- x IN';

const checkTheorem = (definitions: string, config: string) =>
  check({
    source: `---- MODULE M ----\nEXTENDS TLC\nCONSTANT c\nVARIABLE x\nI == INSTANCE Inner WITH k <- c\n${definitions}\nInit == x = 0\nNext == x' = x\n====`,
    config: `CONSTANT c = 1\n${config}`,
    loadModule: (name) =>
      name === "Inner"
        ? "---- MODULE Inner ----\nCONSTANT k\nTHEOREM Ta == ASSUME NEW y PROVE y = k\n===="
        : undefined,
  });

const THEOREM_LOCATION = "line 3, col 15 to line 3, col 38 of module Inner";

const checkShadowed = (unit: string, assumption: string, config = "") =>
  check({
    source: `---- MODULE M ----\n${unit}\nI == INSTANCE N\nASSUME ${assumption}\nVARIABLE x\nInit == x = 0\nNext == UNCHANGED x\n====`,
    config: `INIT Init\nNEXT Next\n${config}`,
    loadModule: (name) => SHADOWED_MODULES.get(name),
  });

const checkInstancedEnabled = (
  inner: string,
  substitution: string,
  maxSetSize: number | undefined,
  warnings: string[],
) =>
  check({
    source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLES x, y\n---- MODULE Hi ----\nEXTENDS Integers\nVARIABLES c, d\n${inner}\n====\nInit == x = 0 /\\ y = 0\nNext == x < 2 /\\ x' = x + 1 /\\ UNCHANGED y\nH == INSTANCE Hi WITH c <- ${substitution}, d <- y\nInv == H!Can\n====`,
    config: "INIT Init\nNEXT Next\nINVARIANT Inv\nCHECK_DEADLOCK FALSE",
    maxSetSize,
    onProgress: (progress) => {
      if (progress.kind === "warning") warnings.push(progress.text);
    },
  });

const getInstancedEnabledOutcome = async (
  inner: string,
  substitution: string,
  maxSetSize: number | undefined,
) => {
  const warnings: string[] = [];
  const result = await checkInstancedEnabled(inner, substitution, maxSetSize, warnings);
  return [result.status, result.violation?.trace.map((step) => step.state.x), warnings];
};

describe("INSTANCE matches TLC", () => {
  it.each([
    ["G!Foo!:!y = 10", ["success", undefined, []]],
    ["G!Foo!:!y = 11", ["invariant-violation", [0], []]],
    ["G!Bar(3)!:!y(4) = 13", ["invariant-violation", [0], []]],
  ])(
    "checks %s in each state, as TLC's getLevelBoundAppl takes the LET definition it selects, renamed by the substitution of y, for the variable y",
    async (invariant, expected) => {
      const constantInvariants: string[] = [];
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE y\nG == INSTANCE SelectionInner WITH x <- y\nInit == y = 0\nNext == y' = (y + 1) % 3\nInv == ${invariant}\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
        loadModule,
        onProgress: (progress) => {
          if (progress.kind === "constant-level-invariant") constantInvariants.push(progress.name);
        },
      });
      expect([
        result.status,
        result.violation?.trace.map((step) => step.state.y),
        constantInvariants,
      ]).toEqual(expected);
    },
  );

  it("substitutes constants and variables in named, parameterized, and unnamed instances", async () => {
    const result = await checkInstances("Instances.cfg");
    expect(result.status).toBe("success");
    expect([result.generatedStates, result.distinctStates, result.depth]).toEqual([244, 27, 4]);
  });

  it("substitutes TLC's infix operators for constant operators of the same name", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS TLC\nVARIABLE x\nINSTANCE Inner\nInit == x = Merged[2]\nNext == UNCHANGED x\n====",
      config: "INIT Init\nNEXT Next",
      loadModule: (name) =>
        name === "Inner"
          ? "---- MODULE Inner ----\nCONSTANTS _ @@ _, _ :> _\nMerged == (1 :> 1) @@ (2 :> 2)\n===="
          : undefined,
    });
    expect([result.status, result.distinctStates]).toEqual(["success", 1]);
  });

  it.each([
    ["{<<1, 2>>}", true],
    ["{<<1, 3>>}", false],
  ])(
    "evaluates SANY's built-in \\X that a LET instance substitutes as the product of its arguments, = %s holding: %s",
    async (product, isHolding) => {
      const result = await check({
        source: `---- MODULE M ----\nASSUME LET P == INSTANCE Inner WITH Op <- \\X IN P!Passed = ${product}\n====`,
        config: "",
        loadModule: (name) =>
          name === "Inner"
            ? "---- MODULE Inner ----\nCONSTANT Op(_, _)\nPassed == Op({1}, {2})\n===="
            : undefined,
      });
      expect(result.status === "success").toBe(isHolding);
    },
  );

  it("reads a definition that an instantiated module of only definitions names", async () => {
    const getStatus = async (source: string) =>
      (
        await check({
          source,
          config: "",
          loadModule: (name) =>
            name === "Inner" ? "---- MODULE Inner ----\nK == 1\nGet == K\n====" : undefined,
        })
      ).status;
    expect(await getStatus("---- MODULE M ----\nI == INSTANCE Inner\nASSUME I!Get = 1\n====")).toBe(
      "success",
    );
    expect(
      await getStatus(
        "---- MODULE M ----\n---- MODULE Nested ----\nK == 1\nGet == K\n====\nI == INSTANCE Nested\nASSUME I!Get = 1\n====",
      ),
    ).toBe("success");
  });

  it("evaluates a substitution once each time an instantiated operator is evaluated", async () => {
    const prints: string[] = [];
    const result = await checkFixture("instances", "SubstOnce", "SubstOnce", {
      loadModule,
      onPrint: (text) => prints.push(text),
    });
    expect(result.status).toBe("success");
    expect(result.generatedStates).toBe(3);
    expect(prints).toEqual([1, 2, 2, 1, 3, 3, 2].map((value) => `<<"eval", ${value}>>  ${value}`));
  });

  it.each([
    ["L!B in Next", `${PRINTED_INSTANCE} x' = x + 1 /\\ L!B > 0`, "TRUE", 2],
    ["L(0)!B in Next", `${PRINTED_PARAMETERIZED_INSTANCE} x' = x + 1 /\\ L(0)!B > 0`, "TRUE", 2],
    ["L!E2 in Next", `${PRINTED_INSTANCE} x' = x + 1 /\\ L!E2 >= 0`, "TRUE", 2],
    ["L!B twice in Next", `${PRINTED_INSTANCE} x' = x + 1 /\\ L!B > 0 /\\ L!B > 0`, "TRUE", 4],
    [
      "L(0)!B + L(1)!A in Next",
      `${PRINTED_PARAMETERIZED_INSTANCE} x' = x + 1 /\\ L(0)!B + L(1)!A > 0`,
      "TRUE",
      4,
    ],
    ["L!Act in Next", `${PRINTED_ACTION_INSTANCE} L!Act`, "TRUE", 4],
    [
      "L(0)!B2(1) in an invariant",
      "x' = x + 1",
      `${PRINTED_PARAMETERIZED_INSTANCE} L(0)!B2(1) > 0`,
      3,
    ],
    ["L!A + L!A in an invariant", "x' = x + 1", `${PRINTED_INSTANCE} L!A + L!A > 0`, 3],
    ["L!A + L!B in an invariant", "x' = x + 1", `${PRINTED_INSTANCE} L!A + L!B > 0`, 6],
    ["ENABLED L!Act in an invariant", "x' = x + 1", `${PRINTED_ACTION_INSTANCE} ENABLED L!Act`, 6],
    [
      "L!Grd /\\ ENABLED L!Act in an invariant",
      "x' = x + 1",
      `${PRINTED_ACTION_INSTANCE} L!Grd /\\ ENABLED L!Act`,
      9,
    ],
  ])(
    "evaluates a LET instance's substitute once per entry into an instanced definition for %s, as TLC's SubstInNode binds it",
    async (_name, next, inv, count) => {
      const prints: string[] = [];
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nNext == ${next}\nBound == x < 2\nInv == ${inv}\n====`,
        config: "INIT Init\nNEXT Next\nCONSTRAINT Bound\nINVARIANT Inv",
        loadModule: (name) => PRINTED_INSTANCE_MODULES.get(name),
        onPrint: (text) => prints.push(text),
      });
      expect([result.status, result.generatedStates, prints.length]).toEqual(["success", 3, count]);
    },
  );

  it.each([
    [ENABLED_INSTANCE, "I!Same", 4],
    [ENABLED_INSTANCE, "I!Pairs", 4],
    [ENABLED_INSTANCE, "I!Steps", 4],
    [ENABLED_INSTANCE, "I!Moves", 4],
    [ENABLED_INSTANCE, "I!Both", 7],
    ["", "LET I == INSTANCE B WITH K <- SUBSTITUTE, u <- x IN I!Same", 3],
    ["", "LET I == INSTANCE B WITH K <- SUBSTITUTE, u <- x IN I!Steps", 3],
    ["", "LET I == INSTANCE B WITH K <- SUBSTITUTE, u <- x IN I!Moves", 3],
    ["I == INSTANCE A WITH J <- SUBSTITUTE, w <- x", "I!Same", 4],
  ])(
    "evaluates a substitute once for the reads under ENABLED in %s %s, as TLC does",
    async (instance, invariant, count) => {
      const prints: string[] = [];
      const run = (substitute: string) =>
        check({
          source: createEnabledSource(
            instance.replace("SUBSTITUTE", substitute),
            invariant.replace("SUBSTITUTE", substitute),
          ),
          config: "INIT Init\nNEXT Next\nINVARIANT Inv",
          loadModule: (name) => ENABLED_MODULES.get(name),
          onPrint: (text) => prints.push(text),
        });
      const printed = await run('IF PrintT("k") THEN 3 ELSE 0');
      expect([printed.status, prints.length]).toEqual(["success", count]);
      const random = await run("RandomElement(1..1000000)");
      expect([random.status, random.distinctStates]).toEqual(["success", 3]);
    },
  );

  it.each([
    [ENABLED_INSTANCE, "I!Same"],
    ["", "LET I == INSTANCE B WITH K <- SUBSTITUTE, u <- x IN I!Same"],
  ])(
    "evaluates a substitute once for the reads under ENABLED in %s %s where a definition of a definition draws at random, as TLC does",
    async (instance, invariant) => {
      const result = await check({
        source: createEnabledSource(
          `Draw(a) == RandomElement(1..1000000) + a\nOuter(a) == Draw(a)\n${instance.replace("SUBSTITUTE", "Outer(1)")}`,
          invariant.replace("SUBSTITUTE", "Outer(1)"),
        ),
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
        loadModule: (name) => ENABLED_MODULES.get(name),
      });
      expect([result.status, result.distinctStates]).toEqual(["success", 3]);
    },
  );

  it.each([
    ["Move", "B WITH K", undefined, 4],
    ["Move", "B WITH K", 1, 4],
    ["Plus", "B WITH K", undefined, 2],
    ["Plus", "B WITH K", 1, 2],
    ["Local", "B WITH K", undefined, 4],
    ["Local", "B WITH K", 1, 4],
    ["Move", "A WITH N", undefined, 4],
    ["Move", "A WITH N", 1, 4],
  ])(
    "evaluates a substitute once where I!%s passes it on through INSTANCE %s with coverage %s, as TLC does",
    async (name, instance, coverage, count) => {
      const prints: string[] = [];
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nI == INSTANCE ${instance} <- IF PrintT("k") THEN x + 1 ELSE 0\nInit == x = 0\nNext == I!${name} /\\ x' = (x + 1) % 2\n====`,
        config: "INIT Init\nNEXT Next",
        coverage,
        loadModule: (module) => NESTED_CONSTANT_MODULES.get(module),
        onPrint: (text) => prints.push(text),
      });
      expect([result.status, result.generatedStates, prints.length]).toEqual(["success", 3, count]);
    },
  );

  it.each([
    ["Mine", "I == INSTANCE B WITH K <- Own", "I!Same", 5],
    ["Pair", "I == INSTANCE B WITH K <- Own", "I!Same", 9],
    ["<<K, Mine>>", "I == INSTANCE B WITH K <- Own", "I!Same", 9],
    ["K", "I == INSTANCE B WITH K <- Alias", "I!Same", 5],
    ["K", "", "LET I == INSTANCE B WITH K <- Alias IN I!Same", 5],
    ["K", "", "LET I == INSTANCE B WITH K <- N IN I!Same", 5],
    ["K", "", "LET I == INSTANCE L WITH C <- N IN I!Twice = I!Twice", 5],
  ])(
    "evaluates a substitute once where B passes %s on and M has %s %s, as TLC does",
    async (passed, instance, action, count) => {
      const modules = new Map([
        ["L", "---- MODULE L ----\nCONSTANT C\nTwice == <<C, C>>\n===="],
        [
          "B",
          `---- MODULE B ----\nCONSTANT K\nMine == K\nPair == <<K, Mine>>\nLib == INSTANCE L WITH C <- ${passed}\nSame == Lib!Twice = Lib!Twice\n====`,
        ],
      ]);
      const prints: string[] = [];
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, TLC\nCONSTANT N\nVARIABLE x\nOwn == IF PrintT("k") THEN x + 1 ELSE 0\nAlias == Own\nBig == IF PrintT("k") THEN 3 ELSE 0\n${instance}\nInit == x = 0\nNext == ${action} /\\ x' = (x + 1) % 2\n====`,
        config: "CONSTANT N <- Big\nINIT Init\nNEXT Next",
        loadModule: (name) => modules.get(name),
        onPrint: (text) => prints.push(text),
      });
      expect([result.status, result.generatedStates, prints.length]).toEqual(["success", 3, count]);
    },
  );

  it.each([
    ["I == INSTANCE B WITH K <- Own", "I!Move"],
    ["", "LET I == INSTANCE B WITH K <- Own IN I!Move"],
    ["I == INSTANCE A WITH N <- Own", "I!Move"],
    [
      "---- MODULE D ----\nCONSTANT N\nBase == INSTANCE B WITH K <- N\nPass == Base!Move\n====\nI == INSTANCE D WITH N <- Own",
      "I!Pass",
    ],
  ])(
    "evaluates a substitute once where M extends B and also has %s and %s, as TLC does",
    async (instance, action) => {
      const prints: string[] = [];
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, TLC, B\nVARIABLE x\nOwn == IF PrintT("k") THEN x + 1 ELSE 0\n${instance}\nInit == x = 0\nNext == ${action} /\\ x' = (x + 1) % 2\n====`,
        config: "CONSTANT K = 2\nINIT Init\nNEXT Next",
        loadModule: (module) => NESTED_CONSTANT_MODULES.get(module),
        onPrint: (text) => prints.push(text),
      });
      expect([result.status, result.generatedStates, prints.length]).toEqual(["success", 3, 4]);
    },
  );

  it("counts each substitute a constant passes through on its way to an instance of an instance once, as TLC does", async () => {
    const modules = new Map([
      [
        "L",
        "---- MODULE L ----\nEXTENDS Integers\nCONSTANT C\nD == IF \\E i \\in 0..C : i = C THEN C ELSE 0\n====",
      ],
      [
        "B",
        "---- MODULE B ----\nEXTENDS Integers\nCONSTANT K\nVARIABLE u\nLib == INSTANCE L WITH C <- K\nMove == Lib!D # 77 /\\ u' = u\n====",
      ],
    ]);
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers\nCONSTANT K\nVARIABLE x\nI == INSTANCE B WITH u <- x, K <- K\nInit == x = 0\nNext == I!Move\n====",
      config: "CONSTANT K = 2\nINIT Init\nNEXT Next",
      coverage: 1,
      loadModule: (name) => modules.get(name),
    });
    expect(formatCoverage(result)?.at(-1)).toEqual([
      "line 5, col 35 to line 5, col 35 of module M: 1",
      "line 5, col 27 to line 5, col 27 of module M: 1",
      "line 6, col 9 to line 6, col 18 of module B: 2",
      "|line 6, col 9 to line 6, col 13 of module B: 1",
      "||line 5, col 29 to line 5, col 29 of module B: 1",
      "||line 4, col 6 to line 4, col 43 of module L: 1",
      "|||line 4, col 9 to line 4, col 29 of module L: 1",
      "||||line 4, col 25 to line 4, col 29 of module L: 3",
      "||||line 4, col 18 to line 4, col 21 of module L: 1",
      "|||line 4, col 36 to line 4, col 36 of module L: 1",
      "line 6, col 23 to line 6, col 28 of module B: 1",
    ]);
  });

  it.each(["D = D", "D = Sum(0)"])(
    "evaluates a LET instance's substitute once for the definitions that %s calls in an instanced module, as TLC does",
    async (body) => {
      const modules = new Map([
        [
          "L",
          `---- MODULE L ----\nEXTENDS Integers\nCONSTANT C\nD == C\nSum(a) == C + a\nSame == ${body}\n====`,
        ],
        [
          "B",
          "---- MODULE B ----\nEXTENDS Integers, TLC\nCONSTANT K\nSame == LET Lib == INSTANCE L WITH C <- K + RandomElement(1..1000000) IN Lib!Same\n====",
        ],
      ]);
      const result = await check({
        source:
          "---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nI == INSTANCE B WITH K <- x\nInit == x = 0\nNext == x' = (x + 1) % 3\nInv == I!Same\n====",
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
        loadModule: (name) => modules.get(name),
      });
      expect([result.status, result.distinctStates]).toEqual(["success", 3]);
    },
  );

  it.each([
    ["I!Same /\\ x' = (x + 1) % 3", 24],
    ["x' = (x + 1) % 3 /\\ I!Same", 3],
    ["IF I!Same THEN x' = (x + 1) % 3 ELSE x' = x", 3],
  ])(
    "evaluates a LET instance's substitute in an instanced module as often as TLC does where Next is %s",
    async (next, count) => {
      const modules = new Map([
        ["L", "---- MODULE L ----\nCONSTANT C\nD == <<C, C>>\nSame == D = D /\\ D = D\n===="],
        [
          "B",
          '---- MODULE B ----\nEXTENDS TLC\nCONSTANT K\nSame == LET Lib == INSTANCE L WITH C <- IF PrintT("i") THEN K ELSE 0 IN Lib!Same\n====',
        ],
      ]);
      const prints: string[] = [];
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nI == INSTANCE B WITH K <- x\nInit == x = 0\nNext == ${next}\n====`,
        config: "INIT Init\nNEXT Next",
        loadModule: (name) => modules.get(name),
        onPrint: (text) => prints.push(text),
      });
      expect([result.status, result.distinctStates, prints.length]).toEqual(["success", 3, count]);
    },
  );

  it("assigns the variable a LET instance substitutes in a fairness condition with coverage, as TLC's getVar follows the substitute", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x' = x + 1\nBound == x < 2\nSpec == Init /\\ [][Next]_x /\\ WF_x(LET L(k) == INSTANCE Alias WITH c <- k, v <- x IN L(1)!Act)\nProp == <>(x = 5)\n====",
      config: "SPECIFICATION Spec\nCONSTRAINT Bound\nPROPERTY Prop",
      coverage: 1,
      loadModule: (name) => PRINTED_INSTANCE_MODULES.get(name),
    });
    expect([result.status, result.generatedStates]).toEqual(["success", 3]);
  });

  it("evaluates a LET instance's substitute at each read under ENABLED with coverage, as TLC's Tool#enabled binds it uncached", async () => {
    const prints: string[] = [];
    const result = await check({
      source:
        '---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nNext == x\' = x + 1\nInv == LET L(k) == INSTANCE Alias WITH c <- IF PrintT(<<"c", k>>) THEN k ELSE 0, v <- x IN ENABLED (L(0)!Act /\\ L(1)!Act)\n====',
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      coverage: 1,
      loadModule: (name) => PRINTED_INSTANCE_MODULES.get(name),
      onPrint: (text) => prints.push(text),
    });
    expect([result.status, prints]).toEqual([
      "invariant-violation",
      ['<<"c", 0>>', '<<"c", 0>>', '<<"c", 1>>'],
    ]);
  });

  it.each([
    [
      "the root",
      '---- MODULE M ----\nEXTENDS TLC\nK == PrintT("K")\nLOCAL INSTANCE Inner\nL == PrintT("L")\nVARIABLE x\nInit == x = <<g, h, K>>\nNext == UNCHANGED x\n====',
      ['"g"', '"h"', '"K"', '"h"', '"g"', '"L"'],
    ],
    [
      "a module the root extends",
      '---- MODULE M ----\nEXTENDS TLC, Mid\nK == PrintT("K")\nVARIABLE x\nInit == x = <<m, K>>\nNext == UNCHANGED x\n====',
      ['"g"', '"h"', '"h"', '"g"', '"K"'],
    ],
  ])(
    "evaluates each definition a LOCAL INSTANCE of a parameter-free module in %s copies at startup, as SANY gives each its own OpDefNode",
    async (_place, source, expected) => {
      const prints: string[] = [];
      const result = await check({
        source,
        config: "INIT Init\nNEXT Next",
        loadModule: (name) =>
          name === "Inner"
            ? '---- MODULE Inner ----\nEXTENDS TLC\ng == PrintT("g")\nh == PrintT("h")\n===='
            : name === "Mid"
              ? "---- MODULE Mid ----\nLOCAL INSTANCE Inner\nm == 1\n===="
              : undefined,
        onPrint: (text) => prints.push(text),
      });
      expect(result.status).toBe("success");
      expect(prints).toEqual(expected);
    },
  );

  it("reads the value of its own copy of a definition a LOCAL INSTANCE names, while the instanced module reads the original, as TLC does", async () => {
    const prints: string[] = [];
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS TLC\nLOCAL INSTANCE Inner\nVARIABLE x\nInit == x = 0 /\\ PrintT(<<R, RM, R = RM>>)\nNext == UNCHANGED x\n====",
      config: "INIT Init\nNEXT Next",
      seed: 4n,
      loadModule: (name) =>
        name === "Inner"
          ? "---- MODULE Inner ----\nLOCAL INSTANCE TLC\nLOCAL INSTANCE Naturals\nR == RandomElement(1..1000000)\nRM == R\n===="
          : undefined,
      onPrint: (text) => prints.push(text),
    });
    expect(result.status).toBe("success");
    expect(prints).toEqual(["<<918715, 730610, FALSE>>"]);
  });

  it("overrides the root's copy of a definition a LOCAL INSTANCE names, but not the original the instanced module reads, as TLC does", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nLOCAL INSTANCE Inner\nVARIABLE x\nInit == x = <<D, E>>\nNext == UNCHANGED x\nInv == x = <<5, 2>>\n====",
      config: "CONSTANT D = 5\nINIT Init\nNEXT Next\nINVARIANT Inv",
      loadModule: (name) =>
        name === "Inner"
          ? "---- MODULE Inner ----\nLOCAL INSTANCE Naturals\nD == 1\nE == D + 1\n===="
          : undefined,
    });
    expect([result.status, result.generatedStates, result.distinctStates]).toEqual([
      "success",
      2,
      1,
    ]);
  });

  it("evaluates each definition a named instance of a parameter-free module copies at startup, as SANY gives each its own OpDefNode", async () => {
    const prints: string[] = [];
    const result = await check({
      source:
        '---- MODULE M ----\nEXTENDS TLC\nI == INSTANCE Inner\nK == PrintT("K")\nJ == INSTANCE Inner\nL == PrintT("L")\nVARIABLE x\nInit == x = <<I!g, J!h, K>>\nNext == UNCHANGED x\n====',
      config: "INIT Init\nNEXT Next",
      loadModule: (name) =>
        name === "Inner"
          ? '---- MODULE Inner ----\nEXTENDS TLC\ng == PrintT("g")\nh == PrintT("h")\n===='
          : undefined,
      onPrint: (text) => prints.push(text),
    });
    expect(result.status).toBe("success");
    expect(prints).toEqual(['"g"', '"h"', '"h"', '"g"', '"K"', '"h"', '"g"', '"L"']);
  });

  it.each([
    [
      "an enclosing module's definitions before its inner module's",
      'A == PrintT("A")\n---- MODULE P ----\nP1 == PrintT("P1")\n====\nC == PrintT("C")',
      ["A", "C", "P1"],
    ],
    [
      "inner modules in the order of SANY's context",
      '---- MODULE P ----\nP1 == PrintT("P1")\n====\n---- MODULE Q ----\nQ1 == PrintT("Q1")\n====',
      ["Q1", "P1"],
    ],
    [
      "an inner module's own inner module after it",
      '---- MODULE P ----\nP1 == PrintT("P1")\n---- MODULE Q ----\nQ1 == PrintT("Q1")\n====\nP2 == PrintT("P2")\n====',
      ["P1", "P2", "Q1"],
    ],
    [
      "an instance's copies before the instanced inner module's definitions",
      '---- MODULE P ----\nFoo == PrintT("Foo")\nBar == PrintT("Bar")\nBaz == PrintT("Baz")\n====\nI == INSTANCE P',
      ["Bar", "Baz", "Foo", "Foo", "Bar", "Baz"],
    ],
    [
      "no inner module of a module instanced with a parameter",
      "I == INSTANCE N WITH c <- 1",
      ["N1"],
    ],
    [
      "nothing of a module that only a LET instances with a parameter",
      "D == LET K == INSTANCE N WITH c <- 1 IN K!N1",
      [],
    ],
    [
      "nothing of a module that only a proof step instances with a parameter",
      "THEOREM TRUE\n<1>1. INSTANCE N WITH c <- 1\n<1>2. QED",
      [],
    ],
    [
      "what an inner module EXTENDS when it visits that module",
      '---- MODULE U ----\nUA == PrintT("UA")\n====\n---- MODULE V ----\nEXTENDS U\nVA == PrintT("VA")\n====',
      ["UA", "VA"],
    ],
    [
      "what an inner module EXTENDS through another",
      '---- MODULE U ----\nUA == PrintT("UA")\n====\n---- MODULE V ----\nEXTENDS U\nVA == PrintT("VA")\n====\n---- MODULE W ----\nEXTENDS V\nWA == PrintT("WA")\n====',
      ["UA", "VA", "WA"],
    ],
    [
      "a failing inner definition again in each module that EXTENDS it",
      '---- MODULE U ----\nUX == PrintT("UX") /\\ (CHOOSE n \\in {} : TRUE)\n====\n---- MODULE V ----\nEXTENDS U\nVA == PrintT("VA")\n====',
      ["UX", "VA", "UX"],
    ],
    [
      "a failing file definition again in each module that EXTENDS it",
      "---- MODULE W ----\nEXTENDS F\n====",
      ["FX", "FX"],
    ],
    [
      "no inherited definition of a module instanced with a parameter",
      '---- MODULE U ----\nCONSTANT u\nUA == PrintT("UA")\n====\n---- MODULE V ----\nEXTENDS U\nVA == PrintT("VA")\n====\nI == INSTANCE U WITH u <- 1',
      ["UA", "VA"],
    ],
    [
      "the inner modules but not the definitions an inner module EXTENDS from a module instanced with a parameter",
      "---- MODULE W ----\nEXTENDS N\n====\nI == INSTANCE N WITH c <- 1",
      ["N1", "P1"],
    ],
    [
      "a LET whose instance's definitions don't read a variable's substitute",
      '---- MODULE P ----\nVARIABLE v\nN2(a) == PrintT(a)\n====\nI == INSTANCE P WITH v <- x\nD == LET K == INSTANCE P WITH v <- x IN K!N2("D")',
      ["D"],
    ],
    [
      "no LET whose instance's definition reads a variable's substitute",
      '---- MODULE P ----\nVARIABLE v\nN2(a) == PrintT(a)\nFv == v\n====\nI == INSTANCE P WITH v <- x\nD == LET K == INSTANCE P WITH v <- x IN K!N2("D")',
      [],
    ],
  ])("evaluates %s at startup, as TLC does", async (_name, lines, expected) => {
    const prints: string[] = [];
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS TLC\nVARIABLE x\n${lines}\nInit == x = 0\nNext == UNCHANGED x\n====`,
      config: "INIT Init\nNEXT Next",
      loadModule: (name) =>
        name === "N"
          ? '---- MODULE N ----\nEXTENDS TLC\nCONSTANT c\nN1 == PrintT("N1")\n---- MODULE P ----\nP1 == PrintT("P1")\n====\n===='
          : name === "F"
            ? '---- MODULE F ----\nEXTENDS TLC\nFX == PrintT("FX") /\\ (CHOOSE n \\in {} : TRUE)\n===='
            : undefined,
      onPrint: (text) => prints.push(text),
    });
    expect([result.status, prints]).toEqual(["success", expected.map((text) => `"${text}"`)]);
  });

  it("checks a named instance of a module whose own instance substitutes an expression of the variable it substitutes, as TLC does", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\n---- MODULE Inner ----\nVARIABLE v\nGet == v\n====\n---- MODULE Mid ----\nVARIABLE v\nJ == INSTANCE Inner WITH v <- v + 0\nVal == J!Get\n====\nI == INSTANCE Mid WITH v <- x + 0\nInit == x = 0\nNext == x' = x\nInv == I!Val = 0\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
    });
    expect(result.status).toBe("success");
  });

  it.each([
    ["a constant that the configuration replaces", "N", "CONSTANT N <- Two", "Lib!Table[1]"],
    ["an expression", "N + 1", "CONSTANT N = 1", "Lib!Table[1]"],
    ["an expression, with nested functions", "N + 1", "CONSTANT N = 1", "Lib!Nested[1][0]"],
    ["an expression, with an infinite domain", "N + 1", "CONSTANT N = 1", "Lib!Endless[1]"],
    ["an expression, with a recursive function", "N + 1", "CONSTANT N = 1", "Lib!Sum[1]"],
    [
      "an expression, with a function that the instantiating module builds",
      "N + 1",
      "CONSTANT N = 1",
      "[i \\in 0..2 |-> Lib!Up(i)][1]",
    ],
  ])(
    "applies a function whose body calls an operator of a nested instance that substitutes %s, as TLC does",
    async (_title, substitute, constant, value) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers\nCONSTANT N\nVARIABLE x\nTwo == 2\n---- MODULE Inner ----\nEXTENDS Integers\nCONSTANT C\nUp(a) == a + C\nTable == [i \\in 0..2 |-> Up(i)]\nNested == [i \\in 0..1 |-> [j \\in 0..1 |-> Up(i + j)]]\nEndless == [i \\in Nat |-> Up(i)]\nSum[i \\in 0..1] == IF i = 0 THEN 1 ELSE Sum[i - 1] + Up(0)\n====\n---- MODULE Outer ----\nEXTENDS Integers\nCONSTANT K\nLib == INSTANCE Inner WITH C <- K\nValue == ${value}\n====\nI == INSTANCE Outer WITH K <- ${substitute}\nInit == x = 0\nNext == I!Value = 3 /\\ x' = x\n====`,
        config: `${constant}\nINIT Init\nNEXT Next`,
      });
      expect([result.status, result.generatedStates, result.distinctStates]).toEqual([
        "success",
        2,
        1,
      ]);
    },
  );

  it.each([
    [
      "substitutes the variable of the first extended module that declares it, not the second's, as TLC does",
      "P1, P2",
      "I == INSTANCE Q WITH y <- z\nInit == y = 1 /\\ z = 2\nNext == UNCHANGED <<y, z>>\nInv == I!val = <<2, 1, 2>>",
    ],
    [
      "substitutes the variable of the first extended module that declares it when the order is swapped, as TLC does",
      "P2, P1",
      "I == INSTANCE Q WITH y <- z\nInit == y = 1 /\\ z = 2\nNext == UNCHANGED <<y, z>>\nInv == I!val = <<1, 2, 2>>",
    ],
    [
      "keeps the variable of the second extended module that declares it unsubstituted through a chain of instances, as TLC does",
      "P1, P2",
      "VARIABLE w\nK == INSTANCE M2 WITH y <- w, z <- z\nInit == y = 1 /\\ z = 2 /\\ w = 3\nNext == UNCHANGED <<y, z, w>>\nInv == <<K!I!f1, K!I!f2>> = <<2, 1>>",
    ],
  ])("%s", async (_title, extended, definitions) => {
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE y, z\n${definitions}\n====`,
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      loadModule: (name) =>
        name === "Q"
          ? `---- MODULE Q ----\nEXTENDS ${extended}\nval == <<f1, f2, y>>\n====`
          : DUPLICATE_VARIABLE_MODULES.get(name),
    });
    expect([result.status, result.generatedStates, result.distinctStates, result.depth]).toEqual([
      "success",
      2,
      1,
      1,
    ]);
  });

  it.each([
    [
      "primes the variable of the second extended module that declares it in its own slot under ENABLED, a deviation from TLC, whose Tool#enabled binds a primed variable by name through TLCStateMut#bind",
      "EXTENDS Naturals\nVARIABLE y, z\nI == INSTANCE Q WITH y <- z\nInit == y = 1 /\\ z = 2\nNext == I!B\nInv == I!en",
      "INIT Init\nNEXT Next\nINVARIANT Inv\nCHECK_DEADLOCK FALSE",
      new Map([
        ["P1", "---- MODULE P1 ----\nVARIABLE y\nf1 == y\n===="],
        ["P2", "---- MODULE P2 ----\nVARIABLE y\nf2 == y'\nA == y' = 7\n===="],
        ["Q", "---- MODULE Q ----\nEXTENDS P1, P2\nB == y' = 3 /\\ A\nen == ENABLED B\n===="],
      ]),
      [3, 2, 2],
    ],
    [
      "primes a root variable named like the instanced module's substituted variable in its own slot under ENABLED, a deviation from TLC, whose Tool#enabled binds a primed variable by name through TLCStateMut#bind",
      "EXTENDS P, Naturals\nVARIABLE x, y\nI == INSTANCE Q WITH y <- x\nOther == y' = 2\nInit == x = 0 /\\ y = 0\nNext == UNCHANGED <<x, y>>\nInv == I!en",
      "CONSTANTS None <- Other\nINIT Init\nNEXT Next\nINVARIANT Inv",
      new Map([
        ["P", "---- MODULE P ----\nNone == TRUE\n===="],
        [
          "Q",
          "---- MODULE Q ----\nEXTENDS P\nVARIABLE y\nA == y' = 1 /\\ None\nen == ENABLED A\n====",
        ],
      ]),
      [2, 1, 1],
    ],
  ])("%s", async (_title, definitions, config, modules, counts) => {
    const result = await check({
      source: `---- MODULE M ----\n${definitions}\n====`,
      config,
      loadModule: (name) => modules.get(name),
    });
    expect([result.status, result.generatedStates, result.distinctStates, result.depth]).toEqual([
      "success",
      ...counts,
    ]);
  });

  it("reports violations through instantiated operators", async () => {
    const result = await checkInstances("Violation.cfg");
    expect(result.status).toBe("invariant-violation");
    expect(result.violation?.name).toBe("Different");
    expect(result.violation?.trace).toHaveLength(4);
  });

  it("scopes LOCAL instances per module and overrides definitions shared by instances", async () => {
    const result = await checkInstances("Scoping.cfg", "Scoping");
    expect(result.status).toBe("success");
    expect([result.generatedStates, result.distinctStates, result.depth]).toEqual([4, 4, 4]);
  });

  it("overrides a definition scoped to a module in every instance of the module", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nCONSTANT Acc\nVARIABLE x\nMCBallot == 0..2\nV == INSTANCE Inner\nP(A) == INSTANCE Inner WITH Acc <- A\nInit == x = 0\nNext == UNCHANGED x\nInv == V!Safe /\\ P({3})!Safe /\\ V!Ballot = 0..2 /\\ x = 0\n====",
      config:
        "INIT Init\nNEXT Next\nCONSTANT Acc = {1, 2}\nBallot <-[Inner] MCBallot\nINVARIANT Inv",
      loadModule: (name) =>
        name === "Inner"
          ? "---- MODULE Inner ----\nEXTENDS Naturals\nCONSTANT Acc\nBallot == Nat\nSafe == \\A a \\in Acc, b \\in Ballot : b >= 0\n===="
          : undefined,
    });
    expect([result.status, result.generatedStates, result.distinctStates]).toEqual([
      "success",
      2,
      1,
    ]);
  });

  it("overrides a root definition that an instance's copy names, but not the instance's own copy of it, as TLC does", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS P\nVARIABLE x\nI == INSTANCE Q\nInit == x = None\nNext == UNCHANGED x\nInv == I!val = x /\\ I!None = 2\n====",
      config: "CONSTANTS S = {1} None = None\nINIT Init\nNEXT Next\nINVARIANT Inv",
      loadModule: (name) => OVERRIDDEN_MODULES.get(name),
    });
    expect([result.status, result.generatedStates, result.distinctStates, result.depth]).toEqual([
      "success",
      2,
      1,
      1,
    ]);
  });

  it("overrides a root definition that a LET instance's copy in an ASSUME names, as TLC does", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS P\nVARIABLE x\nInit == x = None\nNext == UNCHANGED x\nInv == x = None\nASSUME LET J == INSTANCE Q IN J!val = None\n====",
      config: "CONSTANTS S = {1} None = None\nINIT Init\nNEXT Next\nINVARIANT Inv",
      loadModule: (name) => OVERRIDDEN_MODULES.get(name),
    });
    expect([result.status, result.generatedStates, result.distinctStates, result.depth]).toEqual([
      "success",
      2,
      1,
      1,
    ]);
  });

  it("redirects a root definition that a LET instance's copy names, as TLC does", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS P\nVARIABLE x\nOther == 7\nInit == x = 7\nNext == UNCHANGED x\nInv == LET J == INSTANCE Q WITH S <- {2} IN J!val = x /\\ J!None = 1\n====",
      config: "CONSTANTS S = {1} None <- Other\nINIT Init\nNEXT Next\nINVARIANT Inv",
      loadModule: (name) => OVERRIDDEN_MODULES.get(name),
    });
    expect([result.status, result.generatedStates, result.distinctStates, result.depth]).toEqual([
      "success",
      2,
      1,
      1,
    ]);
  });

  it.each([
    ["a LET instance of its module", "LET I == INSTANCE N IN I!D(a) * 2", "<<4, 14, 14, 26>>"],
    [
      "a LET instance of a module that extends it",
      "LET I == INSTANCE O IN I!D(a) * 2",
      "<<4, 14, 14, 26>>",
    ],
    [
      "a LET instance that substitutes a constant",
      "LET I == INSTANCE N WITH K <- 5 IN I!D(a) * 2",
      "<<12, 22, 22, 22>>",
    ],
    [
      "a LET instance, reading the constant an enclosing instance substitutes",
      "LET I == INSTANCE N IN I!D(a) * 2 + K",
      "<<5, 15, 15, 33>>",
    ],
  ])(
    "redirects a root definition to a target that calls it through %s, as TLC does",
    async (_shape, target, expected) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS N\nVARIABLE x\nRepl(a) == ${target}\nInit == x = <<D(1), E(1), LET J == INSTANCE N IN J!E(1), LET W == INSTANCE N WITH K <- 7 IN W!E(1)>>\nNext == UNCHANGED x\nInv == x = ${expected}\n====`,
        config: "CONSTANTS K = 1 D <- Repl\nINIT Init\nNEXT Next\nINVARIANT Inv",
        loadModule: (name) => SELF_INSTANCING_MODULES.get(name),
      });
      expect([result.status, result.generatedStates, result.distinctStates, result.depth]).toEqual([
        "success",
        2,
        1,
        1,
      ]);
    },
  );

  it.each([
    [
      "evaluates a root redirect's target with the substitutions of the instance whose copy names the definition, as TLC does",
      "I == INSTANCE Q WITH S <- {2}\nOther == S\nInv == I!val = {2}",
    ],
    [
      "evaluates a definition a root redirect's target names with the instance's substitutions, as TLC does",
      "I == INSTANCE Q WITH S <- {2}\nHelper == S\nOther == Helper\nInv == I!val = {2}",
    ],
    [
      "evaluates a definition a root redirect's target names with the instance's substitutions when it precedes the instance, a deviation from TLC, which reads the value SpecProcessor#processConstantDefns cached in the empty context",
      "Helper == S\nI == INSTANCE Q WITH S <- {2}\nOther == Helper\nInv == I!val = {2}",
    ],
    [
      "evaluates a root redirect's target with the substitutions of a LET instance with parameters, as TLC does",
      "Other == S\nInv == LET J(T) == INSTANCE Q WITH S <- T IN J({2})!val = {2}",
    ],
  ])("%s", async (_title, definitions) => {
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS P\nVARIABLE x\nInit == x = 0\nNext == UNCHANGED x\n${definitions}\n====`,
      config: "CONSTANTS S = {1} None <- Other\nINIT Init\nNEXT Next\nINVARIANT Inv",
      loadModule: (name) => OVERRIDDEN_MODULES.get(name),
    });
    expect([result.status, result.generatedStates, result.distinctStates, result.depth]).toEqual([
      "success",
      2,
      1,
      1,
    ]);
  });

  it.each([
    [
      "evaluates a root redirect's target without substituting a root variable named like a variable of the instanced module, as TLC does",
      "EXTENDS P, Naturals\nVARIABLE x\nInit == x = 0\nNext == UNCHANGED x\nVARIABLE y\nI == INSTANCE Q WITH S <- {2}, y <- 5\nOther == S \\cup {y}\nInit2 == Init /\\ y = 0\nNext2 == UNCHANGED <<x, y>>\nInv == I!val = {0, 2}",
      "CONSTANTS S = {1} None <- Other\nINIT Init2\nNEXT Next2\nINVARIANT Inv",
      new Map([
        ["P", OVERRIDDEN_MODULES.get("P")],
        [
          "Q",
          "---- MODULE Q ----\nEXTENDS P\nVARIABLE y\nval == IF y = y THEN None ELSE None\n====",
        ],
      ]),
    ],
    [
      "evaluates a root redirect's target through a chain of instances, substituting each variable only where its declaration is instanced, as TLC does",
      "EXTENDS P2, Naturals\nVARIABLE y\nI == INSTANCE Q WITH y <- 5\nOther == {v, y}\nInit == v = 1 /\\ y = 0\nNext == UNCHANGED <<v, y>>\nInv == I!J!rv = {5, 0}",
      "CONSTANTS S = {1} None <- Other\nINIT Init\nNEXT Next\nINVARIANT Inv",
      new Map([
        ["P2", "---- MODULE P2 ----\nCONSTANT S\nVARIABLE v\nNone == S\n===="],
        ["R", "---- MODULE R ----\nEXTENDS P2\nrv == None\n===="],
        ["Q", "---- MODULE Q ----\nCONSTANT S\nVARIABLE y\nJ == INSTANCE R WITH v <- y\n===="],
      ]),
    ],
  ])("%s", async (_title, definitions, config, modules) => {
    const result = await check({
      source: `---- MODULE M ----\n${definitions}\n====`,
      config,
      loadModule: (name) => modules.get(name),
    });
    expect([result.status, result.generatedStates, result.distinctStates, result.depth]).toEqual([
      "success",
      2,
      1,
      1,
    ]);
  });

  it("evaluates an extended definition an instance's copy names with the instance's substitutions, a deviation from TLC, which reads the value SpecProcessor#processConstantDefns cached in the empty context", async () => {
    const printed: string[] = [];
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS P, TLC\nVARIABLE x\nI == INSTANCE Q WITH S <- {2}\nASSUME PrintT(<<I!val, I!None, None>>)\nInit == x = 0\nNext == UNCHANGED x\n====",
      config: "CONSTANTS S = {1}\nINIT Init\nNEXT Next",
      loadModule: (name) => OVERRIDDEN_MODULES.get(name),
      onPrint: (text) => printed.push(text),
    });
    expect(result.status).toBe("success");
    expect(printed).toEqual(["<<1, 1, 2>>"]);
  });

  it.each([
    [
      "an instance",
      "Next == v' \\in T",
      "I == INSTANCE A WITH v <- w\nProp == I!Spec",
      "PROPERTY Prop",
      2,
    ],
    [
      "a parameterized instance, whose own I(0)!T TLC evaluates again,",
      "Next == v' \\in T",
      "I(x) == INSTANCE A WITH v <- w\nProp == I(0)!Spec\nInv == w \\in I(0)!T \\union T \\union {0}",
      "PROPERTY Prop\nINVARIANT Inv",
      3,
    ],
    [
      "an instance inside an instance",
      "J == INSTANCE B WITH u <- v\nNext == J!Step",
      "I == INSTANCE A WITH v <- w\nProp == I!Spec",
      "PROPERTY Prop",
      3,
    ],
    [
      "a LET instance",
      "Next == v' \\in T",
      "Prop == LET I == INSTANCE A WITH v <- w IN I!Spec",
      "PROPERTY Prop",
      1,
    ],
    [
      "a LET instance inside an instance",
      "Next == LET J == INSTANCE B WITH u <- v IN J!Step",
      "I == INSTANCE A WITH v <- w\nProp == I!Spec",
      "PROPERTY Prop",
      2,
    ],
  ])(
    "reads the value SpecProcessor#processConstantDefns cached for an extended definition that %s copies when each constant it reaches is substituted by itself, as TLC does",
    async (_title, next, instance, checks, printCount) => {
      const printed: string[] = [];
      const modules = new Map([
        [
          "C",
          '---- MODULE C ----\nEXTENDS Naturals, TLC\nCONSTANT S\nT == IF PrintT("T") THEN {RandomElement(S \\union 3..1000)} ELSE {}\n====',
        ],
        [
          "A",
          `---- MODULE A ----\nEXTENDS C\nVARIABLE v\nInit == v = 0\n${next}\nSpec == Init /\\ [][Next]_v\n====`,
        ],
        ["B", "---- MODULE B ----\nEXTENDS C\nVARIABLE u\nStep == u' \\in T\n===="],
      ]);
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS C\nVARIABLE w\nInit == w = 0\nNext == w' \\in T\n${instance}\n====`,
        config: `CONSTANT S = {1, 2}\nINIT Init\nNEXT Next\n${checks}\nCHECK_DEADLOCK FALSE`,
        loadModule: (name) => modules.get(name),
        onPrint: (text) => printed.push(text),
      });
      expect([result.status, result.generatedStates, result.distinctStates, printed]).toEqual([
        "success",
        3,
        2,
        Array.from({ length: printCount }, () => '"T"'),
      ]);
    },
  );

  it("evaluates a root override's definition again for each use of the overridden name in an instance, and reads its cached value where the instance names it, as TLC does", async () => {
    const printed: string[] = [];
    const modules = new Map([
      [
        "C",
        '---- MODULE C ----\nEXTENDS Naturals, TLC\nCONSTANT S\nLim == IF PrintT("Lim") THEN 2 ELSE 0\nOther == IF PrintT("Other") THEN 3 ELSE 0\n====',
      ],
      [
        "A",
        "---- MODULE A ----\nEXTENDS C\nVARIABLE v\nInit == v = 0\nNext == v < 3 /\\ v' = v + 1 /\\ (IF v = 0 THEN Lim ELSE Other) > 0\n====",
      ],
    ]);
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS C\nVARIABLE w\nI == INSTANCE A WITH v <- w\nInit == w = 0\nNext == I!Next\n====",
      config: "CONSTANT S = {1}\nLim <- Other\nINIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      loadModule: (name) => modules.get(name),
      onPrint: (text) => printed.push(text),
    });
    expect([result.status, result.generatedStates, result.distinctStates, printed]).toEqual([
      "success",
      4,
      4,
      ['"Other"', '"Other"', '"Other"', '"Lim"', '"Other"'],
    ]);
  });

  it("substitutes operator parameters with LAMBDA expressions without capturing bound names", async () => {
    const result = await checkInstances("Operators.cfg", "Operators");
    expect(result.status).toBe("success");
    expect([result.generatedStates, result.distinctStates, result.depth]).toEqual([113, 28, 7]);
  });

  it("reports violations through LAMBDA substitutions", async () => {
    const result = await checkInstances("OperatorsViolation.cfg", "Operators");
    expect(result.status).toBe("invariant-violation");
    expect(result.violation?.trace).toHaveLength(4);
    expect([result.generatedStates, result.distinctStates]).toEqual([37, 16]);
  });

  it("instantiates modules inside LET with substitutions that use local names", async () => {
    const result = await checkInstances("LetInstances.cfg", "LetInstances");
    expect(result.status).toBe("success");
    expect([result.generatedStates, result.distinctStates, result.depth]).toEqual([193, 96, 19]);
  });

  it("reports violations through instances defined inside LET", async () => {
    const result = await checkInstances("LetInstancesViolation.cfg", "LetInstances");
    expect(result.status).toBe("invariant-violation");
    expect(result.violation?.trace).toHaveLength(5);
    expect(result.distinctStates).toBe(11);
  });

  it("checks a specification taken from a parameterized instance", async () => {
    const result = await checkInstances("ParameterizedSpec.cfg", "ParameterizedSpec");
    expect(result.status).toBe("success");
    expect([result.generatedStates, result.distinctStates, result.depth]).toEqual([4, 4, 4]);
  });

  it("reports violations of a specification taken from a parameterized instance", async () => {
    const result = await checkInstances("ParameterizedSpecViolation.cfg", "ParameterizedSpec");
    expect(result.status).toBe("invariant-violation");
    expect(result.violation?.trace).toHaveLength(4);
    expect([result.generatedStates, result.distinctStates]).toEqual([4, 4]);
  });

  it("keeps instance parameters apart from names bound inside the instance", async () => {
    const result = await checkInstances("Capture.cfg", "Capture");
    expect([result.status, result.generatedStates, result.distinctStates, result.depth]).toEqual([
      "success",
      3,
      2,
      2,
    ]);
  });

  it("renames names bound inside an instance that would capture substituted names", async () => {
    const result = await checkInstances("Binders.cfg", "Binders");
    expect([result.status, result.generatedStates, result.distinctStates, result.depth]).toEqual([
      "success",
      4,
      3,
      3,
    ]);
  });

  it("reports violations through substitutions that bound names would capture", async () => {
    const result = await checkInstances("BindersViolation.cfg", "Binders");
    expect([result.status, result.violation?.trace.length, result.distinctStates]).toEqual([
      "invariant-violation",
      2,
      2,
    ]);
  });

  it.each(["Selection", "SelectionOuter"])(
    "selects renamed LET definitions by their names in %s",
    async (moduleName) => {
      const result = await checkInstances("Selection.cfg", moduleName);
      expect([result.status, result.generatedStates, result.distinctStates]).toEqual([
        "success",
        4,
        3,
      ]);
    },
  );

  it("instantiates parameterized modules inside LET", async () => {
    const result = await checkInstances("LetParameters.cfg", "LetParameters");
    expect([result.status, result.violation?.trace.length, result.distinctStates]).toEqual([
      "invariant-violation",
      4,
      4,
    ]);
  });

  it("assigns a variable that a LET instance substitutes with its parameters", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLES x, y\nInit == LET L(w) == INSTANCE C WITH v <- w IN L(x)!Start /\\ L(y)!StartIn\nNext == LET L(w) == INSTANCE C WITH v <- w IN (L(x)!Inc /\\ L(y)!Stay) \\/ (L(y)!IncIn /\\ L(x)!StayAll)\nInv == ~(x = 2 /\\ y = 2)\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      loadModule: (name) =>
        name === "C"
          ? "---- MODULE C ----\nEXTENDS Naturals\nVARIABLE v\nStart == v = 0\nStartIn == v \\in {0, 1}\nInc == v' = (v + 1) % 3\nIncIn == v' \\in {(v + 1) % 3}\nStay == UNCHANGED v\nStayAll == UNCHANGED <<v>>\n===="
          : undefined,
    });
    expect([
      result.status,
      result.violation?.trace.map((step) => [step.state.x, step.state.y]),
      result.generatedStates,
      result.distinctStates,
    ]).toEqual([
      "invariant-violation",
      [
        [0, 1],
        [1, 1],
        [2, 1],
        [2, 2],
      ],
      16,
      9,
    ]);
  });

  it("keeps a tuple that a LET instance substitutes with its parameters unchanged", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLES x, y\nInit == x = 0 /\\ y = 0\nNext == LET L(w) == INSTANCE C WITH v <- <<w, y>>\n            K(w) == INSTANCE C WITH v <- <<w>>\n        IN \\/ x < 2 /\\ x' = x + 1 /\\ L(y)!Stay\n           \\/ L(x)!StayAll\n           \\/ y = 0 /\\ y' = 1 /\\ K(x)!Stay\n====",
      config: "INIT Init\nNEXT Next",
      loadModule: (name) =>
        name === "C"
          ? "---- MODULE C ----\nVARIABLE v\nStay == UNCHANGED v\nStayAll == UNCHANGED <<v>>\n===="
          : undefined,
    });
    expect([result.status, result.generatedStates, result.distinctStates, result.depth]).toEqual([
      "success",
      14,
      6,
      4,
    ]);
  });

  it("keeps the parameters of a LET instance apart from the arguments it passes its operators", async () => {
    const prints: string[] = [];
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nF(a) == a + 1\nASSUME PrintT(LET L(argument0) == INSTANCE Pure WITH c <- argument0, Op <- F\n                  L2(argument1, argument0) == INSTANCE Pure WITH c <- argument0 + argument1, Op <- F\n                  L3(argument0) == INSTANCE Pure WITH c <- argument0, Op <- LAMBDA a : a + argument0\n              IN <<L(3)!E9d, L(3)!E74, L2(3, 10)!E9d, L3(3)!E75>>)\nInit == x = 0\nNext == x' = x\n====",
      config: "INIT Init\nNEXT Next",
      loadModule: (name) =>
        name === "Pure"
          ? "---- MODULE Pure ----\nEXTENDS Naturals\nCONSTANT c, Op(_)\nE2c(z) == z + c\nH5(K(_)) == K(1)\nE9d == H5(E2c)\nE74 == LET argument0 == 10 IN H5(E2c) + argument0\nE75 == H5(Op)\n===="
          : undefined,
      onPrint: (text) => prints.push(text),
    });
    expect([result.status, prints]).toEqual(["success", ["<<4, 14, 14, 4>>"]]);
  });

  it("applies recursive definitions of an instance inside LET without substitutions", async () => {
    const inner =
      "---- MODULE Inner ----\nEXTENDS Naturals\nr[n \\in 0..5] == IF n = 0 THEN 0 ELSE r[n - 1] + 2\nRECURSIVE R(_)\nR(n) == IF n = 0 THEN 0 ELSE R(n - 1) + 3\n====";
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = <<>>\nNext == x' = <<LET L == INSTANCE Inner IN L!r[3], LET L == INSTANCE Inner IN L!R(3), LET L == INSTANCE Inner IN L!r>>\nInv == x = <<>>\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      loadModule: (name) => (name === "Inner" ? inner : undefined),
    });
    expect(result.violation?.trace.map((step) => formatValue(step.state.x))).toEqual([
      "<<>>",
      "<<6, 9, (0 :> 0 @@ 1 :> 2 @@ 2 :> 4 @@ 3 :> 6 @@ 4 :> 8 @@ 5 :> 10)>>",
    ]);
  });

  it("evaluates the domain of a recursive function of a parameterized instance once per application", async () => {
    const inner =
      '---- MODULE Inner ----\nEXTENDS Naturals, TLC\nCONSTANT c\nr[n \\in {m \\in 0..2 : PrintT(<<"r", m>>)}] == IF n = 0 THEN c ELSE r[n - 1] + 1\n====';
    const printed: string[] = [];
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nL(p) == INSTANCE Inner WITH c <- p\nInit == x = L(1)!r[2] + L(2)!r[1]\nNext == UNCHANGED x\n====",
      config: "INIT Init\nNEXT Next",
      loadModule: (name) => (name === "Inner" ? inner : undefined),
      onPrint: (text) => printed.push(text),
    });
    expect(result.status).toBe("success");
    expect(printed).toEqual([
      '<<"r", 0>>',
      '<<"r", 1>>',
      '<<"r", 2>>',
      '<<"r", 0>>',
      '<<"r", 1>>',
      '<<"r", 2>>',
    ]);
  });

  it.each([
    [
      "a number for a variable",
      "VARIABLE y\nI == INSTANCE Q WITH y <- 5\nInit == y = 0\nNext == UNCHANGED y\nInv == I!val = 6",
      "VARIABLE y\nval == y",
    ],
    [
      "a set for a variable",
      "VARIABLE y\nI == INSTANCE Q WITH y <- {5}\nInit == y = 0\nNext == UNCHANGED y\nInv == I!val = {6}",
      "VARIABLE y\nval == y \\cup y",
    ],
    [
      "a number for a constant",
      "VARIABLE S\nI == INSTANCE Q WITH S <- 3\nInit == S = 0\nNext == UNCHANGED S\nInv == I!val = 4",
      "CONSTANT S\nval == S",
    ],
  ])(
    "checks an invariant on each state when its instance substitutes %s named like a root variable, as TLC does",
    async (_kind, definitions, instanced) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\n${definitions}\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
        loadModule: (name) => (name === "Q" ? `---- MODULE Q ----\n${instanced}\n====` : undefined),
      });
      expect([result.status, result.violation?.name, result.violation?.trace.length]).toEqual([
        "invariant-violation",
        "Inv",
        1,
      ]);
    },
  );

  it("evaluates an invariant once as it starts when its instance substitutes a number for a variable no root variable is named like, as TLC does", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE y\nI == INSTANCE Q WITH w <- 5\nInit == y = 0\nNext == UNCHANGED y\nInv == I!val = 6\n====",
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
        loadModule: (name) =>
          name === "Q" ? "---- MODULE Q ----\nVARIABLE w\nval == w\n====" : undefined,
      }),
    ).rejects.toThrow(new TlaConfigError("The invariant of Inv is equal to FALSE"));
  });

  it.each([
    ["y", ["5", "5", "5"]],
    ["w", ["5"]],
  ])(
    "evaluates a property on each state only when its instance substitutes for a variable named like a root variable, here %s, as TLC does",
    async (name, expected) => {
      const prints: string[] = [];
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE y\nI == INSTANCE Q WITH ${name} <- 5\nInit == y = 0\nNext == y' = (y + 1) % 3\nSpec == Init /\\ [][Next]_y /\\ WF_y(Next)\nProp == <>[](I!val)\n====`,
        config: "SPECIFICATION Spec\nPROPERTY Prop",
        loadModule: (module) =>
          module === "Q"
            ? `---- MODULE Q ----\nEXTENDS TLC\nVARIABLE ${name}\nval == PrintT(${name})\n====`
            : undefined,
        onPrint: (text) => prints.push(text),
      });
      expect([result.status, prints]).toEqual(["success", expected]);
    },
  );

  it("substitutes a replacement an instance of an instance binds once in a function the operator it copies refers to", async () => {
    const result = await check({
      source:
        "---- MODULE N ----\nEXTENDS Naturals\nVARIABLES x, y\n---- MODULE Inner ----\nEXTENDS Naturals\nVARIABLES a, b\ng[n \\in 0..1] == a + n\nP == g[1] + b < 3\n====\n---- MODULE Mid ----\nVARIABLES p, q\nJ == INSTANCE Inner WITH a <- p, b <- q\n====\nI == INSTANCE Mid WITH p <- x + 1, q <- y\nInit == x = 0 /\\ y = 0\nNext == x < 3 /\\ x' = x + 1 /\\ y' = y\nInv == I!J!P\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
    });
    expect([result.violation?.name, result.violation?.trace.map((step) => step.state.x)]).toEqual([
      "Inv",
      [0, 1],
    ]);
  });

  it("substitutes operator symbols at the end of a WITH clause", async () => {
    expect((await checkInstances("Symbols.cfg", "Symbols")).status).toBe("success");
  });

  it("calls a recursive function of a LET INSTANCE, not a definition of its name in the instancing module", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nr == 100\nInit == x = 0\nNext == x' = LET L == INSTANCE Inner IN L!r[2] + r\nInv == x = 0\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      loadModule: (name) =>
        name === "Inner"
          ? "---- MODULE Inner ----\nEXTENDS Naturals\nr[n \\in 0..2] == IF n = 0 THEN 0 ELSE r[n - 1] + 1\n===="
          : undefined,
    });
    expect(result.violation?.trace.map((step) => step.state.x)).toEqual([0, 102]);
  });

  it("resolves the definitions a LET INSTANCE copies in the instanced module, not the instancing one", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nVARIABLE x\nInit == x = <<>>\nNext == x' = <<LET L == INSTANCE Call WITH c <- 2 IN L!G(1), LET L(p) == INSTANCE Call WITH c <- p IN L(3)!G(1), LET a + b == 99 IN LET L == INSTANCE Call WITH c <- 2 IN L!G(1)>>\nInv == x = <<>>\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      loadModule: (name) =>
        name === "Call"
          ? "---- MODULE Call ----\nEXTENDS Naturals\nCONSTANT c\nF(a) == a + c\nG(a) == F(a) + 1\n===="
          : undefined,
    });
    expect(result.violation?.trace.map((step) => formatValue(step.state.x))).toEqual([
      "<<>>",
      "<<4, 5, 4>>",
    ]);
  });

  it("evaluates a LET INSTANCE's copy that a module-level instance already defines as the module-level copy, as TLC does", async () => {
    const prints: string[] = [];
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS TLC\n---- MODULE Inner ----\nCONSTANT c\nFoo == c\n====\nI == INSTANCE Inner WITH c <- 2\nF == LET I == INSTANCE Inner WITH c <- 1 IN I!Foo\nASSUME PrintT(F)\nVARIABLE x\nInit == x = 0\nNext == x' = x\n====",
      config: "INIT Init\nNEXT Next",
      onPrint: (text) => prints.push(text),
    });
    expect([result.status, prints]).toEqual([
      "success",
      [
        "*** Warnings: 2\n\nline 8, col 10 to line 8, col 40 of module M\n\nMultiple declarations or definitions for symbol I!Foo.  \nThis duplicates the one at line 7, col 1 to line 7, col 31 of module M.\n\n\n\nline 8, col 10 to line 8, col 40 of module M\n\nMultiple declarations or definitions for symbol I.  \nThis duplicates the one at line 7, col 1 to line 7, col 31 of module M.\n\n\n",
        "2",
      ],
    ]);
  });

  it("evaluates a LET INSTANCE's copy that an earlier LET INSTANCE already defines as the earlier copy, as TLC does", async () => {
    const prints: string[] = [];
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS TLC\n---- MODULE Inner ----\nCONSTANT c\nFoo == c\n====\nN == INSTANCE Inner WITH c <- 0\nF == LET I == INSTANCE Inner WITH c <- 1\n         I == INSTANCE Inner WITH c <- 2\n     IN I!Foo\nASSUME PrintT(F)\nVARIABLE x\nInit == x = 0\nNext == x' = x\n====",
      config: "INIT Init\nNEXT Next",
      onPrint: (text) => prints.push(text),
    });
    expect([result.status, prints]).toEqual([
      "success",
      [
        "*** Warnings: 2\n\nline 9, col 10 to line 9, col 40 of module M\n\nMultiple declarations or definitions for symbol I!Foo.  \nThis duplicates the one at line 8, col 10 to line 8, col 40 of module M.\n\n\n\nline 9, col 10 to line 9, col 40 of module M\n\nMultiple declarations or definitions for symbol I.  \nThis duplicates the one at line 8, col 10 to line 8, col 40 of module M.\n\n\n",
        "1",
      ],
    ]);
  });

  it.each([
    [
      "the LET's body",
      "F == LET I == INSTANCE Inner WITH c <- 1\n     IN LET I == INSTANCE Inner WITH c <- 2\n        IN I!Foo",
      "line 9, col 13 to line 9, col 43",
    ],
    [
      "a later LET definition",
      "F == LET I == INSTANCE Inner WITH c <- 1\n         G == LET I == INSTANCE Inner WITH c <- 2 IN I!Foo\n     IN G",
      "line 9, col 19 to line 9, col 49",
    ],
  ])(
    "evaluates a nested LET INSTANCE's copy in %s that the enclosing LET INSTANCE already defines as the enclosing copy, as TLC does",
    async (_title, definition, location) => {
      const prints: string[] = [];
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS TLC\n---- MODULE Inner ----\nCONSTANT c\nFoo == c\n====\nN == INSTANCE Inner WITH c <- 0\n${definition}\nASSUME PrintT(F)\nVARIABLE x\nInit == x = 0\nNext == x' = x\n====`,
        config: "INIT Init\nNEXT Next",
        onPrint: (text) => prints.push(text),
      });
      expect([result.status, prints]).toEqual([
        "success",
        [
          `*** Warnings: 2\n\n${location} of module M\n\nMultiple declarations or definitions for symbol I!Foo.  \nThis duplicates the one at line 8, col 10 to line 8, col 40 of module M.\n\n\n\n${location} of module M\n\nMultiple declarations or definitions for symbol I.  \nThis duplicates the one at line 8, col 10 to line 8, col 40 of module M.\n\n\n`,
          "1",
        ],
      ]);
    },
  );

  it("parses a prefix operator followed by an operand as an expression", () => {
    const module = parseModule(
      "---- MODULE M ----\nI == INSTANCE N WITH a <- - b, c <- SUBSET d, e <- -\n====",
    );
    expect(module.instances[0].substitutions.map((item) => item.expression.kind)).toEqual([
      "Apply",
      "Apply",
      "OperatorReference",
    ]);
    expect(() =>
      parseModule(
        "---- MODULE M ----\nFoo == LET I == INSTANCE N WITH c <- ~\n           J == 1\n       IN J\n====",
      ),
    ).not.toThrow();
  });

  it.each([
    ["a root infix operator", "a + b == 99", "I!Two = 4", ""],
    ["a root constant operator", "Nat == {7}", "I!Small = {1}", ""],
    ["a root operator", "Len(s) == 42", "I!Length = 2", ""],
    ["an operator the root extends", "EXTENDS Plus", "I!Two = 4", ""],
    [
      "a root operator around a LET INSTANCE",
      "a + b == 99",
      "LET J == INSTANCE N IN J!Two = 4",
      "",
    ],
    ["a root constant", "CONSTANT Nat", "I!Small = {1} /\\ Nat = {7}", "CONSTANT Nat = {7}"],
    ["a model value", "CONSTANT Nat", "I!Small = {1}", "CONSTANT Nat = Nat"],
    ["a constant the root extends", "EXTENDS Universe", "I!Small = {1}", "CONSTANT Nat = {7}"],
    [
      "a root operator constant",
      "CONSTANT Len(_)\nMyLen(s) == 42",
      "I!Length = 2 /\\ Len(<<>>) = 42",
      "CONSTANT Len <- MyLen",
    ],
  ])(
    "keeps a standard operator in an instanced module apart from %s of the same name",
    async (_title, unit, assumption, config) => {
      expect((await checkShadowed(unit, assumption, config)).status).toBe("success");
    },
  );

  it.each([
    ["assigns a value", "Nat == {7}", "I!Small = {1} /\\ Nat = {9}", "CONSTANT Nat = {9}"],
    [
      "replaces with an operator",
      "a + b == 99\nPlus(a, b) == 5",
      "I!Two = 4 /\\ 1 + 1 = 5",
      "CONSTANT + <- Plus",
    ],
    ["defines by a table", "Len(s) == 42", "I!Length = 2", "CONSTANT Len(s) = 3"],
  ])(
    "keeps a standard operator in an instanced module apart from a root definition of the same name that the configuration %s",
    async (_title, unit, assumption, config) => {
      expect((await checkShadowed(unit, assumption, config)).status).toBe("success");
    },
  );

  it("checks the root definition a configuration names where an instanced module loads a Java override of the same name", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nVARIABLE x\nI == INSTANCE N\nNat == x \\in {0, 1}\nInit == x = 0\nNext == x' = I!Succ(x)\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Nat",
      loadModule: (name) =>
        name === "N" ? "---- MODULE N ----\nEXTENDS Naturals\nSucc(v) == v + 1\n====" : undefined,
    });
    expect(result.violation?.name).toBe("Nat");
    expect(result.violation?.trace.map((step) => formatValue(step.state.x))).toEqual([
      "0",
      "1",
      "2",
    ]);
  });

  it("names a property that applies an operator of an instance as TLC does", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nI == INSTANCE N\nInit == x = 0\nNext == x' = (x + 1) % 3\nR == I!Rising(x)\n====",
      config: "INIT Init\nNEXT Next\nPROPERTY R",
      loadModule: (name) =>
        name === "N"
          ? "---- MODULE N ----\nEXTENDS Naturals\nRising(v) == [][v' >= v]_v\n===="
          : undefined,
    });
    expect(result.violation?.name).toBe("I!Rising");
  });

  it.each([
    ["v <- (x = 1)", "I!Dv", "I!Dv"],
    ["v <- (x = 0)", "I!Ev", "v"],
    ["v <- x", "I!Gv", "G"],
  ])(
    "names a property that reaches the substitute in %s through %s as TLC does",
    async (substitution, property, name) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x' = (x + 1) % 2\nI == INSTANCE L WITH ${substitution}\nProp == ${property}\n====`,
        config: "INIT Init\nNEXT Next\nPROPERTY Prop",
        loadModule: (module) =>
          module === "L"
            ? "---- MODULE L ----\nVARIABLE v\nDv == v\nEv == [](v)\nGv == LET G == v = 0 IN [](G)\n===="
            : undefined,
      });
      expect(result.violation?.name).toBe(name);
    },
  );

  it.each([
    ["v <- (x = 1)", "K!Dv", "K!Dv"],
    ["v <- (x = 0)", "K!Ev", "v"],
    ["v <- x", "K!Gv", "G"],
    ["v <- FALSE", "K!Dv", "K!Dv"],
  ])(
    "names a property that reaches the substitute in a LET instance's %s through %s as TLC does",
    async (substitution, property, name) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x' = (x + 1) % 2\nProp == LET K == INSTANCE L WITH ${substitution} IN ${property}\n====`,
        config: "INIT Init\nNEXT Next\nPROPERTY Prop",
        loadModule: (module) =>
          module === "L"
            ? "---- MODULE L ----\nVARIABLE v\nDv == v\nEv == [](v)\nGv == LET G == v = 0 IN [](G)\n===="
            : undefined,
      });
      expect(result.violation?.name).toBe(name);
    },
  );

  it.each([
    ["I == INSTANCE L2 WITH w <- (x = 1)\nProp == I!D2", "J!Dv"],
    ["I == INSTANCE L2 WITH w <- (x = 0)\nProp == I!E2", "v"],
    ["INSTANCE L2 WITH w <- (x = 1)\nProp == D2", "J!Dv"],
    ["I(q) == INSTANCE L2 WITH w <- q\nProp == I(x = 1)!D2", "J!Dv"],
    ["Prop == LET K == INSTANCE L2 WITH w <- (x = 1) IN K!D2", "J!Dv"],
    ["Prop == LET K == INSTANCE L2 WITH w <- (x = 0) IN K!E2", "v"],
  ])(
    "names the property in %j through an instance chain as TLC does",
    async (definitions, name) => {
      const modules = new Map([
        ["L", "---- MODULE L ----\nVARIABLE v\nDv == v\nEv == [](v)\n===="],
        [
          "L2",
          "---- MODULE L2 ----\nVARIABLE w\nJ == INSTANCE L WITH v <- w\nD2 == J!Dv\nE2 == J!Ev\n====",
        ],
      ]);
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x' = (x + 1) % 2\n${definitions}\n====`,
        config: "INIT Init\nNEXT Next\nPROPERTY Prop",
        loadModule: (module) => modules.get(module),
      });
      expect(result.violation?.name).toBe(name);
    },
  );

  it.each([
    ["I == INSTANCE L WITH v <- (x = 0)\nProp == [](I!Dv)", "I!Dv"],
    ["I == INSTANCE L2 WITH w <- (x = 0)\nProp == I!B2", "J!Dv"],
    ["Prop == LET K == INSTANCE L2 WITH w <- (x = 0) IN K!B2", "J!Dv"],
    ["One == x = 0\nI == INSTANCE L WITH v <- One\nProp == I!Wv", "v"],
    ["I == INSTANCE C\nProp == [](I!Cv)", "I!Cv"],
  ])(
    "names the invariant in %j by the operator under the box, as its module names it, as TLC does",
    async (definitions, name) => {
      const modules = new Map([
        ["L", "---- MODULE L ----\nVARIABLE v\nDv == v\nWv == [](v)\n===="],
        [
          "L2",
          "---- MODULE L2 ----\nVARIABLE w\nJ == INSTANCE L WITH v <- w\nB2 == [](J!Dv)\n====",
        ],
        ["C", "---- MODULE C ----\nCv == 1 = 2\n===="],
      ]);
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x' = (x + 1) % 2\n${definitions}\n====`,
        config: "INIT Init\nNEXT Next\nPROPERTY Prop",
        loadModule: (module) => modules.get(module),
      });
      expect(result.violation?.name).toBe(name);
    },
  );

  it.each([
    ["v <- (x = 1 /\\ x >= 0)", "I!Dv", undefined, "I!Dv"],
    ["v <- (\\A k \\in {1} : x = k)", "I!Dv", undefined, "I!Dv"],
    ["v <- One", "I!Dv", undefined, "I!Dv"],
    ["v <- One", "I!Av", undefined, "line 4, col 7 to line 4, col 7 of module L"],
    ["v <- One", "I!Kv", undefined, "G"],
    ["v <- (x = 1)", "I!Dv", 1, "I!Dv"],
    ["v <- (x = 1)", "I!Kv", 1, "G"],
  ])(
    "names a property that reaches the VARIABLE substitute in %s through %s, with coverage %s, as TLC does",
    async (substitution, property, coverage, name) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x' = (x + 1) % 2\nOne == x = 1\nI == INSTANCE L WITH ${substitution}\nProp == ${property}\n====`,
        config: "INIT Init\nNEXT Next\nPROPERTY Prop",
        coverage,
        loadModule: (module) =>
          module === "L"
            ? "---- MODULE L ----\nVARIABLE v\nDv == v\nAv == v /\\ TRUE\nKv == LET G == v IN G\n===="
            : undefined,
      });
      expect(result.violation?.name).toBe(name);
    },
  );

  it.each([
    ["Prop == LET K == INSTANCE L WITH v <- (x = 1) IN K!Av", "line 4, col 7 to line 4, col 7"],
    ["I == INSTANCE L2 WITH w <- (x = 1)\nProp == I!A2", "line 4, col 7 to line 4, col 7"],
    ["I(q) == INSTANCE L2 WITH w <- q\nProp == I(x = 1)!A2", "line 4, col 7 to line 4, col 7"],
    ["Prop == LET K == INSTANCE L WITH v <- (x = 1) IN K!Fv", "line 5, col 22 to line 5, col 22"],
    ["I == INSTANCE L2 WITH w <- (x = 1)\nProp == I!F2", "line 5, col 22 to line 5, col 22"],
    ["I(q) == INSTANCE L WITH v <- q\nProp == I(x = 1)!Fv", "line 5, col 22 to line 5, col 22"],
  ])(
    "names the substitute that %j reaches as a part by its position in L, as TLC does",
    async (definitions, range) => {
      const modules = new Map([
        [
          "L",
          "---- MODULE L ----\nVARIABLE v\nDv == v\nAv == v /\\ TRUE\nFv == \\A k \\in {1} : v\n====",
        ],
        [
          "L2",
          "---- MODULE L2 ----\nVARIABLE w\nJ == INSTANCE L WITH v <- w\nA2 == J!Av\nF2 == J!Fv\n====",
        ],
      ]);
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x' = (x + 1) % 2\n${definitions}\n====`,
        config: "INIT Init\nNEXT Next\nPROPERTY Prop",
        loadModule: (module) => modules.get(module),
      });
      expect(result.violation?.name).toBe(`${range} of module L`);
    },
  );

  // Deviation from TLC: it rejects each row, though it checks [](x \in {0, 1}), [](x = 0) and x = 1 written without the instance this way.
  it.each([
    ["[](x \\in {0, 1})", "success", undefined],
    ["[](x = 0)", "invariant-violation", "I!D"],
    ["(x = 1)", "liveness-violation", "I!D"],
  ])(
    "checks a property that is the constant c <- %s of an instance, which TLC rejects as 'The operator c ... cannot be used as a property'",
    async (substitute, status, name) => {
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x' = (x + 1) % 2\nI == INSTANCE L WITH c <- ${substitute}\nProp == I!D\n====`,
        config: "INIT Init\nNEXT Next\nPROPERTY Prop",
        loadModule: (module) =>
          module === "L" ? "---- MODULE L ----\nCONSTANT c\nD == c\n====" : undefined,
      });
      expect([result.status, result.violation?.name]).toEqual([status, name]);
    },
  );

  // Deviation from TLC: it rejects the spec, though it checks Init /\ [][Next]_x /\ WF_x(Next) written without the instance this way.
  it("takes fairness that is the constant c <- WF_x(Next) of an instance, which TLC rejects as 'The operator c ... cannot be used as a spec'", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x' = (x + 1) % 2\nI == INSTANCE L WITH c <- WF_x(Next)\nSpec == Init /\\ [][Next]_x /\\ I!D\nLive == <>(x = 1)\n====",
      config: "SPECIFICATION Spec\nPROPERTY Live",
      loadModule: (module) =>
        module === "L" ? "---- MODULE L ----\nCONSTANT c\nD == c\n====" : undefined,
    });
    expect(result.status).toBe("success");
  });

  it.each([
    ["F == FALSE", "I!F", "The spec is trivially false because I!F is false."],
    ["G == 3", "I!G", "The operator I!G, which equals 3,\ncannot be used as a spec"],
  ])(
    "names a constant conjunct of the spec from an instance as TLC does: %s",
    async (definition, conjunct, message) => {
      await expect(
        check({
          source: `---- MODULE M ----\nVARIABLE x\nI == INSTANCE N\nInit == x = 0\nNext == x' = x\nSpec == Init /\\ [][Next]_x /\\ ${conjunct}\n====`,
          config: "SPECIFICATION Spec",
          loadModule: (name) =>
            name === "N" ? `---- MODULE N ----\n${definition}\n====` : undefined,
        }),
      ).rejects.toThrow(new TlaConfigError(message));
    },
  );

  it("applies a standard operator an instance with parameters imports to its own arguments, where TLC fails", async () => {
    const prints: string[] = [];
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS TLC\nVARIABLE x\nI(c) == INSTANCE Sub\nAp(Op(_, _), v) == Op(5, v)\nASSUME PrintT(<<I(5)!Len(<<1, 2>>), I(5)!+(1, 2), I(5)!-.(3), 2 \\in I(5)!Nat, I(5)!Append(<<1>>, 2), Ap(I!Len, <<4>>)>>)\nInit == x = 0\nNext == x' = x\n====",
      config: "INIT Init\nNEXT Next",
      loadModule: (name) =>
        name === "Sub"
          ? "---- MODULE Sub ----\nEXTENDS Integers, Sequences\nCONSTANT c\n===="
          : undefined,
      onPrint: (text) => prints.push(text),
    });
    expect([result.status, prints]).toEqual(["success", ["<<2, 3, -3, TRUE, <<1, 2>>, 1>>"]]);
  });

  it("applies an operator of a standard module instanced with parameters to its own arguments, where TLC fails", async () => {
    const prints: string[] = [];
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS TLC\nVARIABLE x\nS(a) == INSTANCE Sequences\nN(a) == INSTANCE Naturals\nAp(Op(_, _, _), v) == Op(1, v, 2)\nASSUME PrintT(<<S(1)!Append(<<5>>, 1), S(1)!Len(<<5>>), N(1)!+(2, 3), Ap(S!Append, <<4>>)>>)\nInit == x = 0\nNext == x' = x\n====",
      config: "INIT Init\nNEXT Next",
      onPrint: (text) => prints.push(text),
    });
    expect([result.status, prints]).toEqual(["success", ["<<<<5, 1>>, 1, 5, <<4, 2>>>>"]]);
  });

  it("selects into an operator of a standard module instanced with parameters like TLC", async () => {
    const prints: string[] = [];
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS TLC\nVARIABLE x\nS(a) == INSTANCE Sequences\nASSUME PrintT(<<S(5)!Append(<<1>>, 2)!1, S(5)!Len(<<1, 2>>)!1>>)\nInit == x = 0\nNext == x' = x\n====",
      config: "INIT Init\nNEXT Next",
      onPrint: (text) => prints.push(text),
    });
    expect([result.status, prints]).toEqual(["success", ["<<<<1>>, Nat>>"]]);
  });

  it("can't evaluate an ASSUME/PROVE theorem a substituting instance imports, like TLC", async () => {
    const assumed = await checkTheorem("ASSUME PrintT(I!Ta)", "INIT Init\nNEXT Next");
    expect([assumed.status, assumed.violation?.name, assumed.violation?.message]).toEqual([
      "assumption-violation",
      "line 6, col 8 to line 6, col 19 of module M",
      `Attempted to evaluate an expression that cannot be evaluated.\n${THEOREM_LOCATION}`,
    ]);
    const initial = await checkTheorem("Init2 == x = 0 /\\ I!Ta", "INIT Init2\nNEXT Next");
    expect([initial.failure?.message, formatCallStackLines(initial)]).toEqual([
      `Attempted to evaluate an expression that cannot be evaluated.\n${THEOREM_LOCATION}`,
      [
        "Line 6, column 10 to line 6, column 22 in M",
        "Line 6, column 10 to line 6, column 14 in M",
        "Line 6, column 19 to line 6, column 22 in M",
        "Line 5, column 1 to line 5, column 31 in M",
        "Line 3, column 15 to line 3, column 38 in Inner",
      ],
    ]);
  });

  it.each([
    [
      "Init2 == I!Ta /\\ x = 0",
      "INIT Init2\nNEXT Next",
      `The init state relation is not a boolean expression.\n${THEOREM_LOCATION}`,
      [
        "Line 6, column 10 to line 6, column 22 in M",
        "Line 6, column 10 to line 6, column 13 in M",
      ],
    ],
    [
      "Next2 == I!Ta /\\ x' = x",
      "INIT Init\nNEXT Next2",
      `${UNEXPECTED_EXCEPTION}The next state relation is not a boolean expression.\n${THEOREM_LOCATION}`,
      [
        "Line 6, column 10 to line 6, column 23 in M",
        "Line 6, column 10 to line 6, column 13 in M",
      ],
    ],
    [
      "Next2 == x' = x /\\ ENABLED I!Ta",
      "INIT Init\nNEXT Next2",
      `${UNEXPECTED_EXCEPTION}Attempted to compute ENABLED on a non-boolean expression.\n${THEOREM_LOCATION}`,
      [
        "Line 6, column 10 to line 6, column 31 in M",
        "Line 6, column 10 to line 6, column 15 in M",
        "Line 6, column 20 to line 6, column 31 in M",
        "Line 6, column 28 to line 6, column 31 in M",
      ],
    ],
  ])(
    "reports an ASSUME/PROVE theorem a substituting instance imports in %s as not boolean, like TLC",
    async (definitions, config, message, frames) => {
      const result = await checkTheorem(definitions, config);
      expect([result.failure?.message, formatCallStackLines(result)]).toEqual([
        message,
        [
          ...frames,
          "Line 5, column 1 to line 5, column 31 in M",
          "Line 3, column 15 to line 3, column 38 in Inner",
        ],
      ]);
    },
  );

  it.each([
    [
      "Foo == I!Ta\nNext2 == Foo",
      ["Line 7, column 10 to line 7, column 12 in M", "Line 6, column 8 to line 6, column 11 in M"],
    ],
    [
      "Next2 == \\E i \\in {1} : x' = x \\/ I!Ta",
      [
        "Line 6, column 10 to line 6, column 38 in M",
        "Line 6, column 25 to line 6, column 38 in M",
        "Line 6, column 35 to line 6, column 38 in M",
      ],
    ],
  ])(
    "keeps the operator or \\E around an ASSUME/PROVE theorem in %s as one action, like TLC",
    async (definitions, frames) => {
      const result = await checkTheorem(definitions, "INIT Init\nNEXT Next2");
      expect([result.failure?.message, formatCallStackLines(result)]).toEqual([
        `${UNEXPECTED_EXCEPTION}The next state relation is not a boolean expression.\n${THEOREM_LOCATION}`,
        [
          ...frames,
          "Line 5, column 1 to line 5, column 31 in M",
          "Line 3, column 15 to line 3, column 38 in Inner",
        ],
      ]);
    },
  );

  it("reports an ASSUME/PROVE theorem as an action of the next-state relation as not boolean, where TLC crashes", async () => {
    await expect(checkTheorem("Next2 == x' = x \\/ I!Ta", "INIT Init\nNEXT Next2")).rejects.toThrow(
      new TlaEvaluationError(
        `${UNEXPECTED_EXCEPTION}The next state relation is not a boolean expression.\n${THEOREM_LOCATION}`,
      ),
    );
  });

  it("keeps the \\E around an ASSUME/PROVE theorem an instance substitutes an expression into as one action, like TLC", async () => {
    const result = await check({
      source:
        "---- MODULE M ----\nCONSTANT c\nVARIABLE x\nI == INSTANCE Inner WITH k <- {c}\nInit == x = 0\nNext == \\E i \\in {1} : x' = x \\/ I!Tb\n====",
      config: "CONSTANT c = 1\nINIT Init\nNEXT Next",
      loadModule: (name) =>
        name === "Inner"
          ? "---- MODULE Inner ----\nCONSTANT k\nTHEOREM Tb == ASSUME k = k PROVE TRUE\n===="
          : undefined,
    });
    expect([result.failure?.message, formatCallStackLines(result)]).toEqual([
      `${UNEXPECTED_EXCEPTION}The next state relation is not a boolean expression.\nline 3, col 15 to line 3, col 37 of module Inner`,
      [
        "Line 6, column 9 to line 6, column 37 in M",
        "Line 6, column 24 to line 6, column 37 in M",
        "Line 6, column 34 to line 6, column 37 in M",
        "Line 4, column 1 to line 4, column 33 in M",
        "",
        "Line 3, column 15 to line 3, column 37 in Inner",
      ],
    ]);
  });

  it.each(["(LET k == d IN k)", "<<LET k == d IN k>>", "dk"])(
    "keeps the variable a LET names under UNCHANGED %s in an instanced ENABLED, as TLC's Tool#getVar finds it",
    async (unchanged) => {
      const result = await check({
        source:
          "---- MODULE M ----\nEXTENDS Naturals\nVARIABLES x, y\nI == INSTANCE Inner WITH c <- x, d <- y\nInit == x = 0 /\\ y = 0\nNext == x < 3 /\\ x' = x + 1 /\\ UNCHANGED y\nInv == I!Can\n====",
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
        loadModule: (name) =>
          name === "Inner"
            ? `---- MODULE Inner ----\nEXTENDS Naturals\nVARIABLES c, d\ndk == LET k == d IN k\nA == c < 2 /\\ c' = c + 1 /\\ UNCHANGED ${unchanged}\nCan == ENABLED <<A>>_<<c, d>>\n====`
            : undefined,
      });
      expect([result.violation?.name, result.violation?.trace.map((step) => step.state.x)]).toEqual(
        ["Inv", [0, 1, 2]],
      );
    },
  );

  const getChangedWarning = (name: string, location: string) =>
    `The variable ${name} was changed while it is specified as UNCHANGED at\n${location} of module M`;

  it.each([
    [
      "Keep(v) == v\nA == c' = c + 1 /\\ UNCHANGED Keep(c)\nCan == ENABLED A",
      "x",
      ["invariant-violation", [0], []],
    ],
    [
      "Keep(v) == v\nA == c' = c /\\ UNCHANGED Keep(c)\nCan == ENABLED A",
      "x + 0",
      ["success", undefined, []],
    ],
    [
      "Keep(v) == v\nA == c' = c + 1 /\\ UNCHANGED Keep(c)\nCan == ENABLED A",
      "x + 0",
      ["invariant-violation", [0], []],
    ],
    [
      "Op(v) == UNCHANGED v\nA == c' = c + 1 /\\ Op(d)\nCan == ENABLED <<A>>_<<c, d>>",
      "x",
      ["success", undefined, []],
    ],
    [
      "A == LET k == d IN c' = c + 1 /\\ UNCHANGED k\nCan == ENABLED <<A>>_<<c, d>>",
      "x",
      ["success", undefined, []],
    ],
    [
      "Op(v) == v' = v\nA == c' = c + 1 /\\ Op(d)\nCan == ENABLED <<A>>_<<c, d>>",
      "x",
      ["success", undefined, []],
    ],
    [
      "Op(v) == UNCHANGED v\nA == c' = c + 1 /\\ d' = 1 - d /\\ Op(d)\nCan == ENABLED <<A>>_<<c, d>>",
      "x",
      ["invariant-violation", [0], [getChangedWarning("d", "line 7, col 20 to line 7, col 20")]],
    ],
  ])(
    "reads a primed variable of an instance inside its ENABLED as the variable ENABLED binds, however it is reached, as TLC's OPCODE_enabled branches the context: %s with c <- %s",
    async (inner, substitution, outcome) => {
      expect(await getInstancedEnabledOutcome(inner, substitution, undefined)).toEqual(outcome);
      expect(await getInstancedEnabledOutcome(inner, substitution, 1_000_000)).toEqual(outcome);
    },
  );

  it.each([
    [
      "A == c' = c + 1 /\\ UNCHANGED <<c, d>>\nCan == ENABLED A",
      getChangedWarning("c", "line 7, col 32 to line 7, col 32"),
    ],
    [
      "A == c' = c + 1 /\\ UNCHANGED (LET k == c IN k)\nCan == ENABLED <<A>>_<<c, d>>",
      getChangedWarning("c", "line 7, col 31 to line 7, col 45"),
    ],
  ])(
    "warns about a changed variable of an instance that its ENABLED keeps unchanged, as TLC's Tool#enabledUnchanged does: %s",
    async (inner, warning) => {
      const outcome = ["invariant-violation", [0], [warning]];
      expect(await getInstancedEnabledOutcome(inner, "x", undefined)).toEqual(outcome);
      expect(await getInstancedEnabledOutcome(inner, "x", 1_000_000)).toEqual(outcome);
    },
  );

  const SUBSTITUTED_UNCHANGED =
    "---- MODULE M ----\nEXTENDS Integers\nVARIABLES x, g\n---- MODULE Sub ----\nVARIABLE v\nKeep == UNCHANGED v\n====\nR == INSTANCE Sub WITH v <- x\nInit == x = 0 /\\ g = 0\nNext == (x' = 1 /\\ R!Keep /\\ g' = g) \\/ UNCHANGED <<x, g>>\nFail == R!Keep /\\ g' = 1 \\div x\nInv == (ENABLED (x' = 1 /\\ R!Keep)) \\/ x = 0\nBad == (ENABLED (R!Keep /\\ 1 \\div x = 0)) \\/ TRUE\n====";

  it.each([
    ["a step", "INIT Init\nNEXT Next", 1],
    ["a step and ENABLED", "INIT Init\nNEXT Next\nINVARIANT Inv", 2],
  ])(
    "warns at the variable an instance substitutes under UNCHANGED in %s, as TLC's getVar resolves it to the variable",
    async (_label, config, count) => {
      const warnings: string[] = [];
      await check({
        source: SUBSTITUTED_UNCHANGED,
        config,
        onProgress: (progress) => {
          if (progress.kind === "warning") warnings.push(progress.text);
        },
      });
      expect(warnings).toEqual(
        Array.from({ length: count }, () =>
          getChangedWarning("x", "line 6, col 19 to line 6, col 19"),
        ),
      );
    },
  );

  it.each([
    [
      "a step",
      "INIT Init\nNEXT Fail",
      [
        "Line 11, column 9 to line 11, column 31 in M",
        "Line 11, column 9 to line 11, column 14 in M",
      ],
      [
        "Line 11, column 19 to line 11, column 31 in M",
        "Line 11, column 24 to line 11, column 31 in M",
      ],
    ],
    [
      "ENABLED",
      "INIT Init\nNEXT Next\nINVARIANT Bad",
      [
        "Line 9, column 9 to line 9, column 22 in M",
        "Line 9, column 9 to line 9, column 13 in M",
        "Line 9, column 18 to line 9, column 22 in M",
        "Line 13, column 8 to line 13, column 49 in M",
        "Line 13, column 9 to line 13, column 40 in M",
        "Line 13, column 18 to line 13, column 39 in M",
        "Line 13, column 18 to line 13, column 23 in M",
      ],
      [
        "Line 13, column 28 to line 13, column 39 in M",
        "Line 13, column 28 to line 13, column 35 in M",
      ],
    ],
  ])(
    "keeps the variable an instance substitutes under UNCHANGED in %s out of the call stack, as TLC's getVar resolves it to the variable",
    async (_label, config, before, after) => {
      const result = await check({ source: SUBSTITUTED_UNCHANGED, config });
      expect(formatCallStackLines(result)).toEqual([
        ...before,
        "Line 8, column 1 to line 8, column 29 in M",
        "Line 6, column 9 to line 6, column 19 in M",
        "Line 6, column 19 to line 6, column 19 in M",
        ...after,
      ]);
    },
  );

  it.each([
    [
      "after the step changes one",
      "dv == <<d>>\nA == c' = c + 1 /\\ d' = 1 - d /\\ UNCHANGED dv\nCan == ENABLED A",
      ["invariant-violation", [0], [getChangedWarning("d", "line 7, col 9 to line 7, col 9")]],
    ],
    [
      "nested in another definition",
      "dv == <<d>>\nboth == <<dv, c>>\nA == c' = c /\\ UNCHANGED both\nCan == ENABLED A",
      ["success", undefined, []],
    ],
    [
      "before a guard reads one",
      "dv == <<d>>\nA == c' = c + 1 /\\ UNCHANGED dv /\\ d' > d\nCan == ENABLED A",
      ["invariant-violation", [0], []],
    ],
  ])(
    "keeps the variables of a definition under UNCHANGED in an instanced ENABLED, as TLC's Tool#enabledUnchanged takes its body, %s",
    async (_label, inner, outcome) => {
      expect(await getInstancedEnabledOutcome(inner, "x", undefined)).toEqual(outcome);
      expect(await getInstancedEnabledOutcome(inner, "x", 1_000_000)).toEqual(outcome);
    },
  );

  it.each([
    [
      "swaps the names of two variables",
      "A == c = 0 /\\ c' = 1 /\\ d' = d",
      "VARIABLES c, d\nInit == c = 0 /\\ d \\in 0..1\nNext == UNCHANGED <<c, d>>\nH == INSTANCE Hi WITH c <- d, d <- c",
      ["invariant-violation", [{ c: 0, d: 1 }]],
    ],
    [
      "substitutes a definition of the same name",
      "A == LET k == c IN k' = k + 1 /\\ d' = d /\\ k' > k",
      "VARIABLES x, d\nc == 1 - x\nInit == x \\in 0..2 /\\ d = 0\nNext == UNCHANGED <<x, d>>\nH == INSTANCE Hi",
      ["success", undefined],
    ],
    [
      "keeps one variable and substitutes it for the other",
      "A == LET k == d IN c' = c + 1 /\\ k' = k + 1 /\\ k' > c'",
      "VARIABLES c, d\nInit == c \\in 0..2 /\\ d = 0\nNext == UNCHANGED <<c, d>>\nH == INSTANCE Hi WITH c <- c, d <- c",
      ["invariant-violation", [{ c: 0, d: 0 }]],
    ],
  ])(
    "binds a variable in an instance's ENABLED where the instance %s, as TLC's Context.lookup does",
    async (_label, action, outer, outcome) => {
      const results = await Promise.all(
        [undefined, 1_000_000].map((maxSetSize) =>
          check({
            source: `---- MODULE M ----\nEXTENDS Integers\n${outer}\nInv == H!Can\n====`,
            config: "INIT Init\nNEXT Next\nINVARIANT Inv",
            maxSetSize,
            loadModule: (name) =>
              name === "Hi"
                ? `---- MODULE Hi ----\nEXTENDS Integers\nVARIABLES c, d\n${action}\nCan == ENABLED A\n====`
                : undefined,
          }),
        ),
      );
      expect(
        results.map((result) => [result.status, result.violation?.trace.map((step) => step.state)]),
      ).toEqual([outcome, outcome]);
    },
  );

  it.each([undefined, 1_000_000])(
    "keeps a primed variable of an instance in its ENABLED apart from the outer variable of the same name, as TLC's Context.lookup does (maxSetSize %s)",
    async (maxSetSize) => {
      const result = await check({
        source:
          "---- MODULE M ----\nEXTENDS Integers\nVARIABLE c\nInit == c \\in 0..2\nNext == UNCHANGED c\nH == INSTANCE Hi WITH c <- 1 - c\nInv == H!Can\n====",
        config: "INIT Init\nNEXT Next\nINVARIANT Inv",
        maxSetSize,
        loadModule: (name) =>
          name === "Hi"
            ? "---- MODULE Hi ----\nEXTENDS Integers\nVARIABLE c\nA == LET k == c IN k' = k + 1 /\\ k' > k\nCan == ENABLED A\n===="
            : undefined,
      });
      expect([result.status, result.generatedStates, result.distinctStates]).toEqual([
        "success",
        6,
        3,
      ]);
    },
  );

  it.each([
    [
      "A == c' = c + 1 /\\ UNCHANGED (LET k == <<d>> IN k)\nCan == ENABLED <<A>>_<<c, d>>",
      [
        "Line 10, column 9 to line 10, column 22 in M",
        "Line 10, column 9 to line 10, column 13 in M",
        "Line 10, column 18 to line 10, column 22 in M",
        "Line 13, column 8 to line 13, column 12 in M",
        "Line 12, column 1 to line 12, column 36 in M",
        "Line 8, column 8 to line 8, column 29 in M",
        "Line 8, column 16 to line 8, column 29 in M",
        "Line 8, column 18 to line 8, column 18 in M",
        "Line 7, column 6 to line 7, column 50 in M",
        "Line 7, column 6 to line 7, column 15 in M",
        "Line 7, column 20 to line 7, column 50 in M",
        "Line 7, column 31 to line 7, column 49 in M",
        "Line 7, column 49 to line 7, column 49 in M",
        "Line 7, column 40 to line 7, column 44 in M",
        "Line 7, column 42 to line 7, column 42 in M",
      ],
    ],
    [
      "hv == <<d>>\nA == c' = c + 1 /\\ UNCHANGED (LET k == hv IN k)\nCan == ENABLED <<A>>_<<c, d>>",
      [
        "Line 11, column 9 to line 11, column 22 in M",
        "Line 11, column 9 to line 11, column 13 in M",
        "Line 11, column 18 to line 11, column 22 in M",
        "Line 14, column 8 to line 14, column 12 in M",
        "Line 13, column 1 to line 13, column 36 in M",
        "Line 9, column 8 to line 9, column 29 in M",
        "Line 9, column 16 to line 9, column 29 in M",
        "Line 9, column 18 to line 9, column 18 in M",
        "Line 8, column 6 to line 8, column 47 in M",
        "Line 8, column 6 to line 8, column 15 in M",
        "Line 8, column 20 to line 8, column 47 in M",
        "Line 8, column 31 to line 8, column 46 in M",
        "Line 8, column 46 to line 8, column 46 in M",
        "Line 8, column 40 to line 8, column 41 in M",
        "Line 7, column 7 to line 7, column 11 in M",
        "Line 7, column 9 to line 7, column 9 in M",
      ],
    ],
  ])(
    "names the variable of an instance that its ENABLED leaves unassigned under UNCHANGED of a LET tuple, as TLC's Tool#enabledUnchanged evaluates it: %s",
    async (inner, callStack) => {
      const result = await checkInstancedEnabled(inner, "x", undefined, []);
      expect([
        result.failure?.message,
        result.failure?.exitCode,
        formatCallStackLines(result),
      ]).toEqual([
        "The action formula A appearing in a WF_v(A) or SF_v(A) operator does not specify the primed value of the variable d occurring in the state formula v.\n",
        75,
        callStack,
      ]);
    },
  );
});

const NEXT_KINDS = [
  {
    kind: "disjunction",
    next: "Next == Step \\/ (Loop /\\ x = K /\\ x' = 0) \\/ (Loop /\\ x > 1 /\\ x' = x - 1)",
    counts: "3:6",
    generated: [26, 47],
  },
  {
    kind: "conjunction",
    next: "Next == x <= K /\\ (Loop \\/ x < K) /\\ x' = (IF x < K THEN x + 1 ELSE 0)",
    counts: "3:7",
    generated: [34, 57],
  },
];

interface ActionShape {
  lines: string;
  names: string[];
  specification: string;
  next: string;
}

const NESTED_MODULES = new Map([
  [
    "Mid",
    "---- MODULE Mid ----\nEXTENDS Naturals\nCONSTANTS MK, MLoop\nVARIABLE y\nINSTANCE Inner WITH K <- MK, Loop <- MLoop, x <- y\n====",
  ],
  [
    "MidE",
    "---- MODULE MidE ----\nEXTENDS Naturals\nCONSTANT MK\nVARIABLE y\nINSTANCE Inner WITH K <- MK, Loop <- (MK > 2), x <- y\n====",
  ],
  [
    "MidD",
    "---- MODULE MidD ----\nEXTENDS Naturals\nCONSTANTS MK, MLoop\nVARIABLE y\nMLoopDef == MLoop /\\ TRUE\nINSTANCE Inner WITH K <- MK, Loop <- MLoopDef, x <- y\n====",
  ],
]);

const getShapeModuleLoader = (next: string) => (name: string) =>
  name === "Inner"
    ? `---- MODULE Inner ----\nEXTENDS Naturals\nCONSTANTS K, Loop\nVARIABLE x\nInit == x = 0\nStep == x < K /\\ x' = x + 1\n${next}\nSpec == Init /\\ [][Next]_x /\\ WF_x(Next)\n====`
    : name === "Lib"
      ? "---- MODULE Lib ----\nEXTENDS Naturals\nBump(v, k) == v < k /\\ v' = v + 1\nReset(v, k, b) == b /\\ v = k /\\ v' = 0\nCycle(v, k) == v' = IF v < k THEN v + 1 ELSE 0\n===="
      : NESTED_MODULES.get(name);

const checkActionShape = async (shape: ActionShape) => {
  const variable = shape.names[2];
  const source = `---- MODULE Outer ----\nEXTENDS Naturals, TLC\n${shape.lines}\nInv == ${variable} < 2\nProp == <>[](${variable} = 3)\nASSUME PrintT({<<a.name, a.location.beginLine, a.location.beginColumn, a.location.endLine, a.location.endColumn, a.location.module>> : a \\in TLCGet("spec").actions})\n====`;
  const innerLoadModule = getShapeModuleLoader(shape.next);
  const getConfig = (loop: string, property: string) =>
    `SPECIFICATION ${shape.specification}\nCONSTANTS\n${shape.names[0]} = 3\n${shape.names[1]} = ${loop}\n${property}`;
  const printed: string[] = [];
  const violated = await check({
    source,
    config: getConfig("TRUE", "INVARIANT Inv"),
    loadModule: innerLoadModule,
    onPrint: (text) => printed.push(text),
  });
  const deadlocked = await check({
    source,
    config: getConfig("FALSE", ""),
    loadModule: innerLoadModule,
    onPrint: () => {},
  });
  const lasso = await check({
    source,
    config: getConfig("TRUE", "PROPERTY Prop"),
    loadModule: innerLoadModule,
    onPrint: () => {},
  });
  const covered = await check({
    source,
    config: getConfig("TRUE", ""),
    coverage: 1,
    loadModule: innerLoadModule,
    onPrint: () => {},
  });
  const generated = [
    { seed: 7n, traceCount: 3n, traceDepth: 6 },
    { seed: 11n, traceCount: 4n, traceDepth: 8 },
  ].map((run) => {
    let states = 0;
    simulate({
      source,
      config: getConfig("TRUE", ""),
      loadModule: innerLoadModule,
      seed: run.seed,
      traceCount: run.traceCount,
      traceDepth: run.traceDepth,
      aril: 0n,
      isGenerating: false,
      scheduler: "random",
      onPrint: () => {},
      onSimulation: (output) => {
        if (output.kind === "summary") states = output.statistics.generatedStates;
      },
    });
    return states;
  });
  return {
    violated: violated.violation?.trace.map((step) => step.label),
    deadlocked: deadlocked.violation?.trace.map((step) => step.label),
    lasso: [
      ...(lasso.violation?.trace.map((step) => step.label) ?? []),
      lasso.violation?.loopLabel,
    ],
    printed,
    coverage: covered.coverage?.relations
      .filter((relation) => relation.kind === "next")
      .map((relation) => `${relation.label} ${relation.distinct}:${relation.generated}`),
    generated,
  };
};

describe("the actions of a specification through an instance match TLC", () => {
  it.each(
    [
      {
        shape: "an unnamed instance with implicit substitutions",
        lines: "CONSTANTS K, Loop\nVARIABLE x\nINSTANCE Inner",
        names: ["K", "Loop", "x"],
        specification: "Spec",
        label: "Action line 5, col 1 to line 5, col 14 of module Outer",
        printed: '{<<"UnnamedAction", 5, 1, 5, 14, "Outer">>}',
      },
      {
        shape: "an unnamed instance with explicit substitutions",
        lines: "CONSTANTS N, B\nVARIABLE y\nINSTANCE Inner WITH K <- N, x <- y, Loop <- B",
        names: ["N", "B", "y"],
        specification: "Spec",
        label: "Action line 5, col 1 to line 5, col 45 of module Outer",
        printed: '{<<"UnnamedAction", 5, 1, 5, 45, "Outer">>}',
      },
      {
        shape: "a LET instance",
        lines: "CONSTANTS K, Loop\nVARIABLE x\nOSpec == LET J == INSTANCE Inner IN J!Spec",
        names: ["K", "Loop", "x"],
        specification: "OSpec",
        label: "Action line 5, col 14 to line 5, col 32 of module Outer",
        printed: '{<<"UnnamedAction", 5, 14, 5, 32, "Outer">>}',
      },
      {
        shape: "a named instance",
        lines: "CONSTANTS K, Loop\nVARIABLE x\nI == INSTANCE Inner\nOSpec == I!Spec",
        names: ["K", "Loop", "x"],
        specification: "OSpec",
        label: "Action line 5, col 1 to line 5, col 19 of module Outer",
        printed: '{<<"UnnamedAction", 5, 1, 5, 19, "Outer">>}',
      },
    ].flatMap((row) => NEXT_KINDS.map((kind) => ({ ...row, ...kind }))),
  )(
    "takes the next-state relation of a specification from $shape as one action at the instance, as TLC's Tool#getActions takes a SubstInNode with substitutions (Next as a $kind)",
    async (row) => {
      expect(await checkActionShape(row)).toEqual({
        violated: [undefined, row.label, row.label],
        deadlocked: [undefined, row.label, row.label, row.label],
        lasso: [undefined, row.label, row.label, row.label, row.label],
        printed: [row.printed],
        coverage: [`${row.label} ${row.counts}`],
        generated: row.generated,
      });
    },
  );

  it.each(NEXT_KINDS)(
    "names the action of a specification in the root module by the instance's Next it takes, as TLC's Tool#getActions names the OpDefNode of its call (Next as a $kind)",
    async (kind) => {
      const label = "Next line 5, col 1 to line 5, col 14 of module Outer";
      expect(
        await checkActionShape({
          lines:
            "CONSTANTS K, Loop\nVARIABLE x\nINSTANCE Inner\nOSpec == Init /\\ [][Next]_x /\\ WF_x(Next)",
          names: ["K", "Loop", "x"],
          specification: "OSpec",
          next: kind.next,
        }),
      ).toEqual({
        violated: [undefined, label, label],
        deadlocked: [undefined, label, label, label],
        lasso: [undefined, label, label, label, label],
        printed: ['{<<"Next", 5, 1, 5, 14, "Outer">>}'],
        coverage: [`${label} ${kind.counts}`],
        generated: kind.generated,
      });
    },
  );

  it.each([
    {
      ...NEXT_KINDS[0],
      definition: "ONext == Bump(x, K) \\/ Reset(x, K, Loop)",
      step: "Bump line 7, col 10 to line 7, col 19 of module Outer",
      back: "Reset line 7, col 24 to line 7, col 40 of module Outer",
      printed: '{<<"Bump", 7, 10, 7, 19, "Outer">>, <<"Reset", 7, 24, 7, 40, "Outer">>}',
      coverage: [
        "Bump line 3, col 1 to line 3, col 10 of module Lib (7 10 7 19) 3:3",
        "Reset line 4, col 1 to line 4, col 14 of module Lib (7 24 7 40) 0:1",
      ],
      generated: [19, 33],
    },
    {
      ...NEXT_KINDS[1],
      definition: "ONext == (Loop \\/ x < K) /\\ Cycle(x, K)",
      step: "ONext line 7, col 10 to line 7, col 39 of module Outer",
      back: "ONext line 7, col 10 to line 7, col 39 of module Outer",
      printed: '{<<"ONext", 7, 10, 7, 39, "Outer">>}',
      coverage: ["ONext line 7, col 1 to line 7, col 5 of module Outer 3:7"],
    },
  ])(
    "splits the next-state relation through an instance of a module that declares nothing, as TLC's Tool#getActions enters a SubstInNode without substitutions (Next as a $kind)",
    async (row) => {
      expect(
        await checkActionShape({
          lines: `CONSTANTS K, Loop\nVARIABLE x\nINSTANCE Lib\nOInit == x = 0\n${row.definition}\nOSpec == OInit /\\ [][ONext]_x /\\ WF_x(ONext)`,
          names: ["K", "Loop", "x"],
          specification: "OSpec",
          next: row.next,
        }),
      ).toEqual({
        violated: [undefined, row.step, row.step],
        deadlocked: [undefined, row.step, row.step, row.step],
        lasso: [undefined, row.step, row.step, row.step, row.back],
        printed: [row.printed],
        coverage: row.coverage,
        generated: row.generated,
      });
    },
  );
});

const getShapeCoverage = async (lines: string, next: string, specification: string) => {
  const printed: string[] = [];
  const result = await check({
    source: `---- MODULE Outer ----\nEXTENDS Naturals, TLC\nCONSTANTS K, Loop\nVARIABLE x\n${lines}\nASSUME PrintT({<<a.name, a.location.beginLine, a.location.beginColumn, a.location.endLine, a.location.endColumn, a.location.module>> : a \\in TLCGet("spec").inits})\n====`,
    config: `${specification}\nCONSTANTS\nK = 3\nLoop = TRUE`,
    coverage: 1,
    loadModule: getShapeModuleLoader(next),
    onPrint: (text) => printed.push(text),
  });
  return {
    printed,
    coverage: result.coverage?.relations.map((relation) => [
      `${relation.label} ${relation.distinct}:${relation.generated}`,
      ...relation.expressions.map(
        (expression) =>
          `${"|".repeat(expression.depth)}${expression.location}: ${expression.count}`,
      ),
    ]),
  };
};

const DISJUNCTION_LINES = [
  "line 6, col 9 to line 6, col 13 of module Inner: 3",
  "|line 6, col 9 to line 6, col 9 of module Inner: 4",
  "|line 6, col 13 to line 6, col 13 of module Inner: 4",
  "line 6, col 18 to line 6, col 27 of module Inner: 3",
  "line 7, col 26 to line 7, col 30 of module Inner: 5",
  "|line 7, col 26 to line 7, col 26 of module Inner: 4",
  "|line 7, col 30 to line 7, col 30 of module Inner: 4",
  "line 7, col 35 to line 7, col 40 of module Inner: 1",
  "line 7, col 55 to line 7, col 59 of module Inner: 2",
  "|line 7, col 55 to line 7, col 55 of module Inner: 4",
  "line 7, col 64 to line 7, col 73 of module Inner: 2",
];

describe("coverage through an instance matches TLC", () => {
  it.each([
    {
      shape: "a specification from an unnamed instance",
      behavior:
        "counts a substituted constant that the next-state relation tests at its substitution, as Tool#getNextStatesAppl enters the expression of a LazyValue at its cost model",
      lines: "INSTANCE Inner",
      specification: "SPECIFICATION Spec",
      init: "Init line 5, col 1 to line 5, col 4 of module Inner (5 1 5 14) 1:1",
      next: "Action line 5, col 1 to line 5, col 14 of module Outer 3:6",
      substitutions: [
        "line 5, col 1 to line 5, col 14 of module Outer: 17",
        "line 5, col 1 to line 5, col 14 of module Outer: 8",
        "line 5, col 1 to line 5, col 14 of module Outer: 3",
      ],
      printed: '{<<"Init", 5, 1, 5, 14, "Outer">>}',
    },
    {
      shape: "INIT and NEXT from an unnamed instance",
      behavior: "declares both at the instance, as SpecProcessor names each by its OpDefNode",
      lines: "INSTANCE Inner",
      specification: "INIT Init\nNEXT Next",
      init: "Init line 5, col 1 to line 5, col 14 of module Outer 1:1",
      next: "Next line 5, col 1 to line 5, col 14 of module Outer 3:6",
      substitutions: [
        "line 5, col 1 to line 5, col 14 of module Outer: 17",
        "line 5, col 1 to line 5, col 14 of module Outer: 8",
        "line 5, col 1 to line 5, col 14 of module Outer: 3",
      ],
      printed: '{<<"Init", 5, 1, 5, 14, "Outer">>}',
    },
    {
      shape: "a specification from a LET instance",
      behavior: "names the initial predicate by the definition the instance calls",
      lines: "OSpec == LET J == INSTANCE Inner IN J!Spec",
      specification: "SPECIFICATION OSpec",
      init: "Init line 5, col 1 to line 5, col 4 of module Inner (5 14 5 32) 1:1",
      next: "Action line 5, col 14 to line 5, col 32 of module Outer 3:6",
      substitutions: [
        "line 5, col 14 to line 5, col 32 of module Outer: 17",
        "line 5, col 14 to line 5, col 32 of module Outer: 8",
        "line 5, col 14 to line 5, col 32 of module Outer: 3",
      ],
      printed: '{<<"Init", 5, 14, 5, 32, "Outer">>}',
    },
    {
      shape: "the initial predicate a LET instance exports",
      behavior:
        "locates it at the instance, as SANY's OpDefNode for J!Init has the SubstInNode as its body",
      lines: "OSpec == LET J == INSTANCE Inner IN J!Init /\\ [][J!Next]_x /\\ WF_x(J!Next)",
      specification: "SPECIFICATION OSpec",
      init: "J!Init line 5, col 14 to line 5, col 14 of module Outer 1:1",
      next: "J!Next line 5, col 14 to line 5, col 14 of module Outer 3:6",
      substitutions: [
        "line 5, col 14 to line 5, col 32 of module Outer: 17",
        "line 5, col 14 to line 5, col 32 of module Outer: 8",
        "line 5, col 14 to line 5, col 32 of module Outer: 3",
      ],
      printed: '{<<"J!Init", 5, 14, 5, 32, "Outer">>}',
    },
    {
      shape: "an expression an unnamed instance substitutes",
      behavior:
        "enters the expression at its substitution where the next-state relation tests the constant",
      lines: "INSTANCE Inner WITH Loop <- (K > 2)",
      specification: "SPECIFICATION Spec",
      init: "Init line 5, col 1 to line 5, col 4 of module Inner (5 1 5 35) 1:1",
      next: "Action line 5, col 1 to line 5, col 35 of module Outer 3:6",
      substitutions: [
        "line 5, col 1 to line 5, col 35 of module Outer: 17",
        "line 5, col 1 to line 5, col 35 of module Outer: 8",
        "line 5, col 30 to line 5, col 34 of module Outer: 3",
        "|line 5, col 30 to line 5, col 30 of module Outer: 8",
      ],
      printed: '{<<"Init", 5, 1, 5, 35, "Outer">>}',
    },
  ])("reports $shape like TLC, which $behavior", async (row) => {
    expect(await getShapeCoverage(row.lines, NEXT_KINDS[0].next, row.specification)).toEqual({
      printed: [row.printed],
      coverage: [
        [row.init, "line 5, col 9 to line 5, col 13 of module Inner: 1"],
        [row.next, ...row.substitutions, ...DISJUNCTION_LINES],
      ],
    });
  });

  it("leaves out a substituted constant that a conjunct tests as a disjunct, as TLC's Tool#getNextStatesAppl never counts its OpApplNode", async () => {
    expect(
      await getShapeCoverage("INSTANCE Inner", NEXT_KINDS[1].next, "SPECIFICATION Spec"),
    ).toEqual({
      printed: ['{<<"Init", 5, 1, 5, 14, "Outer">>}'],
      coverage: [
        [
          "Init line 5, col 1 to line 5, col 4 of module Inner (5 1 5 14) 1:1",
          "line 5, col 9 to line 5, col 13 of module Inner: 1",
        ],
        [
          "Action line 5, col 1 to line 5, col 14 of module Outer 3:7",
          "line 5, col 1 to line 5, col 14 of module Outer: 21",
          "line 5, col 1 to line 5, col 14 of module Outer: 15",
          "line 5, col 1 to line 5, col 14 of module Outer: 4",
          "line 7, col 9 to line 7, col 14 of module Inner: 4",
          "line 7, col 28 to line 7, col 32 of module Inner: 3",
          "|line 7, col 28 to line 7, col 28 of module Inner: 4",
          "|line 7, col 32 to line 7, col 32 of module Inner: 4",
          "line 7, col 38 to line 7, col 70 of module Inner: 7",
          "|line 7, col 44 to line 7, col 69 of module Inner: 7",
          "||line 7, col 47 to line 7, col 51 of module Inner: 7",
          "||line 7, col 58 to line 7, col 62 of module Inner: 6",
        ],
      ],
    });
  });

  it.each([
    {
      shape: "an expression a nested instance substitutes",
      lines: "INSTANCE MidE WITH MK <- K, y <- x",
      specification: "SPECIFICATION Spec",
      relations: [
        "Init line 5, col 1 to line 5, col 4 of module Inner (5 1 5 34) 1:1",
        "Action line 5, col 1 to line 5, col 34 of module Outer 3:6",
      ],
      printed: '{<<"Init", 5, 1, 5, 34, "Outer">>}',
    },
    {
      shape: "a LET instance of a module that instances another",
      lines: "OSpec == LET J == INSTANCE Mid WITH MK <- K, MLoop <- Loop, y <- x IN J!Spec",
      specification: "SPECIFICATION OSpec",
      relations: [
        "Init line 5, col 1 to line 5, col 4 of module Inner (5 14 5 66) 1:1",
        "Action line 5, col 14 to line 5, col 66 of module Outer 3:6",
      ],
      printed: '{<<"Init", 5, 14, 5, 66, "Outer">>}',
    },
  ])("checks $shape with coverage as TLC does", async (row) => {
    const covered = await getShapeCoverage(row.lines, NEXT_KINDS[0].next, row.specification);
    expect({
      printed: covered.printed,
      relations: covered.coverage?.map((relation) => relation[0]),
    }).toEqual({ printed: [row.printed], relations: row.relations });
  });

  it("counts a definition a nested instance substitutes at its substitution, as TLC enters the definition the reference names", async () => {
    expect(
      await getShapeCoverage(
        "INSTANCE MidD WITH MK <- K, MLoop <- Loop, y <- x",
        NEXT_KINDS[0].next,
        "SPECIFICATION Spec",
      ),
    ).toEqual({
      printed: ['{<<"Init", 5, 1, 5, 49, "Outer">>}'],
      coverage: [
        [
          "Init line 5, col 1 to line 5, col 4 of module Inner (5 1 5 49) 1:1",
          "line 5, col 9 to line 5, col 13 of module Inner: 1",
        ],
        [
          "Action line 5, col 1 to line 5, col 49 of module Outer 3:6",
          "line 5, col 26 to line 5, col 26 of module Outer: 8",
          "line 5, col 38 to line 5, col 41 of module Outer: 3",
          "line 5, col 49 to line 5, col 49 of module Outer: 17",
          "line 6, col 26 to line 6, col 27 of module MidD: 8",
          "line 6, col 38 to line 6, col 45 of module MidD: 3",
          "line 6, col 53 to line 6, col 53 of module MidD: 17",
          ...DISJUNCTION_LINES,
        ],
      ],
    });
  });

  it.each([
    ["3", []],
    ["N", ["line 6, col 27 to line 6, col 27 of module M: 15"]],
  ])("counts the reads of %s through two instances without entering it", async (value, passed) => {
    const modules = new Map([
      [
        "A",
        "---- MODULE A ----\nEXTENDS Integers\nCONSTANT J\nVARIABLE w\nLib == INSTANCE B WITH K <- J, u <- w\nCan == Lib!Can\n====",
      ],
      [
        "B",
        "---- MODULE B ----\nEXTENDS Integers\nCONSTANT K\nVARIABLE u\nD == <<K, K>>\nF == [i \\in {1} |-> K = K]\nCan == ENABLED (u' = K) /\\ D = D\n====",
      ],
    ]);
    const result = await check({
      source: `---- MODULE M ----\nEXTENDS Integers\nCONSTANT N\nVARIABLE x\nOwn == N + 1\nI == INSTANCE A WITH J <- ${value}, w <- x\nInit == x = 0\nNext == I!Can /\\ x' = (x + 1) % 3\n====`,
      config: "CONSTANT N = 3\nINIT Init\nNEXT Next",
      coverage: 1,
      loadModule: (name) => modules.get(name),
    });
    expect(formatCoverage(result)?.at(-1)).toEqual([
      ...passed,
      "line 5, col 29 to line 5, col 29 of module A: 15",
      "line 7, col 8 to line 7, col 23 of module B: 6",
      "|line 7, col 17 to line 7, col 22 of module B: 3",
      "line 7, col 28 to line 7, col 32 of module B: 6",
      "|line 7, col 28 to line 7, col 28 of module B: 3",
      "|line 7, col 32 to line 7, col 32 of module B: 3",
      "line 8, col 18 to line 8, col 33 of module M: 3",
    ]);
  });
});

const INNER_MODULES: Record<string, string> = {
  Stateful: "EXTENDS Naturals\nCONSTANT c, Op(_)\nVARIABLE v\nUse == Op(v) + c",
  Pure: "EXTENDS Naturals\nCONSTANT c, Op(_)\nUse == Op(c) + c",
  Holder: "CONSTANT Op(_)\nUse == Op(1)",
  Primed: "EXTENDS Naturals\nCONSTANT c, Op(_)\nUse == Op(c)' + c",
  Vars: "EXTENDS Naturals\nVARIABLE v, w\nUse == v + w",
  Applied: "CONSTANT c, Op(_)\nUse == Op(c)",
  Assumed: "CONSTANT C, D\nASSUME C = {}\nTHEOREM ASSUME D PROVE TRUE",
  Nested: "EXTENDS Naturals\nCONSTANT c, Op(_)\nVARIABLE v\nUse == Op(v') /\\ c = 1",
  Twice: "CONSTANT c, Op(_, _)\nUse == Op(c, c)\nOther(d) == Op(d, c)",
  Passed: "CONSTANT c, Op(_)\nAp(F(_), a) == F(a)\nUse == Ap(Op, c)",
  Handed: "CONSTANT Op(_)\nVARIABLE v\nH(F(_)) == F(v')\nUse == H(Op)",
  Primes: "F(a) == LET G == a' IN G",
  Labeled: "CONSTANT c\nVARIABLE w\nD == lab :: ENABLED (w' = c)",
  Lifted: "CONSTANT Op(_)\nD == Op(1)",
  LiftedUnused: "CONSTANT Op(_)\nU(K(_)) == 1\nD == U(Op)",
  Recursed: "CONSTANT Op(_)\nRECURSIVE R(_)\nR(n) == 0\nD == R(Op(1))",
  RecursedApplies: "CONSTANT Op(_)\nRECURSIVE R(_)\nR(n) == Op(n)\nD == R(1)",
  Between:
    "CONSTANT Op(_)\nRECURSIVE R(_)\nG(n) == R(1)\nR(m) == G(m)\nD == G(Op(1))\nTHEOREM T == G(Op(1)) = 0",
  BetweenAssumed:
    "CONSTANT Op(_)\nRECURSIVE R(_)\nG(n) == R(1)\nR(m) == G(m)\nTHEOREM T == ASSUME TRUE PROVE G(Op(1)) = 0",
  Proved: "CONSTANT c\nVARIABLE w\nTHEOREM T == ENABLED (w' = c)",
  Stepped: "CONSTANT c\nVARIABLE w\nTHEOREM T == w' = c",
  Reset: "VARIABLE w\nTHEOREM T == w' = 0",
  ResetGoal: "VARIABLE w\nTHEOREM T == ASSUME TRUE PROVE w' = 0",
  ResetHypothesis: "VARIABLE w\nTHEOREM T == ASSUME w' = 0 PROVE TRUE",
  ResetNested: "VARIABLE w\nTHEOREM T == ASSUME ASSUME w' = 0 PROVE TRUE PROVE TRUE",
  ResetNew: "VARIABLE w\nTHEOREM T == ASSUME NEW b \\in {w'} PROVE TRUE",
  Renewed: "VARIABLE w\nTHEOREM T == ASSUME NEW a PROVE a' = w",
  Ignored: "CONSTANT c, Op(_)\nX == c",
  Wrapper: "P(G(_)) == INSTANCE Pure WITH c <- 1, Op <- G",
  PureHolder: "CONSTANT Op(_)\nN == INSTANCE Pure WITH c <- 1, Op <- Op",
  Outer:
    "EXTENDS Naturals\nCONSTANT c\nN == INSTANCE Twice WITH c <- c, Op <- LAMBDA a, b : a + b\nUse == N!Use",
  Functions:
    "EXTENDS Naturals\nCONSTANT c\nf[i \\in {1}] == c + i\nRECURSIVE g(_)\ng(n) == IF n = 0 THEN c ELSE g(n - 1)",
};

const checkSubstitution = (body: string) =>
  check({
    source: `---- MODULE Main ----\nEXTENDS Naturals\nVARIABLE x\n${body}\nInit == x = 0\nNext == x' = x\n====`,
    config: "INIT Init\nNEXT Next",
    loadModule: (name) =>
      name in INNER_MODULES ? `---- MODULE ${name} ----\n${INNER_MODULES[name]}\n====` : undefined,
  });

const getLevelError = (module: string, name: string, level: number) =>
  `Level error in instantiating module '${module}':\nThe level of the expression or operator substituted for '${name}' \nmust be at most ${level}.`;

const getLeibnizError = (module: string) =>
  `Error in instantiating module '${module}':\n A non-Leibniz operator substituted for 'Op'.`;

const getArgumentError = (module: string, index: number, maximum: number) =>
  `Level error when instantiating module '${module}':\nThe level of the argument ${index} of the operator Op' \nmust be at most ${maximum}.`;

const getMessagePattern = (messages: string[]) =>
  new RegExp(
    `^${messages
      .map(
        (message) =>
          `line \\d+, col \\d+ to line \\d+, col \\d+ of module Main\\n\\n${message.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}`,
      )
      .join("\\n\\n")}$`,
  );

describe("substitution levels match SANY", () => {
  it.each([
    [
      "I == INSTANCE Stateful WITH c <- 1, Op <- LAMBDA a : a + x, v <- x",
      [getLevelError("Stateful", "Op", 0)],
    ],
    [
      "I == INSTANCE Stateful WITH c <- x, Op <- LAMBDA a : a, v <- x",
      [getLevelError("Stateful", "c", 0)],
    ],
    [
      "I == INSTANCE Stateful WITH c <- x', Op <- LAMBDA a : a, v <- x",
      [getLevelError("Stateful", "c", 0)],
    ],
    [
      "INSTANCE Stateful WITH c <- x, Op <- LAMBDA a : a, v <- x",
      [getLevelError("Stateful", "c", 0)],
    ],
    [
      "F(a) == a + x\nI == INSTANCE Stateful WITH c <- 1, Op <- F, v <- x",
      [getLevelError("Stateful", "Op", 0)],
    ],
    ["I == INSTANCE Vars WITH v <- x', w <- x", [getLevelError("Vars", "v", 1)]],
    [
      "I == INSTANCE Vars WITH v <- [](x = 1), w <- x",
      [getLevelError("Vars", "v", 1), getLevelError("Vars", "v", 2)],
    ],
    [
      "I == INSTANCE Primed WITH c <- 1, Op <- LAMBDA a : a + x",
      [getLevelError("Primed", "Op", 0)],
    ],
    ["I == INSTANCE Pure WITH c <- [](x = 1), Op <- LAMBDA a : a", [getLevelError("Pure", "c", 2)]],
    ["I == INSTANCE Assumed WITH C <- [](x = 0), D <- TRUE", [getLevelError("Assumed", "C", 2)]],
    ["I == INSTANCE Assumed WITH C <- TRUE, D <- [](x = 0)", [getLevelError("Assumed", "D", 2)]],
    ["I == INSTANCE Outer WITH c <- [](x = 1)", [getLevelError("Outer", "c", 2)]],
    ["I == INSTANCE Functions WITH c <- [](x = 1)", [getLevelError("Functions", "c", 2)]],
    [
      "I == INSTANCE Applied WITH c <- [](x = 1), Op <- LAMBDA a : a + 1",
      [getArgumentError("Applied", 0, 2)],
    ],
    [
      "I == INSTANCE Twice WITH c <- [](x = 1), Op <- LAMBDA a, b : a + b",
      [getArgumentError("Twice", 0, 2), getArgumentError("Twice", 1, 2)],
    ],
    [
      "I == INSTANCE Passed WITH c <- [](x = 1), Op <- LAMBDA a : a + 1",
      [getArgumentError("Passed", 0, 2)],
    ],
    ...["'", "UNCHANGED"].map((operator): [string, string[]] => [
      `I == INSTANCE Nested WITH c <- 1, Op <- ${operator}, v <- x`,
      [
        getLevelError("Nested", "Op", 0),
        getLeibnizError("Nested"),
        `Level error in instantiating module 'Nested':\nThe level of the argument 1 of the operator ${operator} \nmust be at least 2.`,
      ],
    ]),
    [
      "Foo == LET I == INSTANCE Stateful WITH c <- x, Op <- LAMBDA a : a, v <- x IN I!Use",
      [getLevelError("Stateful", "c", 0)],
    ],
    [
      "Foo == LET k == x\n           I == INSTANCE Stateful WITH c <- k, Op <- LAMBDA a : a, v <- x IN I!Use",
      [getLevelError("Stateful", "c", 0)],
    ],
    [
      "Foo == LET k == x\n           j == k + 1\n           I == INSTANCE Stateful WITH c <- j, Op <- LAMBDA a : a, v <- x IN I!Use",
      [getLevelError("Stateful", "c", 0)],
    ],
    [
      "Foo == LET F(a) == a + x\n           I == INSTANCE Stateful WITH c <- 1, Op <- F, v <- x IN I!Use",
      [getLevelError("Stateful", "Op", 0)],
    ],
    [
      "Foo == LET F(a) == a'\n           I == INSTANCE Pure WITH c <- 1, Op <- F IN I!Use",
      [getLeibnizError("Pure")],
    ],
    ["F(a) == a'\nI == INSTANCE Pure WITH c <- 1, Op <- F", [getLeibnizError("Pure")]],
    ["I == INSTANCE Pure WITH c <- 1, Op <- LAMBDA a : ENABLED a", [getLeibnizError("Pure")]],
    ["I == INSTANCE Pure WITH c <- 1, Op <- LAMBDA a : UNCHANGED a", [getLeibnizError("Pure")]],
    [
      "I == INSTANCE Pure WITH c <- 1, Op <- LAMBDA a : [](a = 1)",
      [getLeibnizError("Pure"), getLevelError("Pure", "Op", 2)],
    ],
    [
      "G(b) == b'\nF(a) == G(a) + 1\nI == INSTANCE Pure WITH c <- 1, Op <- F",
      [getLeibnizError("Pure")],
    ],
    [
      "a ++ b == a' + b\nF(a) == a ++ 1\nI == INSTANCE Pure WITH c <- 1, Op <- F",
      [getLeibnizError("Pure")],
    ],
    [
      "F(a) == \\E k \\in {1} : a' = k\nI == INSTANCE Pure WITH c <- 1, Op <- F",
      [getLeibnizError("Pure")],
    ],
    ["F(a) == [a = 1]_a\nI == INSTANCE Pure WITH c <- 1, Op <- F", [getLeibnizError("Pure")]],
  ])("rejects %s", async (body, messages) => {
    await expect(checkSubstitution(body)).rejects.toThrow(TlaSyntaxError);
    await expect(checkSubstitution(body)).rejects.toThrow(getMessagePattern(messages));
  });

  it("reports an error at the whole instance, like SANY", async () => {
    const body = "I == INSTANCE Pure WITH c <- 1, Op <- LAMBDA a : ENABLED a";
    await expect(checkSubstitution(body)).rejects.toThrow(
      createSanyError([
        {
          location: `line 4, col 1 to line 4, col ${body.length} of module Main`,
          message: getLeibnizError("Pure"),
        },
      ]),
    );
  });

  it.each([
    "I == INSTANCE Stateful WITH c <- 1, Op <- LAMBDA a : a + 1, v <- x",
    "I == INSTANCE Pure WITH c <- x, Op <- LAMBDA a : a + x",
    "I == INSTANCE Pure WITH c <- x', Op <- LAMBDA a : a",
    "I == INSTANCE Vars WITH v <- ENABLED (x' = 1), w <- x",
    "I == INSTANCE Applied WITH c <- x', Op <- LAMBDA a : a + 1",
    "I == INSTANCE Applied WITH c <- [](x = 1), Op <- LAMBDA a : a",
    "I == INSTANCE Assumed WITH C <- x', D <- x'",
    "I == INSTANCE Outer WITH c <- x'",
    "I == INSTANCE Nested WITH c <- 1, Op <- LAMBDA a : a = 1, v <- x",
    "I == INSTANCE Twice WITH c <- [](x = 1), Op <- LAMBDA a, b : a",
    "P(k) == INSTANCE Stateful WITH c <- k, Op <- LAMBDA a : a + k, v <- x",
    "Foo == LET k == 1\n           I == INSTANCE Stateful WITH c <- k, Op <- LAMBDA a : a, v <- x IN I!Use",
    "Foo == \\E k \\in {1} : LET I == INSTANCE Stateful WITH c <- k, Op <- LAMBDA a : a, v <- x IN I!Use",
    "F(a) == x' + a\nI == INSTANCE Pure WITH c <- 1, Op <- F",
    "H(K(_)) == 1\nF(a) == H(LAMBDA b : a')\nI == INSTANCE Pure WITH c <- 1, Op <- F",
    "H2(J(_)) == 1\nH(K(_)) == H2(K)\nF(a) == H(LAMBDA b : a')\nI == INSTANCE Pure WITH c <- 1, Op <- F",
    "G(y) == 1\nH(K(_)) == G(K(1))\nF(a) == H(LAMBDA b : a')\nI == INSTANCE Pure WITH c <- 1, Op <- F",
    "P(a) == INSTANCE LiftedUnused WITH Op <- LAMBDA b : a'\nI == INSTANCE Pure WITH c <- 1, Op <- P!D",
    "H(K(_)) == LET RECURSIVE R(_) R(n) == 0 IN R(K(1))\nF(a) == H(LAMBDA b : a')\nI == INSTANCE Pure WITH c <- 1, Op <- F",
    "H(K(_)) == LET RECURSIVE A(_), R(_)\n               A(n) == IF n = 0 THEN K(1) ELSE A(n - 1)\n               R(n) == 0\n           IN R(2)\nF(a) == H(LAMBDA b : a')\nI == INSTANCE Pure WITH c <- 1, Op <- F",
    "RECURSIVE R(_)\nR(n) == 0\nG(n) == R(n)\nH(K(_)) == G(K(1))\nF(a) == H(LAMBDA b : a')\nI == INSTANCE Pure WITH c <- 1, Op <- F",
    "P(a) == INSTANCE Recursed WITH Op <- LAMBDA b : a'\nI == INSTANCE Pure WITH c <- 1, Op <- P!D",
    "I(a) == INSTANCE Stepped WITH c <- a, w <- x\nF(a) == I(a)!T\nJ == INSTANCE Pure WITH c <- 1, Op <- F\nK == INSTANCE Pure WITH c <- 1, Op <- I!T",
    "I(a) == INSTANCE Renewed WITH w <- a\nF(a) == I(a)!T\nJ == INSTANCE Pure WITH c <- 1, Op <- F\nK == INSTANCE Pure WITH c <- 1, Op <- I!T",
    "B(a) == INSTANCE BetweenAssumed WITH Op <- LAMBDA b : a\nF(a) == B(a)!T\nI == INSTANCE Pure WITH c <- 1, Op <- F",
    "P(G(_)) == INSTANCE Pure WITH c <- 1, Op <- G\nF(a) == x' + a\nUse == P(F)!Use",
    "P(G(_)) == INSTANCE Pure WITH c <- 1, Op <- LAMBDA b : G(1) + b\nF(a) == a'\nUse == P(F)!Use",
    "P(G(_)) == INSTANCE Pure WITH c <- 1, Op <- G\nF(a) == a'\nR(H(_)) == P(LAMBDA b : H(1) + b)!Use\nUse == R(F)",
    "P(G(_, _)) == INSTANCE Pure WITH c <- 1, Op <- LAMBDA b : G(b, 1)\nF(u, v) == u + v'\nUse == P(F)!Use",
    "P(G(_)) == INSTANCE Pure WITH c <- 1, Op <- G\nF(a) == {a}\nUse == P(F)!Nat",
    "P(G(_)) == INSTANCE Pure WITH c <- 1, Op <- G\nF(a) == {a}\nUse == P(F)!+(1, 2)",
    "F(a) == {a}\nUse == LET P(G(_)) == INSTANCE Pure WITH c <- 1, Op <- G IN P(F)!Nat",
    "I == INSTANCE Passed WITH c <- x', Op <- LAMBDA a : a + 1",
    "I == INSTANCE Handed WITH Op <- LAMBDA a : a = 1, v <- x",
  ])("accepts %s", async (body) => {
    expect((await checkSubstitution(body)).status).toBe("success");
  });
});

describe("Leibniz checks where tla-ts deviates from SANY", () => {
  const getLowerBoundError = (module: string, operator: string) =>
    `Level error in instantiating module '${module}':\nThe level of the argument 1 of the operator ${operator} \nmust be at least 2.`;

  it.each([
    [
      "F(a) == LET G == a' IN G\nI == INSTANCE Pure WITH c <- 1, Op <- F",
      [getLeibnizError("Pure")],
    ],
    [
      "F(a) == LET G == 1 IN a' + G\nI == INSTANCE Pure WITH c <- 1, Op <- F",
      [getLeibnizError("Pure")],
    ],
    [
      "F(a) == LET G(b) == b' IN G(a)\nI == INSTANCE Pure WITH c <- 1, Op <- F",
      [getLeibnizError("Pure")],
    ],
    [
      "F(a) == LET G == a' IN G\nI == INSTANCE Applied WITH c <- [](x = 1), Op <- F",
      [getLeibnizError("Applied"), getArgumentError("Applied", 0, 1)],
    ],
    [
      "F(a) == LET G == a' IN G\nI == INSTANCE Nested WITH c <- 1, Op <- F, v <- x",
      [
        getLevelError("Nested", "Op", 0),
        getLeibnizError("Nested"),
        getLowerBoundError("Nested", "F"),
      ],
    ],
    [
      "F(a) == LET G == a' IN G\nI == INSTANCE Passed WITH c <- x', Op <- F",
      [getLeibnizError("Passed"), getArgumentError("Passed", 0, 1)],
    ],
    [
      "F(a) == LET G == a' IN G\nI == INSTANCE Handed WITH Op <- F, v <- x",
      [
        getLevelError("Handed", "Op", 0),
        getLeibnizError("Handed"),
        getLowerBoundError("Handed", "F"),
      ],
    ],
    [
      "Q == INSTANCE Primes\nI == INSTANCE Nested WITH c <- 1, Op <- Q!F, v <- x",
      [
        getLevelError("Nested", "Op", 0),
        getLeibnizError("Nested"),
        getLowerBoundError("Nested", "Q!F"),
      ],
    ],
  ])("reports %s as SANY reports it with the LET inlined", async (body, messages) => {
    await expect(checkSubstitution(body)).rejects.toThrow(TlaSyntaxError);
    await expect(checkSubstitution(body)).rejects.toThrow(getMessagePattern(messages));
  });

  it.each([
    "F(a) == lab :: ENABLED (x' = a)\nI == INSTANCE Pure WITH c <- 1, Op <- F",
    "F(a) == TRUE /\\ lab :: ENABLED (x' = a)\nI == INSTANCE Pure WITH c <- 1, Op <- F",
    "F(a) == \\A b \\in {1} : lab(b) :: ENABLED (x' = a + b)\nI == INSTANCE Pure WITH c <- 1, Op <- F",
    "J(q) == INSTANCE Labeled WITH c <- q, w <- x\nI == INSTANCE Pure WITH c <- 1, Op <- J!D",
  ])("reports %s as SANY reports it with the label removed", async (body) => {
    await expect(checkSubstitution(body)).rejects.toThrow(
      getMessagePattern([getLeibnizError("Pure")]),
    );
  });

  it.each([
    "H(K(_)) == K(1)\nF(a) == H(LAMBDA b : a') + 1\nI == INSTANCE Pure WITH c <- 1, Op <- F",
    "H(K(_)) == K(1)\nF(a) == LET G(b) == a' IN H(G) + 1\nI == INSTANCE Pure WITH c <- 1, Op <- F",
    "G(y) == y + 1\nH(K(_)) == G(K(1))\nF(a) == H(LAMBDA b : a')\nI == INSTANCE Pure WITH c <- 1, Op <- F",
    "P(a) == INSTANCE Lifted WITH Op <- LAMBDA b : a'\nI == INSTANCE Pure WITH c <- 1, Op <- P!D",
  ])("reports %s as SANY reports it with the operator argument inlined", async (body) => {
    await expect(checkSubstitution(body)).rejects.toThrow(
      getMessagePattern([getLeibnizError("Pure")]),
    );
  });

  it.each([
    "H(K(_)) == LET RECURSIVE R(_) R(n) == K(n) IN R(1)\nF(a) == H(LAMBDA b : a')\nI == INSTANCE Pure WITH c <- 1, Op <- F",
    "H(K(_)) == LET RECURSIVE R(_, _) R(n, k) == IF n = 0 THEN 0 ELSE R(n - 1, k) IN R(3, K(1))\nF(a) == H(LAMBDA b : a')\nI == INSTANCE Pure WITH c <- 1, Op <- F",
    "H(K(_)) == LET RECURSIVE A(_), B(_), C(_)\n               A(n) == IF n = 0 THEN 0 ELSE B(n - 1)\n               B(n) == IF n = 0 THEN 0 ELSE C(n - 1)\n               C(n) == IF n = 0 THEN K(1) ELSE A(n - 1)\n           IN A(2)\nF(a) == H(LAMBDA b : a')\nI == INSTANCE Pure WITH c <- 1, Op <- F",
    "H(K(_)) == LET RECURSIVE A(_), B(_)\n               A(n) == IF n = 0 THEN K(1) ELSE A(n - 1)\n               B(n) == IF n = 0 THEN 0 ELSE B(n - 1)\n           IN B(2)\nF(a) == H(LAMBDA b : a')\nI == INSTANCE Pure WITH c <- 1, Op <- F",
    "H(K(_)) == LET RECURSIVE A(_), B(_), D(_)\n               A(n) == B(n)\n               B(n) == A(n)\n               D(n) == K(n)\n           IN A(1)\nF(a) == H(LAMBDA b : a')\nI == INSTANCE Pure WITH c <- 1, Op <- F",
    "H(K(_)) == LET RECURSIVE R(_), S(_)\n               R(n) == S(1)\n               S(m) == S(m)\n           IN R(K(1))\nF(a) == H(LAMBDA b : a')\nI == INSTANCE Pure WITH c <- 1, Op <- F",
    "P(a) == INSTANCE RecursedApplies WITH Op <- LAMBDA b : a'\nI == INSTANCE Pure WITH c <- 1, Op <- P!D",
    "H(K(_)) == LET RECURSIVE R(_)\n               G(n) == R(1)\n               R(m) == G(m)\n           IN G(K(1))\nF(a) == H(LAMBDA b : a')\nI == INSTANCE Pure WITH c <- 1, Op <- F",
    "H(K(_)) == LET RECURSIVE A(_), B(_)\n               A(n) == B(n)\n               D(n) == K(n)\n               B(n) == A(n)\n           IN A(1)\nF(a) == H(LAMBDA b : a')\nI == INSTANCE Pure WITH c <- 1, Op <- F",
    "RECURSIVE R(_)\nG(n) == R(1)\nR(m) == G(m)\nH(K(_)) == G(K(1))\nF(a) == H(LAMBDA b : a')\nI == INSTANCE Pure WITH c <- 1, Op <- F",
    "RECURSIVE R(_)\nG(n) == R(1)\nR(m) == G(m)\nP(Q(_)) == Q(1)\nH(K(_)) == P(LAMBDA y : G(K(y)))\nF(a) == H(LAMBDA b : a')\nI == INSTANCE Pure WITH c <- 1, Op <- F",
    "RECURSIVE R(_)\nG(n) == R(1)\nR(m) == G(m)\nL(K(_)) == INSTANCE Lifted WITH Op <- LAMBDA y : G(K(y))\nF(a) == L(LAMBDA b : a')!D\nI == INSTANCE Pure WITH c <- 1, Op <- F",
    "B(a) == INSTANCE Between WITH Op <- LAMBDA b : a'\nF(a) == B(a)!T\nI == INSTANCE Pure WITH c <- 1, Op <- F",
    "B(a) == INSTANCE Between WITH Op <- LAMBDA b : a'\nI == INSTANCE Pure WITH c <- 1, Op <- B!D",
    "B(a) == INSTANCE BetweenAssumed WITH Op <- LAMBDA b : a'\nF(a) == B(a)!T\nI == INSTANCE Pure WITH c <- 1, Op <- F",
  ])(
    "rejects %s, where tla-ts cannot show a recursive operator ignores the operator argument",
    async (body) => {
      await expect(checkSubstitution(body)).rejects.toThrow(
        getMessagePattern([getLeibnizError("Pure")]),
      );
    },
  );

  it.each(["A(J) == LET L == J IN L", "A(K) == LET L == K IN L"])(
    "accepts an operator argument that a recursive operator cannot name, as TLC does, beside %s",
    async (definition) => {
      const body = `RECURSIVE R(_)\n${definition}\nR(n) == IF n = 0 THEN 0 ELSE R(n - 1)\nH(K(_)) == R(1)\nF(a) == H(LAMBDA b : a')\nI == INSTANCE Pure WITH c <- 1, Op <- F`;
      expect((await checkSubstitution(body)).status).toBe("success");
    },
  );

  it.each(["i", "j"])(
    "accepts an operator whose formal shares a recursive member's parameter's name, as TLC does, where X's is %s",
    async (name) => {
      const body = `RECURSIVE R(_)\nX(${name}) == LET RECURSIVE Q(_)\n            Q(k) == IF k = 0 THEN ${name} ELSE Q(k - 1)\n        IN Q(1)\nR(n) == IF n = 0 THEN 0 ELSE R(n - 1)\nF(i) == ENABLED (x' = R(1))\nI == INSTANCE Holder WITH Op <- F`;
      expect((await checkSubstitution(body)).status).toBe("success");
    },
  );

  it("rejects an operator argument that a recursive operator can name and may apply", async () => {
    const body =
      "H(K(_)) == LET RECURSIVE R(_)\n               L == K(1)\n               R(n) == IF n = 0 THEN 0 ELSE R(n - 1)\n           IN R(1)\nF(a) == H(LAMBDA b : a')\nI == INSTANCE Pure WITH c <- 1, Op <- F";
    await expect(checkSubstitution(body)).rejects.toThrow(
      getMessagePattern([getLeibnizError("Pure")]),
    );
  });

  it.each([
    "I(a) == INSTANCE Proved WITH c <- a, w <- x\nF(a) == I(a)!T\nJ == INSTANCE Pure WITH c <- 1, Op <- F",
    "I(a) == INSTANCE Proved WITH c <- a, w <- x\nJ == INSTANCE Pure WITH c <- 1, Op <- I!T",
    "I(a) == INSTANCE Reset WITH w <- a\nF(a) == I(a)!T\nJ == INSTANCE Pure WITH c <- 1, Op <- F",
    "I(a) == INSTANCE Reset WITH w <- a\nJ == INSTANCE Pure WITH c <- 1, Op <- I!T",
  ])("reports %s as SANY reports it with the THEOREM made a definition", async (body) => {
    await expect(checkSubstitution(body)).rejects.toThrow(
      getMessagePattern([getLeibnizError("Pure")]),
    );
  });

  it.each([
    "I(a) == INSTANCE ResetGoal WITH w <- a\nF(a) == I(a)!T\nJ == INSTANCE Pure WITH c <- 1, Op <- F",
    "I(a) == INSTANCE ResetGoal WITH w <- a\nJ == INSTANCE Pure WITH c <- 1, Op <- I!T",
    "I(a) == INSTANCE ResetHypothesis WITH w <- a\nF(a) == I(a)!T\nJ == INSTANCE Pure WITH c <- 1, Op <- F",
    "I(a) == INSTANCE ResetNested WITH w <- a\nF(a) == I(a)!T\nJ == INSTANCE Pure WITH c <- 1, Op <- F",
    "I(a) == INSTANCE ResetNew WITH w <- a\nF(a) == I(a)!T\nJ == INSTANCE Pure WITH c <- 1, Op <- F",
  ])(
    "reports %s as SANY reports it with the ASSUME/PROVE theorem made a definition of its formula",
    async (body) => {
      await expect(checkSubstitution(body)).rejects.toThrow(
        getMessagePattern([getLeibnizError("Pure")]),
      );
    },
  );

  it.each([
    ["P(G(_)) == INSTANCE Pure WITH c <- 1, Op <- G\nF(a) == a'\nUse == P(F)!Use", "Pure"],
    [
      "P(G(_)) == INSTANCE Pure WITH c <- 1, Op <- G\nF(a) == a'\nR(H(_)) == P(H)!Use\nUse == R(F)",
      "Pure",
    ],
    ["P(G(_)) == INSTANCE Pure WITH c <- 1, Op <- G\nUse == P(LAMBDA b : b')!Use", "Pure"],
    [
      "P(G(_)) == INSTANCE Pure WITH c <- 1, Op <- G\nF(a) == a'\nR(H(_)) == P(LAMBDA b : H(b))!Use\nUse == R(F)",
      "Pure",
    ],
    [
      "P(G(_)) == INSTANCE Pure WITH c <- 1, Op <- LAMBDA b : G(b) + 1\nF(a) == a'\nUse == P(F)!Use",
      "Pure",
    ],
    [
      "P(G(_)) == INSTANCE Pure WITH c <- 1, Op <- G\nF(a) == a'\nR(H(_)) == LET L(y) == P(H)!Use IN 1\nUse == R(F)",
      "Pure",
    ],
    [
      "P(G(_)) == INSTANCE Pure WITH c <- 1, Op <- G\nF(a) == a'\nR(H(_)) == lab :: P(H)!Use\nUse == R(F)",
      "Pure",
    ],
    ["P(G(_)) == INSTANCE Ignored WITH c <- 1, Op <- G\nF(a) == a'\nUse == P(F)!X", "Ignored"],
    [
      "P(G(_, _)) == INSTANCE Twice WITH c <- 1, Op <- G\nF(a, b) == a + b'\nUse == P(F)!Use",
      "Twice",
    ],
    ["W == INSTANCE Wrapper\nF(a) == a'\nUse == W!P(F)!Use", "Pure"],
    ["R(H(_)) == INSTANCE PureHolder WITH Op <- H\nF(a) == a'\nUse == R(F)!N!Use", "PureHolder"],
    ["P(G(_)) == INSTANCE Pure WITH c <- 1, Op <- G\nF(a) == a'\nUse == P(F)!Nat", "Pure"],
    ["P(G(_)) == INSTANCE Pure WITH c <- 1, Op <- G\nF(a) == a'\nUse == P(F)!+(1, 2)", "Pure"],
    ["F(a) == a'\nUse == LET P(G(_)) == INSTANCE Pure WITH c <- 1, Op <- G IN P(F)!Nat", "Pure"],
  ])("reports %s as SANY reports it with the instance inlined", async (body, module) => {
    await expect(checkSubstitution(body)).rejects.toThrow(
      getMessagePattern([getLeibnizError(module)]),
    );
  });

  it("rejects a non-Leibniz operator substituted for an operator constant under a LET, which SANY accepts", async () => {
    await expect(
      check({
        source:
          "---- MODULE M ----\nVARIABLE x\nF(a) == LET L == 1 IN ENABLED (x' = a)\n---- MODULE Inner ----\nCONSTANT c\nVARIABLE w\nD == LET L == 1 IN ENABLED (w' = c)\n====\n---- MODULE Other ----\nCONSTANT Op(_)\n====\nJ(q) == INSTANCE Inner WITH c <- q, w <- x\nINSTANCE Other WITH Op <- F\nINSTANCE Other WITH Op <- J!D\nInit == x = 0\nNext == x' = x\n====",
        config: "INIT Init\nNEXT Next",
      }),
    ).rejects.toThrow(
      createSanyError(
        [
          ["13", "27"],
          ["14", "29"],
        ].map((entry) => ({
          location: `line ${entry[0]}, col 1 to line ${entry[0]}, col ${entry[1]} of module M`,
          message:
            "Error in instantiating module 'Other':\n A non-Leibniz operator substituted for 'Op'.",
        })),
      ),
    );
  });

  it.each([
    ["w", "Fun[z \\in 1..2] == b"],
    ["w", "Fun[z \\in 1..2] == IF z = 1 THEN b ELSE Fun[1]"],
    ["c", "Fun[z \\in 1..2] == b"],
    ["c", "Fun[z \\in 1..2] == IF z = 1 THEN b ELSE Fun[1]"],
  ])(
    "substitutes the outer variable in a function of nested instances next to a variable %s: %s",
    async (other, definition) => {
      const checkInvariant = (invariant: string) =>
        check({
          source: `---- MODULE M ----\nEXTENDS Integers\n---- MODULE B ----\nVARIABLE b\n${definition}\n====\n---- MODULE C ----\nVARIABLE c\nD == INSTANCE B WITH b <- c + 1\n====\nVARIABLES x, ${other}\nI == INSTANCE C WITH c <- x\nInit == x = 0 /\\ ${other} = 10\nNext == x' = 1 - x /\\ ${other}' = ${other}\nInv == ${invariant}\n====`,
          config: "INIT Init\nNEXT Next\nINVARIANT Inv",
        });
      expect(await checkInvariant("I!D!Fun[2] = x + 1")).toMatchObject({
        status: "success",
        generatedStates: 3,
        distinctStates: 2,
      });
      expect(await checkInvariant("I!D!Fun[2] # 2")).toMatchObject({
        status: "invariant-violation",
        generatedStates: 2,
        distinctStates: 2,
      });
    },
  );
});
