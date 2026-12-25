---
"tla": patch
---

Checks a step that gets or creates a `Map` or object entry and then changes it, such as `const list = groups.get(id) ?? []; list.push(name); groups.set(id, list)`, up to four times faster.
