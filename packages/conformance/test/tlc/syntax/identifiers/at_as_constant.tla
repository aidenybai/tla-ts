(*---
description: "SANY rejects @ as the name of a CONSTANT while it parses."
ref: "tla2sany/parser/TLAplusParser.java#Identifier"
features: [identifiers]
outcome: parse-error
---*)
---- MODULE at_as_constant ----
CONSTANT @
ASSUME @ = 1
====

(*--- recorded
all:
  exit: 150
  transcript: |-
    | ***Parse Error***
    | Was expecting "Identifier, _ or prefix op"
    | The @ symbol has special syntactic meaning and cannot be used as an ordinary declared identifier at line 8, column 10.
    | Residual stack trace follows:
    | Constant declaration items starting at line 8, column 10.
    | Parameter declaration starting at line 8, column 1.
    | Module body starting at line 8, column 1.
    | Module definition starting at line 7, column 1.
    | Fatal errors while parsing TLA+ spec in file at_as_constant
    | In module at_as_constant
    | Could not parse module at_as_constant from file at_as_constant.tla
    | *** Errors: 1
    | In module at_as_constant
    | Could not parse module at_as_constant from file at_as_constant.tla
    3002:1 Parsing or semantic analysis failed.
---*)
