---
"tla": patch
---

`TLA.view` works when `tla` checks a directory. It used to hide which calls ran and what they returned, so `tla` could report that a correct service isn't linearizable. The view now applies to the states where no call is running.
