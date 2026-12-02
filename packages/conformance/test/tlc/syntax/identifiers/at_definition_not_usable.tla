(*---
description: "SANY rejects @ as the name of a definition while it parses, before any use of @."
ref: "tla2sany/parser/TLAplusParser.java#Identifier"
features: [identifiers]
outcome: parse-error
---*)
---- MODULE at_definition_not_usable ----
@ == 1
ASSUME @ = 1
====

(*--- recorded
all:
  exit: 150
  transcript: |-
    | ***Parse Error***
    | The @ symbol has special syntactic meaning and cannot be used as an ordinary declared identifier at line 8, column 1.
    | Residual stack trace follows:
    | Identifier LHS starting at line 8, column 1.
    | Definition starting at line 8, column 1.
    | Module body starting at line 8, column 1.
    | Module definition starting at line 7, column 1.
    | Fatal errors while parsing TLA+ spec in file at_definition_not_usable
    | In module at_definition_not_usable
    | Could not parse module at_definition_not_usable from file at_definition_not_usable.tla
    | *** Errors: 1
    | In module at_definition_not_usable
    | Could not parse module at_definition_not_usable from file at_definition_not_usable.tla
    3002:1 Parsing or semantic analysis failed.
---*)
