import { describe, expect, it } from "vite-plus/test";
import { createAigTactic } from "../../src/prover/smt/solver/aig-tactic";
import {
  AstManager,
  OP_ADD,
  OP_GE,
  OP_IMPLIES,
  OP_ITE,
  OP_LE,
  OP_XOR,
  SORT_BOOL,
  SORT_INT,
} from "../../src/prover/smt/solver/ast";
import { getDependencyValues, Goal, mkDependencyLeaf } from "../../src/prover/smt/solver/goal";
import { lia2pb } from "../../src/prover/smt/solver/lia2pb";
import { TACTIC_REWRITER_OPTIONS } from "../../src/prover/smt/solver/rewriter-options";
import { ResourceLimit } from "../../src/prover/smt/solver/rlimit";
import { runSmtlibScript } from "../../src/prover/smt/solver/smtlib-script";

const run = (lines: string[]) => {
  const output: string[] = [];
  runSmtlibScript(lines.join("\n"), { timeLimitMs: 5000 }, (line) => output.push(line));
  return output.join("\n").split("\n");
};

describe("a sum of one term is what Z3 5.3.2 makes of it", () => {
  it("frees the ids of to_int's one-term sums in Z3's order", () => {
    expect(
      run([
        "(declare-const x Real)",
        "(declare-const y Real)",
        "(declare-const i Int)",
        "(simplify (to_int (+ (to_real i) x 2.0)))",
        "(simplify (>= (* x y) 0.0))",
      ]),
    ).toEqual(["(+ 2 i (to_int x))", "(or (= x 0.0) (= (>= x 0.0) (>= y 0.0)) (= y 0.0))"]);
  });

  it("rewrites a sum or product of one term to the term", () => {
    expect(
      run([
        "(declare-const x Real)",
        "(declare-const i Int)",
        "(declare-const b (_ BitVec 4))",
        "(simplify (+ x))",
        "(simplify (* i))",
        "(simplify (bvadd b))",
        "(simplify (bvmul b))",
        "(simplify (to_int (+ x)))",
      ]),
    ).toEqual(["x", "i", "b", "b", "(to_int x)"]);
  });
});

// The expected lists are the `|-` lines of Z3 5.3.2's (apply lia2pb :print_dependencies true).
describe("lia2pb keeps the dependencies Z3 keeps", () => {
  it("joins the dependencies of a variable's bounds into every formula that uses it", () => {
    const manager = new AstManager(new ResourceLimit(Infinity));
    const mkConst = (name: string, sort: number) =>
      manager.mkApp(manager.mkFuncDecl(name, [], sort), [], sort);
    const xConst = mkConst("x", SORT_INT);
    const yConst = mkConst("y", SORT_INT);
    const mkAtom = (operator: number, left: number, value: bigint) =>
      manager.mkApp(operator, [left, manager.mkNumeral(value)], SORT_BOOL);
    const goal = new Goal(manager);
    goal.isCoresEnabled = true;
    const names = new Map<number, string>();
    const assertNamed = (name: string, form: number) => {
      const leaf = mkConst(name, SORT_BOOL);
      names.set(leaf, name);
      goal.assert(form, mkDependencyLeaf(leaf));
    };
    assertNamed("lo", mkAtom(OP_GE, xConst, 0n));
    assertNamed("hi", mkAtom(OP_LE, xConst, 5n));
    assertNamed("hi2", mkAtom(OP_LE, xConst, 9n));
    assertNamed("ylo", mkAtom(OP_GE, yConst, 0n));
    assertNamed("yhi", mkAtom(OP_LE, yConst, 3n));
    assertNamed("sum", mkAtom(OP_GE, manager.mkApp(OP_ADD, [xConst, yConst], SORT_INT), 12n));
    lia2pb(manager, goal, {
      isPartial: false,
      maxBits: 32,
      totalBits: 2048,
      rewriter: TACTIC_REWRITER_OPTIONS,
    });
    expect(
      goal.forms.items.map((_value, index) =>
        getDependencyValues(goal.getDependency(index))
          .map((leaf) => names.get(leaf))
          .join(" "),
      ),
    ).toEqual([
      "lo hi",
      "hi lo",
      "hi2 lo hi",
      "ylo yhi",
      "yhi ylo",
      "sum lo hi ylo yhi",
      ...Array.from({ length: 10 }, () => ""),
    ]);
  });
});

describe("the model evaluator folds mkbv as Z3 5.3.2 does", () => {
  it("turns a mkbv of truth values into a numeral, the first bit lowest", () => {
    expect(
      run([
        "(declare-const a Bool)",
        "(declare-const b Bool)",
        "(assert (and a (not b)))",
        "(simplify (mkbv true false true))",
        "(check-sat)",
        "(eval (mkbv true false true))",
        "(eval (mkbv a b a a))",
        "(get-value ((mkbv b a) (bvadd (mkbv a b) #b01)))",
      ]),
    ).toEqual([
      "(mkbv true false true)",
      "sat",
      "#b101",
      "#xd",
      "(((mkbv b a) #b10)",
      " ((bvadd (mkbv a b) #b01) #b10))",
    ]);
  });
});

// The expected goal is Z3 5.3.2's (apply aig :print_dependencies true).
describe("aig keeps the dependencies Z3 keeps", () => {
  it("rewrites a formula with a dependency on its own and conjoins the others", () => {
    const manager = new AstManager(new ResourceLimit(Infinity));
    const mkBool = (name: string) =>
      manager.mkApp(manager.mkFuncDecl(name, [], SORT_BOOL), [], SORT_BOOL);
    const first = mkBool("a");
    const second = mkBool("b");
    const third = mkBool("c");
    const orAb = manager.mkOr([first, second]);
    const implies = manager.mkApp(OP_IMPLIES, [first, third], SORT_BOOL);
    const ite = manager.mkApp(
      OP_ITE,
      [first, manager.mkNot(third), manager.mkNot(second)],
      SORT_BOOL,
    );
    const equality = manager.mkEq(first, manager.mkAnd([second, third]));
    const goal = new Goal(manager);
    goal.isCoresEnabled = true;
    const names = new Map<number, string>();
    const mkNamed = (name: string) => {
      const leaf = mkBool(name);
      names.set(leaf, name);
      return mkDependencyLeaf(leaf);
    };
    goal.assert(manager.mkAnd([orAb, orAb, implies]), mkNamed("n1"));
    goal.assert(ite, mkNamed("n2"));
    goal.assert(manager.mkOr([first, second, third]));
    goal.assert(equality, mkNamed("n3"));
    goal.assert(
      manager.mkApp(
        OP_IMPLIES,
        [third, manager.mkApp(OP_XOR, [first, second], SORT_BOOL)],
        SORT_BOOL,
      ),
    );
    createAigTactic(manager)(goal);
    expect(
      goal.forms.items.map((form, index) => [
        getDependencyValues(goal.getDependency(index))
          .map((leaf) => names.get(leaf))
          .join(" "),
        form,
      ]),
    ).toEqual([
      ["n1", orAb],
      ["n1", orAb],
      ["n1", implies],
      ["n2", ite],
      ["n3", equality],
      [
        "",
        manager.mkApp(OP_ITE, [third, manager.mkEq(first, manager.mkNot(second)), orAb], SORT_BOOL),
      ],
    ]);
    expect(goal.depth).toBe(1);
  });
});
