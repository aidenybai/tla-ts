(*---
description: "The bound of NEW c \\in {x} for a variable x becomes a fact with the time Now, so PTL cannot box it, as fixed in efe4f2d."
ref: src/frontend/pltl.ml
features: [tlapm-bug]
args: ["--method", "ls4"]
mode: encoding
outcome: failed
correct:
  all:
    exit: 10
    transcript: "@type: obligation\n@id: 1\n@loc: 17:3:17:5\n@status: to be proved\n\n@type: obligation\n@id: 1\n@loc: 17:3:17:5\n@status: failed\n@prover: ls4\n@meth: time-limit: 10\n@reason: false\n@already: false\n@obl: \nASSUME NEW VARIABLE x,\n       NEW CONSTANT c \\in {x},\n       TRUE (* non-[] *)\nPROVE  [](c \\in {x})\n\n@type: obligation\n@id: 2\n@loc: 17:6:17:9\n@status: to be proved\n\n@type: obligation\n@id: 2\n@loc: 17:6:17:9\n@status: trivial\n@prover: tlapm\n@already: false\n\n@type: obligationsnumber\n@count: 2\n\nFile \"./new_bound_state_now.tla\", line 17, characters 3-4:\n[ERROR]: Could not prove or check:\n           ASSUME NEW VARIABLE x,\n                  NEW CONSTANT c \\in \n                  {x},\n                  PTL \n           PROVE  [](c \\in {x})\nFile \"./new_bound_state_now.tla\", line 13, character 1 to line 18, character 4:\n[ERROR]: 1/2 obligations failed.\nThere were backend errors processing module `\"new_bound_state_now\"`.\n\n--- isabelle\n(* automatically generated -- do not edit manually *)\ntheory new_bound_state_now imports Constant Zenon begin\nML_command \\<open> writeln (\"*** TLAPS PARSED\\n\"); \\<close>\nconsts\n  \"isReal\" :: c\n  \"isa_slas_a\" :: \"[c,c] => c\"\n  \"isa_bksl_diva\" :: \"[c,c] => c\"\n  \"isa_perc_a\" :: \"[c,c] => c\"\n  \"isa_peri_peri_a\" :: \"[c,c] => c\"\n  \"isInfinity\" :: c\n  \"isa_lbrk_rbrk_a\" :: \"[c] => c\"\n  \"isa_less_more_a\" :: \"[c] => c\"\n\nend\n\n--- ls4\nnot ((h0516d -> (always h0516d)))"
---*)
---- MODULE new_bound_state_now ----
EXTENDS TLAPS
VARIABLE x
THEOREM ASSUME NEW c \in {x} PROVE [](c \in {x})
  BY PTL
====

(*--- recorded
all:
  exit: 10
  transcript: |-
    @type: obligation
    @id: 1
    @loc: 17:3:17:5
    @status: to be proved

    @type: obligation
    @id: 1
    @loc: 17:3:17:5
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
    @loc: 17:6:17:9
    @status: to be proved

    @type: obligation
    @id: 2
    @loc: 17:6:17:9
    @status: trivial
    @prover: tlapm
    @already: false

    @type: obligationsnumber
    @count: 2

    File "./new_bound_state_now.tla", line 17, characters 3-4:
    [ERROR]: Could not prove or check:
               ASSUME NEW VARIABLE x,
                      NEW CONSTANT c \in 
                      {x},
                      PTL 
               PROVE  [](c \in {x})
    File "./new_bound_state_now.tla", line 13, character 1 to line 18, character 4:
    [ERROR]: 1/2 obligations failed.
    There were backend errors processing module `"new_bound_state_now"`.

    --- isabelle
    (* automatically generated -- do not edit manually *)
    theory new_bound_state_now imports Constant Zenon begin
    ML_command \<open> writeln ("*** TLAPS PARSED\n"); \<close>
    consts
      "isReal" :: c
      "isa_slas_a" :: "[c,c] => c"
      "isa_bksl_diva" :: "[c,c] => c"
      "isa_perc_a" :: "[c,c] => c"
      "isa_peri_peri_a" :: "[c,c] => c"
      "isInfinity" :: c
      "isa_lbrk_rbrk_a" :: "[c] => c"
      "isa_less_more_a" :: "[c] => c"

    end

    --- ls4
    not ((h0516d & (always (cc | ~ cc)) -> (always h0516d)))
---*)
