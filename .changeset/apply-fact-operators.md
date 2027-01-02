---
"tla": patch
---

tla-ts reads a proof fact that starts with an operator symbol as an expression, as SANY does. It reported a parse error for a fact such as `BY +(1, 2) = 3`.
