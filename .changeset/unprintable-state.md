---
"tla": patch
---

Reports a violation whose trace holds a state that tla-ts can't print. With an `ALIAS` or a `VIEW`, tla-ts could print only the error and leave out the violation and its trace. Under `-coverage`, or when the next-state action printed something, it printed the error twice.
