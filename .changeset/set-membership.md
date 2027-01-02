---
"tla": patch
---

Reads `{a \in S /\ b}` as `{(a \in S) /\ b}`, as the TLA+ grammar and tlapm do. tla-ts read it as `{a \in (S /\ b)}`. It also reads nested sets that start with a membership, such as `{a \in {a \in S}}`, in one pass. The time doubled with each level: 18 levels took 5.3 s and 25 took more than 45 s. Now 30 levels take 26 ms.
