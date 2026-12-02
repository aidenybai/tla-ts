(*---
description: "SANY rejects @ as a formal parameter while it parses, even if the body does not use it."
ref: "tla2sany/parser/TLAplusParser.java#Identifier"
features: [identifiers]
flags: [expression]
outcome: parse-error
---*)
---- MODULE at_as_parameter_is_rejected ----
Op(@) == 1
Test == Op(2) = 1
====

(*--- recorded
all:
  exit: 150
  transcript: |-
    | ***Parse Error***
    | The @ symbol has special syntactic meaning and cannot be used as an ordinary declared identifier at line 9, column 4.
    | Residual stack trace follows:
    | Identifier Declation starting at line 9, column 4.
    | Identifier LHS starting at line 9, column 1.
    | Definition starting at line 9, column 1.
    | Module body starting at line 9, column 1.
    | Module definition starting at line 8, column 1.
    | Fatal errors while parsing TLA+ spec in file at_as_parameter_is_rejected
    | In module at_as_parameter_is_rejected
    | Could not parse module at_as_parameter_is_rejected from file at_as_parameter_is_rejected.tla
    | *** Errors: 1
    | In module at_as_parameter_is_rejected
    | Could not parse module at_as_parameter_is_rejected from file at_as_parameter_is_rejected.tla
    3002:1 Parsing or semantic analysis failed.
---*)
