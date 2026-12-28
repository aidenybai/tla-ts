---
"tla": patch
---

With `-coverage`, counting an empty product or set of functions no longer fails a check when one of its components can't be sorted, such as `{2, <<1>>} \X {}`.
