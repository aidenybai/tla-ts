---
"tla": patch
---

Check TypeScript faster and match TLC in more places. Program code is analyzed lazily, native code compiles directly, and React server rendering crosses into the step engine 97.7% less often, so toggle.tsx checks about 30% faster. A model's state now keeps Map, Set, string, RegExp string and for-in iterators and the functions pending built-ins leave behind, and Node's EventTarget, Event and CustomEvent run. Fixes: models with typed model values fingerprint, permute, sort and look up values as TLC does; a function built with @@ or Bags stays unsorted until TLC would sort it; coverage and traces follow TLC around values that fail to sort or fingerprint; engine errors and uncaught errors print Node's messages; private elements on non-extensible objects follow ECMA-262; a generator suspended among evaluated operands keeps its place; and angle-bracket type assertions compile in a project.
