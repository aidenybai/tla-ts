(*---
description: -dumpTrace fails before the search when the CommunityModules module that its format imports is missing, and names the format as TLC spells it.
ref: tlc2/TLC.java#checkDumpTraceModules
outcome: parse-error
config: |
  INIT Init
  NEXT Next
  INVARIANT Inv
args:
  - -dumpTrace
  - TLCTESPEC
  - trace.tla
---*)
---- MODULE dump_trace_missing_community_module ----
EXTENDS Naturals
VARIABLE x
Init == x = 0
Next == x' = (x + 1) % 3
Inv == x < 2
====

(*--- recorded
all:
  exit: 150
  transcript: |-
    2171:1 Parsing or semantic analysis failed.
    -dumpTrace tlcTESpec requires the CommunityModules (https://github.com/tlaplus/CommunityModules) on the classpath, but TLC cannot find its module IOUtils.
---*)
