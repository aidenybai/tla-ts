---
"tla": patch
---

`-dfid` could skip states and miss a violation, without an error, once a check had cached more than 2^20 values. So could a check of a spec with a character such as `→` in a string, which could also crash with `Division by zero`. A value took the fingerprint of another value. Versions 0.0.23 to 0.0.25 have this fault.
