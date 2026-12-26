---
"tla": patch
---

Runs Node's `stream` and `stream/promises` modules in a check on Node 26: `Readable`, `Writable`, `Duplex`, `Transform`, `pipeline`, `finished`, `compose` and the operators. A program that used them stopped with "tla-ts can't run Node's stream". It still does on Node 22 and 24, and a conversion to or from a web stream still stops.
