import { createHash } from "node:crypto";
import { describe, expect, it } from "vite-plus/test";
import { Z3_PARAMETERS } from "../../src/prover/smt/solver/z3-parameters-text";
import { runSmtlib } from "./smtlib-run";

const run = (lines: string[]) => runSmtlib(lines, 60000);

describe("applications of the builtin operators, as Z3 5.3.2 makes them", () => {
  it("joins Bool with Int and Real, and coerces a Boolean argument to ite", () => {
    expect(
      run([
        "(declare-const x Int)",
        "(declare-const y Real)",
        "(declare-const p Bool)",
        "(simplify (= 1 true))",
        "(simplify (distinct 1 true))",
        "(simplify (ite true 1 false))",
        "(simplify (+ true 1))",
        "(simplify (< 1 true))",
        "(simplify (abs true))",
        "(simplify (to_real true))",
        "(display (= x p y))",
        "(display (distinct p 1 p))",
        "(display (ite p x p))",
        "(display (+ p 1.5 x))",
        "(display (- p))",
        "(display (/ p x))",
        "(display (mod x p))",
        "(display (>= y p))",
        "(display (is_int p))",
        "(display (< x))",
      ]),
    ).toEqual([
      "true",
      "false",
      "1",
      "2",
      "false",
      "1",
      "1.0",
      "(and (= (to_real x) (ite p 1.0 0.0)) (= (ite p 1.0 0.0) y))",
      "(distinct (ite p 1 0) 1 (ite p 1 0))",
      "(ite p x (ite p 1 0))",
      "(+ (ite p 1.0 0.0) (/ 3.0 2.0) (to_real x))",
      "(- (ite p 1 0))",
      "(/ (ite p 1.0 0.0) (to_real x))",
      "(mod x (ite p 1 0))",
      "(>= y (ite p 1.0 0.0))",
      "(is_int (ite p 1.0 0.0))",
      "true",
    ]);
  });

  it("reports the argument, the sorts or the arity that no coercion mends", () => {
    expect(
      run([
        "(declare-const x Int)",
        "(declare-const p Bool)",
        "(declare-sort U 0)",
        "(declare-const u U)",
        "(declare-const b3 (_ BitVec 3))",
        "(declare-const b2 (_ BitVec 2))",
        "(simplify (and p x))",
        "(simplify (ite x 1 2))",
        "(simplify (=> p p u))",
        "(simplify (+ x u))",
        "(simplify (/ x))",
        "(simplify (< x 1.5 u))",
        "(simplify (= b3 b2))",
        "(simplify (distinct u x p))",
        "(simplify (ite p b3 b2))",
        "(simplify (= p u))",
        "(simplify (not p p))",
        "(simplify (=> p))",
        "(simplify (mod x 1 2))",
        "(simplify (ite p x))",
        "(simplify not)",
      ]),
    ).toEqual([
      '(error "line 7 column 18: Sort mismatch at argument #2 for function (declare-fun and (Bool Bool) Bool) supplied sort is Int")',
      '(error "line 8 column 20: Sort mismatch at argument #1 for function (declare-fun ite (Bool Int Int) Int) supplied sort is Int")',
      '(error "line 9 column 19: Sort mismatch at argument #2 for function (declare-fun => (Bool Bool) Bool) supplied sort is U")',
      '(error "line 10 column 16: Sort mismatch at argument #2 for function (declare-fun + (Int Int) Int) supplied sort is U")',
      '(error "line 11 column 14: Sort mismatch at argument #1 for function (declare-fun / (Real Real) Real) supplied sort is Int")',
      '(error "line 12 column 20: Sort mismatch at argument #2 for function (declare-fun < (Real Real) Bool) supplied sort is U")',
      '(error "line 13 column 18: Sorts (_ BitVec 3) and (_ BitVec 2) are incompatible")',
      '(error "line 14 column 25: Sorts U and Int are incompatible")',
      '(error "line 15 column 22: Sorts (_ BitVec 3) and (_ BitVec 2) are incompatible")',
      '(error "line 16 column 16: Sorts Bool and U are incompatible")',
      '(error "line 17 column 18: Wrong number of arguments (2) passed to function (declare-fun not (Bool) Bool) \narg: p\n\narg: p")',
      '(error "line 18 column 15: Wrong number of arguments (1) passed to function (declare-fun => (Bool Bool) Bool) \narg: p")',
      '(error "line 19 column 20: Wrong number of arguments (3) passed to function (declare-fun mod (Int Int) Int) \narg: x\n\narg: 1\n\narg: 2")',
      '(error "line 20 column 18: unknown constant ite (Bool Int) ")',
      '(error "line 21 column 10: Wrong number of arguments (0) passed to function (declare-fun not (Bool) Bool) ")',
    ]);
  });

  it("takes no Boolean for a macro, no coercion of a definition, and checks is and update-field", () => {
    expect(
      run([
        "(declare-const p Bool)",
        "(declare-datatypes ((P 0)) (((mk (fst Int) (snd Real)))))",
        "(declare-const d P)",
        "(define-fun m ((z Int)) Int (+ z 1))",
        "(define-fun r () Real 1)",
        "(define-const c Int 1.0)",
        "(simplify (m 1.5))",
        "(simplify (m p))",
        "(simplify ((_ update-field fst) d 1.0))",
        "(simplify ((_ update-field fst) d))",
        "(simplify ((_ update-field mk) d 1))",
        "(simplify ((_ is mk) 1))",
        "(simplify ((_ is mk) d d))",
        "(simplify ((_ is zz) 1))",
      ]),
    ).toEqual([
      '(error "line 5 column 23: invalid function/constant definition, sort mismatch")',
      '(error "line 6 column 23: invalid constant definition, sort mismatch")',
      "2",
      '(error "line 8 column 14: unknown constant m (Bool) \ndeclared: (declare-fun m (Int) Int) ")',
      '(error "line 9 column 37: second argument to field update should be Int instead of Real")',
      '(error "line 10 column 33: invalid number of arguments for datatype field update")',
      '(error "line 11 column 34: datatype field update requires a datatype accessor as the second argument")',
      '(error "line 12 column 22: invalid parameter to datatype function u().is_datatype(domain[0])")',
      '(error "line 13 column 24: invalid parameter to datatype function arity == 1 && num_parameters == 1 && parameters[0].is_ast() && is_func_decl(parameters[0].get_ast())")',
      '(error "line 14 column 22: invalid parameter to datatype function arity == 1 && num_parameters == 1 && parameters[0].is_ast() && is_func_decl(parameters[0].get_ast())")',
    ]);
  });

  it("reports the bit-vector argument whose size differs from the first one's", () => {
    expect(
      run([
        "(declare-const x (_ BitVec 8))",
        "(declare-const y (_ BitVec 6))",
        "(simplify (bvshl x y))",
        "(simplify (bvadd x y x))",
        "(simplify (bvneg x y))",
        "(simplify (bvadd x (bvmul y y)))",
        "(simplify (bvule (bvadd y y) x))",
        "(assert (forall ((z (_ BitVec 4))) (= (bvadd x z) x)))",
      ]),
    ).toEqual([
      '(error "line 3 column 20: Argument y at position 1 has sort (_ BitVec 6) it does not match declaration (declare-fun bvshl ((_ BitVec 8) (_ BitVec 8)) (_ BitVec 8))")',
      '(error "line 4 column 22: declared sorts do not match supplied sorts")',
      '(error "line 5 column 20: declared arity mismatches supplied arity")',
      '(error "line 6 column 30: Argument (bvmul y y) at position 1 has sort (_ BitVec 6) it does not match declaration (declare-fun bvadd ((_ BitVec 8) (_ BitVec 8)) (_ BitVec 8))")',
      '(error "line 7 column 30: Argument x at position 1 has sort (_ BitVec 8) it does not match declaration (declare-fun bvule ((_ BitVec 6) (_ BitVec 6)) Bool)")',
      '(error "line 8 column 48: Argument (:var 0) at position 1 has sort (_ BitVec 4) it does not match declaration (declare-fun bvadd ((_ BitVec 8) (_ BitVec 8)) (_ BitVec 8))")',
    ]);
  });

  it("reports a bit-vector operator whose first argument is no bit-vector as applied to the wrong sort", () => {
    expect(
      run([
        "(declare-const v (_ BitVec 4))",
        "(declare-const b Bool)",
        "(declare-const x Int)",
        "(simplify (bvuge true v))",
        "(simplify (concat b #b1))",
        "(simplify ((_ extract 1 0) b))",
        "(simplify ((_ zero_extend 1) x))",
        "(simplify (bvnot 1))",
        "(simplify (bv2nat b))",
        "(simplify ((_ int2bv 3) b))",
      ]),
    ).toEqual([
      '(error "line 4 column 23: operator is applied to arguments of the wrong sort")',
      '(error "line 5 column 23: operator is applied to arguments of the wrong sort")',
      '(error "line 6 column 28: operator is applied to arguments of the wrong sort")',
      '(error "line 7 column 30: operator is applied to arguments of the wrong sort")',
      '(error "line 8 column 18: operator is applied to arguments of the wrong sort")',
      '(error "line 9 column 19: operator is applied to arguments of the wrong sort")',
      "((_ int_to_bv 3) b)",
    ]);
  });

  it("reports an indexed bit-vector operator without arguments as the plugin does", () => {
    expect(
      run([
        "(declare-const v (_ BitVec 4))",
        "(simplify (_ extract 1 0))",
        "(simplify (_ zero_extend 1))",
        "(simplify (_ int2bv 3))",
        "(simplify (bvadd v (_ repeat 2)))",
      ]),
    ).toEqual([
      '(error "line 2 column 25: operator is applied to arguments of the wrong sort")',
      '(error "line 3 column 27: operator is applied to arguments of the wrong sort")',
      '(error "line 4 column 22: expecting one argument to int_to_bv")',
      '(error "line 5 column 31: operator is applied to arguments of the wrong sort")',
    ]);
  });

  it("reports the arguments of true and false as too many", () => {
    expect(
      run(["(declare-const b Bool)", "(simplify (true #b101))", "(simplify (false b b))"]),
    ).toEqual([
      '(error "line 2 column 21: Wrong number of arguments (1) passed to function (declare-fun true () Bool) \narg: #b101")',
      '(error "line 3 column 20: Wrong number of arguments (2) passed to function (declare-fun false () Bool) \narg: b\n\narg: b")',
    ]);
  });
});

describe("terms that Z3 5.3.2 rejects", () => {
  it("rejects an empty list of variables, attributes outside a quantifier and bad attributes", () => {
    expect(
      run([
        "(declare-fun f (Int) Int)",
        "(declare-const p Bool)",
        "(simplify (forall () p))",
        "(simplify (! p :weight 2))",
        "(simplify (! p :pattern ((f 1))))",
        "(simplify (! p :qid foo))",
        "(simplify (! p foo bar))",
        "(simplify (! p :foo))",
        "(simplify (forall ((x Int)) (or (! (> (f x) 0) :pattern ((f x))) p)))",
        "(simplify (forall ((x Int)) (! (> (f x) 0) :no-pattern)))",
        "(simplify (forall ((x Int)) (! (> (f x) 0) :pattern ((f x) x))))",
        "(simplify (forall ((x Int)) x))",
        "(simplify (forall ((x Int)) zz p))",
        "(simplify (forall (x Int) p))",
        "(simplify (forall ((x Int) 5) p))",
        "(simplify (forall ((x Int Int)) p))",
      ]),
    ).toEqual([
      '(error "line 3 column 21: invalid quantifier, list of sorted variables is empty")',
      '(error "line 4 column 15: invalid attribute, not in the scope of a quantifier")',
      '(error "line 5 column 15: invalid attribute, not in the scope of a quantifier")',
      '(error "line 6 column 15: invalid attribute, not in the scope of a quantifier")',
      '(error "line 7 column 15: invalid attributed expression, keyword expected")',
      "(error \"line 8 column 19: invalid s-expression, unexpected ')'\")",
      '(error "line 9 column 47: invalid attribute, not in the scope of a quantifier")',
      '(error "line 10 column 54: invalid expression, unexpected input")',
      '(error "line 11 column 60: patterns cannot be variables or quantifiers")',
      '(error "line 12 column 29: quantifier body must be a Boolean expression")',
      '(error "line 13 column 28: unknown constant zz")',
      "(error \"line 14 column 19: invalid sorted variable, '(' expected got x\")",
      "(error \"line 15 column 27: invalid sorted variable, '(' expected got Int\")",
      "(error \"line 16 column 26: invalid sorted variable, ')' expected got Int\")",
    ]);
  });

  it("rejects a malformed let, at the token where Z3 stops", () => {
    expect(
      run([
        "(declare-const c Int)",
        "(simplify (let ((x 1 2)) x))",
        "(simplify (let ((x)) 1))",
        "(simplify (let (x 1) x))",
        "(simplify (let ((x (+ c 1)) 5) x))",
        "(simplify (let))",
        "(simplify (let ((x 1) (x 2)) x))",
        "(simplify (let ((x 1))))",
      ]),
    ).toEqual([
      '(error "line 2 column 23: malformed let expression")',
      '(error "line 3 column 19: malformed let expression")',
      "(error \"line 4 column 16: invalid let declaration, '(' expected got x\")",
      "(error \"line 5 column 28: invalid let declaration, '(' expected got c\")",
      "(error \"line 6 column 14: invalid let declaration, '(' expected got let\")",
      "2",
      "1",
    ]);
  });

  it("rejects a second name, a name of a declaration and a name over free variables", () => {
    expect(
      run([
        "(declare-const p Bool)",
        "(declare-const q Bool)",
        "(assert (! p :named a))",
        "(assert (! q :named a))",
        "(simplify (! p :named p))",
        "(simplify (forall ((x Int)) (! (> x 0) :named d)))",
        "(simplify (forall ((x Int)) (or (! (> 1 0) :named g) p)))",
        "(simplify (! (! p :named h) :named h))",
        "(simplify (! p :lblpos))",
        "(simplify (! 1 :lblneg l))",
      ]),
    ).toEqual([
      '(error "line 4 column 21: named expression already defined")',
      '(error "line 5 column 23: invalid named expression, declaration already defined with this name p")',
      '(error "line 6 column 47: invalid named expression, expression contains free variables")',
      "true",
      '(error "line 8 column 36: named expression already defined")',
      '(error "line 9 column 22: invalid attribute value, symbol expected")',
      '(error "line 10 column 23: invalid labeled expression, expression must have Bool sort")',
    ]);
  });
});

describe("messages of the reader, as Z3 5.3.2 prints them", () => {
  it("reports an unknown indexed or qualified identifier and goes on", () => {
    expect(
      run([
        "(declare-fun f (Int) Int)",
        "(declare-const c Int)",
        "(simplify ((f) 1))",
        "(simplify ((f 1) 2))",
        "(simplify ((_ foo 1) c))",
        "(simplify (_ foo 1))",
        "(simplify (_ bv5 #x3))",
        "(simplify (_ bv5 3.0))",
        "(simplify (_ f 3))",
        "(simplify (as c Bool))",
        "(simplify (as c Int Int))",
        "(simplify (as (_ bv5 3) Int))",
        "(simplify (and (as c Bool) true))",
        "(simplify ((as f Bool) 1))",
        "(simplify :k)",
        "(simplify (_ 5))",
        "(simplify ((_ extract 1 zz) #b1010))",
      ]),
    ).toEqual([
      '(error "line 3 column 13: invalid function application, arguments missing")',
      '(error "line 4 column 18: select expects the first argument sort to be an array, but was provided a value of sort Int")',
      '(error "line 5 column 22: unknown constant foo (Int) ")',
      '(error "line 6 column 19: unknown constant foo")',
      "#b101",
      '(error "line 8 column 21: invalid bit-vector constant, index expected")',
      "(_ as-array f)",
      '(error "line 10 column 21: unknown constant cBool \ndeclared: (declare-fun c () Int) ")',
      "(error \"line 11 column 20: invalid qualified identifier, ')' expected got Int\")",
      '(error "line 12 column 28: sort mismatch in qualified identifier, expected: Int, got: (_ BitVec 3)")',
      '(error "line 13 column 27: unknown constant cBool \ndeclared: (declare-fun c () Int) ")',
      '(error "line 14 column 24: unknown constant f (Int) Bool \ndeclared: (declare-fun f (Int) Int) ")',
      '(error "line 15 column 10: invalid expression, unexpected keyword")',
      '(error "line 16 column 13: invalid indexed identifier, symbol expected")',
      '(error "line 17 column 24: invalid function declaration reference, unknown function zz")',
    ]);
  });

  it("does not know Set after a late set-logic, and reports the indices of a sort", () => {
    expect(
      run([
        "(declare-const p Bool)",
        "(set-logic QF_LIA)",
        "(declare-const s (Set Int))",
        "(declare-const t (Array Int Int))",
        "(declare-const b (_ BitVec 3))",
        "(declare-const fb (_ Foo 5))",
        "(declare-const c (_ BitVec))",
        "(declare-const e (_ BitVec p))",
      ]),
    ).toEqual([
      "(error \"line 3 column 18: unknown sort 'Set'\")",
      "(error \"line 6 column 25: unknown sort 'Foo'\")",
      '(error "line 7 column 26: expecting one integer parameter to bit-vector sort")',
      "(error \"line 8 column 27: invalid indexed sort, integer or ')' expected\")",
    ]);
  });

  it("does not know Int in a logic of reals only", () => {
    expect(
      run([
        "(set-logic QF_NRA)",
        "(declare-const x Int)",
        "(declare-const y Real)",
        "(declare-fun f (Int) Real)",
        "(simplify (+ y 1))",
        "(declare-const s (Set Real))",
        "(declare-const b (_ BitVec 3))",
        "(declare-const st String)",
      ]),
    ).toEqual([
      "(error \"line 2 column 17: Invalid constant declaration: unknown sort 'Int'\")",
      "(error \"line 4 column 16: Parsing function declaration. Expecting sort list '(': unknown sort 'Int'\")",
      "(+ 1.0 y)",
      "(error \"line 6 column 18: unknown sort 'Set'\")",
      "(error \"line 7 column 27: unknown sort 'BitVec'\")",
      "(error \"line 8 column 18: Invalid constant declaration: unknown sort 'String'\")",
    ]);
  });

  it("reports a sort list without a symbol at its head, with the context of the sort", () => {
    expect(
      run([
        "(declare-datatypes ((D 0)) (((mk (f ())))))",
        "(declare-datatypes ((E 0)) (((mk2 (g (5 Int))))))",
        "(declare-fun h (()) Int)",
        "(declare-fun k (Int) ())",
        "(define-fun m ((x ())) Int 1)",
        "(simplify (as foo ()))",
        "(define-sort S () ())",
        "(declare-const a (Array () Int))",
        "(declare-const b (Array Int (1)))",
      ]),
    ).toEqual([
      "(error \"line 1 column 38: invalid sort, symbol or '_' expected\")",
      "(error \"line 2 column 38: invalid sort, symbol or '_' expected\")",
      "(error \"line 3 column 17: Parsing function declaration. Expecting sort list '(' invalid sort, symbol or '_' expected\")",
      "(error \"line 4 column 22: Invalid function declaration invalid sort, symbol or '_' expected\")",
      "(error \"line 5 column 19: invalid sorted variables invalid sort, symbol or '_' expected\")",
      "(error \"line 6 column 19: Invalid qualified identifier invalid sort, symbol or '_' expected\")",
      "(error \"line 7 column 19: invalid sort, symbol or '_' expected\")",
      "(error \"line 8 column 25: Invalid constant declaration invalid sort, symbol or '_' expected\")",
      "(error \"line 9 column 29: Invalid constant declaration invalid sort, symbol or '_' expected\")",
    ]);
  });

  it("reports an unknown sort of a command argument with the context of the argument", () => {
    expect(
      run([
        "(declare-rel p ((_ BitVec 4)))",
        "(declare-rel q (Foo))",
        "(declare-var y Foo)",
        "(declare-var x (_ BitVec 4))",
        "(query (and (p x) true))",
        "(query (p ((_ BitVec 4)) Foo))",
        "(dbg-some-value Foo)",
      ]),
    ).toEqual([
      "(error \"line 2 column 16: expecting sort list starting with '(': unknown sort 'Foo'\")",
      "(error \"line 3 column 15: invalid command argument, sort expected: unknown sort 'Foo'\")",
      "(error \"line 5 column 13: Invalid function name. Expecting sort list starting with '(' to disambiguate function name: unknown sort 'p'\")",
      "(error \"line 6 column 25: Invalid function name: unknown sort 'Foo'\")",
      "(error \"line 7 column 16: invalid command argument, sort expected: unknown sort 'Foo'\")",
    ]);
  });

  it("makes a declaration with a token before its closing parenthesis, and reports the token", () => {
    expect(
      run([
        "(declare-const a Int 1)",
        "(declare-fun f (Int) Int 2)",
        "(define-fun g ((x Int)) Int (+ x 1) 3)",
        "(define-const c Int 4 5)",
        "(define-fun-rec r ((x Int)) Int x 6)",
        "(define-sort S () Int 7)",
        "(declare-sort T 0 8)",
        "(declare-datatype D ((d1) (d2)) 9)",
        "(define-funs-rec ((h ((x Int)) Int)) (x) 10)",
        "(define-fun e () Int true   11)",
        "(declare-const a Int   12)",
        "(declare-const s S)",
        "(declare-const t T)",
        "(declare-const d D)",
        "(simplify (+ a (f (g c)) (r 1) (h 2)))",
      ]),
    ).toEqual([
      "(error \"line 1 column 22: invalid constant declaration, ')' expected\")",
      "(error \"line 2 column 25: invalid function declaration, ')' expected\")",
      "(error \"line 3 column 36: invalid function/constant definition, ')' expected\")",
      "(error \"line 4 column 22: invalid constant definition, ')' expected\")",
      "(error \"line 5 column 34: invalid function/constant definition, ')' expected\")",
      "(error \"line 6 column 22: invalid sort definition, ')' expected\")",
      "(error \"line 7 column 18: invalid sort declaration, ')' expected\")",
      "(error \"line 8 column 32: invalid end of datatype declaration, ')' expected\")",
      "(error \"line 9 column 41: invalid function/constant definition, ')' expected\")",
      '(error "line 10 column 28: invalid function/constant definition, sort mismatch")',
      "(error \"line 11 column 23: invalid declaration, constant 'a' (with the given signature) already declared\")",
      "(+ 3 a (f 5))",
    ]);
  });

  it("reports a malformed tactic or probe at the s-expression, a list at its closing parenthesis", () => {
    expect(
      run([
        "(declare-const x Int)",
        "(assert (> x 0))",
        "(apply solve-eqs2)",
        "(apply (then simplify  foo   ) )",
        "(apply (then simplify (foo x)  ) )",
        "(apply (then)  )",
        "(apply ( )  )",
        "(apply ((then) simplify) )",
        "(apply 5  )",
        "(apply (or-else) )",
        "(apply (try-for simplify)  )",
        "(apply (try-for simplify x)  )",
        "(apply (repeat)  )",
        "(apply (repeat simplify x) )",
        "(apply (using-params simplify :foo 1) )",
        "(apply (using-params simplify foo 1) )",
        "(apply (using-params simplify :som) )",
        "(apply (using-params simplify :som 3) )",
        "(apply (if) )",
        "(apply (if foo simplify skip) )",
        "(apply (if (> foo 1) simplify skip) )",
        "(apply (fail-if) )",
        "(apply (when) )",
        "(apply (echo) )",
        "(apply (fail-if-branching) )",
        "(check-sat-using (par-or (if has-quantifiers qe aig) (par-or solve-eqs2 qfnia)) :print_unsat_core true)",
        "(check-sat-using   foo  :print_model true)",
      ]),
    ).toEqual([
      '(error "line 3 column 7: invalid tactic, unknown tactic solve-eqs2")',
      '(error "line 4 column 23: invalid tactic, unknown tactic foo")',
      '(error "line 5 column 28: invalid tactic, unknown tactic combinator foo")',
      '(error "line 6 column 12: invalid and-then combinator, at least one argument expected")',
      '(error "line 7 column 9: invalid tactic, arguments expected")',
      '(error "line 8 column 23: invalid tactic, symbol expected")',
      '(error "line 9 column 7: invalid tactic, unexpected input")',
      '(error "line 10 column 15: invalid or-else combinator, at least one argument expected")',
      '(error "line 11 column 24: invalid try-for combinator, two arguments expected")',
      '(error "line 12 column 26: invalid try-for combinator, second argument must be an unsigned integer")',
      '(error "line 13 column 14: invalid repeat combinator, one or two arguments expected")',
      '(error "line 14 column 25: invalid repeat combinator, second argument must be an unsigned integer")',
      '(error "line 15 column 35: invalid using-params combinator, unknown parameter foo")',
      '(error "line 16 column 30: invalid using-params combinator, keyword expected")',
      '(error "line 17 column 30: invalid using-params combinator, parameter value expected")',
      '(error "line 18 column 35: invalid parameter value, true or false expected")',
      '(error "line 19 column 10: invalid if/conditional combinator, three arguments expected")',
      '(error "line 20 column 11: invalid probe, unknown builtin probe foo")',
      '(error "line 21 column 14: invalid probe, unknown builtin probe foo")',
      '(error "line 22 column 15: invalid fail-if tactic, one argument expected")',
      '(error "line 23 column 12: invalid when combinator, two arguments expected")',
      '(error "line 24 column 12: invalid echo tactic, must have at least one argument")',
      '(error "line 25 column 25: invalid fail-if-branching combinator, one or two arguments expected")',
      '(error "line 26 column 61: invalid tactic, unknown tactic solve-eqs2")',
      '(error "line 27 column 19: invalid tactic, unknown tactic foo")',
    ]);
  });

  it("reports an unknown tactic after a tactic that has no port", () => {
    expect(
      run([
        "(declare-const x Int)",
        "(assert (> x 2))",
        "(apply (par-or recover-01 solve-eqs2))",
        "(apply skip)",
      ]),
    ).toEqual([
      '(error "line 3 column 26: invalid tactic, unknown tactic solve-eqs2")',
      "(goals\n(goal\n  (> x 2)\n  :precision precise :depth 0)\n)",
    ]);
  });

  it("finds a parameter of a combinator in its first child that has it", () => {
    expect(
      run([
        "(declare-const a Int)",
        "(assert (> a 5))",
        "(check-sat-using (using-params (then simplify ctx-simplify) :rewriter.max_steps 4294967295))",
        "(check-sat-using (using-params (then ctx-simplify simplify) :rewriter.max_steps 4294967295))",
      ]),
    ).toEqual([
      "unknown",
      '(error "line 4 column 80: invalid using-params combinator, unknown parameter rewriter.max_steps")',
    ]);
  });

  it("rejects a string parameter of the smt tactic at the end of the command", () => {
    expect(
      run([
        "(declare-const x Int)",
        "(assert (> x 0))",
        '(check-sat-using (using-params smt :qi.cost "(+ weight generation)"))',
        '(check-sat-using (using-params smt :smt.mbqi.id "x"))',
        "(check-sat-using (using-params smt :qi.cost 3))",
        '(apply (using-params simplify :qi.cost "x"))',
      ]),
    ).toEqual([
      '(error "line 3 column 68: invalid using-params combinator, unsupported parameter kind")',
      '(error "line 4 column 52: invalid using-params combinator, unsupported parameter kind")',
      '(error "line 5 column 46: invalid using-params combinator, unsupported parameter kind")',
      '(error "line 6 column 39: invalid using-params combinator, unknown parameter qi.cost")',
    ]);
  });

  it("reports a parameter that the smt tactics don't have", () => {
    expect(
      run([
        "(declare-const x Int)",
        "(assert (> x 2))",
        "(check-sat-using (using-params smt :elim_and true))",
        "(check-sat-using (using-params (and-then simplify smt) :foo_bar true))",
        "(check-sat-using (using-params ctx-solver-simplify :fail_if_inconclusive true))",
        "(check-sat-using (using-params smt :fail_if_inconclusive true :smt.relevancy 0))",
      ]),
    ).toEqual([
      '(error "line 3 column 45: invalid using-params combinator, unknown parameter elim_and")',
      '(error "line 4 column 64: invalid using-params combinator, unknown parameter foo_bar")',
      '(error "line 5 column 73: invalid using-params combinator, unknown parameter fail_if_inconclusive")',
      "sat",
    ]);
  });

  it("sets up the smt tactic for the script's logic over its logic parameter", () => {
    expect(
      run([
        "(set-logic QF_UFLIA)",
        "(declare-const x Int)",
        "(declare-const y Int)",
        "(assert (> x (+ y 2)))",
        "(assert (< x 10))",
        "(check-sat-using (using-params smt :logic QF_LIA))",
        "(get-info :rlimit)",
      ]),
    ).toEqual(["sat", "(:rlimit 128)"]);
  });

  it("checks the parameters of smt as the sat tactic's under sat.euf", () => {
    expect(
      run([
        "(set-option :sat.euf true)",
        "(declare-fun f (Int) Int)",
        "(declare-const a Int)",
        "(assert (forall ((x Int)) (! (<= (f x) x) :pattern ((f x)))))",
        "(assert (< a (f 3)))",
        "(check-sat-using (using-params smt :qi.eager_threshold 50.0))",
        "(check-sat-using (using-params smt :mbqi false))",
        "(check-sat-using (using-params smt :restart.fast false))",
      ]),
    ).toEqual([
      '(error "line 6 column 55: invalid using-params combinator, unknown parameter qi.eager_threshold")',
      '(error "line 7 column 41: invalid using-params combinator, unknown parameter mbqi")',
      "sat",
    ]);
  });

  it("rejects a parameter the sat tactic lacks and takes its euf", () => {
    expect(
      run([
        "(declare-fun f (Int) Int)",
        "(declare-const a Int)",
        "(declare-const b Int)",
        "(assert (= (f a) 3))",
        "(assert (not (= (f b) 3)))",
        "(check-sat-using (using-params sat :bogus 1))",
        "(check-sat-using sat)",
        "(check-sat-using (using-params sat :euf true))",
        "(get-value (a b))",
      ]),
    ).toEqual([
      '(error "line 6 column 42: invalid using-params combinator, unknown parameter bogus")',
      "unknown",
      "sat",
      "((a 21238)\n (b 2437))",
    ]);
  });

  it("takes a whole decimal as a probe constant and rejects any other decimal", () => {
    expect(
      run([
        "(apply (fail-if (> 3.0 2)))",
        "(apply (fail-if (> 2.5 2)))",
        "(apply (fail-if (> #x3 2)))",
        "(apply (fail-if (> 2147483648.0 2)))",
      ]),
    ).toEqual([
      '(error "tactic failed: fail-if tactic")',
      '(error "line 2 column 19: invalid probe, constant is too big to fit in a fixed size integer")',
      '(error "line 3 column 19: invalid probe, unexpected input")',
      '(error "line 4 column 19: invalid probe, constant is too big to fit in a fixed size integer")',
    ]);
  });

  // Z3 5.3.2 fails both: its n-ary probes read (+ 2 3) as 7 and (* 2 3) as 12.
  it("applies an n-ary probe to each argument once", () => {
    expect(run(["(apply (fail-if (> (+ 2 3) 6)))", "(apply (fail-if (> (* 2 3) 11)))"])).toEqual([
      "(goals\n(goal\n  :precision precise :depth 0)\n)",
      "(goals\n(goal\n  :precision precise :depth 0)\n)",
    ]);
  });

  it("takes no negative numeral for an unsigned value of a tactic or a command", () => {
    expect(
      run([
        "(declare-const x Int)",
        "(assert (> x 0))",
        "(apply (! simplify :max_steps -1) )",
        "(apply (repeat simplify -1) )",
        "(apply (try-for simplify -1) )",
        "(apply (fail-if-branching simplify -1) )",
        "(check-sat-using smt :timeout -1)",
        "(apply simplify :timeout -1)",
        "(apply (if (> 5 -1) skip fail) )",
        "(apply (! simplify :max_steps 4294967296) )",
        "(apply (! propagate-values :max_rounds -2) )",
      ]),
    ).toEqual([
      '(error "line 3 column 30: invalid parameter value, unsigned integer expected")',
      '(error "line 4 column 26: invalid repeat combinator, second argument must be an unsigned integer")',
      '(error "line 5 column 27: invalid try-for combinator, second argument must be an unsigned integer")',
      '(error "line 6 column 37: invalid fail-if-branching combinator, second argument must be an unsigned integer")',
      '(error "line 7 column 30: invalid indexed identifier, index is too big to fit in an unsigned machine integer")',
      '(error "line 8 column 25: invalid indexed identifier, index is too big to fit in an unsigned machine integer")',
      "(goals\n(goal\n  (> x 0)\n  :precision precise :depth 0)\n)",
      '(error "line 10 column 30: invalid parameter value, unsigned integer expected")',
      '(error "line 11 column 39: invalid parameter value, unsigned integer expected")',
    ]);
  });

  it("names the identifier read last where a parenthesis is missing", () => {
    expect(
      run([
        "(declare-const x 5)",
        '(declare-fun f (Int "s") Bool)',
        "(declare-const y :k)",
        "(declare-datatypes ((T1 0)) (((mk (a Int 5)))))",
        "(declare-datatypes ((T3 0)) ((5)))",
        "(declare-datatypes ((T5 0)) 5)",
        "(declare-datatypes ((T7 0)) ((par (A) 5)))",
        "(declare-datatypes x ())",
        "(declare-datatypes ((T10 0) 5) ((mk)))",
        "(define-sort S x Int)",
        "(declare-const z Real)",
        "(assert (= (* z z) 2.0))",
        "(check-sat)",
        "(get-value z)",
        "(get-value ((root-obj (+ (^ x 2) (- 2)) 1 4)))",
        "(check-sat-assuming 5)",
      ]),
    ).toEqual([
      "(error \"line 1 column 18: invalid sort, symbol, '_' or '(' expected got x\")",
      "(error \"line 2 column 20: invalid sort, symbol, '_' or '(' expected got Int\")",
      "(error \"line 3 column 17: invalid sort, symbol, '_' or '(' expected got :k\")",
      "(error \"line 4 column 41: invalid accessor declaration, ')' expected got Int\")",
      "(error \"line 5 column 30: invalid datatype declaration, '(' or ')' expected got T3\")",
      "(error \"line 6 column 28: invalid datatype declaration, '(' expected got T5\")",
      "(error \"line 7 column 38: invalid constructor declaration after par, '(' expected got A\")",
      '(error "line 8 column 19: invalid sort declaration, parameters missing got x")',
      "(error \"line 9 column 28: invalid sort declaration, '(' expected got T10\")",
      '(error "line 10 column 15: invalid sort declaration, parameters missing got x")',
      "sat",
      "(error \"line 14 column 11: invalid get-value command, '(' expected got z\")",
      "(error \"line 15 column 42: invalid root-obj, ')' expected got -\")",
      "(error \"line 16 column 20: invalid check-sat-assuming command, '(', expected got check-sat-assuming\")",
    ]);
  });

  it("takes unsigned integers for get-model and prints the model for the index 0", () => {
    const model = "(\n  (define-fun x () Int\n    3)\n)";
    expect(
      run([
        "(declare-const x Int)",
        "(get-model x)",
        "(get-model 0)",
        "(assert (> x 2))",
        "(check-sat)",
        "(get-model 0)",
        "(get-model 0 0)",
        "(get-model 4294967296)",
        '(get-model "a")',
        "(get-model 1.5)",
        "(get-model 3 0)",
        "(get-model",
      ]),
    ).toEqual([
      '(error "line 2 column 11: invalid command argument, unsigned integer expected")',
      '(error "line 3 column 12: model is not available")',
      "sat",
      model,
      model,
      '(error "line 8 column 11: invalid indexed identifier, index is too big to fit in an unsigned machine integer")',
      '(error "line 9 column 11: invalid command argument, unsigned integer expected")',
      '(error "line 10 column 11: invalid command argument, unsigned integer expected")',
      model,
      '(error "line 12 column 10: invalid command argument, unsigned integer expected")',
    ]);
  });

  it("reports a datatype sort that is already defined at the token where Z3 declares it", () => {
    expect(
      run([
        "(declare-sort T 0)",
        "(declare-datatypes ((T 0)) (((mk))))",
        "(declare-datatypes ((T 0 5)) (((mk))))",
        "(declare-datatypes (()) (((mk))))",
        "(declare-datatype T ((mk)))",
        "(declare-datatype T (par (A) ((mk (a A)))))",
        "(declare-datatype)",
        "(declare-datatypes ((U 0) (U 0)) (((mk)) ((mk2))))",
      ]),
    ).toEqual([
      '(error "line 2 column 24: sort already defined T")',
      '(error "line 3 column 25: sort already defined T")',
      '(error "line 4 column 21: invalid sort name, identified expected")',
      '(error "line 5 column 21: sort already defined T")',
      '(error "line 6 column 30: sort already defined T")',
      '(error "line 7 column 17: unexpected token used as datatype name")',
      '(error "line 8 column 30: sort already defined U")',
    ]);
  });

  it("rejects a second constructor or accessor of a datatype that Z3 makes as the same declaration", () => {
    expect(
      run([
        "(declare-datatypes ((C 0) (D 0)) (((red) (red)) ((green))))",
        "(declare-datatypes ((E 0)) (((a (f Int) (f Int)) (b))))",
        "(declare-datatype F ((blue) (blue)))",
        "(declare-const d D)",
        "(declare-const e E)",
        "(declare-const c F)",
        "(assert (= d green))",
        "(assert (= e b))",
        "(check-sat)",
        "(get-model)",
      ]),
    ).toEqual([
      "(error \"line 1 column 59: invalid declaration, constant 'red' (with the given signature) already declared\")",
      "(error \"line 2 column 54: invalid declaration, function 'f' (with the given signature) already declared\")",
      "(error \"line 3 column 35: invalid declaration, constant 'blue' (with the given signature) already declared\")",
      "sat",
      [
        "(",
        "  (define-fun e () E",
        "    b)",
        "  (define-fun d () D",
        "    green)",
        "  (define-fun c () F",
        "    blue)",
        ")",
      ].join("\n"),
    ]);
  });

  it("frees the declaration that declare-fun rejects, so the next one takes its id", () => {
    const getModel = (declarations: string[]) =>
      run([
        "(set-logic QF_DT)",
        ...declarations,
        "(declare-datatypes ((C 0)) (((k0) (k1) (k2) (k3) (k4) (k5) (k6))))",
        "(declare-const e0 C)",
        "(check-sat)",
        "(get-model)",
      ]);
    expect(getModel(["(declare-sort V 0)", "(declare-fun f (V) Bool)"])).toEqual([
      '(error "line 3 column 23: logic does not support uninterpreted functions")',
      "sat",
      ["(", "  (define-fun e0 () C", "    k4)", ")"].join("\n"),
    ]);
    expect(getModel(["(declare-const p Bool)", "(declare-const p Bool)"])).toEqual([
      "(error \"line 3 column 21: invalid declaration, constant 'p' (with the given signature) already declared\")",
      "sat",
      ["(", "  (define-fun p () Bool", "    false)", "  (define-fun e0 () C", "    k4)", ")"].join(
        "\n",
      ),
    ]);
  });

  it("rejects a repeated accessor before declare-datatype makes its datatype", () => {
    expect(
      run([
        "(declare-datatype H ((h1 (s1 Int) (s1 Int)) (h2)))",
        "(declare-datatype F2 ((c1 (acc Int)) (c2 (acc Bool))))",
        "(declare-const u H)",
        "(declare-const v F2)",
        "(assert (= v (c2 true)))",
        "(assert ((_ is h1) u))",
        "(check-sat)",
        "(get-model)",
      ]),
    ).toEqual([
      "(error \"line 1 column 19: invalid datatype declaration, repeated accessor identifier 's1'\")",
      "(error \"line 2 column 18: invalid datatype declaration, repeated accessor identifier 'acc'\")",
      '(error "line 5 column 21: unknown constant c2 (Bool) ")',
      '(error "line 6 column 20: datatype constructors have not been created")',
      "sat",
      '(error "line 8 column 10: datatype constructors have not been created")',
    ]);
  });

  it("names the declaration that lacks a symbol, and takes _ and as only for define-const", () => {
    expect(
      run([
        "(declare-const 5 Int)",
        "(declare-fun 5 () Int)",
        "(declare-sort 5)",
        "(define-sort 5 () Int)",
        "(define-fun 5 () Int 1)",
        "(define-const 5 Int 1)",
        "(declare-const _ Int)",
        "(declare-sort as)",
        "(define-fun as () Int 1)",
        "(define-const _ Int 1)",
        "(declare-const)",
        "(define-const)",
      ]),
    ).toEqual([
      '(error "line 1 column 16: invalid constant declaration, symbol expected")',
      '(error "line 2 column 13: invalid function declaration, symbol expected")',
      '(error "line 3 column 14: invalid sort declaration, symbol expected")',
      '(error "line 4 column 13: invalid sort definition, symbol expected")',
      '(error "line 5 column 12: invalid function/constant definition, symbol expected")',
      '(error "line 6 column 14: invalid constant definition, symbol expected")',
      '(error "line 7 column 15: invalid constant declaration, symbol expected")',
      '(error "line 8 column 14: invalid sort declaration, symbol expected")',
      '(error "line 9 column 12: invalid function/constant definition, symbol expected")',
      '(error "line 11 column 14: invalid constant declaration, symbol expected")',
      '(error "line 12 column 13: invalid constant definition, symbol expected")',
    ]);
  });

  it("reports what a command expects where the file ends", () => {
    expect(
      [
        "(assert true",
        "(assert (and true",
        "(check-sat",
        "(declare-const x Int",
        "(exit",
        "(push",
        "(foo a b",
        "(check-sat-using (then",
        "(assert (_ bv1",
        '(echo "a"',
        '(echo "a" ',
        "(assert #b1",
      ].map((script) => run([script])),
    ).toEqual([
      ["(error \"line 1 column 13: invalid assert command, ')' expected\")"],
      ['(error "line 1 column 18: invalid expression, unexpected input")'],
      ['(error "line 1 column 11: invalid expression, unexpected input")'],
      ["(error \"line 1 column 21: invalid constant declaration, ')' expected\")"],
      ['(error "line 1 column 6: invalid command, too many arguments")'],
      ['(error "line 1 column 6: invalid push command, integer expected")'],
      ['(error "line 1 column 9: invalid s-expression, unexpected end of file")'],
      ['(error "line 1 column 23: invalid s-expression, unexpected end of file")'],
      [
        "(error \"line 1 column 15: invalid indexed identifier, integer, identifier or '(' expected\")",
      ],
      ['(error "line 1 column 7: unexpected end of file")'],
      ["a", '(error "line 1 column 11: invalid command, too many arguments")'],
      ['(error "line 1 column 9: unexpected end of file")'],
    ]);
  });

  it("checks the value of a parameter against its kind, as gparams does, and goes on", () => {
    expect(
      run([
        "(declare-const x Int)",
        "(set-option :sat.restart.max foo)",
        "(set-option :smt.mbqi maybe)",
        "(set-option :sat.restart.factor x1)",
        "(set-option :sat.restart.max 99999999999)",
        "(set-option :smt.relevancy 1.5)",
        "(set-option :model.completion #b1)",
        "(set-option :timeout none)",
        '(set-option :smt.random_seed "12")',
        "(set-option :smt.mbqi |false|)",
        "(set-option :sat.restart.factor 1.5)",
        "(assert (> x 0))",
        "(check-sat)",
      ]),
    ).toEqual([
      `(error "line 2 column 29: Expected values for parameter restart.max is an unsigned integer. It was given argument 'foo'")`,
      `(error "line 3 column 22: Expected values for parameter mbqi are 'true' or 'false'. It was given argument 'maybe'")`,
      `(error "line 4 column 32: Expected values for parameter restart.factor is a double. It was given argument 'x1'")`,
      `(error "line 5 column 29: invalid value '99999999999' for unsigned int parameter 'restart.max'")`,
      `(error "line 6 column 27: Expected values for parameter relevancy is an unsigned integer. It was given argument '3/2'")`,
      `(error "line 7 column 30: Expected values for parameter completion are 'true' or 'false'. It was given argument '1'")`,
      `(error "line 8 column 21: Expected values for parameter timeout is an unsigned integer. It was given argument 'none'")`,
      "sat",
    ]);
  });

  it("holds the parameters z3 -p lists, each module's rows as gparams' errors list them", () => {
    expect(createHash("sha256").update(Z3_PARAMETERS).digest("hex")).toBe(
      "45061de5d4eae302337b58f9fe1ac510660922e5429d252d564d477427b95659",
    );
  });

  it("names a parameter Z3 doesn't have, as gparams does, and goes on", () => {
    expect(
      run([
        "(set-option :print_success true)",
        "(set-option :nnf.foo 1)",
        "(set-option :mbqi true)",
        "(set-option :pp_decimal true)",
        "(set-option :random_seed 1)",
        "(set-option :core.minimize true)",
        "(set-option :Smt.Random-Seed 3)",
        "(get-option :smt.random_seed)",
        "(declare-const x Int)",
        "(assert (> x 0))",
        "(check-sat)",
      ]),
    ).toEqual([
      [
        `(error "line 1 column 28: unknown parameter 'print_success'`,
        "Legal parameters are:",
        "  auto_config (bool) (default: true)",
        "  ctrl_c (bool) (default: true)",
        "  debug_ref_count (bool) (default: false)",
        "  dot_proof_file (string) (default: proof.dot)",
        "  dump_models (bool) (default: false)",
        "  encoding (string) (default: unicode)",
        "  memory_high_watermark (unsigned int) (default: 0)",
        "  memory_high_watermark_mb (unsigned int) (default: 0)",
        "  memory_max_alloc_count (unsigned int) (default: 0)",
        "  memory_max_size (unsigned int) (default: 0)",
        "  model (bool) (default: true)",
        "  model_validate (bool) (default: false)",
        "  proof (bool) (default: false)",
        "  rlimit (unsigned int) (default: 0)",
        "  smtlib2_compliant (bool) (default: false)",
        "  stats (bool) (default: false)",
        "  suppress_platform_verbose (bool) (default: false)",
        "  timeout (unsigned int) (default: 4294967295)",
        "  trace (bool) (default: false)",
        "  trace_file_name (string) (default: z3.log)",
        "  type_check (bool) (default: true)",
        "  unsat_core (bool) (default: false)",
        "  verbose (unsigned int) (default: 0)",
        "  warning (bool) (default: true)",
        `  well_sorted_check (bool) (default: false)")`,
      ].join("\n"),
      [
        `(error "line 2 column 21: unknown parameter 'foo' at module 'nnf'`,
        "Legal parameters are:",
        "  ignore_labels (bool) (default: false)",
        "  max_memory (unsigned int) (default: 4294967295)",
        "  mode (symbol) (default: skolem)",
        `  sk_hack (bool) (default: false)")`,
      ].join("\n"),
      `(error "line 3 column 18: the parameter 'mbqi', invoke 'z3 -p' to obtain the new parameter list, and 'z3 -pp:smt.mbqi' for the full description of the parameter")`,
      `(error "line 4 column 24: the parameter 'pp_decimal', invoke 'z3 -p' to obtain the new parameter list, and 'z3 -pp:pp.decimal' for the full description of the parameter")`,
      `(error "line 5 column 25: unknown parameter 'random_seed', this is an old parameter name, invoke 'z3 -p' to obtain the new parameter list")`,
      `(error "line 6 column 27: invalid parameter, unknown module 'core'")`,
      "3",
      "sat",
    ]);
  });

  it("gets a parameter set-option left unset as its default in Z3's registry", () => {
    expect(
      run([
        "(get-option :smt.logic)",
        "(get-option :smt.arith.nl.transcendental_tolerance)",
        "(get-option :foo)",
        "(get-option :bogus.x)",
        "(get-option :smt.foo)",
        "(get-option :sat.restart.factor)",
        "(set-option :sat.restart.factor 2.5)",
        "(get-option :sat.restart.factor)",
        "(get-option :mbqi)",
        "(get-option :model_validate)",
        "(get-option :Smt.Random-Seed)",
        "(get-option :timeout)",
        "(get-option :smt.qi.cost)",
      ]),
    ).toEqual([
      "default",
      "0.0000001",
      "unsupported",
      "; :foo line: 3 position: 0",
      "unsupported",
      "; :bogus.x line: 4 position: 0",
      "unsupported",
      "; :smt.foo line: 5 position: 0",
      "1.5",
      "2.5",
      "unsupported",
      "; :mbqi line: 9 position: 0",
      "false",
      "0",
      "4294967295",
      "(+ weight generation)",
    ]);
  });

  it("checks the arguments of set-option as parse_ext_cmd reads them", () => {
    expect(
      run([
        "(set-option :print-success true)",
        "(set-option :rlimit (1 2))",
        "(set-option :produce-models (true))",
        "(set-option :timeout :foo)",
        "(set-option :produce-models)",
        "(set-option)",
        "(set-option foo 1)",
        "(set-option 1 2)",
        '(set-option "s" 1)',
        "(set-option :smt.random_seed #x3)",
        "(set-option :sat.random_seed 5 6)",
        "(get-option :rlimit)",
        "(get-option :produce-models)",
        "(get-option :smt.random_seed)",
        "(get-option :sat.random_seed)",
        "(declare-const x Int)",
        "(assert (> x 2))",
        "(check-sat)",
        "(get-value (x))",
      ]),
    ).toEqual([
      "success",
      '(error "line 2 column 20: invalid option value")',
      '(error "line 3 column 28: invalid option value")',
      '(error "line 4 column 21: invalid option value")',
      '(error "line 5 column 27: invalid command, argument(s) missing")',
      '(error "line 6 column 11: invalid command, argument(s) missing")',
      '(error "line 7 column 12: invalid command argument, keyword expected")',
      '(error "line 8 column 12: invalid command argument, keyword expected")',
      '(error "line 9 column 12: invalid command argument, keyword expected")',
      "success",
      '(error "line 11 column 31: invalid command, too many arguments")',
      "0",
      "true",
      "3",
      "5",
      "success",
      "success",
      "sat",
      "((x 3))",
    ]);
  });

  it("sets a whole decimal as an integer", () => {
    expect(
      run([
        "(set-option :rlimit 30.0)",
        "(get-option :rlimit)",
        "(set-option :smt.mbqi.max_iterations 3.0)",
        "(get-option :smt.mbqi.max_iterations)",
        "(set-option :sat.restart.factor 1.5)",
        "(get-option :sat.restart.factor)",
        "(set-option :sat.restart.factor 2.0)",
        "(get-option :sat.restart.factor)",
        "(declare-const x Int)",
        "(declare-const y Int)",
        "(assert (> (+ x y) 2))",
        "(assert (< (- x y) 7))",
        "(assert (or (> x 10) (< y -3)))",
        "(check-sat)",
        "(get-info :reason-unknown)",
      ]),
    ).toEqual([
      "30",
      "3",
      "1.5",
      "2",
      "unknown",
      '(:reason-unknown "max. resource limit exceeded")',
    ]);
  });

  it("prints a double with six digits and any other numeral as its rational", () => {
    expect(
      run([
        "(set-option :sat.restart.factor 1.23456789)",
        "(get-option :sat.restart.factor)",
        "(set-option :sat.restart.factor 100.125)",
        "(get-option :sat.restart.factor)",
        "(set-option :sat.restart.factor 1234567.5)",
        "(get-option :sat.restart.factor)",
        "(set-option :sat.restart.factor 0.00001)",
        "(get-option :sat.restart.factor)",
        "(set-option :sat.phase 1.5)",
        "(get-option :sat.phase)",
      ]),
    ).toEqual(["1.23457", "100.125", "1.23457e+06", "1e-05", "3/2"]);
  });

  it("rounds a double's exact value to six digits and a tie to even, as %g does", () => {
    expect(
      run([
        "(set-option :sat.restart.factor 100000.5)",
        "(get-option :sat.restart.factor)",
        "(set-option :sat.restart.factor 1234565)",
        "(get-option :sat.restart.factor)",
        "(set-option :sat.restart.factor 999999.5)",
        "(get-option :sat.restart.factor)",
        "(set-option :sat.restart.factor 0.00001234565)",
        "(get-option :sat.restart.factor)",
        `(set-option :sat.restart.factor ${"1".repeat(400)}.0)`,
        "(get-option :sat.restart.factor)",
      ]),
    ).toEqual(["100000", "1.23456e+06", "1e+06", "1.23456e-05", "inf"]);
  });

  it("reads a double option as Z3's rational, which skips the characters it doesn't expect", () => {
    expect(
      run([
        '(set-option :sat.restart.factor "3/2")',
        "(get-option :sat.restart.factor)",
        '(set-option :sat.restart.factor "1.2.3")',
        "(get-option :sat.restart.factor)",
        '(set-option :sat.restart.factor "--1")',
        "(get-option :sat.restart.factor)",
        '(set-option :sat.restart.factor "1/0")',
        "(get-option :sat.restart.factor)",
      ]),
    ).toEqual(["1.5", "1.23", "-1", '(error "line 7 column 32: division by zero")', "-1"]);
  });

  it("sets an option before it finds too many arguments", () => {
    expect(
      run([
        "(set-option :smt.random_seed 3 4)",
        "(get-option :smt.random_seed)",
        "(set-option :print-success true 3)",
        "(get-option :print-success)",
      ]),
    ).toEqual([
      '(error "line 1 column 32: invalid command, too many arguments")',
      "3",
      '(error "line 3 column 32: invalid command, too many arguments")',
      "true",
    ]);
  });
});

describe("the terms the reader makes and frees, in Z3's order", () => {
  it("makes a label and a pattern in the order of their attributes", () => {
    expect(
      run([
        "(declare-fun q (Int) Bool)",
        "(declare-fun r (Int) Bool)",
        "(declare-const p Bool)",
        "(assert (forall ((x Int)) (! (q x) :pattern ((r x)) :lblpos l1)))",
        "(simplify (forall ((x Int)) (or (or (! (q x) :lblpos l1) (r x)) p)))",
        "(simplify (forall ((x Int)) (or (or (r x) (! (q x) :lblpos l1)) p)))",
      ]),
    ).toEqual([
      "(forall ((x Int)) (or (r x) (! (q x) :lblpos l1) p))",
      "(forall ((x Int)) (or (r x) (! (q x) :lblpos l1) p))",
    ]);
  });

  it("frees the terms of a command that failed", () => {
    expect(
      run([
        "(declare-fun f (Int) Bool)",
        "(declare-const p Bool)",
        "(declare-const q Bool)",
        "(declare-const r Bool)",
        "(declare-const s Bool)",
        "(simplify (and p q r s zzz))",
        "(simplify (or (or s r) q p))",
      ]),
    ).toEqual(['(error "line 6 column 23: unknown constant zzz")', "(or q r s p)"]);
    expect(
      run([
        "(declare-fun f (Int) Bool)",
        "(declare-const p Bool)",
        "(declare-const q Bool)",
        "(declare-const r Bool)",
        "(declare-const s Bool)",
        "(simplify (or (forall ((x Int)) (! (or (f x) (f 1) (f 2)) :pattern ((f x)) :pattern ((f 2) (f x)))) (f 3) zzz))",
        "(simplify (or (or s r) q p))",
      ]),
    ).toEqual(['(error "line 6 column 106: unknown constant zzz")', "(or r q p s)"]);
  });

  it("frees a binding of a let that its body drops", () => {
    expect(
      run([
        "(declare-const p Bool)",
        "(declare-const q Bool)",
        "(declare-const r Bool)",
        "(declare-const s Bool)",
        "(simplify (let ((x (and p q r s))) 2))",
        "(simplify (or (or s r) q p))",
        "(simplify (let ((x (and p q))) x))",
        "(simplify (or (or s r) q p))",
      ]),
    ).toEqual(["2", "(or s r q p)", "(and p q)", "(or s r q p)"]);
  });

  it("asserts the term of an assert with a token before its closing parenthesis, then reports the token", () => {
    expect(
      run([
        "(set-option :print-success true)",
        "(set-logic QF_LIA)",
        "(declare-const x Int)",
        "(declare-const b Bool)",
        "(assert (> (* x x) 1) 2)",
        "(assert b 1)",
        "(assert (not b) (> x 2))",
        "(check-sat)",
      ]),
    ).toEqual([
      "success",
      "success",
      "success",
      "success",
      '(error "line 5 column 22: logic does not support nonlinear arithmetic")',
      `(error "line 6 column 10: invalid assert command, ')' expected")`,
      `(error "line 7 column 16: invalid assert command, ')' expected")`,
      "unsat",
    ]);
  });

  it("reports a term of assert or check-sat that is not Boolean at the token after it", () => {
    expect(
      run([
        "(declare-const x Int)",
        "(assert x)",
        "(assert x true)",
        "(check-sat 1)",
        "(check-sat-assuming (x true))",
        "(check-sat-assuming (true x))",
        "(assert (+ x 1))",
      ]),
    ).toEqual([
      '(error "line 2 column 9: invalid assert command, term is not Boolean")',
      '(error "line 3 column 10: invalid assert command, term is not Boolean")',
      '(error "line 4 column 12: invalid check-sat command, argument must be a Boolean literal")',
      '(error "line 5 column 23: invalid check-sat command, argument must be a Boolean literal")',
      '(error "line 6 column 27: invalid check-sat command, argument must be a Boolean literal")',
      '(error "line 7 column 15: invalid assert command, term is not Boolean")',
    ]);
  });

  it("runs a command on its arguments, then reports a token past them", () => {
    expect(
      run([
        "(set-option :print-success true)",
        "(declare-const x Int)",
        '(echo "a" "b")',
        "(echo 1)",
        "(display x x)",
        "(minimize)",
        "(minimize x 1)",
        "(maximize true x)",
        "(set-logic 1)",
        "(set-logic QF_LIA x)",
        "(get-unsat-core x)",
        "(reset-assertions x)",
        "(exit 1)",
        "(check-sat)",
      ]),
    ).toEqual([
      "success",
      "success",
      "a",
      '(error "line 3 column 10: invalid command, too many arguments")',
      '(error "line 4 column 6: invalid command argument, string expected")',
      "x",
      '(error "line 5 column 11: invalid command, too many arguments")',
      '(error "line 6 column 9: invalid command, argument(s) missing")',
      "success",
      '(error "line 7 column 12: invalid command, too many arguments")',
      '(error "line 8 column 15: Objective must be bit-vector, integer or real")',
      '(error "line 9 column 11: invalid command argument, symbol expected")',
      "success",
      '(error "line 10 column 18: invalid command, too many arguments")',
      '(error "line 11 column 16: invalid command, too many arguments")',
      '(error "line 12 column 18: invalid command, too many arguments")',
      '(error "line 13 column 6: invalid command, too many arguments")',
      "sat",
    ]);
  });

  it("rejects an argument of get-objectives", () => {
    expect(run(["(declare-const x Int)", "(get-objectives x)", "(get-objectives)"])).toEqual([
      '(error "line 2 column 16: invalid command, too many arguments")',
      "(objectives\n)",
    ]);
  });

  it("rejects a push or pop count past 2^32 - 1 before it opens or closes a scope", () => {
    expect(
      run([
        "(declare-const x Int)",
        "(push 4294967296)",
        "(pop 4294967296)",
        "(push 18446744073709551616)",
        "(assert (> x 0))",
        "(check-sat)",
        "(get-info :assertion-stack-levels)",
      ]),
    ).toEqual([
      '(error "line 2 column 6: invalid push command, value is too big to fit in an unsigned machine integer")',
      '(error "line 3 column 5: invalid push command, value is too big to fit in an unsigned machine integer")',
      '(error "line 4 column 6: invalid push command, value is too big to fit in an unsigned machine integer")',
      "sat",
      "(:assertion-stack-levels 0)",
    ]);
  });

  it("reports a token before the closing parenthesis of push, pop, reset and get-value", () => {
    expect(
      run([
        "(set-option :print-success true)",
        "(declare-const x Int)",
        "(push 1 2)",
        "(push x)",
        "(pop 1 x)",
        "(pop 0 1)",
        "(pop 5 1)",
        "(pop 1 2)",
        "(check-sat)",
        "(get-value (x) 1)",
        "(get-value (x) :foo)",
        "(reset 1)",
        "(check-sat)",
        "(reset)",
      ]),
    ).toEqual([
      "success",
      "success",
      `(error "line 3 column 8: invalid push command, ')' expected")`,
      '(error "line 4 column 6: invalid push command, integer expected")',
      `(error "line 5 column 7: invalid pop command, ')' expected")`,
      `(error "line 6 column 7: invalid pop command, ')' expected")`,
      '(error "line 7 column 7: invalid pop command, argument is greater than the current stack depth")',
      '(error "line 8 column 7: invalid pop command, argument is greater than the current stack depth")',
      "sat",
      `(error "line 10 column 15: invalid get-value command, ')' expected")`,
      `(error "line 11 column 15: invalid get-value command, ')' expected")`,
      `(error "line 12 column 7: invalid reset command, ')' expected")`,
      "sat",
      "success",
    ]);
  });

  it("reports a parameter of simplify, assert-soft or eval that is not a keyword", () => {
    expect(
      run([
        "(declare-const x Int)",
        "(declare-const p Bool)",
        "(simplify (+ x 1) false)",
        "(simplify (+ x 1) :som true 1)",
        "(assert-soft p 1)",
        "(assert-soft p :weight 2 x)",
        "(check-sat)",
        "(eval x 2)",
        "(eval x (+ x 1))",
      ]),
    ).toEqual([
      '(error "line 3 column 18: invalid command argument, keyword expected")',
      '(error "line 4 column 28: invalid command argument, keyword expected")',
      '(error "line 5 column 15: invalid command argument, keyword expected")',
      '(error "line 6 column 25: invalid command argument, keyword expected")',
      "sat",
      '(error "line 8 column 8: invalid command argument, keyword expected")',
      '(error "line 9 column 8: invalid command argument, keyword expected")',
    ]);
  });

  it("reports a term of assert-soft that is not Boolean at the token after it", () => {
    expect(
      run([
        "(declare-const x0 Int)",
        "(assert-soft x0 :weight 3)",
        "(assert-soft x0)",
        "(assert-soft   x0   :id g)",
        "(assert-soft (+ x0 1) :weight 2 :id h)",
        "(assert-soft x0",
        ")",
        "(assert-soft (> x0 1) :weight x0)",
        "(assert-soft x0 :dweight 3)",
        "(check-sat)",
      ]),
    ).toEqual([
      '(error "line 2 column 16: Invalid type for expression. Expected Boolean type.")',
      '(error "line 3 column 15: Invalid type for expression. Expected Boolean type.")',
      '(error "line 4 column 20: Invalid type for expression. Expected Boolean type.")',
      '(error "line 5 column 22: Invalid type for expression. Expected Boolean type.")',
      '(error "line 7 column 0: Invalid type for expression. Expected Boolean type.")',
      '(error "line 8 column 30: invalid command argument, numeral expected")',
      '(error "line 9 column 16: Invalid type for expression. Expected Boolean type.")',
      "sat",
    ]);
  });

  it("checks the parameters of assert-soft by their kinds, and takes one without a value", () => {
    const runSoft = (command: string) =>
      run([
        "(declare-const p Bool)",
        command,
        "(assert (not p))",
        "(check-sat)",
        "(get-objectives)",
      ]);
    expect(run(["(declare-const p Bool)", "(assert-soft p :weight x)", "(check-sat)"])).toEqual([
      '(error "line 2 column 23: invalid command argument, numeral expected")',
      "sat",
    ]);
    expect(run(["(declare-const p Bool)", "(assert-soft p :weight #x3)", "(check-sat)"])).toEqual([
      '(error "line 2 column 23: invalid command argument, numeral expected")',
      "sat",
    ]);
    expect(run(["(declare-const p Bool)", "(assert-soft p :id 3)", "(check-sat)"])).toEqual([
      '(error "line 2 column 19: invalid command argument, symbol expected")',
      "sat",
    ]);
    expect(run(["(declare-const p Bool)", "(assert-soft p :dweight 3)", "(check-sat)"])).toEqual([
      '(error "line 2 column 15: invalid keyword argument")',
      "sat",
    ]);
    expect(runSoft("(assert-soft p :weight)")).toEqual(["sat", "(objectives\n ( 1)\n)"]);
    expect(runSoft("(assert-soft p :weight 2 :weight)")).toEqual(["sat", "(objectives\n ( 2)\n)"]);
    expect(runSoft("(assert-soft p :WEIGHT 4 :Id |a b|)")).toEqual([
      "sat",
      "(objectives\n (a b 4)\n)",
    ]);
  });

  it("gives an assert-soft none of the parameters of one that failed, where Z3 keeps them", () => {
    expect(
      run([
        "(declare-const p Bool)",
        "(declare-const q Bool)",
        "(assert-soft p :weight 3 :dweight 1)",
        "(assert-soft q)",
        "(assert (not p))",
        "(assert (not q))",
        "(check-sat)",
        "(get-objectives)",
      ]),
    ).toEqual([
      '(error "line 3 column 25: invalid keyword argument")',
      "sat",
      "(objectives\n ( 1)\n)",
    ]);
  });

  it("reads the keywords of an assert-soft after one that left a keyword without a value, where Z3 reads a value", () => {
    expect(
      run([
        "(declare-const p Bool)",
        "(declare-const q Bool)",
        "(assert-soft p :weight 3 :id)",
        "(assert-soft q :weight 2)",
        "(assert-soft p)",
        "(assert (not p))",
        "(assert (not q))",
        "(check-sat)",
        "(get-objectives)",
      ]),
    ).toEqual(["sat", "(objectives\n ( 6)\n)"]);
  });
});

const SORT_NAMES = [
  "Bool",
  "bool",
  "Proof",
  "Int",
  "Real",
  "Complex",
  "BitVec",
  "bv",
  "Array",
  "=>",
  "Set",
  "Unicode",
  "String",
  "Float32",
  "FiniteSet",
  "FiniteField",
  "List",
];

describe("the builtin operator names, as Z3 5.3.2 registers them for a logic", () => {
  it.each([
    [
      "QF_LIA",
      [
        "(assert (= ((_ extract 3 0) x) x))",
        "(assert (= ((_ re.loop 1 2) x) x))",
        "(assert (= (union x) x))",
        "(assert (at-most x))",
        "(assert (= (ff.add x) x))",
        "(assert (linear-order x x))",
      ],
      [
        '(error "line 3 column 29: unknown constant extract (Int) ")',
        '(error "line 4 column 29: unknown constant re.loop (Int) ")',
        '(error "line 5 column 19: unknown constant union (Int) ")',
        '(error "line 6 column 18: unknown constant at-most (Int) ")',
        '(error "line 7 column 20: unknown constant ff.add (Int) ")',
        '(error "line 8 column 25: unknown constant linear-order (Int Int) ")',
      ],
    ],
    [
      "QF_AUFLIA",
      ["(assert (= (map x) x))", "(assert (= ((_ default 1) x) x))", "(assert (= (as-array x) x))"],
      [
        '(error "line 3 column 17: unknown constant map (Int) ")',
        '(error "line 4 column 27: unknown constant default (Int) ")',
        '(error "line 5 column 22: unknown constant as-array (Int) ")',
      ],
    ],
    [
      "ALL",
      ["(assert (= (card x) x))", "(assert (set-has-size x 1))"],
      [
        '(error "line 3 column 18: unknown constant card (Int) ")',
        '(error "line 4 column 25: unknown constant set-has-size (Int Int) ")',
      ],
    ],
    [
      "QF_FD",
      ["(assert (= (update-field x) x))"],
      ['(error "line 3 column 26: unknown constant update-field (Int) ")'],
    ],
    [
      "QF_BV",
      [
        "(assert (bvule ((_ int2bv 8) #x01) #x01))",
        "(assert (= (ext_rotate_left #x01 #x01) #x01))",
        "(assert (= (mkbv true) #b1))",
      ],
      [
        `(error "line 2 column 17: Invalid constant declaration: unknown sort 'Int'")`,
        '(error "line 3 column 33: unknown constant int2bv ((_ BitVec 8)) ")',
        '(error "line 4 column 37: unknown constant ext_rotate_left ((_ BitVec 8) (_ BitVec 8)) ")',
        '(error "line 5 column 21: unknown constant mkbv (Bool) ")',
      ],
    ],
  ])("leaves out the operators of a theory that %s doesn't load", (logic, asserts, errors) => {
    expect(
      run([`(set-logic ${logic})`, "(declare-const x Int)", ...asserts, "(check-sat)"]),
    ).toEqual([...errors, "sat"]);
  });
});

describe("the builtin sort names, as Z3 5.3.2 registers them", () => {
  it.each([
    ["no logic", ["(declare-const zz Bool)"], SORT_NAMES.filter((name) => name !== "FiniteField")],
    [
      "ALL",
      ["(set-logic ALL)", "(declare-const zz Bool)"],
      [
        "Bool",
        "Int",
        "Real",
        "Complex",
        "BitVec",
        "bv",
        "Array",
        "=>",
        "Set",
        "Unicode",
        "String",
        "Float32",
        "FiniteSet",
      ],
    ],
    [
      "HO_ALL",
      ["(set-logic HO_ALL)", "(declare-const zz Bool)"],
      [
        "Bool",
        "Int",
        "Real",
        "BitVec",
        "Array",
        "=>",
        "Unicode",
        "String",
        "Float32",
        "FiniteSet",
        "FiniteField",
      ],
    ],
    [
      "HORN",
      ["(set-logic HORN)", "(declare-const zz Bool)"],
      ["Bool", "Int", "Real", "BitVec", "Array", "=>", "Set"],
    ],
    ["QF_NRA", ["(set-logic QF_NRA)", "(declare-const zz Bool)"], ["Bool", "Real"]],
    ["QF_UF", ["(set-logic QF_UF)", "(declare-const zz Bool)"], ["Bool"]],
    ["QF_FF", ["(set-logic QF_FF)", "(declare-const zz Bool)"], ["Bool", "FiniteField"]],
    [
      "QF_SLIA",
      ["(set-logic QF_SLIA)", "(declare-const zz Bool)"],
      ["Bool", "Int", "Real", "Unicode", "String"],
    ],
    [
      "ALL after the manager",
      ["(declare-const zz Bool)", "(set-logic ALL)"],
      [
        "Bool",
        "Int",
        "Real",
        "Complex",
        "BitVec",
        "bv",
        "Array",
        "=>",
        "Set",
        "Unicode",
        "String",
        "Float32",
        "FiniteSet",
        "List",
      ],
    ],
    [
      "QF_NRA after the manager",
      ["(declare-const zz Bool)", "(set-logic QF_NRA)"],
      [
        "Bool",
        "Real",
        "BitVec",
        "Array",
        "=>",
        "Unicode",
        "String",
        "Float32",
        "FiniteSet",
        "List",
      ],
    ],
    [
      "QF_UF after the manager",
      ["(declare-const zz Bool)", "(set-logic QF_UF)"],
      [
        "Bool",
        "Int",
        "Real",
        "BitVec",
        "Array",
        "=>",
        "Unicode",
        "String",
        "Float32",
        "FiniteSet",
        "List",
      ],
    ],
  ])("rejects a declare-sort of each name registered in %s", (_logic, prefix, registered) => {
    expect(run([...prefix, ...SORT_NAMES.map((name) => `(declare-sort ${name} 0)`)])).toEqual(
      registered.map(
        (name) =>
          `(error "line ${prefix.length + SORT_NAMES.indexOf(name) + 1} column 14: invalid sort declaration, sort already declared/defined")`,
      ),
    );
  });

  it("reports a builtin sort name where each command first makes the manager", () => {
    expect(
      run([
        "(declare-sort Bool 0)",
        "(reset)",
        "(declare-sort Array)",
        "(reset)",
        "(define-sort Seq () Bool)",
        "(reset)",
        "(declare-datatypes ((Set 1)) ((par (X) ((c)))))",
        "(reset)",
        "(declare-datatypes () ((String s)))",
        "(reset)",
        "(declare-datatype RegLan ((r)))",
        "(reset)",
        "(set-logic QF_UF)",
        "(declare-sort Array 2)",
        "(declare-sort BitVec 0)",
        "(declare-sort Array 2)",
      ]),
    ).toEqual([
      '(error "line 1 column 20: sort already defined Bool")',
      '(error "line 3 column 19: sort already defined Array")',
      '(error "line 5 column 24: sort already defined Seq")',
      '(error "line 7 column 26: sort already defined Set")',
      '(error "line 9 column 34: sort already defined String")',
      '(error "line 11 column 26: sort already defined RegLan")',
      '(error "line 16 column 14: invalid sort declaration, sort already declared/defined")',
    ]);
  });

  it("rejects a sort definition or datatype of a builtin sort name after the manager", () => {
    expect(
      run([
        "(declare-const zz Bool)",
        "(define-sort Float32 () Bool)",
        "(define-sort bv (X) X)",
        "(declare-datatypes ((Set 1) (bool 0)) ((par (X) ((c))) ((d))))",
        "(declare-datatype Unicode ((u)))",
        "(declare-datatypes () ((Proof p)))",
        "(declare-sort A 0)",
        "(declare-sort A 0)",
        "(define-sort A () Bool)",
      ]),
    ).toEqual([
      '(error "line 2 column 13: invalid sort definition, sort already declared/defined")',
      '(error "line 3 column 13: invalid sort definition, sort already declared/defined")',
      '(error "line 4 column 26: sort already defined Set")',
      '(error "line 5 column 27: sort already defined Unicode")',
      '(error "line 6 column 33: sort already defined Proof")',
      '(error "line 8 column 14: invalid sort declaration, sort already declared/defined")',
      '(error "line 9 column 13: invalid sort definition, sort already declared/defined")',
    ]);
  });
});

describe("the builtin sorts, as Z3 5.3.2's plugins make them", () => {
  it("applies a builtin sort name to the sorts or indices that its plugin takes", () => {
    expect(
      run([
        "(declare-const a (Bool Int))",
        "(declare-const b bool)",
        "(declare-const c (_ Int 3))",
        "(declare-const d (Real Int Bool))",
        "(declare-const e bv)",
        "(declare-const f (_ bv 3))",
        "(declare-const g =>)",
        "(declare-const h (_ -> 3))",
        "(declare-const i Set)",
        "(declare-const j (_ Set 3))",
        "(declare-const k (BitVec Int))",
        "(declare-const l (Unicode Int))",
        "(declare-const m (_ String 3))",
        "(declare-const n (RegLan Int))",
        "(declare-const o (RoundingMode Int))",
        "(declare-const p (Float32 Bool))",
        "(declare-const q (_ Seq 3))",
        "(declare-const r (_ List 3))",
        "(assert (= f #b101))",
        "(assert (and a b (= c 1) (= d 1.5)))",
        "(check-sat)",
      ]),
    ).toEqual([
      '(error "line 5 column 17: expecting one integer parameter to bit-vector sort")',
      '(error "line 7 column 17: invalid array sort definition, invalid number of parameters")',
      '(error "line 8 column 24: invalid array sort definition, invalid number of parameters")',
      '(error "line 9 column 17: invalid array sort definition, invalid number of parameters")',
      '(error "line 10 column 25: invalid array sort definition, parameter is not a sort")',
      '(error "line 11 column 28: expecting one integer parameter to bit-vector sort")',
      '(error "line 17 column 25: invalid sequence sort, parameter is not a sort")',
      '(error "line 18 column 26: invalid sort application")',
      "sat",
    ]);
  });

  it("reads a datatype field of a builtin sort", () => {
    expect(
      run([
        "(set-option :produce-models true)",
        "(declare-datatypes ((T 0)) (((t (s String) (r RegLan) (u Unicode) (p Float32) (m RoundingMode)))))",
        "(declare-const x T)",
        '(assert (= (s x) "ab"))',
        "(check-sat)",
        "(get-value ((s x)))",
      ]),
    ).toEqual(["sat", '(((s x) "ab"))']);
  });

  it("reports a builtin sort of a sort definition or datatype where Z3 makes it", () => {
    expect(
      run([
        "(declare-datatypes ((D1 0)) (((c1 (f1 (Seq)) (g1 Nope)))))",
        "(declare-datatypes ((D2 0)) (((c2 (f2 (Seq)) (g2 BitVec)))))",
        "(declare-datatypes ((D3 0)) (((c3 (f3 (Seq)) (g3 Int)))))",
        "(declare-datatype E ((e (h (Array Int)))))",
        "(declare-datatypes () ((G (k (m (FloatingPoint Int))))))",
        "(define-sort A () (Seq))",
        "(define-sort B () (Array A Int))",
        "(define-sort C (X) (List (Array X)))",
        "(declare-const x (C Int))",
        "(define-sort F () BitVec)",
        "(check-sat)",
      ]),
    ).toEqual([
      `(error "line 1 column 20: invalid datatype declaration, unknown sort 'Nope'")`,
      '(error "line 2 column 55: expecting one integer parameter to bit-vector sort")',
      '(error "line 3 column 56: Invalid sequence sort, expecting one parameter")',
      '(error "line 4 column 41: invalid array sort definition, invalid number of parameters")',
      '(error "line 5 column 55: expecting two integer parameters to floating point sort (ebits, sbits)")',
      '(error "line 7 column 27: Invalid sequence sort, expecting one parameter")',
      '(error "line 9 column 23: invalid array sort definition, invalid number of parameters")',
      '(error "line 10 column 24: expecting one integer parameter to bit-vector sort")',
      "sat",
    ]);
  });

  it("finds the names of a sort definition when it is defined, not when it is used", () => {
    expect(
      run([
        "(set-option :produce-models true)",
        "(define-sort T (X) (Array X Int))",
        "(declare-sort X 0)",
        "(define-sort U () (Array Int bool))",
        "(set-logic QF_AUFLIA)",
        "(declare-const t (T Bool))",
        "(declare-const u U)",
        "(assert (and (= (select t true) 1) (select u 0)))",
        "(check-sat)",
        "(get-value ((select t false)))",
      ]),
    ).toEqual(["sat", "(((select t false) 1))"]);
  });

  it("reports a datatype field or sort definition where Z3 parses or commits it", () => {
    expect(
      run([
        "(define-sort S () (Seq Int Int))",
        "(declare-datatype D ((d (f S))))",
        "(declare-datatypes ((P 1)) ((par (X Y) ((p (g Y))))))",
        "(declare-datatypes ((Q 1)) ((par (X Y) ((q (h (Array X Y)))))))",
        "(define-sort T ())",
        "(check-sat)",
      ]),
    ).toEqual([
      '(error "line 2 column 28: Invalid sequence sort, expecting one parameter")',
      '(error "line 3 column 52: type parameter was not declared")',
      '(error "line 4 column 62: type parameter was not declared")',
      `(error "line 5 column 17: invalid sort, unexpected ')'")`,
      "sat",
    ]);
  });

  it("rejects a finite field sort in a logic without finite fields", () => {
    expect(
      run([
        "(set-logic QF_LIA)",
        "(declare-const x (_ FiniteField 7))",
        "(declare-const y (_ FiniteField))",
        "(define-sort T () (Array Int (_ FiniteField 7)))",
        "(declare-datatype D ((d (f (_ FiniteField 7)))))",
        "(check-sat)",
      ]),
    ).toEqual([
      '(error "line 2 column 32: logic does not support finite fields")',
      '(error "line 3 column 31: logic does not support finite fields")',
      `(error "line 4 column 19: unknown sort 'Array'")`,
      '(error "line 5 column 42: logic does not support finite fields")',
      "sat",
    ]);
  });

  it("counts a repeated sort parameter once, at its last position", () => {
    expect(
      run([
        "(define-sort T (X Y X) (Array Y Int))",
        "(declare-const t (T Int Bool))",
        "(declare-const u (T Int Bool Real))",
        "(define-sort V (X X) (Array X Int))",
        "(declare-const v (V Int))",
        "(declare-datatype P (par (X X) ((p (f X)))))",
        "(declare-datatype Q (par (X Y X) ((q (g Y)))))",
        "(declare-const w (Q Int Bool))",
        "(declare-datatypes (X X) ((R (r (h X)))))",
        "(assert (= (select t true) (g w)))",
        "(check-sat)",
      ]),
    ).toEqual([
      '(error "line 3 column 33: invalid number of parameters to sort constructor")',
      '(error "line 5 column 23: type parameter was not declared")',
      '(error "line 6 column 43: type parameter was not declared")',
      '(error "line 9 column 40: type parameter was not declared")',
      "sat",
    ]);
  });

  it("gives a datatype without par no sort parameters, unlike Z3", () => {
    expect(
      run([
        "(declare-datatypes ((A 1) (B 0)) ((par (X) ((a (f X)))) ((b (g (Array Int Int))))))",
        "(declare-datatypes ((C 1) (D 0)) ((par (X) ((c (h X)))) ((d (k X)))))",
        "(declare-const x B)",
        "(assert (= (select (g x) 0) 1))",
        "(check-sat)",
      ]),
    ).toEqual([
      `(error "line 2 column 19: invalid datatype declaration, unknown sort 'X'")`,
      "sat",
    ]);
  });
});

describe("the sort names of cmd_context's printer, as Z3 5.3.2's pdecl_manager saves the first", () => {
  it.each([
    [
      "a lowercase bool, and every Bool after it",
      [
        "(declare-const b bool)",
        "(declare-const c Bool)",
        "(assert true)",
        "(check-sat)",
        "(get-model)",
      ],
      "sat\n(\n  (define-fun b () bool\n    false)\n  (define-fun c () bool\n    false)\n)",
    ],
    [
      "(Bool Int), which Z3 makes as Bool",
      [
        "(declare-const b (Bool Int))",
        "(declare-const c Bool)",
        "(assert true)",
        "(check-sat)",
        "(get-model)",
      ],
      "sat\n(\n  (define-fun b () (Bool Int)\n    false)\n  (define-fun c () (Bool Int)\n    false)\n)",
    ],
    [
      "(_ Int 3), which Z3 makes as Int",
      ["(declare-const a (_ Int 3))", "(assert true)", "(check-sat)", "(get-model)"],
      "sat\n(\n  (define-fun a () (_ Int 3)\n    0)\n)",
    ],
    [
      "an indexed bv",
      ["(declare-const x (_ bv 3))", "(assert true)", "(check-sat)", "(get-model)"],
      "sat\n(\n  (define-fun x () (_ bv 3)\n    #b000)\n)",
    ],
    [
      "an array sort written with =>, in a constant array too",
      ["(declare-const f (=> Int Bool))", "(assert (select f 0))", "(check-sat)", "(get-model)"],
      "sat\n(\n  (define-fun f () (=> Int Bool)\n    ((as const (=> Int Bool)) true))\n)",
    ],
    [
      "an array sort written with -> before an Array",
      [
        "(declare-const f (-> Int Int))",
        "(declare-const g (Array Int Int))",
        "(assert (= (select f 0) (select g 1)))",
        "(check-sat)",
        "(get-model)",
      ],
      "sat\n(\n  (define-fun f () (-> Int Int)\n    ((as const (-> Int Int)) 0))\n  (define-fun g () (-> Int Int)\n    ((as const (-> Int Int)) 0))\n)",
    ],
    [
      "a Set",
      ["(declare-const s (Set Int))", "(assert (select s 0))", "(check-sat)", "(get-model)"],
      "sat\n(\n  (define-fun s () (Set Int)\n    ((as const (Set Int)) true))\n)",
    ],
    [
      "Float32",
      ["(declare-const x Float32)", "(assert true)", "(check-sat)", "(get-model)"],
      "sat\n(\n  (define-fun x () Float32\n    (_ NaN 8 24))\n)",
    ],
    [
      "a FloatingPoint before a Float32",
      [
        "(declare-const x (_ FloatingPoint 8 24))",
        "(declare-const y Float32)",
        "(assert (fp.eq x y))",
        "(check-sat)",
        "(get-model)",
      ],
      "sat\n(\n  (define-fun x () (_ FloatingPoint 8 24)\n    (_ +zero 8 24))\n  (define-fun y () (_ FloatingPoint 8 24)\n    (_ +zero 8 24))\n)",
    ],
    [
      "(Seq Unicode)",
      [
        "(declare-const s (Seq Unicode))",
        "(assert (= (str.len s) 1))",
        "(check-sat)",
        "(get-model)",
      ],
      'sat\n(\n  (define-fun s () (Seq Unicode)\n    "A")\n)',
    ],
    [
      "StringSequence",
      [
        "(declare-const s StringSequence)",
        "(assert (= (str.len s) 1))",
        "(check-sat)",
        "(get-model)",
      ],
      'sat\n(\n  (define-fun s () StringSequence\n    "A")\n)',
    ],
    [
      "a String before (Seq Unicode) and StringSequence",
      [
        "(declare-const s String)",
        "(declare-const t (Seq Unicode))",
        "(declare-const u StringSequence)",
        "(assert (= s t u))",
        "(check-sat)",
        "(get-model)",
      ],
      'sat\n(\n  (define-fun u () String\n    "")\n  (define-fun s () String\n    "")\n  (define-fun t () String\n    "")\n)',
    ],
    [
      "each argument of a sort by its own first name",
      [
        "(declare-const a (Array bool (_ bv 2)))",
        "(assert (= (select a true) #b01))",
        "(check-sat)",
        "(get-model)",
      ],
      "sat\n(\n  (define-fun a () (Array bool (_ bv 2))\n    ((as const (Array bool (_ bv 2))) #b01))\n)",
    ],
    [
      "the sort of a datatype field",
      [
        "(declare-datatype D ((mk (f (=> Int Int)) (g bool))))",
        "(declare-const d D)",
        "(check-sat)",
        "(get-model)",
      ],
      "sat\n(\n  (define-fun d () D\n    (mk ((as const (=> Int Int)) 0) false))\n)",
    ],
    [
      "the arguments of a datatype instance",
      [
        "(declare-datatype P (par (T) ((mk (v T)))))",
        "(declare-const p (P bool))",
        "(declare-const q (P Bool))",
        "(assert (v q))",
        "(check-sat)",
        "(get-model)",
      ],
      "sat\n(\n  (define-fun q () (P bool)\n    (mk true))\n  (define-fun p () (P bool)\n    (mk false))\n)",
    ],
    [
      "the arguments of a declared sort in its universe",
      [
        "(declare-sort U 1)",
        "(declare-const x (U bool))",
        "(declare-const y (U Bool))",
        "(assert (not (= x y)))",
        "(check-sat)",
        "(get-model)",
      ],
      "sat\n(\n  ;; universe for (U bool):\n  ;;   U!val!0 U!val!1 \n  ;; -----------\n  ;; definitions for universe elements:\n  (declare-fun U!val!0 () (U bool))\n  (declare-fun U!val!1 () (U bool))\n  ;; cardinality constraint:\n  (forall ((x (U bool))) (or (= x U!val!0) (= x U!val!1)))\n  ;; -----------\n  (define-fun y () (U bool)\n    U!val!1)\n  (define-fun x () (U bool)\n    U!val!0)\n)",
    ],
    [
      "the domain of a function in a model",
      [
        "(declare-fun f ((Set Int)) Int)",
        "(declare-const a (Array Int Bool))",
        "(assert (> (f a) 3))",
        "(check-sat)",
        "(get-model)",
      ],
      "sat\n(\n  (define-fun a () (Set Int)\n    ((as const (Set Int)) true))\n  (define-fun f ((x!0 (Set Int))) Int\n    4)\n)",
    ],
    [
      "the declarations of apply's benchmark",
      [
        "(declare-fun f (bool (_ bv 3)) (Set Int))",
        "(declare-const b Bool)",
        "(assert (select (f b #b000) 0))",
        "(apply skip :print_benchmark true)",
      ],
      "(goals\n(goal\n  (select (f b #b000) 0)\n  :precision precise :depth 0)\n)\n(declare-fun f (bool (_ bv 3)) (Set Int))\n(declare-fun b () bool)\n(assert (select (f b #b000) 0))\n(check-sat)",
    ],
    [
      "a bound variable in a goal",
      [
        "(declare-fun f ((_ bv 3)) Int)",
        "(assert (forall ((x (_ bv 3))) (> (f x) 0)))",
        "(apply skip)",
      ],
      "(goals\n(goal\n  (forall ((x (_ bv 3))) (> (f x) 0))\n  :precision precise :depth 0)\n)",
    ],
    [
      "the sorts of dbg-used-vars",
      ["(dbg-used-vars (forall ((x bool) (y (_ bv 4))) (and x (= y y))))"],
      "(vars\n  (0      (_ bv 4))\n  (1      bool))",
    ],
    [
      "a sort of dbg-used-vars too wide for its line, under its column",
      [
        "(dbg-used-vars (forall ((x (Array (Array (Array Int Int) (Array Int Int)) (Array (Array Int Int) (Array (Array Int Int) (Array Int Int)))))) (= x x)))",
      ],
      "(vars\n  (0      (Array (Array (Array Int Int) (Array Int Int))\n                 (Array (Array Int Int) (Array (Array Int Int) (Array Int Int))))))",
    ],
    [
      "a value of get-value and eval",
      [
        "(declare-const a (Set Int))",
        "(assert (select a 1))",
        "(check-sat)",
        "(get-value (a))",
        "(eval a)",
      ],
      "sat\n((a ((as const (Set Int)) true)))\n((as const (Set Int)) true)",
    ],
    [
      "a sort as a popped scope wrote it",
      [
        "(push)",
        "(declare-const b bool)",
        "(pop)",
        "(declare-const c Bool)",
        "(assert c)",
        "(check-sat)",
        "(get-model)",
      ],
      "sat\n(\n  (define-fun c () bool\n    true)\n)",
    ],
    [
      "a sort as Bool again after a reset",
      [
        "(declare-const b bool)",
        "(reset)",
        "(declare-const c Bool)",
        "(assert c)",
        "(check-sat)",
        "(get-model)",
      ],
      "sat\n(\n  (define-fun c () Bool\n    true)\n)",
    ],
    [
      "a sort through the body of a sort definition",
      [
        "(define-sort P (X) (=> X X))",
        "(declare-const c (P Int))",
        "(assert (= (select c 0) 1))",
        "(check-sat)",
        "(get-model)",
      ],
      "sat\n(\n  (define-fun c () (=> Int Int)\n    ((as const (=> Int Int)) 1))\n)",
    ],
    [
      "the sorts of the reader's messages by their plugin names",
      [
        "(declare-const x (_ Int 3))",
        "(declare-const y Int)",
        "(assert (= (f x) y))",
        "(declare-fun g (Int) Int)",
        "(assert (= (g x) bool))",
      ],
      '(error "line 3 column 15: unknown constant f (Int) ")\n(error "line 5 column 17: unknown constant bool")',
    ],
  ])("prints %s", (_title, lines, expected) => {
    expect(run(lines).join("\n")).toBe(expected);
  });
});

describe("the terms that Z3 5.3.2 prints with its default printer, which knows no declarations", () => {
  it.each([
    [
      "the consequences of get-consequences",
      [
        "(declare-const x (=> Int Int))",
        "(declare-const b Bool)",
        "(assert (=> b (= x ((as const (=> Int Int)) 0))))",
        "(get-consequences (b) (x))",
      ],
      "sat\n\n(=> b (= x ((as const (Array Int Int)) 0)))",
    ],
    [
      "the objectives of get-objectives",
      [
        "(declare-const x Int)",
        "(minimize (+ x (select ((as const (=> Int Int)) 3) 0)))",
        "(assert (>= x 0))",
        "(check-sat)",
        "(get-objectives)",
      ],
      "sat\n(objectives\n ((+ x (select ((as const (Array Int Int)) 3) 0)) 3)\n)",
    ],
    [
      "an overloaded name in an unsat core",
      [
        "(set-option :produce-unsat-cores true)",
        "(declare-fun a () bool)",
        "(declare-fun a () Int)",
        "(check-sat-assuming ((as a bool) (not (as a bool))))",
        "(get-unsat-core)",
      ],
      "unsat\n(a (not a))",
    ],
    [
      "the arguments in the reader's messages",
      [
        "(declare-fun a () Bool)",
        "(declare-fun a () Int)",
        "(assert (not (as a Bool) (as a Bool)))",
        "(declare-fun b () (_ BitVec 4))",
        "(declare-fun b () Int)",
        "(assert (= #b000 (bvadd #b000 (as b (_ BitVec 4)))))",
        "(declare-fun x () Int)",
        "(assert (not (forall ((x Int)) (> x 0)) true))",
      ],
      '(error "line 3 column 36: Wrong number of arguments (2) passed to function (declare-fun not (Bool) Bool) \narg: a\n\narg: a")\n(error "line 6 column 49: Argument b at position 1 has sort (_ BitVec 4) it does not match declaration (declare-fun bvadd ((_ BitVec 3) (_ BitVec 3)) (_ BitVec 3))")\n(error "line 8 column 44: Wrong number of arguments (2) passed to function (declare-fun not (Bool) Bool) \narg: (forall ((x Int)) (> x 0))\n\narg: true")',
    ],
    [
      "a declared sort without its arguments in the reader's messages",
      [
        "(declare-sort U 1)",
        "(declare-const x (U Int))",
        "(assert (= (f x) 0))",
        "(assert (= x 0))",
        "(declare-datatype P (par (T) ((mk (v T)))))",
        "(declare-const p (P (U Bool)))",
        "(assert (= p 1))",
      ],
      '(error "line 3 column 15: unknown constant f (U) ")\n(error "line 4 column 14: Sorts U and Int are incompatible")\n(error "line 7 column 14: Sorts (P U) and Int are incompatible")',
    ],
    [
      "a declared sort without its arguments in get-value, where no declaration made it",
      [
        "(declare-sort U 1)",
        "(declare-datatype P (par (T) ((mk (v (Array T (U T)))))))",
        "(declare-const p (P Int))",
        "(check-sat)",
        "(get-value ((v p)))",
      ],
      "sat\n(((v p) ((as const (Array Int U)) U!val!0)))",
    ],
  ])("prints %s", (_title, lines, expected) => {
    expect(run(lines).join("\n")).toBe(expected);
  });

  it("names apart two instances of a declared sort in a model, which Z3 prints alike, and keeps the bare name in an error", () => {
    expect(
      run([
        "(declare-sort U 1)",
        "(declare-datatype P (par (T) ((mk (v (U T)) (w (Array T (U T)))))))",
        "(declare-const p (P Int))",
        "(declare-const q (P Bool))",
        "(assert (not (= (v p) (select (w p) 0))))",
        "(assert (not (= (v q) (select (w q) true))))",
        "(check-sat)",
        "(get-model)",
        "(assert (= (v p) 0))",
      ]).join("\n"),
    ).toBe(
      'sat\n(\n  ;; universe for (U Int):\n  ;;   U!val!0 U!val!1 \n  ;; -----------\n  ;; definitions for universe elements:\n  (declare-fun U!val!0 () (U Int))\n  (declare-fun U!val!1 () (U Int))\n  ;; cardinality constraint:\n  (forall ((x (U Int))) (or (= x U!val!0) (= x U!val!1)))\n  ;; -----------\n  ;; universe for (U Bool):\n  ;;   U!val!0 U!val!1 \n  ;; -----------\n  ;; definitions for universe elements:\n  (declare-fun U!val!0 () (U Bool))\n  (declare-fun U!val!1 () (U Bool))\n  ;; cardinality constraint:\n  (forall ((x (U Bool))) (or (= x U!val!0) (= x U!val!1)))\n  ;; -----------\n  (define-fun p () (P Int)\n    (mk U!val!0 ((as const (Array Int (U Int))) U!val!1)))\n  (define-fun q () (P Bool)\n    (mk U!val!0 ((as const (Array Bool (U Bool))) U!val!1)))\n)\n(error "line 9 column 18: Sorts U and Int are incompatible")',
    );
  });
});
