---
"tla": patch
---

Warns when an option or a check keeps every state of a model that stores a time, since such a check may not end. `-coverage`, `-continue` and a temporal property do so, for example. The warning names what keeps the states.
