---
"tla": patch
---

Prints a line for a law or contract that could tell when one object is in two places inside its arguments. Before, `TLA.forall((pair: { left: Key; right: Key }) => pair.left !== pair.right)` passed without a line, though it is false when both fields hold one object.
