---
"tla": patch
---

Runs reducers of a TypeScript model on the fast path. A step such as `state = reduce(state, action)` keeps the parts of the state that the reducer doesn't change, and a model whose state has a field with an action's name no longer runs with the full semantics.
