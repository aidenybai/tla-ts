---
"tla": patch
---

Fixes two faults in models where an inner variable has the name of a parameter around it. Inside `(item: { price: number }) => …`, `items.map((item) => item.price)` read the price of the outer `item`. A `const item` in a block of that function stopped the check with a TLA+ syntax error.
