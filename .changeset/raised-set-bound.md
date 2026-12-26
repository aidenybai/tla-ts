---
"tla": patch
---

Keeps the fast search on when you raise `-maxSetSize` above 1,000,000. A larger bound turned it off, which at least doubled the instructions on 13 of 43 specs with 1,000 states or more.
