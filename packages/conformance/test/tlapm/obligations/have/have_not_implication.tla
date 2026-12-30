(*---
description: HAVE on a goal that is not an implication gives an error obligation, and tlapm's later steps see a goal whose de Bruijn indices are off by one, printed as a truncated formula. The error branch of Proof.Simplify.simplify_step puts the HAVE fact in the SUFFICES context without shifting the goal (src/proof/p_simplify.ml#simplify_step).
ref: src/proof/p_simplify.ml#simplify_step
features: [tlapm-bug]
mode: obligations
outcome: proved
correct:
  all:
    exit: 0
    transcript: "@type: obligation\n@id: 1\n@loc: 17:3:17:10\n@status: to be proved\n@obl: ASSUME NEW CONSTANT A,\n       NEW CONSTANT B,\n       A \nPROVE  A /\\ B\n\n@type: obligation\n@id: 2\n@loc: 15:1:15:11\n@status: to be proved\n@obl: \nError: this HAVE step is applied to the following goal,\nwhich is not an implication:\n  A /\\ B\n\n@type: obligationsnumber\n@count: 2"
---*)
---- MODULE have_not_implication ----
CONSTANT A, B
THEOREM A /\ B
<1> HAVE A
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
           NEW CONSTANT B,
           A 
    PROVE  B /\

    @type: obligation
    @id: 2
    @loc: 15:1:15:11
    @status: to be proved
    @obl: 
    Error: this HAVE step is applied to the following goal,
    which is not an implication:
      A /\ B

    @type: obligationsnumber
    @count: 2
---*)
