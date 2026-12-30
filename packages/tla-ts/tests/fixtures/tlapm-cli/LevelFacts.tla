---- MODULE LevelFacts ----
EXTENDS TLAPS

THEOREM ASSUME NEW c, NEW d, c = 1 PROVE d = 1 BY LevelComparison

THEOREM ASSUME ASSUME NEW c PROVE c = 1 => c = 1, NEW d PROVE d = 1 => d = 1 BY LevelComparison
====
