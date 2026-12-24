# tla-ts

## 0.0.25

### Patch Changes

- a336b2a: Checks more of real TypeScript. Each public method of an exported class now runs as a step of one instance (#2322). If such a check passes 1,000 states, tla-ts stops it, names the class and exits with code 75 (#2715, #2757). This includes a class whose states end after more than 1,000. To check all of them, add a `@constraint` method to the class that always returns `true`. Timers with a delay run where no other task is ready (#2113), Node's `buffer` (#2360) and `diagnostics_channel` (#2435) modules run, and `-calls` sets how many calls of each function a service runs at once (#2650). Projects load relative imports without an extension under Node10 resolution (#2664), workspace packages through tsconfig `paths` (#2678) and files of referenced projects (#2625). TypeScript files check on Windows (#2497). Values are checked against return types in native code, which takes 34% less CPU on Effect's `Chunk.ts` and 20% less on `Option.ts` (#2671). A fault in an action's trace now names the action, its arguments and its line (#2252), and a stopped check names the export (#2697). The compile cache on disk is off by default; set `TLA_TS_MODULE_UNITS=1` to turn it on (#2597). The release also has fixes for coverage, liveness, `-dfid`, `-generate`, symmetry, traces and the prover that match TLC and Z3 in more cases.
- 27fbbd9: `tla tlapm` and `prove()` now run the solvers installed on your machine instead of solvers written in TypeScript. They look for Z3, cvc5, veriT, Yices, Zenon, Isabelle, LS4, SPASS, E and Zipperposition in TLAPS's directory and then on the `PATH`. By default they try an SMT solver, Zenon and Isabelle in that order, as TLAPS does. `--method` and the new `backends` option choose other solvers and time limits, and `"tlapm"` gives the whole module to TLAPS. An obligation whose solver isn't installed reports which one to install. Checking a model with `tla` still needs no solver.

  `prove()` keeps each solver's results in `.tla-proofs` and reuses them on the next run. The new `cache` option sets another directory, and `cache: false` keeps nothing. Z3 and cvc5 stay running between obligations, and a later solver starts early when a core is idle.

- 3746113: Fixes a wrong state count for a function expression with its own name, such as `const count = function step() { … step() … }`. Where the module had another function `step`, the check called that one.
- 8a80cf2: Fixes a wrong answer in models where an inner variable has the name of an object parameter around it. Inside `(item: { tag: string }) => …`, `const item = { tag: "b" }; return item.tag;` in a block read the tag of the outer `item`.

## 0.0.24

### Patch Changes

- 6644ef6: Fixes the 0.0.23 crash on Node 24, where every TypeScript check stopped with `TypeError: toBase64 is not a function` (#2343). Effect checks now run up to 10× faster (#2317), with a faster typed tier for records read by a computed key. It also includes 36 other fixes and 4 features merged since 0.0.23, mostly in TypeScript checks, React and TLC parity.

## 0.0.23

### Patch Changes

- d625082: Check TypeScript faster and on more of it, and match TLC in more places. Compile and check run through lazily loaded program code and native fragments, so Effect's programmatic checks run about 3.9 times faster. TypeScript checks now call async exports and check what their promises settle to, pass callbacks that return promises, pass a live and an aborted AbortSignal, call a rest parameter only with the argument lists its tuple type allows, list NoInfer type arguments, fail on any throw from a function tagged `@throws {never}`, and read `@refines`, `@view`, `@symmetric` and `@actionConstraint` across imported modules. `-github` prints annotations for failing exports, a GitHub Action compares a pull request's base and head, and `prove` proves the TypeScript that `compile` compiled. Node's Headers, Response, AsyncLocalStorage and `node:stream` run, and a binary Buffer encodes in base64. Fixes: RandomSubset and RandomSetOfSubsets draw in TLC's order; EXCEPT keys, SUBSET sizes and unsorted values compare and hash as TLC does; a LET instance applies the connective it substitutes; coverage walks LET definitions under instanced RECURSIVE operators; the trace reevaluates Init after a warning; a printed VIEW evaluates on the unassigned variables of an incomplete successor; a UNION whose first set fails to enumerate fingerprints as TLC's UnionValue does; comments before `with` parse in linear time; and return checks accept primitives and honest type predicates.

## 0.0.22

### Patch Changes

- d5424c0: Check TypeScript faster and match TLC in more places. Program code is analyzed lazily, native code compiles directly, and React server rendering crosses into the step engine 97.7% less often, so toggle.tsx checks about 30% faster. A model's state now keeps Map, Set, string, RegExp string and for-in iterators and the functions pending built-ins leave behind, and Node's EventTarget, Event and CustomEvent run. Fixes: models with typed model values fingerprint, permute, sort and look up values as TLC does; a function built with @@ or Bags stays unsorted until TLC would sort it; coverage and traces follow TLC around values that fail to sort or fingerprint; engine errors and uncaught errors print Node's messages; private elements on non-extensible objects follow ECMA-262; a generator suspended among evaluated operands keeps its place; and angle-bracket type assertions compile in a project.

## 0.0.21

### Patch Changes

- 1a9922e: Check TypeScript faster in the native step engine. A function's program code fragments compile inline into their parent, a check step's last argument converts in its call's native run, the state's realm id lives in a native field, and startup scans only replayed definitions, so Config.ts at 4 workers takes about 7% less CPU. Fixes: a parameter typed as a 0- or 1-element tuple or as a record with numeric keys now checks instead of stopping the file, an integer literal past TLC's range skips only its export with a note, a TypeScript file that doesn't exist is reported instead of crashing, an export with a trailing optional parameter tla-ts can't list is called without it, and joining no items no longer recurses forever.

## 0.0.20

### Patch Changes

- eaefc53: Check TypeScript faster with several workers. Each worker now drops a successor it has already seen as soon as it makes it, instead of holding it to the end of the expansion. Effect's Config.ts uses about a quarter less CPU at 4 workers, with the same output.

## 0.0.19

### Patch Changes

- 3924221: Check TypeScript faster. The step engine now runs more of JavaScript natively instead of through JS.tla: BigInt arithmetic and comparisons, WeakMap keys, splicing arrays, closing iterators, a module's context, entering a block, loop or `catch` scope, and TLA+'s `Len`, `Head`, `Tail` and `\o`. Each expansion reuses a conversion it already made, two states compare their heap sizes before either is built, and canonical states skip pages with no rejected promises. Plain TLA+ checks start faster: the standard modules' tokens are read from recorded data, and SANY's semantic generator loads only when SANY analyzes a spec. The typed tier keeps a spec whose action primes a variable through a parameter or a definition. Under liveness checking, `-dump` writes a state's stuttering step when its next states fail to evaluate, as TLC does.

## 0.0.18

### Patch Changes

- 1ab8858: Check Effect's HashMap.ts and Option.ts again. Since 0.0.17, a type with one constructor whose every call throws, such as `Option.gen`, stopped the whole check, even when the type's other constructors built values. tla-ts now stops only when no constructor of a type builds a value. Native array loops fall back to JS.tla when an array's prototype turns exotic during the loop, so a proxy's `has` trap runs as it does in Node. A fault now shows the arguments of the call it comes from, a printed VIEW is evaluated at the level of the state it prints, each loaded file compiles once, and plain TLA+ checks start faster.

## 0.0.17

### Patch Changes

- 9a33368: Check more of real TypeScript programs. `process.getBuiltinModule` returns the module that `require` would, `node:v8`, `node:url` and `node:zlib` import and stop only where a program calls into them, a bundler project loads a relative import without an extension, and values build from classes that a type-only import names. A check now stops with a message, instead of guessing, at a `module.exports` that holds a function by its name and at a constructor whose every value throws. Workers launch faster: the program's layout is copied into shared memory once, and a namespace finds an export by binary search.

## 0.0.16

### Patch Changes

- c729991: Check TypeScript faster. An action's call and the jobs it queues run as one native hook, and `Function.prototype.apply`, `Map` and `Set` run natively, so three expansions of Effect.ts take about 15% less CPU. A canonical state reads fields by shape slot and copies unchanged slots in runs, and a page takes its new records in one write, which cuts Config.ts's page writes from 40 to 25 s of CPU. A check that launches no workers no longer builds the workers' plain record, which saves about 0.5 s on Brand.ts, and compiling a module skips empty constructor groups.

## 0.0.15

### Patch Changes

- 886742f: Check TypeScript faster on several workers and in the native step engine. A worker builds a function's compiled body the first time it reads it, and sends a successor it repeats within one expansion once, so Config.ts at 4 workers takes 7% less CPU and 32% less memory. The step engine destructures objects and builds RegExp literals natively, which cuts 1.6M heap crossings from three expansions of Effect.ts. Parsed source ranges are two token ids, not objects. Two fixes: a rebuilt trace reseeds its generator for the state TLC has current, and a postcondition sees a rebuilt successor as TLC's does.

## 0.0.14

### Patch Changes

- 5f57b41: Checking real TypeScript gets faster and more exact. A `-shared` run now checks each file against its own program, so every file prints what it prints alone, and 138 Effect files take 20% less CPU than one run per file. Check workers keep the native heap's arrays in V8's fast mode, which cuts worker CPU on Effect's Config.ts by 16%. Sets of up to 32 elements sort faster in compiled code, and the step engine checks set membership natively. Functions with `Set` or `Map` parameters no longer report a false violation when the program never names those types. When tla-ts itself crashes, the CLI prints the error and a link that opens a prefilled GitHub issue. `-continue` traces and TLC's random values now print as TLC prints them. `tla-ts prove` no longer runs tlapm from `PATH`; it reports that tla-ts has no tlapm backend.

## 0.0.13

### Patch Changes

- 7123a02: Check TypeScript faster and report more of it by name. Effect's `Channel.ts` checks within Node's default heap again. The step engine runs `try`, `Array.prototype.find`, `new Error(message, { cause })` and the check for whether a program exits in native code, and it reads an object's rejection flag only where one can be set. Mounting a React component in development mode takes 34 s instead of 20 minutes. A false invariant of a module without state is reported by its name, and a script model's errors point to their place in its source. `AbortSignal.any` follows its source signals as in Node, `AbortSignal.timeout` aborts its signal the way Node's unref'd timer does, and a program can compare the host clock's times with a number off its grid. `TLCGet("level")` reads TLC's levels during liveness checking, and the old-style `cvc3`, `cvc33` and `yices3` methods map to tlapm's.

## 0.0.12

### Patch Changes

- bef3b79: Check TypeScript faster and closer to Node and TLC. TypeScript checks run in a native step engine by default, and workers expand compiled states on their own threads. `process.exit` replaces the `@initially`, `@noDeadlock` and `@terminating` tags. `@assume`, `@actionConstraint`, `@postcondition` and `@view` are gone, and `@always` needs the state before the step as its parameter. Checks render React components and fire user events, run `eval` and `Function` on strings the program spells out or builds as it runs, import Node's `events`, `util`, `process` and `path`, and follow a tsconfig's `paths`. An export that runs out of heap stops alone while the others are checked, and a check that reaches something tla-ts leaves out exits 75. The evaluator and checker match TLC in more places, including set printing and sorting, `-maxSetSize`, coverage and liveness.

## 0.0.11

### Patch Changes

- 9a5e784: Check TypeScript faster and check real projects: JS.tla runs natively, successor workers get only new states, startup skips work a check doesn't read, `.js` imports load their `.ts` sources, enums and parameter properties compile as tsc does, exports that take objects get inputs from the program's own constructors, a check fails only on an engine error, and a check that calls no export says so.

## 0.0.10

### Patch Changes

- Check TypeScript files. `tla-ts bank.ts` compiles `bank.ts` to `Bank.tla` and `Bank.cfg`, writes them beside it, and checks them like a TLA+ spec, with the same output and exit codes. `docs/typescript.md` describes what compiles and the JSDoc tags for properties, fairness and options (#330).
- Mark the end states of a TypeScript model with `@terminating` on a boolean function. States where it holds take a step that changes nothing, like PlusCal's `Terminating`, so they aren't deadlocks, and deadlock checking stays on for the rest (#446, #465).
- Read only the first word after `@leadsTo` as its target in a TypeScript model, so a description on the lines after the tag no longer fails the compile with "names an unknown function" (#447, #464).
- Keep a check's workers when the search creates strings, and check the model again on one worker only when the search orders two of them (#436).
- Use less memory on long evaluations. A lazy function keeps only the bindings its body reads, and a value that reads no variable drops the scope it was computed in (#359).
- Report TLC's error when comparing stored values of different types, such as a record and a tuple. Their hashes used to decide the comparison first, so the check passed where TLC fails (#366).
- The SMT solver stops watching the garbage collector however a check ends. A problem without `check-sat`, an unsupported input, or a stack overflow ended the check without releasing its resource limit, so a `GCProfiler` it had started near the heap limit kept running in the caller's process (#376).
- When a temporal property fails to evaluate, the trace tla-ts prints for the failure now reads `TLCGet("level")` of the search, as TLC's does. The liveness checker left its source state set when an evaluation threw, so every step of the trace read the level of the state it last checked (#375).
- With `-continue`, an `ALIAS` no longer changes what `TLCGet("level")` and `Trace` read in the rest of the search. Printing a trace with an alias left both pinned to the trace's last state, so a later invariant that read the level could fail where TLC's holds (#374).
- Compile a function defined in a `LET`, such as `LET f[x \in S] == ...`, once instead of each time the `LET` is evaluated. The mongodb-txns `ClientCentricTests` falls from 47.4 G to 41.6 G instructions and from 372 MB to 113 MB, and `MCKVsnap` from 115.3 G to 105.3 G and from 488 MB to 294 MB (#373).
- Evaluate an `INSTANCE` substitution once each time an instantiated operator is evaluated, as TLC does with a lazy value, instead of at each use. A substitution that prints now prints as often as in TLC. The summerset `MultiPaxos_MC`, which checks a refinement with `proposed <- proposedSet`, falls from 967 G to 756 G instructions (#372).

## 0.0.9

### Patch Changes

- Check a spec whose union mixes tuples and strings, as TLC does. It used to fail to fingerprint the set (#362, #378).
- Parse a recursive operator that passes an operator parameter to itself (#363, #378).
- Lint a constant definition with many records in linear time instead of quadratic time (#361, #378).
- Warn when a parallel check falls back to one worker because the search created a string. The CLI names the string on stderr, and `onProgress` gets a `sequential-fallback` event (#360, #378).
- Support `-continue`. `tla-ts Spec.tla -continue` prints each invariant and action property violation and keeps exploring, like TLC, instead of rejecting the flag. `check()` takes `isContinued` and reports each violation to `onProgress` as a `violation` event. A continued check runs on one worker (#358).
- Compile specs faster and evaluate them as TLC does. One pass over the definitions computes their levels, effects and read variables, and the evaluator's value caches are gone, so operators and lazy functions evaluate again at each use. State checking is 5 to 15% slower without the fingerprinter's value cache, and a check no longer shares TLC's own modules with earlier checks in the process (#357).
- Read TLA+ source faster. The lexer classifies characters by code through one table instead of testing them with regular expressions, and tries only the operators that start with the current character (#355).

## 0.0.8

### Patch Changes

- Start checking small specs faster. TLC's orders reuse the parse of the root module, the contexts of TLC's own modules are built once per process, and SANY's context tables hash each name once (#353).
- Let Bun collect garbage during parallel model checking. Each worker now takes a short break about every 100 ms of a level, so ten workers on a large model no longer use more memory than the machine has (#352).
- Check specs in hosts that disallow code generation from strings, such as Cloudflare Workers or a page whose CSP lacks `'unsafe-eval'`. `check()` used to throw an `EvalError` there. It now evaluates with the interpreter instead of generated code (#351).
- Check specs with less CPU time. The checker reads and parses a spec's modules once instead of once for each order TLC uses, and parses TLC's own modules once per process (#350).

## 0.0.7

### Patch Changes

- Check actions faster when other guards come before their label guard, as in `turn = self /\ pc[self] = "a"` (#342).
- Fingerprint stored states faster by keeping the fingerprints of shared values from one level to the next (#341).
- Check `UNCHANGED` faster on specs with many variables. It copies the state once instead of once for each variable it names (#340).

## 0.0.6

### Patch Changes

- Fix `prove` never returning under Node on `\A n \in Nat : n + n = 3 * n BY SMT`. Factoring a polynomial with a large discriminant no longer loops, so the SMT solver answers unknown at its time limit (#334). Fix `prove` under Bun, which spent most of its time reading heap statistics. A module that took 45.4 s and failed a proof now proves in 241 ms (#335).

## 0.0.5

### Patch Changes

- Prove TLAPS proofs without tlapm. `prove` checks each proof obligation of a module with TypeScript ports of tlapm's backends: Zenon, Isabelle, the SMT solver, and the PTL prover. `tla-ts tlapm Module.tla` takes tlapm's options, prints what tlapm prints, and reads and writes tlapm's fingerprints and `.tlacache`. It replaces `tla-ts prove`. Model checking has 16 performance changes, in evaluation, fingerprinting, and liveness checking.

## 0.0.4

### Patch Changes

- Run in place of `java` for tools that launch TLC, such as pstack's statechart skill. `tla-ts -cp tla2tools.jar tlc2.TLC -tool Spec.tla` prints TLC's `-tool` output, `tla2sany.xml.XMLExporter` writes SANY's XML, and `-Dtla-ts.tlc=1.7.4` reproduces TLC 1.7.4 without its jar. Add `-dump`, which writes the state graph as TLC does. Print SANY's parse errors, and match TLC and SANY in more cases, including a spec's own Bags, Json, Randomization, or TLCExt module.

## 0.0.3

### Patch Changes

- Add `tla-ts prove`, which prints proof obligations as `tlapm -N` does and runs tlapm otherwise. The CLI now checks several specs or a glob in one run. Parallel checking keeps tuple domains shared when states move between workers.

## 0.0.2

### Patch Changes

- Add tsprover, which compiles TypeScript models to TLA+ and checks them with tla-ts. tla-ts and tsprover now release together at the same version.

## 0.0.1

### Patch Changes

- init
