---
"tla": patch
---

Runs Node's `stream` and `stream/promises` modules: `Readable`, `Writable`, `Duplex`, `Transform`, `pipeline`, `finished`, `compose` and the operators. A program that used them stopped with "tla-ts can't run Node's stream". A conversion to or from a web stream still stops.
