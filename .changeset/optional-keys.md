---
"tla": patch
---

`tla tlapm` knows that an optional property of an argument can be missing. For `note: { text?: string }`, it no longer proves that `"text" in note` is always true, or that writing `undefined` leaves `note` unchanged.
