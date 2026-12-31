---
"tla": patch
---

Runs the modules of an import cycle in Node's order. A check of TypeScript or JavaScript could swap the side effects of two modules in a cycle when it dropped a third module without side effects.
