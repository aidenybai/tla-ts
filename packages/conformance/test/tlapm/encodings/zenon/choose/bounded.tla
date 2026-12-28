(*---
description: A bounded CHOOSE is TLA.bChoice, which later releases of tlapm and Zenon call TLA.bChoose. The definition both names share works with either Zenon.
ref: src/backend/zenon.ml#fmt_expr
features: [tlapm-bug]
mode: encoding
outcome: proved
correct:
  all:
    exit: 0
    transcript: "@type: obligation\n@id: 1\n@loc: 15:3:15:5\n@status: to be proved\n\n@type: obligation\n@id: 1\n@loc: 15:3:15:5\n@status: proved\n@prover: zenon\n@meth: time-limit: 10\n@already: false\n\n@type: obligation\n@id: 2\n@loc: 15:6:15:11\n@status: to be proved\n\n@type: obligation\n@id: 2\n@loc: 15:6:15:11\n@status: trivial\n@prover: tlapm\n@already: false\n\n@type: obligationsnumber\n@count: 2\n\nFile \"./bounded.tla\", line 12, character 1 to line 16, character 4:\n[INFO]: All 2 obligations proved.\n\n--- isabelle\n(* automatically generated -- do not edit manually *)\ntheory bounded imports Constant Zenon begin\nML_command \\<open> writeln (\"*** TLAPS PARSED\\n\"); \\<close>\nconsts\n  \"isReal\" :: c\n  \"isa_slas_a\" :: \"[c,c] => c\"\n  \"isa_bksl_diva\" :: \"[c,c] => c\"\n  \"isa_perc_a\" :: \"[c,c] => c\"\n  \"isa_peri_peri_a\" :: \"[c,c] => c\"\n  \"isInfinity\" :: c\n  \"isa_lbrk_rbrk_a\" :: \"[c] => c\"\n  \"isa_less_more_a\" :: \"[c] => c\"\n\nlemma ob'1:\n(* usable definition CONSTANT_EnabledWrapper_ suppressed *)\n(* usable definition CONSTANT_CdotWrapper_ suppressed *)\nfixes a_CONSTANTunde_Sunde_a\nfixes a_CONSTANTunde_Punde_a\nshows \"(((bChoose((a_CONSTANTunde_Sunde_a), %a_CONSTANTunde_xunde_a. ((a_CONSTANTunde_Punde_a ((a_CONSTANTunde_xunde_a)))))) = (bChoose((a_CONSTANTunde_Sunde_a), %a_CONSTANTunde_xunde_a. ((a_CONSTANTunde_Punde_a ((a_CONSTANTunde_xunde_a))))))))\"(is \"PROP ?ob'1\")\nproof -\nML_command \\<open> writeln \"*** TLAPS ENTER 1\"; \\<close>\nshow \"PROP ?ob'1\"\n\n(* BEGIN ZENON INPUT\n;; <zenon command>\n;; obligation #1\n$goal (= (t. ((a_CONSTANTunde_xunde_a) (/\\ (TLA.in a_CONSTANTunde_xunde_a a_CONSTANTunde_Sunde_a) (a_CONSTANTunde_Punde_a a_CONSTANTunde_xunde_a))))\n(t. ((a_CONSTANTunde_xunde_a) (/\\ (TLA.in a_CONSTANTunde_xunde_a a_CONSTANTunde_Sunde_a) (a_CONSTANTunde_Punde_a a_CONSTANTunde_xunde_a)))))\nEND ZENON  INPUT *)\n(* PROOF-FOUND *)\n(* BEGIN-PROOF *)\nproof (rule zenon_nnpp)\n assume z_Ha:\"((CHOOSE a_CONSTANTunde_xunde_a:((a_CONSTANTunde_xunde_a \\\\in a_CONSTANTunde_Sunde_a)&a_CONSTANTunde_Punde_a(a_CONSTANTunde_xunde_a)))~=(CHOOSE a_CONSTANTunde_xunde_a:((a_CONSTANTunde_xunde_a \\\\in a_CONSTANTunde_Sunde_a)&a_CONSTANTunde_Punde_a(a_CONSTANTunde_xunde_a))))\" (is \"?z_hb~=_\")\n show FALSE\n by (rule zenon_noteq [OF z_Ha])\nqed\n(* END-PROOF *)\nML_command \\<open> writeln \"*** TLAPS EXIT 1\"; \\<close> qed\nend\n\n--- zenon\n;; obligation #1\n$goal (= (t. ((a_CONSTANTunde_xunde_a) (/\\ (TLA.in a_CONSTANTunde_xunde_a a_CONSTANTunde_Sunde_a) (a_CONSTANTunde_Punde_a a_CONSTANTunde_xunde_a))))\n(t. ((a_CONSTANTunde_xunde_a) (/\\ (TLA.in a_CONSTANTunde_xunde_a a_CONSTANTunde_Sunde_a) (a_CONSTANTunde_Punde_a a_CONSTANTunde_xunde_a)))))"
---*)
---- MODULE bounded ----
EXTENDS TLAPS
THEOREM ASSUME NEW S, NEW P(_) PROVE (CHOOSE x \in S : P(x)) = (CHOOSE x \in S : P(x))
  BY Zenon
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    @type: obligation
    @id: 1
    @loc: 15:3:15:5
    @status: to be proved

    @type: obligation
    @id: 1
    @loc: 15:3:15:5
    @status: proved
    @prover: zenon
    @meth: time-limit: 10
    @already: false

    @type: obligation
    @id: 2
    @loc: 15:6:15:11
    @status: to be proved

    @type: obligation
    @id: 2
    @loc: 15:6:15:11
    @status: trivial
    @prover: tlapm
    @already: false

    @type: obligationsnumber
    @count: 2

    File "./bounded.tla", line 12, character 1 to line 16, character 4:
    [INFO]: All 2 obligations proved.

    --- isabelle
    (* automatically generated -- do not edit manually *)
    theory bounded imports Constant Zenon begin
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

    lemma ob'1:
    (* usable definition CONSTANT_EnabledWrapper_ suppressed *)
    (* usable definition CONSTANT_CdotWrapper_ suppressed *)
    fixes a_CONSTANTunde_Sunde_a
    fixes a_CONSTANTunde_Punde_a
    shows "(((bChoice((a_CONSTANTunde_Sunde_a), %a_CONSTANTunde_xunde_a. ((a_CONSTANTunde_Punde_a ((a_CONSTANTunde_xunde_a)))))) = (bChoice((a_CONSTANTunde_Sunde_a), %a_CONSTANTunde_xunde_a. ((a_CONSTANTunde_Punde_a ((a_CONSTANTunde_xunde_a))))))))"(is "PROP ?ob'1")
    proof -
    ML_command \<open> writeln "*** TLAPS ENTER 1"; \<close>
    show "PROP ?ob'1"

    (* BEGIN ZENON INPUT
    ;; <zenon command>
    ;; obligation #1
    $goal (= (TLA.bChoice a_CONSTANTunde_Sunde_a ((a_CONSTANTunde_xunde_a) (a_CONSTANTunde_Punde_a a_CONSTANTunde_xunde_a)))
    (TLA.bChoice a_CONSTANTunde_Sunde_a ((a_CONSTANTunde_xunde_a) (a_CONSTANTunde_Punde_a a_CONSTANTunde_xunde_a))))
    END ZENON  INPUT *)
    (* PROOF-FOUND *)
    (* BEGIN-PROOF *)
    proof (rule zenon_nnpp)
     assume z_Ha:"(bChoice(a_CONSTANTunde_Sunde_a, (\<lambda>a_CONSTANTunde_xunde_a. a_CONSTANTunde_Punde_a(a_CONSTANTunde_xunde_a)))~=bChoice(a_CONSTANTunde_Sunde_a, (\<lambda>a_CONSTANTunde_xunde_a. a_CONSTANTunde_Punde_a(a_CONSTANTunde_xunde_a))))" (is "?z_hb~=_")
     show FALSE
     by (rule zenon_noteq [OF z_Ha])
    qed
    (* END-PROOF *)
    ML_command \<open> writeln "*** TLAPS EXIT 1"; \<close> qed
    end

    --- zenon
    ;; obligation #1
    $goal (= (TLA.bChoice a_CONSTANTunde_Sunde_a ((a_CONSTANTunde_xunde_a) (a_CONSTANTunde_Punde_a a_CONSTANTunde_xunde_a)))
    (TLA.bChoice a_CONSTANTunde_Sunde_a ((a_CONSTANTunde_xunde_a) (a_CONSTANTunde_Punde_a a_CONSTANTunde_xunde_a))))
---*)
