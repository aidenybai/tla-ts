(*---
description: TAKE on a goal that is not universal gives an error obligation that prints the goal, and tlapm's later steps see the goal with de Bruijn indices off by one. The error branch puts a TRUE fact in the SUFFICES context without shifting the goal (src/proof/p_simplify.ml#simplify_step).
ref: src/proof/p_simplify.ml#simplify_step
features: [tlapm-bug]
mode: obligations
outcome: proved
correct:
  all:
    exit: 0
    transcript: "@type: obligation\n@id: 1\n@loc: 17:3:17:10\n@status: to be proved\n@obl: ASSUME NEW CONSTANT A,\n       TRUE \nPROVE  A\n\n@type: obligation\n@id: 2\n@loc: 15:1:15:11\n@status: to be proved\n@obl: \nError: this TAKE step is applied to the following goal,\nwhich is not a universal formula:\n  A\n\n@type: obligationsnumber\n@count: 2"
---*)
---- MODULE take_not_universal ----
CONSTANT A
THEOREM A
<1> TAKE y
<1> QED
  OBVIOUS
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    @type: obligation
    @id: 1
    @loc: 17:3:17:10
    @status: to be proved
    @obl: ASSUME NEW CONSTANT A,
           TRUE 
    PROVE

    @type: obligation
    @id: 2
    @loc: 15:1:15:11
    @status: to be proved
    @obl: 
    Error: this TAKE step is applied to the following goal,
    which is not a universal formula:
      A

    @type: obligationsnumber
    @count: 2
---*)
