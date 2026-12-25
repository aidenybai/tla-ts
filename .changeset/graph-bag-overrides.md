---
"tla": patch
---

Evaluates more CommunityModules operators the way TLC does in Java: `Quantify`, `kSubset`, `FoldBag`, `choose`, `Reduce`, `SimplePath`, `AreConnectedIn` and `IsStronglyConnected`. Their errors and `-coverage` lines now match TLC's, and large cases such as `Cardinality(kSubset(15, 1..30))` finish.
