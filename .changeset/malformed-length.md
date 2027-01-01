---
"tla": patch
---

`Deserialize` reports the input length Java does for a text file that ends in the middle of a malformed three-byte character. It reported 1, and Java reports 2.
