---
"tla": patch
---

TLA-ts reads a hexadecimal floating-point number, such as the value of `-fpmem`, as Java does. It read `0x1.8p-1075` as 0 and `0x0p99999999999` as NaN.
