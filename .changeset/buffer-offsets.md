---
"tla": patch
---

Searches a `Buffer` from an offset such as 1.7 where Node does, so `Buffer.from("abcabc").indexOf("b", 1.7)` is 1. An end of `Infinity` stops, because Node's result depends on the processor.
