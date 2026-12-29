---
"tla": patch
---

`tla` now names the constructors that it leaves out when it calls a function on an object, because their arguments mix values that TLC can't compare. A throw or a violation that needs an object from such a constructor stays unseen.
