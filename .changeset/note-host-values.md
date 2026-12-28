---
"tla": patch
---

Doesn't stop with exit code 75 on a function without state that throws a time or a random value. tla-ts now prints `"read throws (not a violation): a value from the host"`. A thrown object without a message reads `an object without a stored message`, not `[object Object]`.
