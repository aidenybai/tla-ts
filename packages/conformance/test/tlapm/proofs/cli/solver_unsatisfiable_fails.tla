(*---
description: Only a line that is exactly unsat proves the goal. tlapm takes any line that begins with unsat, such as an error about an unsatisfied dependency.
ref: src/backend/prep.ml#gen_smt_solve
mode: proof
args: ['--solver', echo unsatisfiable]
outcome: failed
---*)
---- MODULE solver_unsatisfiable_fails ----
EXTENDS Naturals, TLAPS
THEOREM 1 = 2
  BY SMT
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    @type: obligation
    @id: 1
    @loc: 11:3:11:5
    @status: to be proved

    @type: obligation
    @id: 1
    @loc: 11:3:11:5
    @status: failed
    @prover: smt
    @meth: time-limit: 5
    @reason: false
    @already: false
    @obl: 
    ASSUME TRUE 
    PROVE  1 = 2

    @type: obligation
    @id: 2
    @loc: 11:6:11:9
    @status: to be proved

    @type: obligation
    @id: 2
    @loc: 11:6:11:9
    @status: trivial
    @prover: tlapm
    @already: false

    @type: obligationsnumber
    @count: 2

    File "./solver_unsatisfiable_fails.tla", line 11, characters 3-4:
    [ERROR]: Could not prove or check:
               ASSUME SMT 
               PROVE  1 = 2
    File "./solver_unsatisfiable_fails.tla", line 8, character 1 to line 12, character 4:
    [ERROR]: 1/2 obligations failed.
    There were backend errors processing module `"solver_unsatisfiable_fails"`.
---*)
