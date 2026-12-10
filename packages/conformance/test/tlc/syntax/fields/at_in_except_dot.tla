(*---
description: "SANY rejects @ as a record field selector after !. in an EXCEPT."
ref: "tla2sany/parser/TLAplusParser.java#ExceptComponent"
features: [fields]
outcome: parse-error
---*)
---- MODULE at_in_except_dot ----
Test == [[a |-> 1] EXCEPT !.@ = 2].a = 2
====

(*--- recorded
all:
  exit: 150
  transcript: |-
    | ***Parse Error***
    | The @ symbol has special syntactic meaning and cannot be used as a record field selector at line 8, col 29 to line 8, col 29 of module at_in_except_dot.
    | Residual stack trace follows:
    | Except Component starting at line 8, column 28.
    | Except Spec starting at line 8, column 27.
    | Some [] Form starting at line 8, column 9.
    | ExtendableExpr starting at line 8, column 9.
    | Expression starting at line 8, column 9.
    | Fatal errors while parsing TLA+ spec in file at_in_except_dot
    | In module at_in_except_dot
    | Could not parse module at_in_except_dot from file at_in_except_dot.tla
    | *** Errors: 1
    | In module at_in_except_dot
    | Could not parse module at_in_except_dot from file at_in_except_dot.tla
    3002:1 Parsing or semantic analysis failed.
---*)
