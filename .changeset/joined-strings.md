---
"tla": patch
---

A spec that joins strings with `\o`, or takes their length with `Len`, now runs on the fast checker (#2894). The fast checker also ordered the strings of a set such as `{k \o "1" : k \in {"a"}}` by where the spec builds them. TLC orders them by when a step first builds them, and a `CHOOSE` over such strings could pick another one.
