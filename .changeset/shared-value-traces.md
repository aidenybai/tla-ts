---
"tla": patch
---

A trace now shows every entry of a Map or Set whose entries share one TLA+ value, such as the keys `NaN` and `"NaN"`: it prints the text of Node's `util.inspect`, also in `-dumpTrace json` and in the labels of `-dump dot` (#2771).
