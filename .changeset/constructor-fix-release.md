---
"tla": patch
---

Check Effect's HashMap.ts and Option.ts again. Since 0.0.17, a type with one constructor whose every call throws, such as `Option.gen`, stopped the whole check, even when the type's other constructors built values. tla-ts now stops only when no constructor of a type builds a value. Native array loops fall back to JS.tla when an array's prototype turns exotic during the loop, so a proxy's `has` trap runs as it does in Node. A fault now shows the arguments of the call it comes from, a printed VIEW is evaluated at the level of the state it prints, each loaded file compiles once, and plain TLA+ checks start faster.
