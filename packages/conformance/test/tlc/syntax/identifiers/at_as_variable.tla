(*---
description: "SANY rejects @ as the name of a VARIABLE while it parses."
ref: "tla2sany/parser/TLAplusParser.java#Identifier"
features: [identifiers]
outcome: parse-error
---*)
---- MODULE at_as_variable ----
VARIABLE @
====

(*--- recorded
all:
  exit: 150
  transcript: |-
    | ***Parse Error***
    | Was expecting "Identifier"
    | The @ symbol has special syntactic meaning and cannot be used as an ordinary declared identifier at line 8, column 10.
    | Residual stack trace follows:
    | variable declaration starting at line 8, column 1.
    | Module body starting at line 8, column 1.
    | Module definition starting at line 7, column 1.
    | Fatal errors while parsing TLA+ spec in file at_as_variable
    | In module at_as_variable
    | Could not parse module at_as_variable from file at_as_variable.tla
    | *** Errors: 1
    | In module at_as_variable
    | Could not parse module at_as_variable from file at_as_variable.tla
    3002:1 Parsing or semantic analysis failed.
---*)
