---
"tla": patch
---

Names a function whose returned function keeps state between calls, such as `makeNext` that returns `() => ++count`, when nothing calls the returned function. Before, nothing said that the check left it out.
