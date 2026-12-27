(*---
description: -coverage counts OneBitMutex under a SYMMETRY, up to a violated liveness property.
source: tlatools/org.lamport.tlatools/test-model/symmetry/OneBitMutex/OneBitMutexMC.tla
outcome: liveness-violation
config: |
  CONSTANTS
  A = A
  B = B
  CONSTANT
  Procs <- const_144491423291817000
  SYMMETRY symm_144481269487927000
  SPECIFICATION
  spec_144491423292818000
  PROPERTY
  prop_144491423293819000
  PROPERTY neg_prop_144491423293819000
  PROPERTY CriticalSectionExits
  PROPERTY Tautology
args:
  - -coverage
  - "9999"
includes:
  - OneBitMutexMC.tla
  - OneBitMutex.tla
---*)
---- MODULE one_bit_mutex ----
EXTENDS OneBitMutexMC
====

(*--- recorded
all:
  exit: 13
  transcript: |-
    2279:3 Declaring symmetry during liveness checking is dangerous. It might cause TLC to miss violations of the stated liveness properties. Please check liveness without symmetry defined.
    2212:0 Implied-temporal checking--satisfiability problem has 6 branches.
    2269:0 Computed 2 initial states...
    2191:0 Finished computing initial states: 4 states generated, with 3 of them distinct at <date>.
    2192:0 Checking 6 branches of temporal properties for the complete state space with 408 total distinct states at (<date>)
    2116:1 Temporal property prop_144491423293819000 was violated.
    2264:1 The following behavior constitutes a counter-example:
    2217:4 1: <Initial predicate>
    /\ unchecked = (A :> {} @@ B :> {})
    /\ other = (A :> B @@ B :> A)
    /\ x = (A :> FALSE @@ B :> FALSE)
    /\ pc = (A :> "ncs" @@ B :> "ncs")
    2217:4 2: <ncs(A) line 56, col 14 to line 58, col 51 of module OneBitMutex>
    /\ unchecked = (A :> {} @@ B :> {})
    /\ other = (A :> B @@ B :> A)
    /\ x = (A :> FALSE @@ B :> FALSE)
    /\ pc = (A :> "e1" @@ B :> "ncs")
    2217:4 3: <e1(A) line 60, col 13 to line 64, col 29 of module OneBitMutex>
    /\ unchecked = (A :> {B} @@ B :> {})
    /\ other = (A :> B @@ B :> A)
    /\ x = (A :> TRUE @@ B :> FALSE)
    /\ pc = (A :> "e2" @@ B :> "ncs")
    2217:4 4: <ncs(B) line 56, col 14 to line 58, col 51 of module OneBitMutex>
    /\ unchecked = (A :> {B} @@ B :> {})
    /\ other = (A :> B @@ B :> A)
    /\ x = (A :> TRUE @@ B :> FALSE)
    /\ pc = (A :> "e2" @@ B :> "e1")
    2217:4 5: <e2(A) line 66, col 13 to line 74, col 21 of module OneBitMutex>
    /\ unchecked = (A :> {} @@ B :> {})
    /\ other = (A :> B @@ B :> A)
    /\ x = (A :> TRUE @@ B :> FALSE)
    /\ pc = (A :> "e3" @@ B :> "e1")
    2217:4 6: <e1(B) line 60, col 13 to line 64, col 29 of module OneBitMutex>
    /\ unchecked = (A :> {} @@ B :> {A})
    /\ other = (A :> B @@ B :> A)
    /\ x = (A :> TRUE @@ B :> TRUE)
    /\ pc = (A :> "e3" @@ B :> "e2")
    2217:4 7: <e2(B) line 66, col 13 to line 74, col 21 of module OneBitMutex>
    /\ unchecked = (A :> {} @@ B :> {})
    /\ other = (A :> B @@ B :> A)
    /\ x = (A :> TRUE @@ B :> TRUE)
    /\ pc = (A :> "e3" @@ B :> "e3")
    2217:4 8: <e3(A) line 76, col 13 to line 82, col 50 of module OneBitMutex>
    /\ unchecked = (A :> {} @@ B :> {})
    /\ other = (A :> B @@ B :> A)
    /\ x = (A :> TRUE @@ B :> TRUE)
    /\ pc = (A :> "e4" @@ B :> "e3")
    2217:4 9: <e3(B) line 76, col 13 to line 82, col 50 of module OneBitMutex>
    /\ unchecked = (A :> {} @@ B :> {})
    /\ other = (A :> B @@ B :> A)
    /\ x = (A :> TRUE @@ B :> TRUE)
    /\ pc = (A :> "e4" @@ B :> "e4")
    2217:4 10: <e4(A) line 84, col 13 to line 87, col 47 of module OneBitMutex>
    /\ unchecked = (A :> {} @@ B :> {})
    /\ other = (A :> B @@ B :> A)
    /\ x = (A :> FALSE @@ B :> TRUE)
    /\ pc = (A :> "e5" @@ B :> "e4")
    2217:4 11: <e4(B) line 84, col 13 to line 87, col 47 of module OneBitMutex>
    /\ unchecked = (A :> {} @@ B :> {})
    /\ other = (A :> B @@ B :> A)
    /\ x = (A :> FALSE @@ B :> FALSE)
    /\ pc = (A :> "e5" @@ B :> "e5")
    2217:4 12: <e5(A) line 89, col 13 to line 92, col 50 of module OneBitMutex>
    /\ unchecked = (A :> {} @@ B :> {})
    /\ other = (A :> B @@ B :> A)
    /\ x = (A :> FALSE @@ B :> FALSE)
    /\ pc = (A :> "e1" @@ B :> "e5")
    2217:4 13: <e5(B) line 89, col 13 to line 92, col 50 of module OneBitMutex>
    /\ unchecked = (A :> {} @@ B :> {})
    /\ other = (A :> B @@ B :> A)
    /\ x = (A :> FALSE @@ B :> FALSE)
    /\ pc = (A :> "e1" @@ B :> "e1")
    2122:4 4: Back to state: <e1(A) line 60, col 13 to line 64, col 29 of module OneBitMutex>
    2267:0 Finished checking temporal properties in <time> at <date>
    2201:0 The coverage statistics at <date> (see https://explain.tlapl.us/module-coverage-statistics for how to interpret the following statistics).
    2779:0 <unchecked line 43, col 18 to line 43, col 26 of module OneBitMutex>: 4
    2779:0 <other line 43, col 29 to line 43, col 33 of module OneBitMutex>: 3
    2779:0 <x line 43, col 11 to line 43, col 11 of module OneBitMutex>: 4
    2779:0 <pc line 43, col 14 to line 43, col 15 of module OneBitMutex>: 42
    2773:0 <Init line 49, col 1 to line 49, col 4 of module OneBitMutex>: 8:8
    2775:0   line 50, col 16 to line 50, col 38 of module OneBitMutex: 2:4
    2221:0   |line 50, col 33 to line 50, col 37 of module OneBitMutex: 4
    2221:0   |line 50, col 23 to line 50, col 27 of module OneBitMutex: 2
    2775:0   ||line 11, col 1 to line 11, col 6 of module OneBitMutexMC: 2:6
    2221:0   |||line 11, col 2 to line 11, col 2 of module OneBitMutexMC: 2
    2221:0   |||line 11, col 5 to line 11, col 5 of module OneBitMutexMC: 2
    2775:0   line 52, col 24 to line 52, col 46 of module OneBitMutex: 2:4
    2221:0   |line 52, col 44 to line 52, col 45 of module OneBitMutex: 4
    2221:0   |line 52, col 34 to line 52, col 38 of module OneBitMutex: 2
    2775:0   ||line 11, col 1 to line 11, col 6 of module OneBitMutexMC: 2:6
    2221:0   |||line 11, col 2 to line 11, col 2 of module OneBitMutexMC: 2
    2221:0   |||line 11, col 5 to line 11, col 5 of module OneBitMutexMC: 2
    2775:0   line 53, col 22 to line 53, col 37 of module OneBitMutex: 2:16
    2221:0   |line 53, col 23 to line 53, col 27 of module OneBitMutex: 2
    2221:0   |line 53, col 32 to line 53, col 36 of module OneBitMutex: 2
    2775:0   ||line 11, col 1 to line 11, col 6 of module OneBitMutexMC: 2:20
    2221:0   |||line 11, col 2 to line 11, col 2 of module OneBitMutexMC: 2
    2221:0   |||line 11, col 5 to line 11, col 5 of module OneBitMutexMC: 2
    2221:0   line 54, col 12 to line 54, col 44 of module OneBitMutex: 8
    2775:0   |line 54, col 17 to line 54, col 44 of module OneBitMutex: 8:16
    2221:0   ||line 54, col 27 to line 54, col 33 of module OneBitMutex: 8
    2772:0 <ncs line 56, col 1 to line 56, col 9 of module OneBitMutex>: 15:83
    2221:0   line 56, col 17 to line 56, col 32 of module OneBitMutex: 406
    2221:0   |line 56, col 17 to line 56, col 24 of module OneBitMutex: 323
    2221:0   line 57, col 17 to line 57, col 48 of module OneBitMutex: 83
    2221:0   line 58, col 17 to line 58, col 51 of module OneBitMutex: 83
    2772:0 <e1 line 60, col 1 to line 60, col 8 of module OneBitMutex>: 13:54
    2221:0   line 60, col 16 to line 60, col 30 of module OneBitMutex: 375
    2221:0   |line 60, col 16 to line 60, col 23 of module OneBitMutex: 321
    2221:0   line 61, col 16 to line 61, col 45 of module OneBitMutex: 54
    2221:0   line 62, col 16 to line 62, col 71 of module OneBitMutex: 54
    2221:0   |line 62, col 29 to line 62, col 71 of module OneBitMutex: 54
    2221:0   ||line 62, col 30 to line 62, col 38 of module OneBitMutex: 54
    2221:0   ||line 62, col 47 to line 62, col 70 of module OneBitMutex: 54
    2221:0   ||line 62, col 57 to line 62, col 70 of module OneBitMutex: 54
    2221:0   |||line 62, col 57 to line 62, col 61 of module OneBitMutex: 54
    2775:0   ||||line 11, col 1 to line 11, col 6 of module OneBitMutexMC: 54:1906
    2221:0   |||||line 11, col 2 to line 11, col 2 of module OneBitMutexMC: 54
    2221:0   |||||line 11, col 5 to line 11, col 5 of module OneBitMutexMC: 54
    2221:0   |||line 62, col 65 to line 62, col 70 of module OneBitMutex: 54
    2221:0   line 63, col 16 to line 63, col 47 of module OneBitMutex: 54
    2221:0   line 64, col 16 to line 64, col 29 of module OneBitMutex: 54
    2772:0 <e2 line 66, col 1 to line 66, col 8 of module OneBitMutex>: 14:75
    2221:0   line 66, col 16 to line 66, col 30 of module OneBitMutex: 393
    2221:0   |line 66, col 16 to line 66, col 23 of module OneBitMutex: 318
    2221:0   line 67, col 19 to line 67, col 38 of module OneBitMutex: 75
    2221:0   line 68, col 24 to line 71, col 58 of module OneBitMutex: 58
    2221:0   line 72, col 27 to line 72, col 58 of module OneBitMutex: 17
    2221:0   line 73, col 27 to line 73, col 58 of module OneBitMutex: 17
    2221:0   line 74, col 16 to line 74, col 21 of module OneBitMutex: 75
    2772:0 <e3 line 76, col 1 to line 76, col 8 of module OneBitMutex>: 9:32
    2221:0   line 76, col 16 to line 76, col 30 of module OneBitMutex: 348
    2221:0   |line 76, col 16 to line 76, col 23 of module OneBitMutex: 316
    2221:0   line 77, col 19 to line 77, col 32 of module OneBitMutex: 32
    2221:0   line 78, col 30 to line 78, col 33 of module OneBitMutex: 19
    2221:0   line 79, col 35 to line 79, col 69 of module OneBitMutex: 19
    2221:0   line 80, col 38 to line 80, col 69 of module OneBitMutex: 0
    2221:0   line 81, col 24 to line 81, col 58 of module OneBitMutex: 13
    2221:0   line 82, col 16 to line 82, col 50 of module OneBitMutex: 32
    2772:0 <e4 line 84, col 1 to line 84, col 8 of module OneBitMutex>: 8:21
    2221:0   line 84, col 16 to line 84, col 30 of module OneBitMutex: 335
    2221:0   |line 84, col 16 to line 84, col 23 of module OneBitMutex: 314
    2221:0   line 85, col 16 to line 85, col 46 of module OneBitMutex: 21
    2221:0   line 86, col 16 to line 86, col 47 of module OneBitMutex: 21
    2221:0   line 87, col 16 to line 87, col 47 of module OneBitMutex: 21
    2772:0 <e5 line 89, col 1 to line 89, col 8 of module OneBitMutex>: 1:7
    2221:0   line 89, col 16 to line 89, col 30 of module OneBitMutex: 319
    2221:0   |line 89, col 16 to line 89, col 23 of module OneBitMutex: 312
    2221:0   line 90, col 16 to line 90, col 30 of module OneBitMutex: 26
    2221:0   |line 90, col 17 to line 90, col 30 of module OneBitMutex: 19
    2221:0   line 91, col 16 to line 91, col 47 of module OneBitMutex: 7
    2221:0   line 92, col 16 to line 92, col 50 of module OneBitMutex: 7
    2772:0 <e6 line 94, col 1 to line 94, col 8 of module OneBitMutex>: 0:0
    2221:0   line 94, col 16 to line 94, col 30 of module OneBitMutex: 310
    2221:0   line 96, col 16 to line 96, col 47 of module OneBitMutex: 0
    2221:0   line 97, col 16 to line 97, col 50 of module OneBitMutex: 0
    2772:0 <cs line 99, col 1 to line 99, col 8 of module OneBitMutex>: 4:26
    2221:0   line 99, col 16 to line 99, col 30 of module OneBitMutex: 336
    2221:0   |line 99, col 16 to line 99, col 23 of module OneBitMutex: 310
    2221:0   line 100, col 16 to line 100, col 19 of module OneBitMutex: 26
    2221:0   line 101, col 16 to line 101, col 46 of module OneBitMutex: 26
    2221:0   line 102, col 16 to line 102, col 50 of module OneBitMutex: 26
    2772:0 <f line 104, col 1 to line 104, col 7 of module OneBitMutex>: 1:13
    2221:0   line 104, col 15 to line 104, col 28 of module OneBitMutex: 323
    2221:0   |line 104, col 15 to line 104, col 22 of module OneBitMutex: 310
    2221:0   line 105, col 15 to line 105, col 45 of module OneBitMutex: 13
    2221:0   line 106, col 15 to line 106, col 47 of module OneBitMutex: 13
    2221:0   line 107, col 15 to line 107, col 46 of module OneBitMutex: 13
    2202:0 End of statistics.
    2199:0 133 states generated, 68 distinct states found, 0 states left on queue.
    2194:0 The depth of the complete state graph search is 13.
---*)
