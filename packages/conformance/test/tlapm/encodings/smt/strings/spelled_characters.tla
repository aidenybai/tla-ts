(*---
description: A string that holds a character and one that spells out its name get different symbols.
ref: src/backend/smtlib.ml#adj
mode: encoding
outcome: proved
---*)
---- MODULE spelled_characters ----
EXTENDS TLAPS
THEOREM "-" # "hyphen_" /\ "back/" # "backslash_"
  BY SMT
====
