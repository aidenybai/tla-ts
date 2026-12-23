import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { TlaZenonError } from "../../src/errors";
import { checkProof } from "../../src/prover/zenon/check/check";
import { createExpressions, UNIVERSE, type Expr } from "../../src/prover/zenon/expr";
import { makeRelationRule, makeRule, type Proof } from "../../src/prover/zenon/proof";
import { decideZenon, runZenon } from "../../src/prover/zenon/decide";

const FIXTURES = join(import.meta.dirname, "../fixtures/zenon");

const readFixture = (path: string) => readFileSync(join(FIXTURES, path), "utf8");

const statistics: Record<string, { nodesSearched: number; proofNodes: number }> = JSON.parse(
  readFixture("statistics.json"),
);
const fixtures = Object.entries(statistics).map((entry) => ({
  path: entry[0],
  expected: entry[1],
  text: readFixture(entry[0]),
}));

const isarFixtures = fixtures
  .filter((fixture) => !fixture.path.startsWith("unknown/"))
  .map((fixture) => ({
    ...fixture,
    isar: readFixture(fixture.path.replace(/\.znn$/, ".isar")),
  }));

const COLLECTOR_NAMED = new Set([
  "proved/AtomicBakeryWithoutSMT-116.znn",
  "proved/AtomicBakeryWithoutSMT-414.znn",
  "proved/FiniteSetTheorems_proofs-138.znn",
]);

const TOKEN = /z_[Hh][a-z]+(?=_z_[Hh]|[^\w']|$)|_(?=z_[Hh])|[A-Za-z_][\w']*|\s+|./gs;
const LABEL = /^z_([Hh])([a-z]+)$/;
const NAME = /^[A-Za-z_][\w']*$/;
const BINDERS = ["\\<lambda>", "\\\\A ", "\\\\E ", "CHOOSE ", "!!"];

interface Scope {
  left: string;
  right: string;
  depth: number;
}

const isEqualUpToRenaming = (left: string, right: string) => {
  const leftTokens = left.match(TOKEN) ?? [];
  const rightTokens = right.match(TOKEN) ?? [];
  if (leftTokens.length !== rightTokens.length) return false;
  const bijections = new Map<string, [Map<string, string>, Map<string, string>]>();
  const isPaired = (kind: string, source: string, target: string) => {
    const maps = bijections.get(kind) ?? [new Map<string, string>(), new Map<string, string>()];
    bijections.set(kind, maps);
    if (!maps[0].has(source) && !maps[1].has(target)) {
      maps[0].set(source, target);
      maps[1].set(target, source);
    }
    return maps[0].get(source) === target && maps[1].get(target) === source;
  };
  const isBinder = (tokens: string[], position: number) =>
    BINDERS.some((binder) =>
      tokens
        .slice(Math.max(0, position - 4), position)
        .join("")
        .endsWith(binder),
    );
  const scopes: Scope[] = [];
  let depth = 0;
  return leftTokens.every((leftToken, position) => {
    const rightToken = rightTokens[position];
    const leftLabel = LABEL.exec(leftToken);
    const rightLabel = LABEL.exec(rightToken);
    const isMatch = (() => {
      if (leftLabel !== null && rightLabel !== null)
        return leftLabel[1] === rightLabel[1] && isPaired("label", leftLabel[2], rightLabel[2]);
      if (!NAME.test(leftToken) || !NAME.test(rightToken)) return leftToken === rightToken;
      if (isBinder(leftTokens, position) && isBinder(rightTokens, position)) {
        scopes.push({ left: leftToken, right: rightToken, depth });
        return true;
      }
      const leftScope = scopes.findLast((scope) => scope.left === leftToken);
      const rightScope = scopes.findLast((scope) => scope.right === rightToken);
      if (leftScope !== undefined || rightScope !== undefined) return leftScope === rightScope;
      return leftToken.startsWith("zenon_V") && rightToken.startsWith("zenon_V")
        ? isPaired("fresh", leftToken, rightToken)
        : leftToken === rightToken;
    })();
    depth += leftToken === "(" ? 1 : leftToken === ")" ? -1 : 0;
    while (
      scopes.length > 0 &&
      (scopes[scopes.length - 1].depth > depth ||
        (leftToken === '"' && scopes[scopes.length - 1].depth === depth))
    )
      scopes.pop();
    return isMatch;
  });
};

const TIME_LIMIT_MS = 60_000;

describe("Zenon agrees with tlapm's Zenon", () => {
  it.each(fixtures)("searches $path the same way", (fixture) => {
    const run = runZenon(fixture.text, { timeLimitMs: TIME_LIMIT_MS });
    expect({ nodesSearched: run.nodesSearched, proofNodes: run.proofNodes }).toEqual(
      fixture.expected,
    );
    expect(decideZenon(fixture.text, { timeLimitMs: TIME_LIMIT_MS }).verdict).toBe(
      fixture.path.startsWith("unknown/") ? "unknown" : "unsat",
    );
    if (fixture.path.startsWith("unknown/")) expect(run.failure).toBe("exhausted");
  });

  it.each(isarFixtures.filter((fixture) => !COLLECTOR_NAMED.has(fixture.path)))(
    "prints the proof of $path that tlapm writes",
    (fixture) => {
      expect(decideZenon(fixture.text, { timeLimitMs: TIME_LIMIT_MS })).toEqual({
        verdict: "unsat",
        output: fixture.isar,
      });
    },
  );

  it.each(isarFixtures.filter((fixture) => COLLECTOR_NAMED.has(fixture.path)))(
    "prints the proof of $path that tlapm writes, up to the names of variables",
    (fixture) => {
      const decision = decideZenon(fixture.text, { timeLimitMs: TIME_LIMIT_MS });
      const proof = decision.output ?? "";
      expect(proof).not.toBe(fixture.isar);
      expect(isEqualUpToRenaming(proof, fixture.isar)).toBe(true);
    },
  );

  it("escapes the quotes of a string in the printed proof", () => {
    const text = `$goal (-. (= "a''b" "ab"))`;
    const proof = decideZenon(text, { timeLimitMs: TIME_LIMIT_MS }).output;
    expect(proof).toContain(String.raw`''a\\'\\'b''`);
    expect(proof).not.toContain("''a''b''");
  });

  it("tells proofs apart beyond the names of variables", () => {
    const isar = isarFixtures[0].isar;
    expect(isEqualUpToRenaming(isar, isar.replace("z_Ha", "z_Hb"))).toBe(false);
    expect(isEqualUpToRenaming(isar, isar.replace("FALSE", "TRUE"))).toBe(false);
  });

  it(
    "runs out of memory where tlapm's Zenon does",
    () => {
      const text = readFixture("memory/PaxosCommit_proof-253.znn");
      expect(runZenon(text, { timeLimitMs: TIME_LIMIT_MS }).failure).toBe("memory limit");
    },
    2 * TIME_LIMIT_MS,
  );

  it("stops at the deadline, where tlapm kills Zenon", () => {
    const text = readFixture("memory/PaxosCommit_proof-253.znn");
    expect(runZenon(text, { timeLimitMs: 200 }).failure).toBe("time limit");
  });
});

const FALSE_GOALS = {
  "a disjunction implies its first disjunct": "$goal (=> (\\/ p q) p)",
  "an existential gives a universal": '$hyp "h" (E. ((x) (P x)))\n$goal (A. ((x) (P x)))',
  "equality relates any two terms": '$hyp "h" (= a b)\n$goal (= a c)',
  "a member of a union is in its first set":
    '$hyp "h" (TLA.in a (TLA.cup b c))\n$goal (TLA.in a b)',
  "a bounded universal holds outside its bound": '$hyp "h" (TLA.bAll s ((x) (P x)))\n$goal (P a)',
  "a function applies outside its domain": "$goal (= (TLA.fapply (TLA.Fcn s ((x) x)) a) a)",
  "tuples with different components are equal": "$goal (= (TLA.tuple a b) (TLA.tuple a c))",
  "distinct strings are equal": '$goal (= "a" "b")',
  "IF p THEN a ELSE b is a": "$goal (= (TLA.cond p a b) a)",
  "CHOOSE satisfies an unsatisfiable predicate": "$goal (P (TLA.bChoice s ((x) (P x))))",
  "a member of {b, c} is b": '$hyp "h" (TLA.in a (TLA.set b c))\n$goal (= a b)',
  "a member of b is in b \\ c": '$hyp "h" (TLA.in a b)\n$goal (TLA.in a (TLA.setminus b c))',
  "EXCEPT changes every argument": "$goal (= (TLA.fapply (TLA.except f a b) c) b)",
  "every set is a subset": "$goal (TLA.in a (TLA.SUBSET b))",
  "subset is symmetric": '$hyp "h" (TLA.subseteq a b)\n$goal (TLA.subseteq b a)',
  // tlapm's Zenon proves this, since its rule for ~(a \subseteq b \cap c) loses b.
  "a subset of c is a subset of b \\cap c":
    '$hyp "h" (TLA.subseteq a c)\n$goal (TLA.subseteq a (TLA.cap b c))',
  "records with different fields are equal": '$goal (= (TLA.record "a" x) (TLA.record "a" y))',
  "a relation is symmetric": '$hyp "h" (R a b)\n$goal (R b a)',
  "a symmetric relation is transitive":
    '$hyp "sym" (A. ((x) (A. ((y) (=> (R x y) (R y x))))))\n$hyp "h1" (R a b)\n$hyp "h2" (R b c)\n$goal (R a c)',
};

describe("Zenon finds no proof of a false goal", () => {
  it.each(Object.entries(FALSE_GOALS))("%s", (_value, text) => {
    expect(decideZenon(text, { timeLimitMs: 1000 }).verdict).toBe("unknown");
  });

  it("finds no proof where Zenon's not_subseteq_cap rule gives one that Isabelle rejects", () => {
    const text = '$hyp "h" (TLA.subseteq a c)\n$goal (TLA.subseteq a (TLA.cap b c))';
    const run = runZenon(text, { timeLimitMs: TIME_LIMIT_MS });
    expect(run.proof).toBeUndefined();
    expect(run.isar).toBeUndefined();
    expect(run.failure).toBe("exhausted");
  });
});

describe("Zenon's input", () => {
  it.each([
    ["an unclosed parenthesis", "$goal (= a b"],
    ["an unknown phrase", "$sig a"],
    ["a bad string escape", '$goal (= "\\q" a)'],
  ])("rejects %s", (_value, text) => {
    expect(() => decideZenon(text, { timeLimitMs: TIME_LIMIT_MS })).toThrow(TlaZenonError);
  });

  it("gives up once the signal aborts", () => {
    const controller = new AbortController();
    controller.abort();
    const run = runZenon("$goal (= a a)", {
      timeLimitMs: TIME_LIMIT_MS,
      signal: controller.signal,
    });
    expect(run.failure).toBe("aborted");
  });
});

describe("the proof checker", () => {
  const UNLIMITED = { deadline: Infinity, signal: undefined };
  const exprs = createExpressions();
  const getContext = (hypotheses: Expr[]) => ({ hypotheses, definitions: [] });
  const first = exprs.evar("p");
  const second = exprs.evar("q");
  const getClosure = (formula: Expr): Proof => ({
    conclusions: [],
    rule: makeRule("close", [formula]),
    uses: [],
    subproofs: [],
  });
  const conjunction = exprs.eand(first, second);
  const getSplit = (name: "and" | "or"): Proof => ({
    conclusions: [],
    rule: makeRule(name, [first, second]),
    uses: [],
    subproofs: [getClosure(first)],
  });

  it("accepts a closure on a formula and its negation", () => {
    const context = getContext([first, exprs.enot(first)]);
    expect(checkProof(getClosure(first), context, UNLIMITED)).toBe(true);
  });

  it("stops at the deadline or once the signal aborts", () => {
    const context = getContext([first, exprs.enot(first)]);
    const passed = { deadline: -Infinity, signal: undefined };
    const aborted = { deadline: Infinity, signal: AbortSignal.abort() };
    expect(checkProof(getClosure(first), context, passed)).toBe(false);
    expect(checkProof(getClosure(first), context, aborted)).toBe(false);
  });

  it("rejects a closure without the negation", () => {
    expect(checkProof(getClosure(first), getContext([first]), UNLIMITED)).toBe(false);
  });

  it("accepts a conjunction split into its conjuncts", () => {
    const context = getContext([conjunction, exprs.enot(first)]);
    expect(checkProof(getSplit("and"), context, UNLIMITED)).toBe(true);
  });

  it("rejects a rule whose premise isn't a hypothesis", () => {
    const context = getContext([exprs.eand(second, first), exprs.enot(first)]);
    expect(checkProof(getSplit("and"), context, UNLIMITED)).toBe(false);
  });

  it("rejects a disjunction rule on a conjunction", () => {
    const context = getContext([conjunction, exprs.enot(first)]);
    expect(checkProof(getSplit("or"), context, UNLIMITED)).toBe(false);
  });

  describe("on a relation other than =", () => {
    const left = exprs.evar("a");
    const right = exprs.evar("b");
    const swapped = {
      conclusions: [],
      rule: makeRelationRule("close_sym", "R", [left, right]),
      uses: [],
      subproofs: [],
    };
    const relates = [exprs.eapp("R", [left, right]), exprs.enot(exprs.eapp("R", [right, left]))];
    const getSymmetry = (symbol: string) => {
      const source = exprs.evar("x");
      const target = exprs.evar("y");
      return exprs.eall(
        source,
        UNIVERSE,
        exprs.eall(
          target,
          UNIVERSE,
          exprs.eimply(exprs.eapp(symbol, [source, target]), exprs.eapp(symbol, [target, source])),
        ),
      );
    };

    it("accepts a symmetric closure when a hypothesis makes the relation symmetric", () => {
      expect(checkProof(swapped, getContext([getSymmetry("R"), ...relates]), UNLIMITED)).toBe(true);
    });

    it("rejects a symmetric closure without that hypothesis", () => {
      expect(checkProof(swapped, getContext([getSymmetry("S"), ...relates]), UNLIMITED)).toBe(
        false,
      );
    });
  });
});
