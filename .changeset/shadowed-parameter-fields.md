---
"tla": patch
---

Fixes a wrong answer in models where an inner variable has the name of an object parameter around it. Inside `(item: { tag: string }) => …`, `const item = { tag: "b" }; return item.tag;` in a block read the tag of the outer `item`.
