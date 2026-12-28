---
"tla": patch
---

Fails the check with `-strictThrows` where a function throws a time or a random value, instead of stopping with exit code 75. The finding names the kind of value, as in `"read throws: a time from the host's clock"`. Notes on a thrown time use the same words.
