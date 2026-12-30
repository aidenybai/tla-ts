---
"tla": patch
---

Refuse a proof beside an export that may replace a part of a builtin. `tla tlapm` and `prove()` leave out an export that they can't model, such as one with a `Map` parameter. If that export set `Math.max`, a contract that calls `Math.max` was still proved, although it fails after the export runs. Now the proof stops with `tla-ts can't prove that show replaces no part of a builtin`. A left-out export that calls builtins, compares them, or writes only into objects that it made doesn't stop the proof.
