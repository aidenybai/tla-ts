---
"tla": patch
---

`tla` checks a directory whose calls take, return or throw text such as `é` or `😀`. It used to stop with `tla-ts can't show a string of a character TLA+ strings lack`. A trace shows such a character by its code, as in `main.set('\\u00E9')`.
