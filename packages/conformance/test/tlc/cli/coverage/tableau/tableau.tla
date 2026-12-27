(*---
description: -coverage counts SymmetryLivenessTableau with model values and a property that TLC checks through a tableau.
source: tlatools/org.lamport.tlatools/test-model/symmetry/NoSymmetryLivenessTableauMC.tla
outcome: success
config: |
  CONSTANTS
  a = a
  b = b
  CONSTANTS
  c = c
  d = d
  CONSTANTS
  e = e
  f = f
  CONSTANT
  Val <- const_144172196716899000
  CONSTANT
  Proc <- const_1441721967178100000
  CONSTANT
  Adr <- const_1441721967189101000
  CONSTANT
  NoVal = NoVal
  SPECIFICATION
  spec_1441721967209103000
  PROPERTY
  prop_1441721967219104000
args:
  - -coverage
  - "9999"
includes:
  - NoSymmetryLivenessTableauMC.tla
  - SymmetryLivenessTableau.tla
---*)
---- MODULE tableau ----
EXTENDS NoSymmetryLivenessTableauMC
====

(*--- recorded
all:
  exit: 0
  transcript: |-
    2212:0 Implied-temporal checking--satisfiability problem has 2 branches.
    2269:0 Computed 2 initial states...
    2269:0 Computed 4 initial states...
    2190:0 Finished computing initial states: 8 distinct states generated at <date>.
    2192:0 Checking 2 branches of temporal properties for the complete state space with 2544 total distinct states at (<date>)
    2267:0 Finished checking temporal properties in <time> at <date>
    2193:0 Model checking completed. No error has been found.
      Estimates of the probability that TLC did not check all reachable states
      because two distinct states had the same fingerprint:
      calculated (optimistic):  val = 2.9E-13
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <mem line 2, col 11 to line 2, col 13 of module SymmetryLivenessTableau>: 4
    2779:0 <ctl line 2, col 16 to line 2, col 18 of module SymmetryLivenessTableau>: 9
    2779:0 <buf line 2, col 21 to line 2, col 23 of module SymmetryLivenessTableau>: 82
    2779:0 <memInt line 3, col 10 to line 3, col 15 of module SymmetryLivenessTableau>: 18
    2773:0 <IInit line 25, col 1 to line 25, col 5 of module SymmetryLivenessTableau>: 8:8
    2775:0   line 25, col 21 to line 25, col 30 of module SymmetryLivenessTableau: 1:8
    2221:0   |line 25, col 22 to line 25, col 24 of module SymmetryLivenessTableau: 1
    2221:0   |line 25, col 27 to line 25, col 29 of module SymmetryLivenessTableau: 1
    2775:0   ||line 21, col 1 to line 21, col 6 of module NoSymmetryLivenessTableauMC: 1:10
    2221:0   |||line 21, col 2 to line 21, col 2 of module NoSymmetryLivenessTableauMC: 1
    2221:0   |||line 21, col 5 to line 21, col 5 of module NoSymmetryLivenessTableauMC: 1
    2775:0   line 26, col 19 to line 26, col 40 of module SymmetryLivenessTableau: 4:8
    2221:0   |line 26, col 26 to line 26, col 29 of module SymmetryLivenessTableau: 4
    2775:0   ||line 26, col 1 to line 26, col 6 of module NoSymmetryLivenessTableauMC: 4:12
    2221:0   |||line 26, col 2 to line 26, col 2 of module NoSymmetryLivenessTableauMC: 4
    2221:0   |||line 26, col 5 to line 26, col 5 of module NoSymmetryLivenessTableauMC: 4
    2775:0   line 27, col 19 to line 27, col 40 of module SymmetryLivenessTableau: 4:8
    2221:0   |line 27, col 35 to line 27, col 39 of module SymmetryLivenessTableau: 8
    2221:0   |line 27, col 26 to line 27, col 29 of module SymmetryLivenessTableau: 4
    2775:0   ||line 26, col 1 to line 26, col 6 of module NoSymmetryLivenessTableauMC: 4:12
    2221:0   |||line 26, col 2 to line 26, col 2 of module NoSymmetryLivenessTableauMC: 4
    2221:0   |||line 26, col 5 to line 26, col 5 of module NoSymmetryLivenessTableauMC: 4
    2221:0   line 28, col 13 to line 28, col 33 of module SymmetryLivenessTableau: 8
    2221:0   |line 28, col 24 to line 28, col 33 of module SymmetryLivenessTableau: 4
    2772:0 <Req line 35, col 1 to line 35, col 6 of module SymmetryLivenessTableau>: 516:4392
    2221:0   line 35, col 14 to line 35, col 27 of module SymmetryLivenessTableau: 4188
    2221:0   |line 35, col 14 to line 35, col 19 of module SymmetryLivenessTableau: 3456
    2221:0   line 37, col 17 to line 39, col 52 of module SymmetryLivenessTableau: 4392
    2221:0   line 36, col 26 to line 36, col 29 of module SymmetryLivenessTableau: 732
    2221:0   line 40, col 14 to line 40, col 26 of module SymmetryLivenessTableau: 4392
    2772:0 <Do line 42, col 1 to line 42, col 5 of module SymmetryLivenessTableau>: 503:1944
    2221:0   line 43, col 6 to line 43, col 20 of module SymmetryLivenessTableau: 5400
    2221:0   |line 43, col 6 to line 43, col 11 of module SymmetryLivenessTableau: 3456
    2221:0   line 44, col 6 to line 46, col 22 of module SymmetryLivenessTableau: 1944
    2221:0   |line 44, col 13 to line 46, col 22 of module SymmetryLivenessTableau: 1944
    2221:0   ||line 44, col 16 to line 44, col 31 of module SymmetryLivenessTableau: 1944
    2221:0   ||line 45, col 20 to line 45, col 58 of module SymmetryLivenessTableau: 1296
    2221:0   ||line 46, col 20 to line 46, col 22 of module SymmetryLivenessTableau: 648
    2221:0   line 47, col 6 to line 49, col 55 of module SymmetryLivenessTableau: 1944
    2221:0   |line 47, col 13 to line 49, col 55 of module SymmetryLivenessTableau: 1944
    2221:0   ||line 47, col 14 to line 47, col 16 of module SymmetryLivenessTableau: 1944
    2221:0   ||line 47, col 25 to line 49, col 54 of module SymmetryLivenessTableau: 1944
    2221:0   ||line 47, col 32 to line 49, col 54 of module SymmetryLivenessTableau: 1944
    2221:0   |||line 47, col 35 to line 47, col 50 of module SymmetryLivenessTableau: 1944
    2221:0   |||line 48, col 40 to line 48, col 44 of module SymmetryLivenessTableau: 1296
    2221:0   |||line 49, col 40 to line 49, col 54 of module SymmetryLivenessTableau: 648
    2221:0   line 50, col 6 to line 50, col 38 of module SymmetryLivenessTableau: 1944
    2221:0   line 51, col 6 to line 51, col 21 of module SymmetryLivenessTableau: 1944
    2772:0 <Rsp line 53, col 1 to line 53, col 6 of module SymmetryLivenessTableau>: 245:780
    2221:0   line 53, col 14 to line 53, col 28 of module SymmetryLivenessTableau: 4236
    2221:0   |line 53, col 14 to line 53, col 19 of module SymmetryLivenessTableau: 3456
    2221:0   line 54, col 14 to line 54, col 46 of module SymmetryLivenessTableau: 780
    2221:0   line 55, col 14 to line 55, col 44 of module SymmetryLivenessTableau: 780
    2221:0   line 56, col 14 to line 56, col 35 of module SymmetryLivenessTableau: 780
    2202:0 End of statistics.
    2199:0 5492 states generated, 1272 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 10.
    2268:0 The average outdegree of the complete state graph is 1 (minimum is 0, the maximum 12 and the 95th percentile is 6).
---*)
