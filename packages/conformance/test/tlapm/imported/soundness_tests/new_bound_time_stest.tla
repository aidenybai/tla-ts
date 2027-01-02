(*---
description: tlapm's soundness test new_bound_time_stest.tla states a false theorem, so an obligation must fail.
ref: test/soundness_tests/new_bound_time_stest.tla
features:
  - tlapm-test
  - tlapm-bug
mode: proof
outcome: failed
correct:
  all:
    exit: 10
    transcript: "@type: obligation\n@id: 1\n@loc: 26:1:26:3\n@status: to be proved\n\n@type: obligation\n@id: 1\n@loc: 26:1:26:3\n@status: failed\n@prover: ls4\n@meth: time-limit: 10\n@reason: false\n@already: false\n@obl: \nASSUME NEW VARIABLE x,\n       NEW CONSTANT c \\in {x},\n       TRUE (* non-[] *)\nPROVE  [](c \\in {x})\n\n@type: obligation\n@id: 2\n@loc: 26:4:26:7\n@status: to be proved\n\n@type: obligation\n@id: 2\n@loc: 26:4:26:7\n@status: trivial\n@prover: tlapm\n@already: false\n\n@type: obligationsnumber\n@count: 2\n\nFile \"./new_bound_time_stest.tla\", line 26, characters 1-2:\n[ERROR]: Could not prove or check:\n           ASSUME NEW VARIABLE x,\n                  NEW CONSTANT c \\in \n                  {x},\n                  PTL \n           PROVE  [](c \\in {x})\nFile \"./new_bound_time_stest.tla\", line 14, character 1 to line 28, character 60:\n[ERROR]: 1/2 obligations failed.\nThere were backend errors processing module `\"new_bound_time_stest\"`."
---*)
------------- MODULE new_bound_time_stest --------------

\* Before PTL, NEW c \in {x} becomes NEW c and the fact c \in {x}.  The
\* time of this fact must be computed for {x} in the context that holds
\* c: otherwise x is read as c, the bound looks constant, and the fact is
\* boxed.  The theorem is false: c is x in the first state only.

EXTENDS TLAPS

VARIABLE x

THEOREM ASSUME NEW c \in {x} PROVE [](c \in {x})
BY PTL

============================================================

(*--- recorded
all:
  exit: 10
  transcript: |-
    @type: obligation
    @id: 1
    @loc: 26:1:26:3
    @status: to be proved

    @type: obligation
    @id: 1
    @loc: 26:1:26:3
    @status: failed
    @prover: ls4
    @meth: time-limit: 10
    @reason: false
    @already: false
    @obl: 
    ASSUME NEW VARIABLE x,
           NEW CONSTANT c \in {x},
           TRUE 
    PROVE  [](c \in {x})

    @type: obligation
    @id: 2
    @loc: 26:4:26:7
    @status: to be proved

    @type: obligation
    @id: 2
    @loc: 26:4:26:7
    @status: trivial
    @prover: tlapm
    @already: false

    @type: obligationsnumber
    @count: 2

    File "./new_bound_time_stest.tla", line 26, characters 1-2:
    [ERROR]: Could not prove or check:
               ASSUME NEW VARIABLE x,
                      NEW CONSTANT c \in 
                      {x},
                      PTL 
               PROVE  [](c \in {x})
    File "./new_bound_time_stest.tla", line 14, character 1 to line 28, character 60:
    [ERROR]: 1/2 obligations failed.
    There were backend errors processing module `"new_bound_time_stest"`.
---*)
