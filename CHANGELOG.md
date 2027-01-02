# Changelog

## 0.0.38

### Patch Changes

- [#4082](https://github.com/aidenybai/tla-ts/pull/4082) [`1658696`](https://github.com/aidenybai/tla-ts/commit/1658696f71e8b2cb21b7d4c87dba18995257076e) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla tlapm` and `prove()` run code that uses `ArrayBuffer` and `DataView`. They stopped with "tla-ts can't prove a call of the host's ArrayBuffer". The bytes can't depend on the state yet.

- [#4057](https://github.com/aidenybai/tla-ts/pull/4057) [`80e1637`](https://github.com/aidenybai/tla-ts/commit/80e1637c257b1f21032e09d1386a5c213a078c59) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla tlapm` proves code that makes an instance of a subclass of `Array`

- [#3889](https://github.com/aidenybai/tla-ts/pull/3889) [`fb6794c`](https://github.com/aidenybai/tla-ts/commit/fb6794c7371f1ccb12bc8d8a54f3e76c0d421a7b) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla tlapm` and `prove()` evaluate an assignment's target, key and value in JavaScript's order. They could prove a false claim about a target with side effects, such as `[getTarget().first] = source`. They also give a default function its name, so `run.name` is `"run"` after `const { run = () => 1 } = {}`.

- [#3869](https://github.com/aidenybai/tla-ts/pull/3869) [`c880028`](https://github.com/aidenybai/tla-ts/commit/c880028695dbc920c00065fc905dec9bb1c3f092) Thanks [@aidenybai](https://github.com/aidenybai)! - Fixes false proofs about JavaScript's built-in functions. `tla tlapm` ignored the start index of `includes`, so it proved the false claim `[1, 2].includes(1, 1)`. It also ignored some limits of `split(undefined, limit)` and the options of `createHash`, and it didn't throw where JavaScript throws, such as for `new Map("a")` or `"a".includes(/a/)`. `reduce`, `map`, `find`, `flatMap`, `Array.from` and similar functions now see what a callback changes in the list. It now refuses `take`, `drop` and the other helper methods of an iterator, `concat` with `Symbol.isConcatSpreadable`, a `RegExp` with its own `flags` or `constructor`, `test` and `exec` on an object that isn't a `RegExp`, and a few rare calls, such as `Object.assign` with a primitive. Before, it gave a wrong result for them. It also refuses an `Array` method that writes or calls a function on a string or a number, such as `Array.prototype.map.call("abc", run)`. Use a list of the characters instead: `[..."abc"].map(run)`.

- [#3894](https://github.com/aidenybai/tla-ts/pull/3894) [`2924d11`](https://github.com/aidenybai/tla-ts/commit/2924d11da9c42185383725cc0eb9bd0bf891dd7b) Thanks [@aidenybai](https://github.com/aidenybai)! - Check a spec whose `Init` or `Next` names a variable through thousands of definitions, instead of overflowing the stack.

- [#3318](https://github.com/aidenybai/tla-ts/pull/3318) [`ad2ebc3`](https://github.com/aidenybai/tla-ts/commit/ad2ebc36f97e88b930f069b0f77e021537105e6c) Thanks [@aidenybai](https://github.com/aidenybai)! - Starts a check of TypeScript or JavaScript with about two thirds of the instructions on a Node whose built-in objects differ from those of the Node that built the package, such as Node 24. tla-ts now derives the starting state from the one that it ships.

- [#3919](https://github.com/aidenybai/tla-ts/pull/3919) [`17514ba`](https://github.com/aidenybai/tla-ts/commit/17514ba10b6a0f1ffd9cb6c2786dcd200f7c0d94) Thanks [@aidenybai](https://github.com/aidenybai)! - Fixes false proofs about global variables. `tla tlapm` took a variable that a file only declares, as in `declare global { var limit: number | undefined }`, for a new variable that holds `undefined`. So it proved `limit === undefined` in a file that sets `globalThis.limit = 1`. It now reads the variable from `globalThis`. Proofs of functions that run many times also take less time.

- [#4030](https://github.com/aidenybai/tla-ts/pull/4030) [`aca50de`](https://github.com/aidenybai/tla-ts/commit/aca50deccf1a6e562948623ff9165da6befb69d6) Thanks [@aidenybai](https://github.com/aidenybai)! - Installs without dependencies. `tla` now ships the TypeScript 6 compiler that it runs inside its own package instead of installing `@typescript/typescript6`.

- [#4098](https://github.com/aidenybai/tla-ts/pull/4098) [`da58128`](https://github.com/aidenybai/tla-ts/commit/da581283fba6696af22b3360703661ac60d254cc) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla tlapm` can prove a program that catches the `RangeError` Node throws for a read or a write through a proxy in the prototype chain of its own target. It throws a `TypeError`, as Node does, for a prototype that makes a circle without a proxy, and it names a `const` array that is initialized with itself as a part it can't prove. Before, it crashed or never ended.

- [#3911](https://github.com/aidenybai/tla-ts/pull/3911) [`7ec94d6`](https://github.com/aidenybai/tla-ts/commit/7ec94d69e7c12e6e019f4bf68d3c27e3d70e1027) Thanks [@aidenybai](https://github.com/aidenybai)! - Fixes `TLA.eq` for values that hold a `RegExp`, the object of a primitive, such as `Object(1)`, an `Error` with a `cause`, or a `Date`, `Map` or `Set` with fields of its own. It took `/a/` and `/b/` for equal, so `tla` passed an invariant that was false. `tla tlapm` also proved that two lists of any length were equal when they held different dates, patterns or typed arrays.

- [#3909](https://github.com/aidenybai/tla-ts/pull/3909) [`95f447a`](https://github.com/aidenybai/tla-ts/commit/95f447a549b9e57da9a35938d6e21a6e1bdcd585) Thanks [@aidenybai](https://github.com/aidenybai)! - `prove()` could store a false proof in its cache after an error ended the run, and report that claim as proved on the next run. It now stores nothing for the obligations that come after such an error. The first run after this update checks every stored proof again.

- [#3873](https://github.com/aidenybai/tla-ts/pull/3873) [`3a09a03`](https://github.com/aidenybai/tla-ts/commit/3a09a030f51602bbcf67d9bffaf3774f7eb67af5) Thanks [@aidenybai](https://github.com/aidenybai)! - When a step fails, for example because it leaves a variable unassigned or an expression can't be evaluated, tla-ts also reports a temporal property that the state before the step violates.

- [#4145](https://github.com/aidenybai/tla-ts/pull/4145) [`75e4d69`](https://github.com/aidenybai/tla-ts/commit/75e4d690e55d1043f5f7744e425a79bb1292b083) Thanks [@aidenybai](https://github.com/aidenybai)! - tla-ts rejects a record field name that starts left of its bullet in a list of conjuncts or disjuncts, as SANY does.

- [#4048](https://github.com/aidenybai/tla-ts/pull/4048) [`5a09467`](https://github.com/aidenybai/tla-ts/commit/5a094676b1c44b37ee1f2d18d00793a72839a1f8) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla tlapm` proves code that calls `Map.groupBy`

- [#4058](https://github.com/aidenybai/tla-ts/pull/4058) [`bce2a9e`](https://github.com/aidenybai/tla-ts/commit/bce2a9e469bd5d3b660dbb6367fab86aa363bf15) Thanks [@aidenybai](https://github.com/aidenybai)! - TLA-ts reads a hexadecimal floating-point number, such as the value of `-fpmem`, as Java does. It read `0x1.8p-1075` as 0 and `0x0p99999999999` as NaN.

- [#4064](https://github.com/aidenybai/tla-ts/pull/4064) [`231e8a5`](https://github.com/aidenybai/tla-ts/commit/231e8a5448aed4d378a4ffed8496d9dad15d5862) Thanks [@aidenybai](https://github.com/aidenybai)! - `TLA.eq` and `TLA.unchanged` compare private fields, the bytes of buffers and typed arrays, and properties that aren't enumerable. They ignored these, so `tla` passed and `tla tlapm` proved that a method leaves its object unchanged when it writes a private field. They now refuse to compare two different `WeakMap`s, promises or iterators, whose contents JavaScript can't read.

- [#4081](https://github.com/aidenybai/tla-ts/pull/4081) [`b292731`](https://github.com/aidenybai/tla-ts/commit/b292731379fd283ec6121cd2612ccb798fd0e507) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla tlapm` and `prove()` call and extend host classes as JavaScript does. They proved that `TextEncoder()` and `Intl.Segmenter()` don't throw without `new`, that a class can extend `undefined` or an arrow function, and that a class which extends an `Intl` class has none of its own methods.

- [#3934](https://github.com/aidenybai/tla-ts/pull/3934) [`6a420d6`](https://github.com/aidenybai/tla-ts/commit/6a420d6caba6e69bca5f88691641fc56b6dbb84d) Thanks [@aidenybai](https://github.com/aidenybai)! - Fixes false proofs about strings that contain an escape. `tla tlapm` gave Isabelle two characters for `\\`, `\n`, `\t`, `\f` and `\r`, so it proved the false claim `Len("a\\b") = 4`. Each one is now one character, as in TLC. Results that an older version saved for such a string are proved again.

- [#3888](https://github.com/aidenybai/tla-ts/pull/3888) [`6ba03f5`](https://github.com/aidenybai/tla-ts/commit/6ba03f5f6dadaa5ce208f3722eec5e92288fd8ba) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla tlapm` and `prove()` follow JavaScript's rules for custom iterators. They could prove a false claim when an iterator reused its entry object in `Object.fromEntries`, ended with a truthy `done` other than `true`, had `return: null`, returned a primitive, or threw an error while it closed. When an iterator with a `return` method fails in `Object.fromEntries`, a proof covers both V8, which calls that method, and the specification, which doesn't.

- [#4006](https://github.com/aidenybai/tla-ts/pull/4006) [`c40261b`](https://github.com/aidenybai/tla-ts/commit/c40261b0d530cfc4927d54a3d99fb2df9a6adbf1) Thanks [@aidenybai](https://github.com/aidenybai)! - Fixes a false "either undefined or not an operator" error. It came from a function in an instantiated module, such as `[i \in S |-> Lib!Up(i)]`, whose body calls an operator of another instance.

- [#4094](https://github.com/aidenybai/tla-ts/pull/4094) [`bd5a748`](https://github.com/aidenybai/tla-ts/commit/bd5a748c479adecefe2302d574eaf1e256be6b85) Thanks [@aidenybai](https://github.com/aidenybai)! - Compiles a file with many imports faster. `tla` no longer looks through the exports of every module that your file can reach unless it needs one of them to build a value. A note about a field that TLA+ can't name shows `[token]` for a symbol, without TypeScript's internal id, and adds the file and line of the symbol when two have the same name.

- [#3860](https://github.com/aidenybai/tla-ts/pull/3860) [`714c569`](https://github.com/aidenybai/tla-ts/commit/714c569f0fd2385cc0797c068a58464dedbe75db) Thanks [@aidenybai](https://github.com/aidenybai)! - A check of a React component now lets React render between two listeners of one click, as a browser does. A menu that opens on a click and then adds a click listener to the document closes on that same click. Events that code sends, such as with `dispatchEvent`, still reach every listener first.

- [#3875](https://github.com/aidenybai/tla-ts/pull/3875) [`4eac7da`](https://github.com/aidenybai/tla-ts/commit/4eac7da721f72f7811863dba843ec3cad4a55fc7) Thanks [@aidenybai](https://github.com/aidenybai)! - When the check of a temporal property fails after another error, tla-ts prints what the spec prints, and counts coverage, as often as TLC does.

- [#4067](https://github.com/aidenybai/tla-ts/pull/4067) [`ca558ff`](https://github.com/aidenybai/tla-ts/commit/ca558ff48a6ea1c00c0d6a71726a4edad101ea08) Thanks [@aidenybai](https://github.com/aidenybai)! - `Deserialize` reports the input length Java does for a text file that ends in the middle of a malformed three-byte character. It reported 1, and Java reports 2.

- [#4063](https://github.com/aidenybai/tla-ts/pull/4063) [`a3f5fbe`](https://github.com/aidenybai/tla-ts/commit/a3f5fbe01f4c5219055f7a4d8cf56e21d2be3704) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla tlapm` no longer proves a false claim about a boolean that is `undefined`, such as `!!flags[0] === flags[0]` for an empty array. It took the result of `&&`, `||` and `!!` for a boolean.

- [#4083](https://github.com/aidenybai/tla-ts/pull/4083) [`13650c6`](https://github.com/aidenybai/tla-ts/commit/13650c6e8b775badc9d9804db99b1a6808813412) Thanks [@aidenybai](https://github.com/aidenybai)! - Starts faster for a TypeScript file that uses a global such as `Date`, `process` or `setTimeout`. tla-ts first tried such a file with its small copy of TypeScript's library, which doesn't declare these names, and then read the full library anyway. Now it reads the full library at once.

- [#4061](https://github.com/aidenybai/tla-ts/pull/4061) [`8ddc427`](https://github.com/aidenybai/tla-ts/commit/8ddc4271b63be2dfcd27a76cc0237d174802f4a7) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla tlapm` no longer proves a false claim about a number that is `NaN`, such as `items[0] + 1 === items[0] + 1` for an empty array or `count % 0 === count % 0`. It took every number for an integer.

- [#4147](https://github.com/aidenybai/tla-ts/pull/4147) [`0801db7`](https://github.com/aidenybai/tla-ts/commit/0801db79849f3f391db05fabb4e7583ff639f8e8) Thanks [@kiritocode1](https://github.com/kiritocode1)! - Check a folder with many files faster. tla-ts now reads the exports of each module once.

- [#4142](https://github.com/aidenybai/tla-ts/pull/4142) [`7043504`](https://github.com/aidenybai/tla-ts/commit/7043504441b6ee2596ab2ff528623b372b2849d7) Thanks [@aidenybai](https://github.com/aidenybai)! - Checking a TypeScript file that calls a constructor with thousands of argument lists takes less CPU. A converter searched the table of built arguments twice for each argument.

- [#4055](https://github.com/aidenybai/tla-ts/pull/4055) [`648c660`](https://github.com/aidenybai/tla-ts/commit/648c660da0447c908bd3ce791b3d3674397c2a86) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla tlapm` stops at a call that hands an array with its own iterator to one of JavaScript's own functions. It could prove a false claim, such as that `new Intl.ListFormat("en").format(list)` reads the array's elements, because the proof ignored the iterator.

- [#3966](https://github.com/aidenybai/tla-ts/pull/3966) [`8796cdb`](https://github.com/aidenybai/tla-ts/commit/8796cdba61560c85cc0f23336a13683a0c0eb1ae) Thanks [@aidenybai](https://github.com/aidenybai)! - Fixes a wrong read in `tla`. A formula could read the wrong entry of a small function that a `LET` or a recursive operator changes with `EXCEPT`, such as `LET f == [levels EXCEPT ![slots[2]] = 0] IN f[slots[1]] = 0`. So `tla` could miss a violation, leave out states, or add states that the spec never reaches, and still report no error.

- [#4137](https://github.com/aidenybai/tla-ts/pull/4137) [`907d4b6`](https://github.com/aidenybai/tla-ts/commit/907d4b6ec1577eec8f01eed1df9f8b683c87bb9f) Thanks [@aidenybai](https://github.com/aidenybai)! - A check of a TypeScript file whose state holds the built-in objects, such as one that uses a `WeakMap`, now uses less CPU time and memory. A step that changes one object no longer rebuilds and stores the 255 objects next to it.

- [#4156](https://github.com/aidenybai/tla-ts/pull/4156) [`987f39e`](https://github.com/aidenybai/tla-ts/commit/987f39e517daeb5d995e0add95ff8d952cb28a70) Thanks [@aidenybai](https://github.com/aidenybai)! - Compiles a file with many imports faster. `tla` reads only the imports of a module until your model needs the rest of its code.

- [#4062](https://github.com/aidenybai/tla-ts/pull/4062) [`7988127`](https://github.com/aidenybai/tla-ts/commit/7988127b5165ed4b73892e64d8ef5fd8cb2c5552) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks TypeScript faster and installs smaller. The TypeScript 6 compiler inside the package no longer carries the editor services that `tla` never runs, and a project's files are parsed once. `tla` no longer loads a project's packages to find out whether the project imports a file. It reads the members of the interfaces in TypeScript's libraries and in packages only when your code uses them. It also compiles a module that re-exports a name without checking the module's types first.

- [#3890](https://github.com/aidenybai/tla-ts/pull/3890) [`5961a7e`](https://github.com/aidenybai/tla-ts/commit/5961a7e6989cc5cefeb01ed3e62f808901c8aec1) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla tlapm file.ts` now prints `assumed: Numbers are integers, and no result passes 2^53` when a proof ranges over numbers. A proved invariant can still break in JavaScript on a fraction or on a sum past 2^53.

- [#3861](https://github.com/aidenybai/tla-ts/pull/3861) [`4cab0bc`](https://github.com/aidenybai/tla-ts/commit/4cab0bcdcd228bb59b1b414bce06d2ab3f34813e) Thanks [@aidenybai](https://github.com/aidenybai)! - Report a successor that leaves a variable unassigned when its other values can't be compared, and count the cost of its sets under `-coverage` as TLC does.

- [#3989](https://github.com/aidenybai/tla-ts/pull/3989) [`c0027ca`](https://github.com/aidenybai/tla-ts/commit/c0027ca3996e44469ad7fb366f2d21fb89ed9cba) Thanks [@aidenybai](https://github.com/aidenybai)! - A contract file such as `largest.tla.ts` runs its module's functions in fewer steps. tla-ts makes no call past the last one that it checks, and it makes a second call once for each state that the first calls reach. The number of states that it prints now counts each call that it makes, as TLC's "states generated" does.

- [#4074](https://github.com/aidenybai/tla-ts/pull/4074) [`8110d88`](https://github.com/aidenybai/tla-ts/commit/8110d88475df839cced6f45c4049f1b933e930eb) Thanks [@aidenybai](https://github.com/aidenybai)! - Substitute the variables of the outer instance in a function definition of nested instances. Before, `I!D!F[1]` failed or read a variable of the same name in the checked module.

- [#4135](https://github.com/aidenybai/tla-ts/pull/4135) [`29693c7`](https://github.com/aidenybai/tla-ts/commit/29693c7c017cdc412271c2ed23c2102dace71d63) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla tlapm` now proves every file that you give it. Before, `tla tlapm src/a/index.ts src/b/index.ts` proved one of the two and could exit with 0 while the other was wrong. A module could also read an import from the folder of another input. Where names repeat, tla now proves each file by itself, prints its path, and keeps its results in a folder of its own.

- [#4147](https://github.com/aidenybai/tla-ts/pull/4147) [`0801db7`](https://github.com/aidenybai/tla-ts/commit/0801db79849f3f391db05fabb4e7583ff639f8e8) Thanks [@kiritocode1](https://github.com/kiritocode1)! - Checks a directory as a service with the `tsconfig.json` of its project. A service ignored `paths` and `customConditions`, so a type that it imported through them was `any` and TLA-ts called no function that takes it.

- [#4146](https://github.com/aidenybai/tla-ts/pull/4146) [`9ade39e`](https://github.com/aidenybai/tla-ts/commit/9ade39e3fdaea4e338ccd2edca7be6fe7fe379e2) Thanks [@aidenybai](https://github.com/aidenybai)! - Reads `{a \in S /\ b}` as `{(a \in S) /\ b}`, as the TLA+ grammar and tlapm do. tla-ts read it as `{a \in (S /\ b)}`. It also reads nested sets that start with a membership, such as `{a \in {a \in S}}`, in one pass. The time doubled with each level: 18 levels took 5.3 s and 25 took more than 45 s. Now 30 levels take 26 ms.

- [#4084](https://github.com/aidenybai/tla-ts/pull/4084) [`2cc3192`](https://github.com/aidenybai/tla-ts/commit/2cc3192723e0fafc4787382e3cb4331b2f9ae159) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla tlapm` and `prove()` run code that uses a `SharedArrayBuffer` in one thread.

- [#4076](https://github.com/aidenybai/tla-ts/pull/4076) [`f39e8c5`](https://github.com/aidenybai/tla-ts/commit/f39e8c547bccf53b1e1706cdba6bb63f46eb9331) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla tlapm` and `prove()` see a write to the bytes that a typed array shares with another one. They proved false contracts, such as `TLA.unchanged(() => part)` after a write to `bytes`, where `part` is `bytes.subarray(0, 2)`.

- [#4138](https://github.com/aidenybai/tla-ts/pull/4138) [`f0d1f5e`](https://github.com/aidenybai/tla-ts/commit/f0d1f5e77da105faf32857f5e8466bc00f869b68) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla tlapm` takes 9% to 15% fewer instructions on a small program and about 30% fewer on a small TLA+ spec. It no longer loads the model checker, and Node now caches the compiled code of the prover.

- [#3920](https://github.com/aidenybai/tla-ts/pull/3920) [`5b146dc`](https://github.com/aidenybai/tla-ts/commit/5b146dc373449327dfab0c676df9c3a206526f3a) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla tlapm` no longer treats a variable as captured by a function whose own parameter has the same name. A function that a step makes then adds fewer states, and a program whose state would otherwise depend on that variable can prove.

- [#4143](https://github.com/aidenybai/tla-ts/pull/4143) [`4cd77a5`](https://github.com/aidenybai/tla-ts/commit/4cd77a5b4dcfe040cf72824e30f8fa889a9faf83) Thanks [@aidenybai](https://github.com/aidenybai)! - Checking a TypeScript file with state takes less CPU. A step looked up each argument in a table that held no result for its type.

- [#4050](https://github.com/aidenybai/tla-ts/pull/4050) [`3ae12be`](https://github.com/aidenybai/tla-ts/commit/3ae12be08a080ca31e632eb6bd98044abf1d88f8) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla tlapm` and `prove()` read the bounds of an array's `slice` as JavaScript does. They could prove a false claim, such as `items.slice(0, 5).length === 5` for an empty array, because the proof took an end past the array's length, or a negative index, as TLA+'s `SubSeq` does.

- [#4038](https://github.com/aidenybai/tla-ts/pull/4038) [`189a952`](https://github.com/aidenybai/tla-ts/commit/189a9528f7126307efec27e82491f567e55ece4e) Thanks [@aidenybai](https://github.com/aidenybai)! - A correct contract no longer fails with `The generated proof doesn't compose` because its run kept tla-ts too busy to send LS4 its input. The time limit of each prover now leaves out the time in which tla-ts couldn't answer it. A failure that an older version saved for this reason is proved again.

- [#4066](https://github.com/aidenybai/tla-ts/pull/4066) [`9eda307`](https://github.com/aidenybai/tla-ts/commit/9eda30765ff07e41d62e20e5bcb3b92812519aa4) Thanks [@aidenybai](https://github.com/aidenybai)! - `TLA.unchanged`, `TLA.eq`, `pre` and `post` see the static properties of a class and the properties of a function. They ignored these, so `tla` passed and `tla tlapm` proved that a call leaves a class unchanged when it writes `Counter.total`.

- [#3907](https://github.com/aidenybai/tla-ts/pull/3907) [`418cd5b`](https://github.com/aidenybai/tla-ts/commit/418cd5b00cdf66e423ceeb4e32ea2fe139895bcf) Thanks [@aidenybai](https://github.com/aidenybai)! - Name the functions whose parameter a constructor looks up, or that store it in a variable of the file for a later lookup.

- [#4086](https://github.com/aidenybai/tla-ts/pull/4086) [`e85328e`](https://github.com/aidenybai/tla-ts/commit/e85328e3f5b4031ce31a8918f7a560bd3bc52bd1) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla tlapm` and `prove()` run code that uses `TextDecoder`. They refuse `decode` with `stream: true`, which keeps part of its input for the next call.

- [#4147](https://github.com/aidenybai/tla-ts/pull/4147) [`0801db7`](https://github.com/aidenybai/tla-ts/commit/0801db79849f3f391db05fabb4e7583ff639f8e8) Thanks [@kiritocode1](https://github.com/kiritocode1)! - Read a TLA+ module with fewer instructions. V8 no longer compiles the loops of the tokenizer again and again.

- [#3996](https://github.com/aidenybai/tla-ts/pull/3996) [`429924b`](https://github.com/aidenybai/tla-ts/commit/429924bd84470dfbbe8dd96466aa924881982c59) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks a long trace spec again without trying every pair of its states. The spec of a trace of 200 states runs with about 17 times fewer instructions.

- [#4144](https://github.com/aidenybai/tla-ts/pull/4144) [`ab55b53`](https://github.com/aidenybai/tla-ts/commit/ab55b530f74d115da4824cd2779a2e9a5cde9fba) Thanks [@aidenybai](https://github.com/aidenybai)! - A check starts with less CPU time and memory when tla-ts builds thousands of argument lists from a file's own constructors or factories.

- [#3983](https://github.com/aidenybai/tla-ts/pull/3983) [`d595fae`](https://github.com/aidenybai/tla-ts/commit/d595fae50dca32f71aa6fb23f2ee0e5005e3e369) Thanks [@aidenybai](https://github.com/aidenybai)! - Fixes a false proof about a key whose type is `unknown`. `tla tlapm` proved that `new WeakSet().add(note)` and `new WeakMap().set(note, 1)` never throw, but they do when `note` is a number. Now it knows that they may throw or not, and that they don't after a check such as `typeof note === "object" && note !== null`.

- [#3868](https://github.com/aidenybai/tla-ts/pull/3868) [`3ff3bb5`](https://github.com/aidenybai/tla-ts/commit/3ff3bb59004fe3ee7e947bb0bb5ef0f35d87d1d6) Thanks [@aidenybai](https://github.com/aidenybai)! - A check of a file that calls `node:zlib` now ends when a number counts up for ever and nothing reads it. Before, the check never ended. It now looks for such a number after 100 generated states, and it says which number it found.

## 0.0.37

### Patch Changes

- [#3826](https://github.com/aidenybai/tla-ts/pull/3826) [`dc43dff`](https://github.com/aidenybai/tla-ts/commit/dc43dff0c9c04b5e70bfdc29939d429bf2d23914) Thanks [@aidenybai](https://github.com/aidenybai)! - Runs a CommonJS file that copies `node:worker_threads` or `node:http2` with the helper of esbuild or TypeScript, where the check stopped before.

- [#3854](https://github.com/aidenybai/tla-ts/pull/3854) [`4959106`](https://github.com/aidenybai/tla-ts/commit/49591066e7ffedb7af9b29e70ea07fa62154b294) Thanks [@aidenybai](https://github.com/aidenybai)! - With two or more workers, a check whose arguments hold a regular expression again expands states while it waits for a worker. Before, one such argument could turn this off for the whole check. Effect's `Schema.ts` was affected.

- [#3819](https://github.com/aidenybai/tla-ts/pull/3819) [`6255013`](https://github.com/aidenybai/tla-ts/commit/6255013d70a96a0b255ad7fd0bc7ab4ee40ce1ea) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla` calls a function with the values of a `Set`, a `Map`, an array, a `WeakMap` or a `WeakSet` when a helper of the file looks the parameter up in it. Before, it did so only when the function itself made the lookup, and it found no violation that needs such a value.

- [#3832](https://github.com/aidenybai/tla-ts/pull/3832) [`2340e36`](https://github.com/aidenybai/tla-ts/commit/2340e3616589c14429bb8893d6d4568ba29fa8e3) Thanks [@aidenybai](https://github.com/aidenybai)! - A check with two or more workers no longer hangs when a state late in the queue runs a loop of many rounds. While the search waited for a worker, it expanded that state early and didn't stop, even after the worker answered. It now leaves the state once the worker answers, and expands it at its turn.

- [#3858](https://github.com/aidenybai/tla-ts/pull/3858) [`4f91ed3`](https://github.com/aidenybai/tla-ts/commit/4f91ed3e142cda6e32ba900ca8696be00e026405) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla` now names the constructors that it leaves out when it calls a function on an object, because their arguments mix values that TLC can't compare. A throw or a violation that needs an object from such a constructor stays unseen.

- [#3821](https://github.com/aidenybai/tla-ts/pull/3821) [`1a2e247`](https://github.com/aidenybai/tla-ts/commit/1a2e24702cb443867503ac5a30c705364fcbe393) Thanks [@aidenybai](https://github.com/aidenybai)! - A check of a React component now runs the listeners from `addEventListener` as a browser does. A listener with `once: true` runs once, one whose `signal` is aborted no longer runs, one added twice runs once for each event, and one that an earlier listener removes doesn't run. A passive listener can no longer prevent the default, and a listener can be an object with `handleEvent`.

- [#3815](https://github.com/aidenybai/tla-ts/pull/3815) [`aa1b93e`](https://github.com/aidenybai/tla-ts/commit/aa1b93eec2d8ee4a191ebe9714c47f59e4261bc0) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks a file in less time where its functions take objects that tla-ts builds. tla-ts now runs each factory function or constructor in the step engine's native code.

- [#3823](https://github.com/aidenybai/tla-ts/pull/3823) [`af81f2c`](https://github.com/aidenybai/tla-ts/commit/af81f2c70b5efac173c2b74da98f627bcd574b00) Thanks [@aidenybai](https://github.com/aidenybai)! - When the constructor of an argument throws, the error's list of nested expressions goes on into the constructor's call. Before, the list could stop just before it.

- [#3767](https://github.com/aidenybai/tla-ts/pull/3767) [`96688ff`](https://github.com/aidenybai/tla-ts/commit/96688ff6b9ef41bb9bb382fb8b56f4cbf46390b9) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks a value inside an interface or a class that appears inside itself with other type arguments, such as the inner `Box` of `Box<Box<number>>`. tla-ts accepted any value there before, and printed no line. An interface that grows, such as `interface Chain<T> { next?: Chain<T[]> }`, is checked 8 levels deep, and a line says so. A type that grows in many places, such as six properties, is checked fewer levels deep, and the line names the number. Such an alias ran out of memory before.

- [#3828](https://github.com/aidenybai/tla-ts/pull/3828) [`42b36ee`](https://github.com/aidenybai/tla-ts/commit/42b36eea33b96b125c9ed8ee723e9b5aae1a7a15) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla` prints a line that names the functions that look up part of a parameter, or a parameter that they pass on, in a collection of the program, such as `known.has(item.id)`. It doesn't call them with the values that the collection holds, and before it didn't say so.

- [#3817](https://github.com/aidenybai/tla-ts/pull/3817) [`ce9f944`](https://github.com/aidenybai/tla-ts/commit/ce9f944ff89fe403c083137ffb6d374643f7ce61) Thanks [@aidenybai](https://github.com/aidenybai)! - Lets a model whose functions call `Math.random()` end. Each state counted every draw made so far, so two equal states looked different.

- [#3867](https://github.com/aidenybai/tla-ts/pull/3867) [`1c3931e`](https://github.com/aidenybai/tla-ts/commit/1c3931ece571eb32b5c7611041510792a5bf8a6c) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks a law, and a contract of a function that the file doesn't export, with one object as two arguments. Before, `TLA.forall((left: Key, right: Key) => left !== right)` passed without a line, though it is false for `(key, key)`. Where tla-ts doesn't pass one object as two values that a law or contract takes, a line names both.

## 0.0.36

### Patch Changes

- [#3801](https://github.com/aidenybai/tla-ts/pull/3801) [`18ee597`](https://github.com/aidenybai/tla-ts/commit/18ee597328d89cea764712f9e7e5bf70cb58145a) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks a `TLA.contract` with the values that the module holds in a `Set`, a `Map` or an array, and with an object of the module, when the function tests its parameter against them. Before, a contract that breaks only for such a value passed.

- [#3802](https://github.com/aidenybai/tla-ts/pull/3802) [`1c73ab3`](https://github.com/aidenybai/tla-ts/commit/1c73ab37f9b23655923d3042ba83b9336bf32dab) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla` runs Node's `util.debuglog`. A logger that `NODE_DEBUG` turns off writes nothing, as in Node. One that it turns on stops the check where it writes, because its line holds the process's id.

- [#3776](https://github.com/aidenybai/tla-ts/pull/3776) [`af3a6bb`](https://github.com/aidenybai/tla-ts/commit/af3a6bb4d26771cd04de04beb00c894051169eba) Thanks [@aidenybai](https://github.com/aidenybai)! - Passes the right arguments to an exported function that declares `this`, such as `function set(this: void, step: 0 | 1)`. The check could pass the value for `this` as the first argument, so it tested the wrong values and could miss a broken invariant. A function that needs a `this` is no longer called without one, and a line says so.

- [#3754](https://github.com/aidenybai/tla-ts/pull/3754) [`3106b25`](https://github.com/aidenybai/tla-ts/commit/3106b25e7b6b5767395de02c56c2093147b02616) Thanks [@aidenybai](https://github.com/aidenybai)! - With `-difftrace` and TLC 1.7.4's output, print only what changed in the second state of a trace that ends there with an invariant or action property.

- [#3789](https://github.com/aidenybai/tla-ts/pull/3789) [`8f72cf5`](https://github.com/aidenybai/tla-ts/commit/8f72cf5eda0b3ea156e0906f03bd3e1fcf34881b) Thanks [@aidenybai](https://github.com/aidenybai)! - No longer clicks an element inside a disabled button of a React component. In a browser such a click reaches no handler, not even one around the button. A disabled `fieldset` itself now gets clicks, as in a browser.

- [#3796](https://github.com/aidenybai/tla-ts/pull/3796) [`6d5dc9b`](https://github.com/aidenybai/tla-ts/commit/6d5dc9b8ce696085fb2b7b9bc7d66c4ded80aedd) Thanks [@aidenybai](https://github.com/aidenybai)! - Runs `document.cookie` in React components. The check used to stop at it. It still stops by name at a cookie that a browser may refuse, such as one with `secure`, `domain` or a date other than the usual one to delete a cookie.

- [#3785](https://github.com/aidenybai/tla-ts/pull/3785) [`fd31210`](https://github.com/aidenybai/tla-ts/commit/fd312108f5b3d95b26007a0e239b75c543b82ea7) Thanks [@aidenybai](https://github.com/aidenybai)! - Prints a line when a `TLA.invariant` calls code that changes the state, as in `open.clear(); return open.size === 0;`. The check drops such a change, so the rule can hold where the program's own state breaks it.

- [#3809](https://github.com/aidenybai/tla-ts/pull/3809) [`f4d572c`](https://github.com/aidenybai/tla-ts/commit/f4d572c52b557e613ad764cdbf12f705f07d3b1f) Thanks [@aidenybai](https://github.com/aidenybai)! - A check of a React component now names each event listener that the component adds and that no event of the check calls, such as `window.addEventListener("keydown", …)`. The check used to pass without a word about the listener.

- [#3766](https://github.com/aidenybai/tla-ts/pull/3766) [`4abb8f2`](https://github.com/aidenybai/tla-ts/commit/4abb8f2fe9419713e1c9774050dc91f006dd3610) Thanks [@aidenybai](https://github.com/aidenybai)! - Gives an HTML element of a React component its browser name, such as `[object HTMLButtonElement]`, where a program turns it into a string. Since 0.0.34 the check stopped there, also inside React's development build.

- [#3769](https://github.com/aidenybai/tla-ts/pull/3769) [`fded016`](https://github.com/aidenybai/tla-ts/commit/fded016bc2d4c3a7ce51a07b999cc1cd2f3307f1) Thanks [@aidenybai](https://github.com/aidenybai)! - Uses the main thread to expand queued states while it waits for a worker, so a check with several workers finishes sooner. The output stays the same.

- [#3735](https://github.com/aidenybai/tla-ts/pull/3735) [`cf1060a`](https://github.com/aidenybai/tla-ts/commit/cf1060a9e5eb3d0e5c7e665837f36b878b18b2f1) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks a file whose function returns a type that grows without end, such as `type Rows<T> = readonly Rows<T[]>[]`. Such a file stopped with `TlaStackLimitError` before, or never finished. tla-ts checks such a type only 8 levels deep, and prints a line that says so.

- [#3798](https://github.com/aidenybai/tla-ts/pull/3798) [`f2c1ba3`](https://github.com/aidenybai/tla-ts/commit/f2c1ba3211a6e9adb72040a6ebf8b7c89a75a87c) Thanks [@aidenybai](https://github.com/aidenybai)! - Calls a function with an object of the module when the function compares its parameter with that object, as `key === root` does, and an export returns or exports the object. Before, a check could pass although such a call breaks an invariant. A line says so when tla-ts can't tell whether a caller gets the object.

- [#3810](https://github.com/aidenybai/tla-ts/pull/3810) [`2a43142`](https://github.com/aidenybai/tla-ts/commit/2a43142fd2431c3c5855986459a48682642fe0f7) Thanks [@aidenybai](https://github.com/aidenybai)! - A click on a label in a React component now also clicks the label's checkbox, radio button or other control, as in a browser. The check used to run only the handlers of the label.

- [#3464](https://github.com/aidenybai/tla-ts/pull/3464) [`a17b2b1`](https://github.com/aidenybai/tla-ts/commit/a17b2b1d996f830113098f357b98c2a4ddfd50e4) Thanks [@aidenybai](https://github.com/aidenybai)! - Proves programs that fill a `WeakMap` or `WeakSet`, as lodash does. The proof drops an entry when the step that made its key ends and neither the state nor the caller can hold that key. It keeps an entry whose key an earlier step made, so it still refuses a program that keeps replacing such a key. It also proves an invariant that reads an object that the state holds twice.

- [#3755](https://github.com/aidenybai/tla-ts/pull/3755) [`07e32a1`](https://github.com/aidenybai/tla-ts/commit/07e32a1b5fc35b2ea769b386eae66b7cb9903fdc) Thanks [@aidenybai](https://github.com/aidenybai)! - Ends a check of a program with an endless counter where another number changes first. After a failed proof about one number, the check now tries up to seven others.

- [#3807](https://github.com/aidenybai/tla-ts/pull/3807) [`e52d373`](https://github.com/aidenybai/tla-ts/commit/e52d373d9075be9db6f025b783865eec987ad793) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks a program that iterates over or spreads values made from `Math.random()`, where the check stopped before.

- [#3790](https://github.com/aidenybai/tla-ts/pull/3790) [`a593713`](https://github.com/aidenybai/tla-ts/commit/a593713450ff5e2fc171e1e210a77340764e22b9) Thanks [@aidenybai](https://github.com/aidenybai)! - Says to set `NODE_ENV=production` where the check of a React component stops because React's development build reads `performance`.

- [#3704](https://github.com/aidenybai/tla-ts/pull/3704) [`c4cca9b`](https://github.com/aidenybai/tla-ts/commit/c4cca9b2f105ef2ff8d9b4e07fb0110409b7c9ca) Thanks [@aidenybai](https://github.com/aidenybai)! - Models the focus in a React component whose own code uses it, for example with `focus()`, `autoFocus`, `onFocus`, `onBlur` or `document.activeElement`. A click moves the focus as it does in Chrome, and so does the Tab key. Before, `focus()` stopped the check, and `onFocus` and `onBlur` never ran. A click in such a component also calls `onMouseDown` and `onMouseUp`.

- [#3800](https://github.com/aidenybai/tla-ts/pull/3800) [`a73113f`](https://github.com/aidenybai/tla-ts/commit/a73113fc67c1ac3aab7289337a6e92a93035fbfa) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks React components that render a `<select>`. Every such check used to stop at `HTMLSelectElement.multiple`. A user now picks each option that isn't disabled. A `<select>` with `multiple` or `size` still stops the check by name.

- [#3759](https://github.com/aidenybai/tla-ts/pull/3759) [`5bb36a2`](https://github.com/aidenybai/tla-ts/commit/5bb36a27066f93e189782d1e188ea6a0160f409d) Thanks [@aidenybai](https://github.com/aidenybai)! - A spec that stores a record where a function on the same strings was, or the reverse, keeps the fast search. Before, the slower interpreter checked the whole spec.

- [#3811](https://github.com/aidenybai/tla-ts/pull/3811) [`5875ee0`](https://github.com/aidenybai/tla-ts/commit/5875ee0dbde075b1670beee229e04bccc60aa024) Thanks [@aidenybai](https://github.com/aidenybai)! - Stops `TLA.refines` where a step replaces a value by a different one that has the same TLA+ value, such as one Date by another or `[]` by `{}`. Such a step used to pass as one that changes nothing.

  It now also stops if the value that you return holds something that TLA+ can't show, such as a Date, a function or a class with a private field, even if it never changes. Return only the parts that the spec needs, such as `date.getTime()`.

- [#3770](https://github.com/aidenybai/tla-ts/pull/3770) [`c9607c0`](https://github.com/aidenybai/tla-ts/commit/c9607c0c5a93a01cd3be14cff9273e13f8619cd0) Thanks [@aidenybai](https://github.com/aidenybai)! - Fixes a false proof. `tla tlapm` treated an object that a caller passes in as different from every object that an earlier step made, even when the caller got it from that step. It now refuses to compare the two by identity.

- [#3780](https://github.com/aidenybai/tla-ts/pull/3780) [`03c7e85`](https://github.com/aidenybai/tla-ts/commit/03c7e859a19c2dc52143854c12bb07a474db1c1a) Thanks [@aidenybai](https://github.com/aidenybai)! - Refuses a rule that assigns the state itself, such as `TLA.invariant(() => (count = 2) < 3)`. The check dropped the assignment and passed, so `=` in place of `===` could hide a broken invariant. A rule can still call a function that changes the state.

- [#3805](https://github.com/aidenybai/tla-ts/pull/3805) [`0f1afde`](https://github.com/aidenybai/tla-ts/commit/0f1afdecf1c1436bdc8fca2c12dde0626b392909) Thanks [@aidenybai](https://github.com/aidenybai)! - Calls a function with one object as two arguments, when it compares two of its parameters, writes to one of them or passes one on. Before, a check passed when an invariant or a contract breaks only for such a call.

- [#3803](https://github.com/aidenybai/tla-ts/pull/3803) [`21d8bd6`](https://github.com/aidenybai/tla-ts/commit/21d8bd613d6d2998ac24c634ce47ccf9ac8ae3dc) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla` runs Node's `util.styleText`. It decides whether a stream takes colors as Node does, from the terminal and from variables such as `FORCE_COLOR`, `NO_COLOR` and `TERM`.

- [#3786](https://github.com/aidenybai/tla-ts/pull/3786) [`a1c0f77`](https://github.com/aidenybai/tla-ts/commit/a1c0f77f622b9acf74357602d15d9ee1fe8724c1) Thanks [@aidenybai](https://github.com/aidenybai)! - Uses less time and memory in `TLA.refines` with a TypeScript target. The target's states are now stored once instead of once for each step that reaches them.

- [#3788](https://github.com/aidenybai/tla-ts/pull/3788) [`d0dfc86`](https://github.com/aidenybai/tla-ts/commit/d0dfc866f5f17cbeea351c4b94a3eb243478064f) Thanks [@aidenybai](https://github.com/aidenybai)! - Prints a line when a file states a rule about its state, such as `TLA.invariant`, but exports no function that the check can call. Such a check reads the rule only as the program starts, and it ended with "No error has been found" and nothing else.

- [#3804](https://github.com/aidenybai/tla-ts/pull/3804) [`6aab754`](https://github.com/aidenybai/tla-ts/commit/6aab7542a52dd2838de203b621066c3ab271db00) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla` calls a function with a key of a `WeakMap` or `WeakSet` that the function looks up, when the file exports that key or an export returns it. A line says when it can't tell that a caller gets the key.

- [#3763](https://github.com/aidenybai/tla-ts/pull/3763) [`55e5a0f`](https://github.com/aidenybai/tla-ts/commit/55e5a0f938066f9c7aaf76096ea244da0cccaaa1) Thanks [@aidenybai](https://github.com/aidenybai)! - Prints a line when a function calls `get` on a `WeakMap` with its parameter, because the check tries none of the map's keys there. It printed the line only for `has` and `delete`.

- [#3813](https://github.com/aidenybai/tla-ts/pull/3813) [`048aa94`](https://github.com/aidenybai/tla-ts/commit/048aa9476825d1ec332069cb2ec386bed12900a5) Thanks [@aidenybai](https://github.com/aidenybai)! - A check of a React component now runs the listeners that the component adds to the window, such as `window.addEventListener("click", …)`. They never ran before, so the check could pass where such a listener throws.

## 0.0.35

### Patch Changes

- [#3731](https://github.com/aidenybai/tla-ts/pull/3731) [`67e7742`](https://github.com/aidenybai/tla-ts/commit/67e7742a87e0758eaa2c4a288add8362ed564233) Thanks [@aidenybai](https://github.com/aidenybai)! - Goes on as Node does after a CommonJS module catches the error of an ES module that it requires. The check used to give the error to every module that was still loading, and stopped with it.

- [#3753](https://github.com/aidenybai/tla-ts/pull/3753) [`125032b`](https://github.com/aidenybai/tla-ts/commit/125032b741119585a57cd53ee1997baf21251782) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla tlapm` proves fewer false claims about programs that export a class, or a function that it can't run. Before, it assumed without checking that such an export changes nothing that a law, a contract or an invariant reads. Now it does this:

  - It runs the constructor, public methods, getters, setters and static methods of an exported class, so a claim that one of them breaks isn't proved.
  - It refuses the proof if it can't run an export whose code may change what a claim reads. Examples are an async or generic function, or a function that takes a callback.

  Some cases remain, such as a protected method, a method that the program replaces on the prototype, and a function that an export returns. https://github.com/aidenybai/tla-ts/issues/3745 and https://github.com/aidenybai/tla-ts/issues/3750 list them.

  Some valid programs that proved before are now refused:

  - a law and an async function that read the same variable
  - a law that reads an object, next to a class whose method writes a field of its own nested object
  - a law that reads a variable, next to a class that stores a function and calls it

  The refusal names the export and the variable:

  ```
  tla-ts can't prove that readLater leaves count alone, which a law, a contract or an invariant reads: main.ts:3:14 tla-ts can't prove a call of readLater, which suspends
  ```

  If you see it, do one of these:

  - Move the code that changes state into an exported function that the prover can run, such as one that isn't async, and keep the rest free of that state.
  - Put the claims in a separate file that imports only what they need. The proof then says nothing about the exports that you leave out, so check those with `tla`.

- [#3637](https://github.com/aidenybai/tla-ts/pull/3637) [`96af830`](https://github.com/aidenybai/tla-ts/commit/96af8301d005365b058589fbfc951692f4607852) Thanks [@aidenybai](https://github.com/aidenybai)! - A note about a timer or another task names only the function that starts it. A call that stopped after it set a timer left the note to the next function.

- [#3596](https://github.com/aidenybai/tla-ts/pull/3596) [`1bd92d6`](https://github.com/aidenybai/tla-ts/commit/1bd92d6111d608aa45e056824515bc7ba668e9e7) Thanks [@aidenybai](https://github.com/aidenybai)! - Says in a finding on one of the program's own literal calls that the program makes this call only behind a condition, such as `"the program makes this call only behind a condition: next.js:6"`. The exit code stays the same.

- [#3712](https://github.com/aidenybai/tla-ts/pull/3712) [`caee449`](https://github.com/aidenybai/tla-ts/commit/caee4494652e1a164f0d92dd2da8b9f94ff7339c) Thanks [@aidenybai](https://github.com/aidenybai)! - Runs the deep comparisons of `node:assert` from Node's own source: `deepEqual`, `deepStrictEqual`, `partialDeepStrictEqual`, their negations, and `throws` with an object of expected fields. The check used to stop at each of them. It needs Node 26.10 or later.

- [#3718](https://github.com/aidenybai/tla-ts/pull/3718) [`ba0b2d9`](https://github.com/aidenybai/tla-ts/commit/ba0b2d93cc8bb02cc78eb62916dda1a67474a1df) Thanks [@aidenybai](https://github.com/aidenybai)! - Writes the frames below an entry module's own in `error.stack` as the running Node 26 does. They come from Node's own source, and depend on the release, on whether the package names a type and on a top-level `await`. The check used to write those of Node 26.13.1.

- [#3679](https://github.com/aidenybai/tla-ts/pull/3679) [`c17fb21`](https://github.com/aidenybai/tla-ts/commit/c17fb21a584a97711d87b68315777848fadbb076) Thanks [@aidenybai](https://github.com/aidenybai)! - Fails the check with `-strictThrows` where a function throws a time or a random value, instead of stopping with exit code 75. The finding names the kind of value, as in `"read throws: a time from the host's clock"`. Notes on a thrown time use the same words.

- [#3726](https://github.com/aidenybai/tla-ts/pull/3726) [`a431f82`](https://github.com/aidenybai/tla-ts/commit/a431f82e9590f3c82946886cca6acf43ed2eb899) Thanks [@aidenybai](https://github.com/aidenybai)! - Loads the other modules as Node does where a module throws while an earlier import of the same file still waits at a top-level `await`. The check used to stop with an error about a function applied outside its domain.

- [#3752](https://github.com/aidenybai/tla-ts/pull/3752) [`75df3fc`](https://github.com/aidenybai/tla-ts/commit/75df3fc81a7d25016e083d309f8c88a2188c193e) Thanks [@aidenybai](https://github.com/aidenybai)! - `-difftrace` now shows only what changed in the state before a successor whose `VIEW` fails, and with `-coverage` also before a successor that leaves a variable unassigned. It printed the whole state.

- [#3722](https://github.com/aidenybai/tla-ts/pull/3722) [`8afa9c7`](https://github.com/aidenybai/tla-ts/commit/8afa9c73bdcb61efc8529fd74d030175a8c16fbe) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks a program that counts for ever in less time. tla-ts proves such a counter harmless by calling every function with the counter unknown. Before that proof, it tried a sample of the calls on every state, and now it does so only on the first one.

- [#3743](https://github.com/aidenybai/tla-ts/pull/3743) [`79161b7`](https://github.com/aidenybai/tla-ts/commit/79161b71e49b64d4981b6f3cb1322d0ef31b4cc8) Thanks [@aidenybai](https://github.com/aidenybai)! - No longer presses a button or submits a form of a React component where no user can: a control in a disabled `fieldset`, a form whose submit buttons are all disabled, and a form without a submit button that has no text field or several.

- [#3732](https://github.com/aidenybai/tla-ts/pull/3732) [`0673477`](https://github.com/aidenybai/tla-ts/commit/06734779dce78e609c2745ca6093df50642b8f28) Thanks [@aidenybai](https://github.com/aidenybai)! - Names the uncalled handlers of a React component, such as `onKeyDown`, in a file that tla-ts checks without loading React's types. The line about them was missing there.

- [#3707](https://github.com/aidenybai/tla-ts/pull/3707) [`c735fa6`](https://github.com/aidenybai/tla-ts/commit/c735fa62ba609f343d57a43f249b9106c1263780) Thanks [@aidenybai](https://github.com/aidenybai)! - Prints the first line of an uncaught exception as Node does where an ES module logged the error before it threw the error.

- [#3724](https://github.com/aidenybai/tla-ts/pull/3724) [`b3040a6`](https://github.com/aidenybai/tla-ts/commit/b3040a69dc3bfa705482867fb5cd4e862b50e877) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla tlapm` proves a `TLA.loopInvariant` of a loop that writes a property or an array of an object in the module. It used to refuse unless a variable of the function held the object.

- [#3727](https://github.com/aidenybai/tla-ts/pull/3727) [`57761dd`](https://github.com/aidenybai/tla-ts/commit/57761dd3783831f2d1860212cf417e2c77284981) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla tlapm` proves a contract that calls a function with a `TLA.loopInvariant` again inside `pre`. It used to refuse when the function had made an array, because it took that array for one that the loop writes.

- [#3615](https://github.com/aidenybai/tla-ts/pull/3615) [`b782916`](https://github.com/aidenybai/tla-ts/commit/b78291658dbc481fe6eadf4297848838dd637339) Thanks [@aidenybai](https://github.com/aidenybai)! - Decide a model's step natively where its call reads no clock and throws nothing, so an async service checks faster.

- [#3698](https://github.com/aidenybai/tla-ts/pull/3698) [`2716303`](https://github.com/aidenybai/tla-ts/commit/27163038524ff373781c46d248cdd00859bbabec) Thanks [@aidenybai](https://github.com/aidenybai)! - Runs `node:assert` and `node:assert/strict` from Node's own source: `assert`, `ok`, `equal`, `strictEqual`, `fail`, `match`, `ifError`, `throws`, `rejects`, their negations and `AssertionError`. The check used to stop at each of them. It still stops by name where a program reads a message that Node writes, such as "Expected values to be strictly equal".

- [#3595](https://github.com/aidenybai/tla-ts/pull/3595) [`2f6b9a1`](https://github.com/aidenybai/tla-ts/commit/2f6b9a1c324b65e3a3573716d56e1c1312ed0720) Thanks [@aidenybai](https://github.com/aidenybai)! - Doesn't stop with exit code 75 on a function without state that throws a time or a random value. tla-ts now prints `"read throws (not a violation): a value from the host"`. A thrown object without a message reads `an object without a stored message`, not `[object Object]`.

- [#3449](https://github.com/aidenybai/tla-ts/pull/3449) [`4f899e1`](https://github.com/aidenybai/tla-ts/commit/4f899e152ea0aacf7606c907f25274c01d110c57) Thanks [@aidenybai](https://github.com/aidenybai)! - Proves programs that render React components on the server or use all of `zustand` or `decimal.js` with `tla tlapm`. A proof can now run writes to the console, `console.createTask`, `Object.seal`, `run` and `getStore` of `AsyncLocalStorage`, and a read of a property that `import.meta` doesn't have.

- [#3451](https://github.com/aidenybai/tla-ts/pull/3451) [`2863a12`](https://github.com/aidenybai/tla-ts/commit/2863a12cbeb3267868b04bda51fa2703839a54ac) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks programs that call `format()` of `Intl.DateTimeFormat` without a date and ignore the text, as Luxon does to check a time zone. `tla` still stops where the program reads that text.

- [#3460](https://github.com/aidenybai/tla-ts/pull/3460) [`3e68307`](https://github.com/aidenybai/tla-ts/commit/3e68307e1f7fbaa6557ffecb38ca8952783b180f) Thanks [@aidenybai](https://github.com/aidenybai)! - Proves programs that split text with `Intl.Segmenter`, or that read the message of an error from `JSON.parse`, as Valibot does.

- [#3729](https://github.com/aidenybai/tla-ts/pull/3729) [`bcc5371`](https://github.com/aidenybai/tla-ts/commit/bcc5371309025f250a774a33ac54a2673660faaf) Thanks [@aidenybai](https://github.com/aidenybai)! - Compares a recorded trace with the values that a TypeScript program holds. Before, `--trace` accepted the number `1.5` where the program held the string `"1.5"`, and an array or an object where it held a string that looks like it.

- [#3669](https://github.com/aidenybai/tla-ts/pull/3669) [`6762c3b`](https://github.com/aidenybai/tla-ts/commit/6762c3be570018e7b74e95511a749e5f852ec0a9) Thanks [@aidenybai](https://github.com/aidenybai)! - Stops the check of a mounted React component at a click where a package tests where the click happened, for example with `typeof event.clientX === "number"` or `event.clientX === 0`. The check used to go on with a wrong answer and could pass. Where a package reads such a coordinate in another way, a line now names the package and says that no check covers a branch that depends on it.

- [#3740](https://github.com/aidenybai/tla-ts/pull/3740) [`a0d14b7`](https://github.com/aidenybai/tla-ts/commit/a0d14b773e29ffccd2d4cab2445202db639c1ed9) Thanks [@aidenybai](https://github.com/aidenybai)! - With `-view`, `-simulate`, `-generate` and `-dfid` now evaluate the `VIEW` as often as TLC when they print a counterexample. A `VIEW` that fails no longer hides the trace that an `ALIAS` prints.

- [#3747](https://github.com/aidenybai/tla-ts/pull/3747) [`1f3f945`](https://github.com/aidenybai/tla-ts/commit/1f3f945a17ae6d2ee82f663d1f18f6f70b25fd95) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks radio buttons that have a name in React components, and handlers that call `querySelectorAll` or read a field's `form`. A click on a radio button now unchecks the others in its group, and no longer runs `onChange` when the button is already checked.

- [#3625](https://github.com/aidenybai/tla-ts/pull/3625) [`c4adea7`](https://github.com/aidenybai/tla-ts/commit/c4adea7127ac19d798dc9175bc274863de9c58a9) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks a mounted React component whose style has a CSS custom property, such as `style={{ "--gap": "4px" }}`. The mount used to throw a `TypeError`. In a mounted component `style.setProperty`, `getPropertyValue` and `removeProperty` now work, a property that isn't set reads `""`, and a click has its button and modifier keys. The check stops at another member of a style object or an event that tla-ts doesn't model, such as `event.clientX`. These used to read `undefined`. It also stops where a program reads a style value that a browser may rewrite, such as `#fff`.

- [#3736](https://github.com/aidenybai/tla-ts/pull/3736) [`944a9e7`](https://github.com/aidenybai/tla-ts/commit/944a9e7315e14c9a5aa6bededff1cc23a9068f45) Thanks [@aidenybai](https://github.com/aidenybai)! - A trace can hold the variables of the files that a TypeScript model imports, such as `store.stock`. `--trace` also checks a service directory and a module with contracts.

- [#3741](https://github.com/aidenybai/tla-ts/pull/3741) [`af00cc0`](https://github.com/aidenybai/tla-ts/commit/af00cc0119d10d6125a378bfb3487b9f635cc503) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks a program that creates a `URL` or a `URLSearchParams` with `TLA_TS_STEP_ENGINE=off` or `differential`. The check used to stop with `Attempted to select field "type" from a non-record value Empty`.

## 0.0.34

### Patch Changes

- [#3532](https://github.com/aidenybai/tla-ts/pull/3532) [`03ac4ec`](https://github.com/aidenybai/tla-ts/commit/03ac4ec243fba8475f5a11a38319cdae8c619e74) Thanks [@aidenybai](https://github.com/aidenybai)! - Reports the same error as TLC when a spec compares `Any` with another value. A trace whose violating state holds `Any` now also prints what the steps before it print, as TLC does.

- [#3628](https://github.com/aidenybai/tla-ts/pull/3628) [`d05d24d`](https://github.com/aidenybai/tla-ts/commit/d05d24db814ace7af7da0df647e57d1bf68db3a4) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla tlapm` no longer proves a false contract whose `TLA.assume` reads state that the call changes.

- [#3614](https://github.com/aidenybai/tla-ts/pull/3614) [`b89b39f`](https://github.com/aidenybai/tla-ts/commit/b89b39f5271672b40f3c9efeec9b87a8bc382e5a) Thanks [@aidenybai](https://github.com/aidenybai)! - A `TLA.assume` at the top level of a file can contain `*/` or `@`. `*/` stopped both commands, and `@` crashed `tla tlapm`.

- [#3564](https://github.com/aidenybai/tla-ts/pull/3564) [`78c8271`](https://github.com/aidenybai/tla-ts/commit/78c8271beb67ba8e97feead528c3a2332ab4d6d8) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks async code that throws and catches errors faster.

- [#3632](https://github.com/aidenybai/tla-ts/pull/3632) [`8d4528a`](https://github.com/aidenybai/tla-ts/commit/8d4528a9c73255d5739374f6ec8a0a2b26bf3c1c) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla tlapm` proves the `TLA.loopInvariant` of an exported function that has no `TLA.contract`. Before, it passed a false one.

- [#3539](https://github.com/aidenybai/tla-ts/pull/3539) [`94f9d72`](https://github.com/aidenybai/tla-ts/commit/94f9d7250d4b474eeb2700806339841b0fca7d44) Thanks [@aidenybai](https://github.com/aidenybai)! - Loads a package that tests for `Blob.prototype.stream`, as `fetch-blob` does. A call of `stream` stops the check with an error.

- [#3683](https://github.com/aidenybai/tla-ts/pull/3683) [`7aa0d16`](https://github.com/aidenybai/tla-ts/commit/7aa0d1698f084887976310ba8e66f33e323cae7c) Thanks [@aidenybai](https://github.com/aidenybai)! - Stops by name where a program reads the stack that `Error.captureStackTrace` puts on an error whose message Node writes and tla-ts doesn't know. The stack used to leave the message out.

- [#3660](https://github.com/aidenybai/tla-ts/pull/3660) [`5cd12d1`](https://github.com/aidenybai/tla-ts/commit/5cd12d10cd401200639900638b4e358fd9fbc08e) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla` skips the values that `TLA.assume` leaves out when the assumption is inside a `try` with a `catch`. It used to run the `catch` for them and report a false violation.

- [#3599](https://github.com/aidenybai/tla-ts/pull/3599) [`c8ab1d9`](https://github.com/aidenybai/tla-ts/commit/c8ab1d9faf2274df5a25a8e1ed2447cf2ebe44d5) Thanks [@aidenybai](https://github.com/aidenybai)! - Calls the static methods, getters, overloaded methods, methods with a quoted name, and function fields of an exported class. A class with such a member can now have more states, so a file that passed can stop at the limit of 1,000 states and exit with code 75.

- [#3541](https://github.com/aidenybai/tla-ts/pull/3541) [`799a016`](https://github.com/aidenybai/tla-ts/commit/799a016924b1e405c7fa938cee590d6a32449d4a) Thanks [@aidenybai](https://github.com/aidenybai)! - Throws Node's `DataCloneError` where `structuredClone` gets a `Headers`. The check used to copy it as `{}`.

- [#3617](https://github.com/aidenybai/tla-ts/pull/3617) [`d4a1dec`](https://github.com/aidenybai/tla-ts/commit/d4a1decb0f3ce18733cad89922c62b6fce363275) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla tlapm` no longer proves `TLA.unchanged` or `TLA.eq` of an object, array, Map or Set that a call changed. Both commands compare the messages of errors, and tell apart Sets and Maps that hold an object different numbers of times.

- [#3640](https://github.com/aidenybai/tla-ts/pull/3640) [`b810e0d`](https://github.com/aidenybai/tla-ts/commit/b810e0ddbd07b26ce6e48b4ae7e7e12e9ffd0c77) Thanks [@aidenybai](https://github.com/aidenybai)! - Tells two clock reads apart in a check that compares a state with the one `before` it, and in a fair action. A step that replaced a `Date.now()` or `performance.now()` value used to look as if it kept the value, so a false check could pass.

- [#3593](https://github.com/aidenybai/tla-ts/pull/3593) [`b191f80`](https://github.com/aidenybai/tla-ts/commit/b191f8010995930cbcbc8bab17230cba2657bf8f) Thanks [@aidenybai](https://github.com/aidenybai)! - Limits the argument lists of an exported class's constructor, as for a function. A class whose constructor has too many now gets a line that says why tla-ts skips it. Before, such a check could run out of memory.

- [#3584](https://github.com/aidenybai/tla-ts/pull/3584) [`fbceb74`](https://github.com/aidenybai/tla-ts/commit/fbceb74af670357b281ac4335421625de2914e5b) Thanks [@aidenybai](https://github.com/aidenybai)! - Adds laws, invariants and contracts that you write in ordinary TypeScript with `TLA` from `tla`, such as `TLA.forall`, `TLA.invariant` and `TLA.contract`. `tla` checks them and `tla tlapm` proves them, over classes, callbacks, thrown errors and npm packages. The `TLA` functions replace the JSDoc tags: write `TLA.fair(action)` instead of `@fair`, and each old tag now fails with the call to use.

- [#3575](https://github.com/aidenybai/tla-ts/pull/3575) [`73730f2`](https://github.com/aidenybai/tla-ts/commit/73730f2d03367b06580c351462d0b63fdcdf2cd0) Thanks [@aidenybai](https://github.com/aidenybai)! - Ends a check of a throttle or a rate limiter beside a counter that nothing reads, such as a number of calls. The proof about such a counter now skips a state whose times another of its states already allows.

- [#3627](https://github.com/aidenybai/tla-ts/pull/3627) [`c71287f`](https://github.com/aidenybai/tla-ts/commit/c71287ff3c0178adf848b97cea118ed8104fa97d) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla <directory>` checks the `TLA` laws in its files, and a `TLA.always` or `TLA.constraint` that the entry re-exports sees the state before the step.

- [#3603](https://github.com/aidenybai/tla-ts/pull/3603) [`f711c37`](https://github.com/aidenybai/tla-ts/commit/f711c37a6cfab65133125d7cf2b929bb1f7170ad) Thanks [@aidenybai](https://github.com/aidenybai)! - Treats an element of a mounted React component, `document`, `window` and an event as instances of `Object`, as a browser does. `element instanceof Object` used to be `false`. `String(element)` gave `[object Object]` and now stops the check with an error.

- [#3580](https://github.com/aidenybai/tla-ts/pull/3580) [`c36fa28`](https://github.com/aidenybai/tla-ts/commit/c36fa2895c1e5c0ffd7e6341d3299b674788c09b) Thanks [@aidenybai](https://github.com/aidenybai)! - Shows the arguments of a call that tla-ts takes from the program's own code in every file that names a step: `-dump dot,actionlabels`, `-dumpTrace` and `-simulate file=`. These files showed the number of the call.

- [#3624](https://github.com/aidenybai/tla-ts/pull/3624) [`9d41f48`](https://github.com/aidenybai/tla-ts/commit/9d41f486e215162210d05ff07c4eb46860cf5e12) Thanks [@aidenybai](https://github.com/aidenybai)! - With `-coverage`, counting an empty product or set of functions no longer fails a check when one of its components can't be sorted, such as `{2, <<1>>} \X {}`.

- [#3688](https://github.com/aidenybai/tla-ts/pull/3688) [`7f6c4ab`](https://github.com/aidenybai/tla-ts/commit/7f6c4abd2ba8baf82e3ea5f012d93a911a7da2ec) Thanks [@aidenybai](https://github.com/aidenybai)! - Ends a check of a model that keeps a time from the host's clock in a program that uses `node:zlib`. The check kept every state that a later time gives, so it never ended.

- [#3543](https://github.com/aidenybai/tla-ts/pull/3543) [`803173f`](https://github.com/aidenybai/tla-ts/commit/803173fb4da545860531c73295e9ea20fb6664e7) Thanks [@aidenybai](https://github.com/aidenybai)! - Lists the same positions as TLC when an expression inside a set of sets fails as the state is fingerprinted. The list could repeat positions and add the operands of the failing expression.

- [#3670](https://github.com/aidenybai/tla-ts/pull/3670) [`3a5cf69`](https://github.com/aidenybai/tla-ts/commit/3a5cf691ca80bacdbaf0d4a866ee0087543a5a37) Thanks [@aidenybai](https://github.com/aidenybai)! - Uses less stack to prepare long functions for a check. The walks that resolve names, find an operator's level and find the definitions it reads no longer take a call for each nested `LET` body and `ELSE` branch.

- [#3613](https://github.com/aidenybai/tla-ts/pull/3613) [`3256eb8`](https://github.com/aidenybai/tla-ts/commit/3256eb8b2b3e49656f8e7f4924410d4f5c83c625) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla` checks a `TLA.loopInvariant` of a `for (;;)` loop. It stopped with an error before.

- [#3622](https://github.com/aidenybai/tla-ts/pull/3622) [`5904df7`](https://github.com/aidenybai/tla-ts/commit/5904df767761b93d71817c5ef24b4b2412cfcbf9) Thanks [@aidenybai](https://github.com/aidenybai)! - `TLA.modifies` sees more writes. `tla` missed a write to a static field of a class without a constructor. `tla tlapm` missed `Object.freeze` and a change of a property's attributes.

- [#3583](https://github.com/aidenybai/tla-ts/pull/3583) [`a785ba9`](https://github.com/aidenybai/tla-ts/commit/a785ba962eea813f173c647046da2622a5965cb8) Thanks [@aidenybai](https://github.com/aidenybai)! - Names the handlers of a React component that tla-ts never calls, such as `onFocus` or `onKeyDown`. It fires only clicks, submits and changes, so a component whose `onFocus` handler throws passed without a line about that handler.

- [#3542](https://github.com/aidenybai/tla-ts/pull/3542) [`50948ad`](https://github.com/aidenybai/tla-ts/commit/50948add7af228071dcbf6d109b8da93ee294670) Thanks [@aidenybai](https://github.com/aidenybai)! - Runs `validateHeaderName`, `validateHeaderValue`, `isValidHeaderName` and `isValidHeaderValue` of `node:http`, and reads its `STATUS_CODES` and `METHODS`. The check used to stop at each of them.

- [#3645](https://github.com/aidenybai/tla-ts/pull/3645) [`bc6910f`](https://github.com/aidenybai/tla-ts/commit/bc6910f2508605960c5114a9b91a880a8dfbec8d) Thanks [@aidenybai](https://github.com/aidenybai)! - `TLA.fair` and `TLA.strongFair` work on an action that the checked file re-exports, and on an action that `TLA.contract` wraps. `tla` used to ignore them there and report a run that never calls the action.

- [#3653](https://github.com/aidenybai/tla-ts/pull/3653) [`c105200`](https://github.com/aidenybai/tla-ts/commit/c1052002b828d20d7cb1687a40f8d29d5db5aebc) Thanks [@aidenybai](https://github.com/aidenybai)! - `TLA.leadsTo` works in a file that the checked file re-exports and in a directory. Its second function can hold a `//` comment.

- [#3677](https://github.com/aidenybai/tla-ts/pull/3677) [`d6c9885`](https://github.com/aidenybai/tla-ts/commit/d6c98855b1dc1c59769a50b56ffbf16d712b5706) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla tlapm` knows the types inside a file that another file imports or re-exports. It used to lose the type of a parameter in a nested `TLA.forall` there, so it refused or couldn't prove a true law.

- [#3597](https://github.com/aidenybai/tla-ts/pull/3597) [`11d3ee3`](https://github.com/aidenybai/tla-ts/commit/11d3ee3bd826e0c448b0a3e66eb2bb46758af7ac) Thanks [@aidenybai](https://github.com/aidenybai)! - Refuses a law or a contract whose `TLA.assume` and `TLA.assumes` facts can never all be true. `tla` exits with 75 when none of its calls meets them, and `tla tlapm` exits with 255 when it can show that no input does. A loop invariant that is false as its loop starts now always fails the proof, and a file that holds only `TLA.forall` laws can call `TLA.assume(fact)` inside them.

- [#3433](https://github.com/aidenybai/tla-ts/pull/3433) [`55aa9dc`](https://github.com/aidenybai/tla-ts/commit/55aa9dc5b1b298db2c8900e1b4b8b1f3b9cfd4ae) Thanks [@aidenybai](https://github.com/aidenybai)! - Says when tla-ts calls a function with only some of the values that its parameter's type allows, such as a `Box<S["Type"]>` that the file builds only with `boxNumber()`. The note reads `tla-ts calls decode only with …`, and the closing line no longer counts the function as checked. Before, such a check passed without a warning.

- [#3605](https://github.com/aidenybai/tla-ts/pull/3605) [`a7c11fa`](https://github.com/aidenybai/tla-ts/commit/a7c11fae86facc9176d23d929e723190c76a0155) Thanks [@aidenybai](https://github.com/aidenybai)! - Calls the methods, getters and static methods that an exported class inherits from a class in your program. It prints a line for a base from a package or from JavaScript itself, such as `Map`. A class with such a base can now have more states, so a file that passed can stop at the limit of 1,000 states and exit with code 75.

- [#3562](https://github.com/aidenybai/tla-ts/pull/3562) [`3c0c04f`](https://github.com/aidenybai/tla-ts/commit/3c0c04f70eb386079aab16700052a61b1bfa7a08) Thanks [@aidenybai](https://github.com/aidenybai)! - Fixes a proof that removed an array element which JavaScript can't delete, for example with `list.length = 0`. Array methods in proofs now also write in the standard's order, so an array that a failed `splice`, `shift` or `unshift` leaves behind is the one that Node leaves.

- [#3635](https://github.com/aidenybai/tla-ts/pull/3635) [`2dcdb11`](https://github.com/aidenybai/tla-ts/commit/2dcdb11ae4886e9a2a6b961551a79d146d06c472) Thanks [@aidenybai](https://github.com/aidenybai)! - Warns when an option or a check keeps every state of a model that stores a time, since such a check may not end. `-coverage`, `-continue` and a temporal property do so, for example. The warning names what keeps the states.

- [#3638](https://github.com/aidenybai/tla-ts/pull/3638) [`bdcecd7`](https://github.com/aidenybai/tla-ts/commit/bdcecd73279249ce7bc88e12eec3577f6a56bad0) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla` and `tla tlapm` say how to import `TLA` where they can't read an import, rather than report a spec of 56 million characters.

- [#3602](https://github.com/aidenybai/tla-ts/pull/3602) [`d3bc33e`](https://github.com/aidenybai/tla-ts/commit/d3bc33e95dbe6b514d9c632079be3fac8cce9ff3) Thanks [@aidenybai](https://github.com/aidenybai)! - Comparing two sets with `=`, or looking up a function key, now fails as TLC does on elements that can't be compared, such as `(UNION SUBSET {{1} \X {1, 2}}) = UNION SUBSET {{"a"} \X {1}}`.

- [#3610](https://github.com/aidenybai/tla-ts/pull/3610) [`c861270`](https://github.com/aidenybai/tla-ts/commit/c861270bc681402cf9255e57a90080f4cd92b1ba) Thanks [@aidenybai](https://github.com/aidenybai)! - Stops `check` with an error when an exported class passes 1,000 states. It returned `success` before, although it had left out the later states.

- [#3701](https://github.com/aidenybai/tla-ts/pull/3701) [`4a25e71`](https://github.com/aidenybai/tla-ts/commit/4a25e71ddac0e3343f5eb72bf0f2a21119d8e752) Thanks [@aidenybai](https://github.com/aidenybai)! - Stops by name where a program reads an error's stack that runs through one of Node's modules, such as `node:events` or `node:util`. The check used to go on with tla-ts's own file and line for that frame.

- [#3652](https://github.com/aidenybai/tla-ts/pull/3652) [`7f2ce6f`](https://github.com/aidenybai/tla-ts/commit/7f2ce6ffd5f0ae819866f89b0740d9f9b3eac9c5) Thanks [@aidenybai](https://github.com/aidenybai)! - Makes `check` return an error when it can call none of a file's exports. It returned `success` before, although it had checked nothing.

- [#3664](https://github.com/aidenybai/tla-ts/pull/3664) [`54b4d7f`](https://github.com/aidenybai/tla-ts/commit/54b4d7fdf761b65e93f2fb3ebf062a05c7be52f7) Thanks [@aidenybai](https://github.com/aidenybai)! - Makes `check` return an error for a law or a contract whose assumptions no call meets. It returned `success` before, although it had checked nothing about it.

- [#3535](https://github.com/aidenybai/tla-ts/pull/3535) [`4098d54`](https://github.com/aidenybai/tla-ts/commit/4098d54a1d32e0978f3021a77c919bbd33c45aca) Thanks [@aidenybai](https://github.com/aidenybai)! - Loads a CommonJS package that esbuild or TypeScript built with `import *` of node:fs, node:http or another module of Node that tla-ts only stands in for. These builds list the names of the module, where the check stopped.

- [#3574](https://github.com/aidenybai/tla-ts/pull/3574) [`78f4865`](https://github.com/aidenybai/tla-ts/commit/78f48658ae2429de9ef7601bdb34ba4956f29003) Thanks [@aidenybai](https://github.com/aidenybai)! - Shows the arguments of a call that tla-ts takes from the program's own code, such as `arguments |-> <<>>` for `next()`. A fault and a step of a trace showed the number of the call instead, such as `<<1>>`.

- [#3544](https://github.com/aidenybai/tla-ts/pull/3544) [`7c85654`](https://github.com/aidenybai/tla-ts/commit/7c856549401549b92082d32f89f2fd71192f6d71) Thanks [@aidenybai](https://github.com/aidenybai)! - Tells a literal type such as `0.5`, `4294967296` or `5n` from every other number or bigint. A function with the return type `0.5` that returns 0.7 is now reported, and the type predicate `value is 0.5` no longer accepts every number.

- [#3639](https://github.com/aidenybai/tla-ts/pull/3639) [`5b20643`](https://github.com/aidenybai/tla-ts/commit/5b20643e6ce37a8443ebf621dc56f630e485bb93) Thanks [@aidenybai](https://github.com/aidenybai)! - A top-level `TLA.assume` takes a named function and facts about the state as the program loads. `TLA.assume` in an invariant or a temporal property is an error, because it would hide states.

- [#3680](https://github.com/aidenybai/tla-ts/pull/3680) [`acd7b5f`](https://github.com/aidenybai/tla-ts/commit/acd7b5fcfc027713d40745a252f3265a80444ebf) Thanks [@aidenybai](https://github.com/aidenybai)! - Load 17 more Node modules, such as `node:readline`, `node:tls` and `node:assert`. `node:path/posix`, `node:path/win32` and `node:util/types` work, and the others stop the check by name where the program uses a member without a model.

- [#3629](https://github.com/aidenybai/tla-ts/pull/3629) [`adfc8d9`](https://github.com/aidenybai/tla-ts/commit/adfc8d999b7458e2105d99b49085a5ac2c527c73) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla` checks a `TLA.loopInvariant` only on the calls that the function's `TLA.contract` covers, as `tla tlapm` does.

- [#3692](https://github.com/aidenybai/tla-ts/pull/3692) [`e67aa56`](https://github.com/aidenybai/tla-ts/commit/e67aa5660a868b7b418050589fbdaca458fd79f2) Thanks [@aidenybai](https://github.com/aidenybai)! - Names the error where an invariant, a law, a step or a file's top-level code throws one whose message Node writes, such as `URIError`. The check used to say that it can't read the message, and exited with 75.

- [#3577](https://github.com/aidenybai/tla-ts/pull/3577) [`ec31f16`](https://github.com/aidenybai/tla-ts/commit/ec31f16c16ed79bd186ea50d9f20ce26ee1e0442) Thanks [@aidenybai](https://github.com/aidenybai)! - Checking a TypeScript file whose export takes `any` starts faster in a large package. tla-ts reads only the files that call that export, not every file that calls another export of the same module.

- [#3536](https://github.com/aidenybai/tla-ts/pull/3536) [`f43d9e3`](https://github.com/aidenybai/tla-ts/commit/f43d9e350d9f455f434b60e27fa00d81d33a42b9) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks async functions faster. A function that awaits, also inside `try` and `catch`, now stops and goes on in native code.

- [#3537](https://github.com/aidenybai/tla-ts/pull/3537) [`09369ce`](https://github.com/aidenybai/tla-ts/commit/09369ce5a3384dad993ca78e5641bed6b911fbba) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks async functions and generators faster where a loop awaits or yields. The whole loop now runs as native code.

- [#3560](https://github.com/aidenybai/tla-ts/pull/3560) [`19724f5`](https://github.com/aidenybai/tla-ts/commit/19724f57866aa6f62cd3b53774f39b9c50fa8c07) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks code that compares and adds `Date.now()` times faster. A cache with expiry times takes 5.5 s instead of 7.5 s.

- [#3538](https://github.com/aidenybai/tla-ts/pull/3538) [`35d8a65`](https://github.com/aidenybai/tla-ts/commit/35d8a653314fbf6747b82d11ee28e524b3e15a70) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks async functions faster where an expression goes on after an `await`, as in `total += await read()`, and where a `finally` block awaits.

- [#3565](https://github.com/aidenybai/tla-ts/pull/3565) [`c3ed942`](https://github.com/aidenybai/tla-ts/commit/c3ed942ebbe832aae1b9dc152954bbb05371304a) Thanks [@aidenybai](https://github.com/aidenybai)! - Stores a `Date.now()` time in a `Map` faster.

- [#3663](https://github.com/aidenybai/tla-ts/pull/3663) [`19f29d4`](https://github.com/aidenybai/tla-ts/commit/19f29d4795207c312cc4928b1d18986c22f060df) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla tlapm` proves laws and contracts that need a `TLA.forall` to be false, or that assume one, when its parameters have finite types. It used to report such a law as unproved.

- [#3641](https://github.com/aidenybai/tla-ts/pull/3641) [`9f39bad`](https://github.com/aidenybai/tla-ts/commit/9f39bad8fb0a548a9783c3b3ffea46fef1d69f54) Thanks [@aidenybai](https://github.com/aidenybai)! - Says when tla-ts builds a parameter only with values that leave out part of its type, such as an `Outcome<string>` that the file builds only with `fail(): Outcome<never>`. The note reads `tla-ts calls decode only with …`, and the closing line no longer counts the function as checked. Before, such a check passed without a warning.

- [#3581](https://github.com/aidenybai/tla-ts/pull/3581) [`aa94647`](https://github.com/aidenybai/tla-ts/commit/aa946477d47815b2450af8fd943444165a1303f7) Thanks [@aidenybai](https://github.com/aidenybai)! - Prints a note when a function throws an error of its own in a state, such as `"parse throws (not a violation): bad a"`. tla-ts printed this note only for a function that reads no state. Exit codes stay the same.

- [#3686](https://github.com/aidenybai/tla-ts/pull/3686) [`8e778dc`](https://github.com/aidenybai/tla-ts/commit/8e778dcfb98480f76bc78a2c1fa74ba2fef3c1f4) Thanks [@aidenybai](https://github.com/aidenybai)! - Mounts the React components of a project whose `@types/react` is older than 18.2.6 in a file that needs those types, such as one that imports `MouseEvent`. tla-ts called them as plain functions, so a check could pass though a click throws.

- [#3649](https://github.com/aidenybai/tla-ts/pull/3649) [`ff89c5e`](https://github.com/aidenybai/tla-ts/commit/ff89c5ed82f8a0fbee43e8827c3b1b119b25e1ad) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla` no longer gives a wrong result for a program whose recursion almost fills the check's stack. A check that overflowed its stack while it loaded the program could go on with half-made native code. It could then miss a violation or report one that doesn't exist.

- [#3657](https://github.com/aidenybai/tla-ts/pull/3657) [`475b832`](https://github.com/aidenybai/tla-ts/commit/475b8320781fe1305df991f63964c51c87aa85e6) Thanks [@aidenybai](https://github.com/aidenybai)! - Compiles files that export many functions faster. tla-ts searched the values of each parameter twice, and now searches them once.

- [#3573](https://github.com/aidenybai/tla-ts/pull/3573) [`f93db23`](https://github.com/aidenybai/tla-ts/commit/f93db23fb56bedaf61cb22556ec4afb352742156) Thanks [@aidenybai](https://github.com/aidenybai)! - Compiles a model whose types declare `AbortSignal` without `AbortSignal.any`, as `@types/react-dom` does in a program without the DOM library. An exported function with such a parameter used to stop the compile with a TypeError.

- [#3545](https://github.com/aidenybai/tla-ts/pull/3545) [`c624165`](https://github.com/aidenybai/tla-ts/commit/c6241650abb76d62116277afe0bd0c6ddb5c9fb2) Thanks [@aidenybai](https://github.com/aidenybai)! - Leaves `@constraint`, `@actionConstraint` and `@view` functions out of the invariants that `tla tlapm` proves about a TypeScript file, so one file can bound its model check and still be proved for every value.

- [#3621](https://github.com/aidenybai/tla-ts/pull/3621) [`54501c8`](https://github.com/aidenybai/tla-ts/commit/54501c8ed86b25a3dac201893fa6a1e6e4380cd7) Thanks [@aidenybai](https://github.com/aidenybai)! - `TLA.forall` and `TLA.exists` no longer ignore the set you pass. Both commands ignored it for a function without parameters, and `tla tlapm` ignored it for a function with typed parameters.

- [#3658](https://github.com/aidenybai/tla-ts/pull/3658) [`a52781b`](https://github.com/aidenybai/tla-ts/commit/a52781b973c8a6a411910f900a493fa417d78905) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla tlapm` proves the laws of a file that the checked file exports as a namespace, with `export * as door from "./door.ts"`. It used to skip them and report success. It also reads every law that `export *` brings in the same way as one in the file itself.

- [#3547](https://github.com/aidenybai/tla-ts/pull/3547) [`5f3b771`](https://github.com/aidenybai/tla-ts/commit/5f3b7719d2d36916081896e5f1c6b56250bf56e5) Thanks [@aidenybai](https://github.com/aidenybai)! - Refuse to prove a program whose check has a return type that may be a boolean but need not be, instead of leaving the check out.

- [#3700](https://github.com/aidenybai/tla-ts/pull/3700) [`e8b4433`](https://github.com/aidenybai/tla-ts/commit/e8b4433081fa681a25866a399368986bcc041851) Thanks [@aidenybai](https://github.com/aidenybai)! - Fix a check that has to compile the program again to run a Node module, such as `node:util`. It printed one note twice and left out the note of the export that used the module first.

- [#3651](https://github.com/aidenybai/tla-ts/pull/3651) [`3f15258`](https://github.com/aidenybai/tla-ts/commit/3f15258c7b8f060a1dbfe4f914bad408b79c0b18) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla tlapm` no longer proves a false contract that calls a function in `pre` which writes to a `Map` or a `Set`. The write used to change the state from before the call too.

- [#3608](https://github.com/aidenybai/tla-ts/pull/3608) [`a8685e7`](https://github.com/aidenybai/tla-ts/commit/a8685e718b044ac0bc60ae36497562e599d78d5b) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla tlapm` no longer proves a false law whose inner `TLA.forall` or `TLA.exists` calls `TLA.assume`, and both commands read `TLA.assume(() => fact)` in a contract.

- [#3668](https://github.com/aidenybai/tla-ts/pull/3668) [`536d86f`](https://github.com/aidenybai/tla-ts/commit/536d86f435a8000a2a703d8e61220627cadbdeb9) Thanks [@aidenybai](https://github.com/aidenybai)! - `TLA.view` works when `tla` checks a directory. It used to hide which calls ran and what they returned, so `tla` could report that a correct service isn't linearizable. The view now applies to the states where no call is running.

- [#3585](https://github.com/aidenybai/tla-ts/pull/3585) [`5e3ec5f`](https://github.com/aidenybai/tla-ts/commit/5e3ec5f44db927015fc5dff530778e033fd30e64) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks an async function that returns `Date.now()` or `Math.random()`, where the check stopped before.

- [#3534](https://github.com/aidenybai/tla-ts/pull/3534) [`0bc8eb4`](https://github.com/aidenybai/tla-ts/commit/0bc8eb430d082386fcf3b74224aaa256ca5158b9) Thanks [@aidenybai](https://github.com/aidenybai)! - Read a class that a Node module shares with the global object as the same object, as Node does. `require("node:buffer").Blob === Blob` was false before, and so were `File`, `atob`, `btoa`, `util.TextDecoder` and `crypto.webcrypto`. `node:url` and other modules also keep Node's own class after a program replaces the global.

- [#3558](https://github.com/aidenybai/tla-ts/pull/3558) [`36ad2d3`](https://github.com/aidenybai/tla-ts/commit/36ad2d3a94ebd72478904c3a64325bc477049f5d) Thanks [@aidenybai](https://github.com/aidenybai)! - Tells an `AbortSignal` by its class as Node does, through `instanceof`, `Object.getPrototypeOf(signal).constructor.name` and `Symbol.toStringTag`. node-fetch 2 and 3 test the `signal` option this way, and the check used to stop there.

- [#3572](https://github.com/aidenybai/tla-ts/pull/3572) [`4b5fcf1`](https://github.com/aidenybai/tla-ts/commit/4b5fcf1a765517c1428f74465914ebfeec5eff41) Thanks [@aidenybai](https://github.com/aidenybai)! - Prints a line that names the members of an exported class or object that the check doesn't call, such as getters, static methods and inherited methods. Before, a run could pass without a word about them.

- [#3620](https://github.com/aidenybai/tla-ts/pull/3620) [`572125b`](https://github.com/aidenybai/tla-ts/commit/572125b7614af722c677bf7846f5d41a2d14a08c) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla tlapm` proves the `TLA.invariant` calls of a program whose state never changes. Beside a law or a contract it skipped them, so a false invariant passed, and without one it stopped.

- [#3672](https://github.com/aidenybai/tla-ts/pull/3672) [`6b6cada`](https://github.com/aidenybai/tla-ts/commit/6b6cada3ca8bb0e2061a8a685a9743b74a7ccf1d) Thanks [@aidenybai](https://github.com/aidenybai)! - Run a file that imports every export of a Node module of which tla-ts models a part, such as `import * as WorkerThreads from "node:worker_threads"`. A member without a model stops the check by name where the program reads it.

- [#3616](https://github.com/aidenybai/tla-ts/pull/3616) [`898afc0`](https://github.com/aidenybai/tla-ts/commit/898afc0aa7a721523a757699b88d08dd7bb67e6f) Thanks [@aidenybai](https://github.com/aidenybai)! - Keeps the object that an assignment such as `box[key] = await value` uses as its key while it waits. The check used to lose that object, and could write another object's name as the key.

- [#3561](https://github.com/aidenybai/tla-ts/pull/3561) [`9448550`](https://github.com/aidenybai/tla-ts/commit/9448550c1267caed5358c9053ee0f23fac47cfc4) Thanks [@aidenybai](https://github.com/aidenybai)! - Runs `TextDecoder` for UTF-8, both the global and the one from `node:util`, with `fatal`, `ignoreBOM` and `stream`. The check used to stop at its first `decode`. Another encoding still stops, by name.

- [#3678](https://github.com/aidenybai/tla-ts/pull/3678) [`adf29d2`](https://github.com/aidenybai/tla-ts/commit/adf29d2d213973964ef6cf10c9d19e3af4f38146) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla` checks the states that a re-exported function reaches when it changes the state and then throws. It used to explore no state if no call both changed the state and returned, so it could pass a file whose invariant fails.

- [#3706](https://github.com/aidenybai/tla-ts/pull/3706) [`d3a5d10`](https://github.com/aidenybai/tla-ts/commit/d3a5d1075632b8b63ef323612ac563da9b4c07c2) Thanks [@aidenybai](https://github.com/aidenybai)! - Prints the first line of an uncaught exception as Node does where an ES module read or set the error's stack before it threw the error, where the error has no frames, and where the module throws a value that isn't an object.

- [#3721](https://github.com/aidenybai/tla-ts/pull/3721) [`81d6490`](https://github.com/aidenybai/tla-ts/commit/81d64903b7c38efc07fd3eeb56ebd25ebd832ae8) Thanks [@aidenybai](https://github.com/aidenybai)! - `check({ ...spec, trace })` and `npx tla <file> --trace <path>` check whether a spec allows the states that real code recorded. They name the first step that the spec doesn't allow, and the CLI then exits with 15.

- [#3693](https://github.com/aidenybai/tla-ts/pull/3693) [`0c6e7dc`](https://github.com/aidenybai/tla-ts/commit/0c6e7dcdb94bd15cd9dd70b54710f3327214d236) Thanks [@aidenybai](https://github.com/aidenybai)! - Says why a check of a directory can call none of its functions, such as a parameter of type `1 | "1"`. It said that the directory exports no function.

- [#3643](https://github.com/aidenybai/tla-ts/pull/3643) [`235c569`](https://github.com/aidenybai/tla-ts/commit/235c5693580b96e6aa89da9b173c7d452acdfd1c) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla` checks `TLA.eventually`, `TLA.leadsTo` and `TLA.refines` in a program whose actions never change its state. It used to pass them without looking at any state.

- [#3665](https://github.com/aidenybai/tla-ts/pull/3665) [`3262354`](https://github.com/aidenybai/tla-ts/commit/32623549dfc968f0e5c962019040a4095c725d45) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla` checks a directory whose calls take, return or throw text such as `é` or `😀`. It used to stop with `tla-ts can't show a string of a character TLA+ strings lack`. A trace shows such a character by its code, as in `main.set('\\u00E9')`.

- [#3634](https://github.com/aidenybai/tla-ts/pull/3634) [`eb1e8d8`](https://github.com/aidenybai/tla-ts/commit/eb1e8d83068c90c64ac55c0bdff4b456bdf18013) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla` refuses a contract or a law whose assumptions no call meets in a directory and in a file that the entry re-exports, not only in the entry.

- [#3557](https://github.com/aidenybai/tla-ts/pull/3557) [`1e62f18`](https://github.com/aidenybai/tla-ts/commit/1e62f1819b349f58158df7eccf18bfdf55dc8124) Thanks [@aidenybai](https://github.com/aidenybai)! - Runs `URL` on Node 26.8 and later, with `fileURLToPath`, `pathToFileURL`, `urlToHttpOptions`, `domainToASCII` and `domainToUnicode` of `node:url`. The check used to stop at the first use of one of them. A host with characters outside ASCII still stops, by name.

- [#3559](https://github.com/aidenybai/tla-ts/pull/3559) [`53a4b5d`](https://github.com/aidenybai/tla-ts/commit/53a4b5d39e7c103485b6e730588dcf0f9e8a2f91) Thanks [@aidenybai](https://github.com/aidenybai)! - Runs `url.parse`, `url.format`, `url.resolve`, `url.resolveObject` and `url.Url` of `node:url` on Node 26.8 and later. The check used to stop at the first use of one of them.

- [#3549](https://github.com/aidenybai/tla-ts/pull/3549) [`c458ccd`](https://github.com/aidenybai/tla-ts/commit/c458ccd72f46a1210c8892f18a51fd3771ca0f7c) Thanks [@aidenybai](https://github.com/aidenybai)! - Runs `URLSearchParams`, both the global and the one from `node:url`. The check used to stop at its first use.

- [#3681](https://github.com/aidenybai/tla-ts/pull/3681) [`284a90e`](https://github.com/aidenybai/tla-ts/commit/284a90ecc6244c3aaf9c4625c236180153674be2) Thanks [@aidenybai](https://github.com/aidenybai)! - Explores two states whose `TLA.view` values differ only in a private field, a closure variable, a class or another part that a trace doesn't show. The check counted them as one state and could pass although an invariant fails in the second one. A view that returns a time from the host's clock inside a `Date` now stops the check, as a view that returns `Date.now()` does.

- [#3288](https://github.com/aidenybai/tla-ts/pull/3288) [`ee654ff`](https://github.com/aidenybai/tla-ts/commit/ee654ffb525f0ee51311eccc7489f04d9d5b0203) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks a large spec with a `VIEW` and temporal properties with the compiled search, when the `VIEW` is a tuple of the spec's variables. The interpreter starts the search and hands it over once enough states are queued, so a small spec costs what it did before. The compiled search now also compares functions, inside other functions, whose keys may be integers or model values.

- [#3569](https://github.com/aidenybai/tla-ts/pull/3569) [`9254346`](https://github.com/aidenybai/tla-ts/commit/92543463b85b42d0f51ce741f56d123cd0385c23) Thanks [@aidenybai](https://github.com/aidenybai)! - No longer reports a run where one read of `performance.now()` equals a time between two nanoseconds, such as `5.001953125`, which Node can't return in the first 24.8 days of a process.

- [#3445](https://github.com/aidenybai/tla-ts/pull/3445) [`30be0c8`](https://github.com/aidenybai/tla-ts/commit/30be0c8d0f9619e95290be8527e94e45299bb874) Thanks [@aidenybai](https://github.com/aidenybai)! - Proves programs that use all of `eventemitter3`, `superjson`, `qs`, `immer`, `cron-parser` and `semver` with `tla tlapm`. A proof can now run `URL`, a symbol's `description`, writes to an error's `stack` and the text of a TypeScript function. It also proves programs in which a package replaces an object that it made as it loaded. An error with a `code` from Node has a prototype of its own, as in Node.

## 0.0.33

### Patch Changes

- [#3530](https://github.com/aidenybai/tla-ts/pull/3530) [`d9e9a7c`](https://github.com/aidenybai/tla-ts/commit/d9e9a7c3f0d5cb250c90209ed1c105b3c891b9c2) Thanks [@aidenybai](https://github.com/aidenybai)! - Stops blaming correct code when a program calls a callback with an argument that tla-ts didn't list. The callback returned `undefined`, even where its type doesn't allow that, so `onValue(1000).x` failed the check. It now returns one of its own listed results. A callback that is a type predicate now tests every argument against its type.

- [#3520](https://github.com/aidenybai/tla-ts/pull/3520) [`0973501`](https://github.com/aidenybai/tla-ts/commit/0973501356f649f85329714f42b0ac155da9d4b7) Thanks [@aidenybai](https://github.com/aidenybai)! - Runs `-simulate`, `-generate` and `-dfid` on a TypeScript model that calls a function of node:util, node:stream, node:crypto or node:zlib, or `eval` with a string that the program builds. They stopped with "tla-ts can't", though a normal check ran the same model.

- [#3526](https://github.com/aidenybai/tla-ts/pull/3526) [`8c74158`](https://github.com/aidenybai/tla-ts/commit/8c741580e4b70b7850fc7f23e76ad0b6560f5d04) Thanks [@aidenybai](https://github.com/aidenybai)! - Loads a CommonJS package that Rollup, TypeScript or Babel built with an import of node:http, node:https, node:url or another module of Node that tla-ts only stands in for. The check stopped at `"default" in http` or `http.__esModule` when the package loaded.

- [#3527](https://github.com/aidenybai/tla-ts/pull/3527) [`62b2699`](https://github.com/aidenybai/tla-ts/commit/62b269968b71e258d420271c42163dbda3637541) Thanks [@aidenybai](https://github.com/aidenybai)! - Runs Node's punycode in a package under node_modules that requires it, so a check loads node-fetch 2, whatwg-url and tr46. Where Node prints its deprecation warning, such as in the program's own files, the check still stops.

- [#3487](https://github.com/aidenybai/tla-ts/pull/3487) [`1df0307`](https://github.com/aidenybai/tla-ts/commit/1df03072a8eeafb08ede80c1ba9121530cc4982c) Thanks [@aidenybai](https://github.com/aidenybai)! - Proves that nothing reads an endless counter faster on several workers. The workers now also take the proof's states where fewer states than workers wait. With 8 workers, the check of Effect's `Effect.ts` took 12 minutes instead of 20 in one pair of runs. It takes as long as before with 4 workers, which already shared its proof.

- [#3518](https://github.com/aidenybai/tla-ts/pull/3518) [`784a911`](https://github.com/aidenybai/tla-ts/commit/784a9112ac5698467ef47383b4c15ed1a4a09300) Thanks [@aidenybai](https://github.com/aidenybai)! - Starts faster when an invariant reaches a lot of code. A script that calls `gzipSync` once takes about 3 s less.

- [#3432](https://github.com/aidenybai/tla-ts/pull/3432) [`723bb80`](https://github.com/aidenybai/tla-ts/commit/723bb805f4821c0940647e3d5d0751e6a9ce0f92) Thanks [@aidenybai](https://github.com/aidenybai)! - Loads CommonJS files faster by running sloppy functions in the native engine. `ramda` takes about 19% less CPU to load.

- [#3529](https://github.com/aidenybai/tla-ts/pull/3529) [`9e8f05e`](https://github.com/aidenybai/tla-ts/commit/9e8f05e45cb7ce9e3f38a425f03b177d8e80f14b) Thanks [@aidenybai](https://github.com/aidenybai)! - Fixes slow checks with `-coverage`. Since 0.0.32, each step searched the whole new state for sets that aren't listed yet, and one small class took nine times as long to check.

- [#3483](https://github.com/aidenybai/tla-ts/pull/3483) [`f97628e`](https://github.com/aidenybai/tla-ts/commit/f97628e3a995edae351e141c98085f2f702ec4d6) Thanks [@aidenybai](https://github.com/aidenybai)! - Check a file faster when its functions return many values outside their declared types. The check of Effect's `Channel.ts` takes about 5% less CPU time.

- [#3519](https://github.com/aidenybai/tla-ts/pull/3519) [`8da0905`](https://github.com/aidenybai/tla-ts/commit/8da0905910dec930a64d7392811668752c20fcf9) Thanks [@aidenybai](https://github.com/aidenybai)! - Prints the trace of a violation much sooner where many steps lead out of the state before it and the states are large. Where a value of the violating state fails to evaluate, the trace now also prints what the steps before it print, as TLC does.

## 0.0.32

### Patch Changes

- [#3507](https://github.com/aidenybai/tla-ts/pull/3507) [`8341674`](https://github.com/aidenybai/tla-ts/commit/83416747029b1b3f2d17dc43de2f792eb50f4c5a) Thanks [@aidenybai](https://github.com/aidenybai)! - Decompresses Brotli with Node's `node:zlib`: `brotliDecompress`, `brotliDecompressSync`, `createBrotliDecompress` and `BrotliDecompress`, with dictionaries and parameters. Each stopped by name before.

- [#3514](https://github.com/aidenybai/tla-ts/pull/3514) [`1fc0ffc`](https://github.com/aidenybai/tla-ts/commit/1fc0ffcfa1e7d01c26a9078bc7ab13a9cf087350) Thanks [@aidenybai](https://github.com/aidenybai)! - Compresses Brotli with Node's `node:zlib` at qualities 4, 10 and 11: `brotliCompress`, `brotliCompressSync`, `createBrotliCompress` and `BrotliCompress`. Each stopped by name before. The other qualities still stop by name.

- [#3440](https://github.com/aidenybai/tla-ts/pull/3440) [`c4e0c44`](https://github.com/aidenybai/tla-ts/commit/c4e0c44a2d66a84167249dad154daa2be4cf7a22) Thanks [@aidenybai](https://github.com/aidenybai)! - Stops with a result, rather than on the heap limit, where a function returns a template literal of a counter that nothing else reads, as solid-js's `createUniqueId` does.

- [#3455](https://github.com/aidenybai/tla-ts/pull/3455) [`8671cea`](https://github.com/aidenybai/tla-ts/commit/8671cea7ef37e19b5f6d3d152f2efa5bb3fec349) Thanks [@aidenybai](https://github.com/aidenybai)! - Puts only the environment variables that a program reads into its compiled code. The compiled code of a program that uses `process` changes once, and then stays the same when other variables change. A program that lists all of `process.env` still gets every variable.

- [#3508](https://github.com/aidenybai/tla-ts/pull/3508) [`58ee395`](https://github.com/aidenybai/tla-ts/commit/58ee3950d7d5dc6857347ee3f1fa473ae96ee0be) Thanks [@aidenybai](https://github.com/aidenybai)! - `-coverage` now counts the comparisons TLC makes when it sorts a function's keys, where a filter or `DOMAIN` returned keys such as `SUBSET S`.

- [#3509](https://github.com/aidenybai/tla-ts/pull/3509) [`920fbd1`](https://github.com/aidenybai/tla-ts/commit/920fbd1b11ef0f0259f9cc9f9a8ddbbceb145528) Thanks [@aidenybai](https://github.com/aidenybai)! - Check a model faster when a step calls a function of node:util, node:stream, node:crypto or node:zlib. tla-ts no longer runs that step a second time before it compiles the library in.

- [#3515](https://github.com/aidenybai/tla-ts/pull/3515) [`4af83d5`](https://github.com/aidenybai/tla-ts/commit/4af83d5f263696a3b862f1979bcce870f9ffbf00) Thanks [@aidenybai](https://github.com/aidenybai)! - Runs `setInterval` and `clearInterval` in a program that runs once, such as a script or a test, until the program clears the interval. A model that starts an interval still stops, and the message now says why.

- [#3472](https://github.com/aidenybai/tla-ts/pull/3472) [`8d9e6f5`](https://github.com/aidenybai/tla-ts/commit/8d9e6f55d45fe03ce0b78655483aab0616082656) Thanks [@aidenybai](https://github.com/aidenybai)! - Runs the promise jobs and timers that an action queues before it throws. Before, the check and the proof dropped them, and could pass an invariant that they break.

- [#3499](https://github.com/aidenybai/tla-ts/pull/3499) [`e183b16`](https://github.com/aidenybai/tla-ts/commit/e183b1672145a3fecafc4882d29f91e3d57d427b) Thanks [@aidenybai](https://github.com/aidenybai)! - Prints a note when an action sets a timer, calls `setImmediate`, posts a message to a `MessagePort` or starts work in `node:zlib`. tla-ts runs that callback before the next action, so a check doesn't cover another action that runs first. The note names the function and its line. State counts and exit codes stay the same.

## 0.0.31

### Patch Changes

- [#3289](https://github.com/aidenybai/tla-ts/pull/3289) [`cfc29d7`](https://github.com/aidenybai/tla-ts/commit/cfc29d71fcf252189dcb895db2af9b2c3eef8e3c) Thanks [@aidenybai](https://github.com/aidenybai)! - Asks nothing as it prints the trace of a violation with an `ALIAS` that uses `PickSuccessor`, unless a constraint excludes the last state, and names the action in the question that a simulation asks.

- [#3443](https://github.com/aidenybai/tla-ts/pull/3443) [`1cd60a1`](https://github.com/aidenybai/tla-ts/commit/1cd60a1c78274ccdbfc95663e46c91ef34939590) Thanks [@aidenybai](https://github.com/aidenybai)! - An `ALIAS` now reads `TLCGet("level")'` as the next state's level, and reads the level, the action and `Trace` of a last state that leaves a variable unassigned, as TLC does.

- [#3474](https://github.com/aidenybai/tla-ts/pull/3474) [`1846b18`](https://github.com/aidenybai/tla-ts/commit/1846b18b72f7ff3b2b8e8eee4cff8f80e5bb3aa2) Thanks [@aidenybai](https://github.com/aidenybai)! - Counts the same comparisons as TLC under `-coverage` when a step applies or updates a function whose keys are sets, tuples or functions.

- [#3447](https://github.com/aidenybai/tla-ts/pull/3447) [`d3ee2ee`](https://github.com/aidenybai/tla-ts/commit/d3ee2eeed7672dc7f5b0e6ab495f9c2999a5b88b) Thanks [@aidenybai](https://github.com/aidenybai)! - Names the array limit when a TypeScript or JavaScript check needs a set or sequence of more than 134,217,728 elements. It printed TLC's "Java heap space", which reads as a memory failure. TLA+ specs keep TLC's message.

- [#3468](https://github.com/aidenybai/tla-ts/pull/3468) [`ab6200f`](https://github.com/aidenybai/tla-ts/commit/ab6200fce13b9e230507af8d70e0ea4b32f6d2c1) Thanks [@aidenybai](https://github.com/aidenybai)! - Fixes a false proof of programs that tell an async or generator function from an ordinary one, such as by `constructor.name`. The proof took all three for ordinary functions.

- [#3427](https://github.com/aidenybai/tla-ts/pull/3427) [`3586232`](https://github.com/aidenybai/tla-ts/commit/3586232df809719f394c28bf6a1d8f9305d2ae67) Thanks [@aidenybai](https://github.com/aidenybai)! - Compiles TypeScript files that build many objects faster. tla-ts reads the values that a constructor call takes in one pass when it compares them with those of other calls.

- [#3471](https://github.com/aidenybai/tla-ts/pull/3471) [`051e470`](https://github.com/aidenybai/tla-ts/commit/051e470027831fb3ea88bb5b1fe2492d043e0319) Thanks [@aidenybai](https://github.com/aidenybai)! - Fixes a false proof of programs that read the `length` or `name` of one of JavaScript's own functions, such as `Object.keys.length`, or that compare two names of one function.

- [#3267](https://github.com/aidenybai/tla-ts/pull/3267) [`d3c81fd`](https://github.com/aidenybai/tla-ts/commit/d3c81fd379e414ef34aeac6e74fd2b5d11be39ae) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks a TypeScript program on Node's own globals when you call tla-ts from code that has added, removed or replaced some, such as a test framework, a polyfill or fake timers. Before, the program saw the changed globals, and its verdict could change with them.

  The CLI and the library also follow a file in `NODE_OPTIONS` or `--require` that replaces a global, such as `fetch`. Before, both kept the global that tla-ts was built with.

- [#3439](https://github.com/aidenybai/tla-ts/pull/3439) [`30ec407`](https://github.com/aidenybai/tla-ts/commit/30ec4072cd00ce28a816b7367a3a388d04077d61) Thanks [@aidenybai](https://github.com/aidenybai)! - Shows in a trace how two stored times from the host's clock compare, such as "Date.now() read 2, below Date.now() read 1". A trace now names a stored time by its read even when the state holds only one.

- [#3478](https://github.com/aidenybai/tla-ts/pull/3478) [`72cf2bb`](https://github.com/aidenybai/tla-ts/commit/72cf2bb4ff60fda5a56fba5eb19452d74fc5e979) Thanks [@aidenybai](https://github.com/aidenybai)! - Tests an `AbortController` with `instanceof AbortController`, where the model check stopped before.

- [#3504](https://github.com/aidenybai/tla-ts/pull/3504) [`b9f4549`](https://github.com/aidenybai/tla-ts/commit/b9f45497bba37302329ad0e269e83968d0ac6014) Thanks [@aidenybai](https://github.com/aidenybai)! - Runs `-dfid` on a large TypeScript program. tla-ts gave such a program four workers by default and then stopped, because a depth-first search takes one.

- [#3209](https://github.com/aidenybai/tla-ts/pull/3209) [`5e8ff3a`](https://github.com/aidenybai/tla-ts/commit/5e8ff3ac103f2d1c133aac0c3af7ddcbc862206b) Thanks [@aidenybai](https://github.com/aidenybai)! - Stop `find` and `findIndex` at the element that matches, as JavaScript does, where a TypeScript program's steps and checks run natively. A callback that would overflow the stack on a later element no longer ends the check with an error.

- [#3453](https://github.com/aidenybai/tla-ts/pull/3453) [`95d3e3b`](https://github.com/aidenybai/tla-ts/commit/95d3e3b7082a260688dc062411a3d2605b55ba30) Thanks [@aidenybai](https://github.com/aidenybai)! - `TLCGet("diameter")` and `TLCGet("stats").diameter` now read as 1 in a `POSTCONDITION` when the search keeps no initial state, as in TLC. They read as 0 before.

- [#3498](https://github.com/aidenybai/tla-ts/pull/3498) [`d76e5d8`](https://github.com/aidenybai/tla-ts/commit/d76e5d86ee1ea4769d1040fa861c702dbb44985c) Thanks [@aidenybai](https://github.com/aidenybai)! - With `-coverage`, `-simulate` and `-generate` now count the comparisons between the states of a violation's trace as often as TLC does. The counts were off when a step replaced a tuple or a record with a function.

- [#3436](https://github.com/aidenybai/tla-ts/pull/3436) [`469fcc4`](https://github.com/aidenybai/tla-ts/commit/469fcc4eb2665f6025e01ddba5205705a223c37e) Thanks [@aidenybai](https://github.com/aidenybai)! - Stop a check at `maxHeapObjects` in code that can suspend at an `await` or a `yield`, and in sloppy functions.

- [#3488](https://github.com/aidenybai/tla-ts/pull/3488) [`93cd070`](https://github.com/aidenybai/tla-ts/commit/93cd0705c3756b7e980b747bc7c4b70f68330f66) Thanks [@aidenybai](https://github.com/aidenybai)! - Say when a function returns a value outside a return type that names a type parameter. The note gives the type that the check used for the parameter. `-checkTypes` fails there.

- [#3459](https://github.com/aidenybai/tla-ts/pull/3459) [`5ca8f90`](https://github.com/aidenybai/tla-ts/commit/5ca8f90d4de936624ca707198ce9eb7cdb44ca46) Thanks [@aidenybai](https://github.com/aidenybai)! - In a run of several files, a file that fills Node's heap no longer ends the run. tla-ts leaves out the function that filled the heap, or stops at that file, and then checks the later files. Before, it skipped them without a note.

- [#3502](https://github.com/aidenybai/tla-ts/pull/3502) [`8f600e5`](https://github.com/aidenybai/tla-ts/commit/8f600e5bd40d6e9ef064ad91abfdcece74fdfc11) Thanks [@aidenybai](https://github.com/aidenybai)! - Ends the check of a small model whose counter goes through a helper, such as `count = next(count)` where `next` adds 1, when nothing reads the number. It used to count until the heap was full and stop with exit code 255. tla-ts now names the counter and exits with 0.

- [#3500](https://github.com/aidenybai/tla-ts/pull/3500) [`0755024`](https://github.com/aidenybai/tla-ts/commit/075502427a44c9d8fd4655add0c1c05967fc8d59) Thanks [@aidenybai](https://github.com/aidenybai)! - A proof now reads the `code` of an error that Node's own functions throw, such as `ERR_OUT_OF_RANGE` from `Buffer.alloc(-1)`. Before, it read `undefined`, so it could prove a claim that is false in Node.

- [#3303](https://github.com/aidenybai/tla-ts/pull/3303) [`3fdf036`](https://github.com/aidenybai/tla-ts/commit/3fdf036789e80fa5a9c44cff9a4deb467345bc4b) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks TypeScript with nested async calls faster. Each layer of `await` nearly doubled the work of a call, and now adds the same small amount.

- [#3467](https://github.com/aidenybai/tla-ts/pull/3467) [`bbd5ec0`](https://github.com/aidenybai/tla-ts/commit/bbd5ec0ac78724e8d8f844b6bfd3d2ea42634c78) Thanks [@aidenybai](https://github.com/aidenybai)! - Ends the check of a small model that counts up for ever, such as one that only runs `store.count++`, when nothing reads the number. It used to count until the heap was full and stop with exit code 255. tla-ts now names the counter and exits with 0, as it already did for larger programs.

- [#3491](https://github.com/aidenybai/tla-ts/pull/3491) [`f17eef1`](https://github.com/aidenybai/tla-ts/commit/f17eef106d5f06aab0d2e076fe06807a80da1437) Thanks [@aidenybai](https://github.com/aidenybai)! - Resolve a mapped type such as `Partial<T>` for the type that a check gives `T`. A function that returns a number as `Partial<T>` no longer gets a false note, or a failure with `-checkTypes`. TLA-ts now also checks the fields of `Partial`, `Required`, `Readonly`, `Pick`, `Omit` and `Record` types.

- [#3285](https://github.com/aidenybai/tla-ts/pull/3285) [`65aca52`](https://github.com/aidenybai/tla-ts/commit/65aca5238b634667e1e5f4d9e3c7616c29c0fdbd) Thanks [@aidenybai](https://github.com/aidenybai)! - Check a spec faster when it compares a sequence, function, tuple or set with a model value, as in `x = NIL`. Such a comparison no longer makes tla-ts restart the search on its slower evaluator.

- [#3470](https://github.com/aidenybai/tla-ts/pull/3470) [`dd3e0d0`](https://github.com/aidenybai/tla-ts/commit/dd3e0d0a6e86fba10dd47f30bf4952eb65b47aef) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks a loop in an async function or a generator faster when nothing in the loop awaits or yields. tla-ts now runs the whole loop as native code instead of evaluating each turn.

- [#3430](https://github.com/aidenybai/tla-ts/pull/3430) [`69b792d`](https://github.com/aidenybai/tla-ts/commit/69b792dcd9ee83720ec19f49581b18cb08f6d7f9) Thanks [@aidenybai](https://github.com/aidenybai)! - Starts checks of functions with many object arguments faster.

- [#3431](https://github.com/aidenybai/tla-ts/pull/3431) [`6353cf4`](https://github.com/aidenybai/tla-ts/commit/6353cf4008a4d406434e0e88677c96bd6f427fe0) Thanks [@aidenybai](https://github.com/aidenybai)! - Keeps the pool that Node takes small Buffers from out of the state on Node 26.0.0 to 26.7.0. An action that made a small Buffer there gave up to 8,192 states instead of 2, and an invariant that made one stopped.

- [#3214](https://github.com/aidenybai/tla-ts/pull/3214) [`949f1cf`](https://github.com/aidenybai/tla-ts/commit/949f1cf7fce3724bdbba5723d1a2cd4eab610a88) Thanks [@aidenybai](https://github.com/aidenybai)! - Compiles TypeScript faster when its types hold themselves. Finding the values of such types took most of the compile of Effect's largest files. tla-ts now lists a type once for each set of outer types that changes the list.

- [#3442](https://github.com/aidenybai/tla-ts/pull/3442) [`d315613`](https://github.com/aidenybai/tla-ts/commit/d315613e7345b3c35f7a8562c9722cc951acab66) Thanks [@aidenybai](https://github.com/aidenybai)! - Creates the unit cache with access for its owner only.

- [#3494](https://github.com/aidenybai/tla-ts/pull/3494) [`9e54615`](https://github.com/aidenybai/tla-ts/commit/9e5461560f8b24ab7b1f49b767fadf8bf1625989) Thanks [@aidenybai](https://github.com/aidenybai)! - Accept a primitive for an object type that names a type parameter. A program that passes a string as `Iterable<T>`, `ArrayLike<T>` or `{ length: T }` no longer fails with `-checkTypes`.

- [#3429](https://github.com/aidenybai/tla-ts/pull/3429) [`71311cc`](https://github.com/aidenybai/tla-ts/commit/71311cc1afceea22be0be455e39df85d9e72fab6) Thanks [@aidenybai](https://github.com/aidenybai)! - Reads `process.domain` as `null`, as Node does until a program loads the `domain` module. `asap` reads it before each flush, so callbacks and async filters of `nunjucks` stopped. A write to `process.domain` and the `domain` module still stop.

- [#3450](https://github.com/aidenybai/tla-ts/pull/3450) [`6680797`](https://github.com/aidenybai/tla-ts/commit/6680797ceb4985547298d78bdd964001f1910d00) Thanks [@aidenybai](https://github.com/aidenybai)! - Gives `setTimeout` and `setImmediate` their `util.promisify.custom` property, as Node does. Reading it gave `undefined` in a program that didn't use `util.promisify`.

- [#3486](https://github.com/aidenybai/tla-ts/pull/3486) [`0b532aa`](https://github.com/aidenybai/tla-ts/commit/0b532aa7e89ac58d3f0b87fbcb635400ad5598d5) Thanks [@aidenybai](https://github.com/aidenybai)! - Proves programs that read `process.platform`, whose value is the one that Node gives where the proof runs.

- [#3295](https://github.com/aidenybai/tla-ts/pull/3295) [`8ce119e`](https://github.com/aidenybai/tla-ts/commit/8ce119ef5bcc3376ffb0e75af518f859b821c715) Thanks [@aidenybai](https://github.com/aidenybai)! - Calls a function that a file only re-exports, such as valibot's `any()` through `export *`, to build the values of another export's parameter.

- [#3265](https://github.com/aidenybai/tla-ts/pull/3265) [`3bd292b`](https://github.com/aidenybai/tla-ts/commit/3bd292bdb5cc630e287a41f8cf60ae94c2c962c7) Thanks [@aidenybai](https://github.com/aidenybai)! - Reports the error that a program throws after it replaces a built-in, such as `Object.assign = () => { throw new Error("replaced"); }` in a CommonJS file, or `const target = Object; target.assign = …` in a module. Before, tla-ts dropped a call to the built-in whose result nothing used, so the check passed.

- [#3437](https://github.com/aidenybai/tla-ts/pull/3437) [`c29c861`](https://github.com/aidenybai/tla-ts/commit/c29c8611b343352ed7e8b13ddfd5f5a6ea2ee2af) Thanks [@aidenybai](https://github.com/aidenybai)! - Lets a program read the methods of `http.ServerResponse.prototype`, and use `instanceof` with a class of `fs`, `net`, `http` and the other modules that read the host. `compression` does both, so it stopped before it ran. It now compresses a response object that the program provides. Calling one of these methods, or creating a `ServerResponse`, still stops. Two names that are one function in Node, such as `net.connect` and `net.createConnection`, are now equal.

- [#3482](https://github.com/aidenybai/tla-ts/pull/3482) [`9c52b3a`](https://github.com/aidenybai/tla-ts/commit/9c52b3ac8d425a5a7b1f4cdf1d3beba0cd51241c) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks programs that make a `DOMException` or a subclass of it, by running Node's own source of the class.

- [#3296](https://github.com/aidenybai/tla-ts/pull/3296) [`fe7a6e3`](https://github.com/aidenybai/tla-ts/commit/fe7a6e3fd53ac36e1ab25af6ae68adf1215b4fa6) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks TypeScript and JavaScript in Jest and in Vitest's `vmThreads` and `vmForks` pools, where `compile()` failed on a file of a package without `"type": "module"`, and on any `import` in Jest.

- [#3481](https://github.com/aidenybai/tla-ts/pull/3481) [`28c3c7d`](https://github.com/aidenybai/tla-ts/commit/28c3c7da95d3a7296e6b5b8f78601f6ee8d87b71) Thanks [@aidenybai](https://github.com/aidenybai)! - Check a class whose constructor takes objects in much less memory. The starting objects now share the parts of the JavaScript heap that are equal.

- [#3322](https://github.com/aidenybai/tla-ts/pull/3322) [`64bc79e`](https://github.com/aidenybai/tla-ts/commit/64bc79ec894b64cf3fcc502cdf85a41a6e4331e3) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks temporal properties and fairness faster under `-coverage`. tla-ts now evaluates a liveness check once for each state or step unless the check adds to a cost in the coverage report. `SchedulingAllocator` in `tlaplus/Examples` takes 8 times fewer CPU instructions.

- [#3473](https://github.com/aidenybai/tla-ts/pull/3473) [`c15c425`](https://github.com/aidenybai/tla-ts/commit/c15c4251ae6a06e75484ea2cd003f38cc1076df9) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks a model with cheap steps faster on several workers. The search now measures how long it waits for its workers and expands the states itself while that takes longer than the steps.

- [#3463](https://github.com/aidenybai/tla-ts/pull/3463) [`0e477d9`](https://github.com/aidenybai/tla-ts/commit/0e477d90cdc0b640ab20534da62ea4ac00e4d3ac) Thanks [@aidenybai](https://github.com/aidenybai)! - Stops a check at once when a step runs a loop that only adds to an array for ever. Before, tla-ts found the loop, then ran the step again and never ended.

- [#3448](https://github.com/aidenybai/tla-ts/pull/3448) [`1dbe672`](https://github.com/aidenybai/tla-ts/commit/1dbe6726e8dd2c9785d85e3ac721868a299afd65) Thanks [@aidenybai](https://github.com/aidenybai)! - `-simulate` now keeps the real `TLCGet("level")` of a state that repeats the one before it, after an invariant or a constraint reads `Trace`. It read as 0 before.

- [#3444](https://github.com/aidenybai/tla-ts/pull/3444) [`dd88117`](https://github.com/aidenybai/tla-ts/commit/dd88117edbdf25fa11d021f11b8263f281312926) Thanks [@aidenybai](https://github.com/aidenybai)! - Runs `node:timers` and `node:timers/promises`, and `util.promisify` of `setTimeout` and `setImmediate`. A program that used them stopped. `setInterval` of `timers/promises` and the option `ref: false` still stop.

- [#3496](https://github.com/aidenybai/tla-ts/pull/3496) [`4315593`](https://github.com/aidenybai/tla-ts/commit/43155931680bedadfc87d00b32bd191d8bc1431c) Thanks [@aidenybai](https://github.com/aidenybai)! - Fixes a crash when one process checks several programs and a later program uses a runtime operator that the earlier ones didn't.

- [#3462](https://github.com/aidenybai/tla-ts/pull/3462) [`d8962db`](https://github.com/aidenybai/tla-ts/commit/d8962dbe2bc2070dde79dffcdbdf78319bbeac20) Thanks [@aidenybai](https://github.com/aidenybai)! - Fixes an outdated hash that a check on several workers could give a state after a clock time in it was renumbered. No check is known to report a different result because of it.

- [#3457](https://github.com/aidenybai/tla-ts/pull/3457) [`7d69600`](https://github.com/aidenybai/tla-ts/commit/7d696009fddbd5502aa802d631f791da254deca7) Thanks [@aidenybai](https://github.com/aidenybai)! - Takes each order in which Node can finish zlib's work among timers, immediates and other zlib work. A program with two pending `gzip` calls stopped. A trace names the order that a step took in the row `task order`.

## 0.0.30

### Patch Changes

- [#3421](https://github.com/aidenybai/tla-ts/pull/3421) [`86e5fcc`](https://github.com/aidenybai/tla-ts/commit/86e5fccdce5ce449d5000cef003a7306be2309e0) Thanks [@aidenybai](https://github.com/aidenybai)! - Takes each way where a `switch`, `includes`, `indexOf`, `lastIndexOf`, `Object.is`, a `Map` or a `Set` compares a time from `Date.now()` or `performance.now()`.

- [#3422](https://github.com/aidenybai/tla-ts/pull/3422) [`1eab62a`](https://github.com/aidenybai/tla-ts/commit/1eab62a1cf7b517fc338b7248f539dc978409272) Thanks [@aidenybai](https://github.com/aidenybai)! - Counts the same comparisons as TLC under `-coverage` when `\cup`, `\cap`, `\` or a product reads a filter over a set that mixes tuples with functions.

- [#3423](https://github.com/aidenybai/tla-ts/pull/3423) [`9ca384b`](https://github.com/aidenybai/tla-ts/commit/9ca384b49216eabe589de440af87fc87a70cdaf1) Thanks [@aidenybai](https://github.com/aidenybai)! - Runs `gzip`, `gunzip`, `deflate`, `inflate`, `unzip` and the CRCs of Node's `zlib`, at once, with callbacks and as streams. Two of zlib's calls that are pending together stop, because Node can finish them in either order. Brotli, Zstandard and ZIP archives still stop. This needs Node 26. Before 26.14, `reset()` stops, because it works differently there. A Node built on the system's zlib stops too, because its compressed bytes can differ. On Node 22 and 24, `zlib` stops as before.

- [#3368](https://github.com/aidenybai/tla-ts/pull/3368) [`6f56f71`](https://github.com/aidenybai/tla-ts/commit/6f56f7188d0c50826641112ba9c9b8a0e0c09c08) Thanks [@aidenybai](https://github.com/aidenybai)! - Ends a check of a throttle, a rate limiter or a step that times itself. Before, each step made a new state whose times an earlier state already allowed, so the check never ended. A check of any model that stores a time from `Date.now()` or `performance.now()` can now report fewer states.

- [#3394](https://github.com/aidenybai/tla-ts/pull/3394) [`a715146`](https://github.com/aidenybai/tla-ts/commit/a715146e34467d45c34ed6310a033e06f52a0082) Thanks [@aidenybai](https://github.com/aidenybai)! - Ends a check early again where a counter that nothing reads is 2^30 or more, such as `store.count++` from 3000000000. A counter within 500,000 of 2^53 doesn't end the check early, as `++` stops changing it there.

## 0.0.29

### Patch Changes

- [#3424](https://github.com/aidenybai/tla-ts/pull/3424) [`ffac9cc`](https://github.com/aidenybai/tla-ts/commit/ffac9cc3b822df7893cadb229d371a2ec4d6387b) Thanks [@aidenybai](https://github.com/aidenybai)! - Matches TLC where an action generates more successors than `-maxSetSize` allows, or leaves a variable unassigned in one of them: the error, the state counts and the `-coverage` counts are now the same.

- [#3397](https://github.com/aidenybai/tla-ts/pull/3397) [`4de9f3c`](https://github.com/aidenybai/tla-ts/commit/4de9f3c7763af1f9065676151cd0540ceb21e99c) Thanks [@aidenybai](https://github.com/aidenybai)! - Searches a `Buffer` from an offset such as 1.7 where Node does, so `Buffer.from("abcabc").indexOf("b", 1.7)` is 1. An end of `Infinity` stops, because Node's result depends on the processor.

- [#3413](https://github.com/aidenybai/tla-ts/pull/3413) [`e8e4651`](https://github.com/aidenybai/tla-ts/commit/e8e46519dce892603f42bbaa479291a3e1f38bd9) Thanks [@aidenybai](https://github.com/aidenybai)! - Prints a record's fields in TLC's order when `PrintT` or `TLCFP` reads a filter that TLC has already evaluated, such as after `Cardinality(W) = 0`.

- [#3417](https://github.com/aidenybai/tla-ts/pull/3417) [`294ad3a`](https://github.com/aidenybai/tla-ts/commit/294ad3a0d98d8742a7fa56ccf00859f0bb87b368) Thanks [@aidenybai](https://github.com/aidenybai)! - Counts an initial state that leaves a variable unassigned in the `-coverage` of `Init`, as TLC does under `-dfid`, `-simulate` and `-generate`.

- [#3415](https://github.com/aidenybai/tla-ts/pull/3415) [`deaa74a`](https://github.com/aidenybai/tla-ts/commit/deaa74af82c919bb73df5b0ec76ae03420aef45c) Thanks [@aidenybai](https://github.com/aidenybai)! - Skips an exported function whose loop never ends when you check several files, as it does for one file. Before, `tla-ts loop.ts other.ts` stopped `loop.ts` with a `TlaEndlessLoopError` and checked none of its functions.

- [#3419](https://github.com/aidenybai/tla-ts/pull/3419) [`48c1eda`](https://github.com/aidenybai/tla-ts/commit/48c1edaa3342c5c60ecf409e9b59d7345cb2827a) Thanks [@aidenybai](https://github.com/aidenybai)! - Counts what `IsFiniteSet` draws from a `SUBSET` whose base fails, as TLC does with `-coverage`.

- [#3419](https://github.com/aidenybai/tla-ts/pull/3419) [`48c1eda`](https://github.com/aidenybai/tla-ts/commit/48c1edaa3342c5c60ecf409e9b59d7345cb2827a) Thanks [@aidenybai](https://github.com/aidenybai)! - Counts the comparisons of tuples with functions in a product or a function over a filtered set, as TLC does with `-coverage`.

- [#3405](https://github.com/aidenybai/tla-ts/pull/3405) [`412ad4f`](https://github.com/aidenybai/tla-ts/commit/412ad4faf58b98a09ca76ce87ffad1da84c27e77) Thanks [@aidenybai](https://github.com/aidenybai)! - Names the Node release to use when a check stops at a built-in module that a newer Node runs. On Node 24, `Buffer`, `util`, `stream` and `crypto` stop with a message that ends in, for example, "(use Node 26.11 or later)".

- [#3412](https://github.com/aidenybai/tla-ts/pull/3412) [`b25f97c`](https://github.com/aidenybai/tla-ts/commit/b25f97cbd4a978a661ddd9bd2e7bb9bba8e31996) Thanks [@aidenybai](https://github.com/aidenybai)! - Prints a record's fields in TLC's order after a filter such as `{x \in ({r} \X {1, 2}) \X {1} : P(x)}` reads the record from a product inside a product.

- [#3404](https://github.com/aidenybai/tla-ts/pull/3404) [`cbc2135`](https://github.com/aidenybai/tla-ts/commit/cbc2135f704bda87c46f1f45ca799953900701c7) Thanks [@aidenybai](https://github.com/aidenybai)! - Runs `Buffer` as the Node 26 release that runs tla-ts does. Before 26.15, base64 and hex text with a character above U+00FF decodes to other bytes, and before 26.11, a UTF-16 search from an odd offset starts one byte earlier. On 26.0.0, `indexOf`, `lastIndexOf` and `includes` stop. On Node 22 and 24, any use of `Buffer` stops with an error that names it. Before, common calls on Node 22 gave wrong results.

- [#3409](https://github.com/aidenybai/tla-ts/pull/3409) [`5904582`](https://github.com/aidenybai/tla-ts/commit/59045829b6bbf259a550f3cfd6c2bcb7e9def07f) Thanks [@aidenybai](https://github.com/aidenybai)! - Stops passing a program wrongly when a number grows for ever and an invariant such as `count + 1 - 1 === count` fails only once the number is large enough to round. A comparison of two copies of a growing number now ends the shortcut that skipped those states, so such a program may stop at a limit where it passed before.

- [#3411](https://github.com/aidenybai/tla-ts/pull/3411) [`6f8073c`](https://github.com/aidenybai/tla-ts/commit/6f8073c37270d8f71846075d349257f08ad16d60) Thanks [@aidenybai](https://github.com/aidenybai)! - A project that turns `strictNullChecks` off no longer fails `-checkTypes` for code that TypeScript accepts, such as a function that returns `null` as a `number`. The flag prints a note and checks no type of the program. A run without the flag no longer compares its return types.

- [#3418](https://github.com/aidenybai/tla-ts/pull/3418) [`1d559d3`](https://github.com/aidenybai/tla-ts/commit/1d559d383718a04674c77eb96a33c9bd998b1ed8) Thanks [@aidenybai](https://github.com/aidenybai)! - Counts lazy functions as TLC does when an initial state fails under `-dfid` with `-coverage`, and reports an incomplete initial state that follows the failing one.

- [#3406](https://github.com/aidenybai/tla-ts/pull/3406) [`ccbeebc`](https://github.com/aidenybai/tla-ts/commit/ccbeebc178d8cdaac01f221aba192c62e57d6db7) Thanks [@aidenybai](https://github.com/aidenybai)! - Stops by name at `util.getSystemErrorMap` and `util.getSystemErrorMessage`. Before, tla-ts reported a `TypeError` that Node doesn't throw.

## 0.0.28

### Patch Changes

- [#3380](https://github.com/aidenybai/tla-ts/pull/3380) [`fe01e36`](https://github.com/aidenybai/tla-ts/commit/fe01e3634cc2ee05b95a60ad5f4742751edf7cfc) Thanks [@aidenybai](https://github.com/aidenybai)! - Shows a time from `Date.now()` or `performance.now()` in a trace as the times it can be, such as "a time from Date.now() of 101 or more". A state with two times names each by its read, such as "Date.now() read 2". Before, the trace printed the whole heap instead of the variables.

- [#3376](https://github.com/aidenybai/tla-ts/pull/3376) [`ac54e8e`](https://github.com/aidenybai/tla-ts/commit/ac54e8ec4d30917fd0cb6bc9f848131af972a955) Thanks [@aidenybai](https://github.com/aidenybai)! - Checking a class with many starting objects is faster. A model with about 2,600 of them takes about a quarter of the time.

- [#3386](https://github.com/aidenybai/tla-ts/pull/3386) [`a652bf0`](https://github.com/aidenybai/tla-ts/commit/a652bf0607fe64565db5c7d2b4cb0d16cc4676ba) Thanks [@aidenybai](https://github.com/aidenybai)! - Accepts a filter over a large `SUBSET`, such as `{s \in SUBSET (1..40) : TRUE}`, with `-coverage` where TLC does. The check reported an overflow before.

- [#3377](https://github.com/aidenybai/tla-ts/pull/3377) [`16cf035`](https://github.com/aidenybai/tla-ts/commit/16cf035cc1f643a103eca6099bdffd224fa6aff8) Thanks [@aidenybai](https://github.com/aidenybai)! - List the domain of a function over a product faster by checking once whether it is sorted.

- [#3383](https://github.com/aidenybai/tla-ts/pull/3383) [`646de44`](https://github.com/aidenybai/tla-ts/commit/646de4452599f66ab288421579618e6a6ef88421) Thanks [@aidenybai](https://github.com/aidenybai)! - Stops at `maxHeapObjects` where `eval` runs a loop itself, and runs that loop faster.

- [#3387](https://github.com/aidenybai/tla-ts/pull/3387) [`475a2b6`](https://github.com/aidenybai/tla-ts/commit/475a2b636726e49d4967c927d8e07780ac7c1cc9) Thanks [@aidenybai](https://github.com/aidenybai)! - Prints a record in TLC's field order after `Cardinality(S)` and a filter or `\` read the same set `S`.

- [#3379](https://github.com/aidenybai/tla-ts/pull/3379) [`083828e`](https://github.com/aidenybai/tla-ts/commit/083828e194498905060f12643e5b9d724b36242a) Thanks [@aidenybai](https://github.com/aidenybai)! - Never takes a time from `Date.now()` to equal a fraction of a millisecond, such as in `Date.now() === 0.5`.

- [#3378](https://github.com/aidenybai/tla-ts/pull/3378) [`69afdc0`](https://github.com/aidenybai/tla-ts/commit/69afdc0b1b15d3ff30a828eba58e1a90ad0fb9f5) Thanks [@aidenybai](https://github.com/aidenybai)! - Reports the error that TLC reports when it can't sort the keys of a function such as `[e \in ({{2, "s"}} \X {1, 2}) |-> 1]`. The check passed before. A record that two of the keys share now prints its fields in TLC's order too.

- [#3369](https://github.com/aidenybai/tla-ts/pull/3369) [`b57cee1`](https://github.com/aidenybai/tla-ts/commit/b57cee1fa2ea1af658bf4fd8bdc291a74da7ee99) Thanks [@aidenybai](https://github.com/aidenybai)! - Runs Node's hashes, HMACs, secret keys and `timingSafeEqual` from `crypto`, so `jsonwebtoken` can sign and verify with HS256, HS384 and HS512. The digests are MD5, SHA-1, SHA-224, SHA-256, SHA-384 and SHA-512. Other digests, ciphers, signatures and PEM keys still stop. This needs Node 26.11.0 or a later release of Node 26. On another Node, `crypto` stops as before.

- [#3373](https://github.com/aidenybai/tla-ts/pull/3373) [`df5e9e5`](https://github.com/aidenybai/tla-ts/commit/df5e9e54db2ef8bdf1be2b4380090f579a6dd90f) Thanks [@aidenybai](https://github.com/aidenybai)! - A slow check of a file with several classes prints each of its notes once. It used to repeat them each time it left out one more class and started again.

- [#3375](https://github.com/aidenybai/tla-ts/pull/3375) [`f114118`](https://github.com/aidenybai/tla-ts/commit/f114118627e824691ede840da27aaa6e1f52e723) Thanks [@aidenybai](https://github.com/aidenybai)! - `-checkTypes` now checks what a returned promise settles to in functions that aren't `async`. Such a function could promise a `number` and settle to a string, and the check passed. A run without the flag names these functions in its note.

- [#3366](https://github.com/aidenybai/tla-ts/pull/3366) [`c4f6790`](https://github.com/aidenybai/tla-ts/commit/c4f67904a3113605a02b3b79f947648edb6516a5) Thanks [@aidenybai](https://github.com/aidenybai)! - Evaluates a function's body before it sorts a domain such as `S \X ([{1} -> {1}] \X T)`, so an error in the body is reported as in TLC.

## 0.0.27

### Patch Changes

- [#3365](https://github.com/aidenybai/tla-ts/pull/3365) [`72a144f`](https://github.com/aidenybai/tla-ts/commit/72a144f302f6a14e18bc5dc8aa41e2c751d6463f) Thanks [@aidenybai](https://github.com/aidenybai)! - Reads the type of a member that a package in the project's `types` adds to a built-in object, such as `Error.stackTraceLimit` from `@types/node`, when an imported function returns it. A check took the type as `any`, skipped each function that took it, and could pass on a file whose invariant fails.

- [#3361](https://github.com/aidenybai/tla-ts/pull/3361) [`b7f8890`](https://github.com/aidenybai/tla-ts/commit/b7f8890bd383fac1017b1f906309591ae78681c7) Thanks [@aidenybai](https://github.com/aidenybai)! - Check programs that use the `debug` package. A program can now list the names in `process.env`, copy it with a spread and read a variable's property descriptor. `tty.isatty` answers for the three standard streams. Writing to `process.env` still stops the check.

- [#3343](https://github.com/aidenybai/tla-ts/pull/3343) [`fdcaeb8`](https://github.com/aidenybai/tla-ts/commit/fdcaeb89093b559fe003149317a9f5274f1eee45) Thanks [@aidenybai](https://github.com/aidenybai)! - Keeps the fields of a record in written order, as TLC does, while a set literal holds a set such as `S \X T` or `SUBSET S` that nothing has read.

- [#3360](https://github.com/aidenybai/tla-ts/pull/3360) [`a31ab6c`](https://github.com/aidenybai/tla-ts/commit/a31ab6cdfe6d538d03ae2fe12a142b3c3de13259) Thanks [@aidenybai](https://github.com/aidenybai)! - Reports the same failing comparison as TLC when a product holds another product, as in `S \X (T \X U)`.

- [#3352](https://github.com/aidenybai/tla-ts/pull/3352) [`a851e90`](https://github.com/aidenybai/tla-ts/commit/a851e90d50e973ff8d2844ea6225c095013bfbfc) Thanks [@aidenybai](https://github.com/aidenybai)! - Runs Node's `stream` and `stream/promises` modules in a check on Node 26: `Readable`, `Writable`, `Duplex`, `Transform`, `pipeline`, `finished`, `compose` and the operators. A program that used them stopped with "tla-ts can't run Node's stream". It still does on Node 22 and 24, and a conversion to or from a web stream still stops.

- [#3263](https://github.com/aidenybai/tla-ts/pull/3263) [`1066286`](https://github.com/aidenybai/tla-ts/commit/1066286b118ae585cd2a0c498b4c3d68a5a5c1c0) Thanks [@aidenybai](https://github.com/aidenybai)! - Runs `Buffer` in a TypeScript or JavaScript check on every Node 26 release. A check that used `Buffer` stopped with "tla-ts can't run Node's buffer, which it doesn't model yet" on each release except 26.15.1.

- [#3372](https://github.com/aidenybai/tla-ts/pull/3372) [`43a25f6`](https://github.com/aidenybai/tla-ts/commit/43a25f657d399262b7306859ba35870e0a162853) Thanks [@aidenybai](https://github.com/aidenybai)! - Prints a class instance with a string `href` through Node's `util.inspect` and `util.format` on Node 26.0.0 to 26.13.1. A check there threw a `TypeError`, so a program that caught it got a wrong result, such as a false violation. An inspected `ArrayBuffer` now stops by name on these releases too. On Node 26.0.0, `util.types.isDataView` was missing, which broke `util.inspect` for most objects.

- [#3264](https://github.com/aidenybai/tla-ts/pull/3264) [`4303401`](https://github.com/aidenybai/tla-ts/commit/43034014ea438e57e418efaf303277107371becb) Thanks [@aidenybai](https://github.com/aidenybai)! - Keeps a function that a module uses only as a default in a destructured parameter or `catch` pattern, such as `make({ isFile = defaultIsFile })`. A TypeScript or JavaScript check of that module reported "defaultIsFile is not defined".

- [#3330](https://github.com/aidenybai/tla-ts/pull/3330) [`878f585`](https://github.com/aidenybai/tla-ts/commit/878f5858c11d25ea2224991dc9d0a0facda00e66) Thanks [@aidenybai](https://github.com/aidenybai)! - Prints the fields of a record in TLC's order after a quantifier, set or function reads a set such as `S \X T` or `[g : S]` that holds the record.

- [#3342](https://github.com/aidenybai/tla-ts/pull/3342) [`7c07bc3`](https://github.com/aidenybai/tla-ts/commit/7c07bc38d7083451c4ef8421e5dc8eee588c5077) Thanks [@aidenybai](https://github.com/aidenybai)! - Names the functions whose returned values tla-ts checks against their declared return types only with `-checkTypes`: those that read or write state, and class methods. Before, a wrong value from one of them passed without a word.

- [#3364](https://github.com/aidenybai/tla-ts/pull/3364) [`d0587b7`](https://github.com/aidenybai/tla-ts/commit/d0587b7a95c0324046c893d9154caf8fb8283730) Thanks [@aidenybai](https://github.com/aidenybai)! - Prints the same call stack and `-coverage` counts as TLC when a message prints a product whose elements can't be compared.

- [#3356](https://github.com/aidenybai/tla-ts/pull/3356) [`358fbe7`](https://github.com/aidenybai/tla-ts/commit/358fbe75039539b0c7026b06a7920663fded4367) Thanks [@aidenybai](https://github.com/aidenybai)! - Loop over a Map or a Set faster. Each step of a loop, a spread or a destructuring made an object that no program can see. It no longer does.

- [#3363](https://github.com/aidenybai/tla-ts/pull/3363) [`b58dd1a`](https://github.com/aidenybai/tla-ts/commit/b58dd1a166188b7cb157e1a39b5981aea1e9a1fc) Thanks [@aidenybai](https://github.com/aidenybai)! - Reports the same error as TLC with `-coverage` when one side of a `\cup` isn't a set.

- [#3355](https://github.com/aidenybai/tla-ts/pull/3355) [`719df40`](https://github.com/aidenybai/tla-ts/commit/719df408cf448decd421109bc4dc79f8c30c3045) Thanks [@aidenybai](https://github.com/aidenybai)! - Check programs that call listeners faster. A callback that returns nothing now returns at once instead of searching a table of its arguments. An event emitter whose listeners grow to 1,000 takes a third of the time.

## 0.0.26

### Patch Changes

- [#3143](https://github.com/aidenybai/tla-ts/pull/3143) [`27590b2`](https://github.com/aidenybai/tla-ts/commit/27590b22aefb2f293df0eb13a40486711964141c) Thanks [@aidenybai](https://github.com/aidenybai)! - Names the line of your file where an action throws, in a file whose JSX, enums or decorators tla-ts compiles first. Before, the line came from the compiled code.

- [#3011](https://github.com/aidenybai/tla-ts/pull/3011) [`5f8ef84`](https://github.com/aidenybai/tla-ts/commit/5f8ef84ed91a4181b90a4261d5377702a5fb1801) Thanks [@aidenybai](https://github.com/aidenybai)! - Treats a `const` object as state when a step changes it through another name, such as `const row = rows[index]; row.left -= 1`, a loop variable or a helper's parameter. Such a step may now call `process.exit()` or return a value, and traces show the object.

- [#3180](https://github.com/aidenybai/tla-ts/pull/3180) [`055abd1`](https://github.com/aidenybai/tla-ts/commit/055abd127496dd4bbef227e32f3ab1cf20cca9ff) Thanks [@aidenybai](https://github.com/aidenybai)! - Reject an expression whose operators have no order of precedence, such as `x % 2 + 1`, in `tla tlapm`, as `tla` and newer versions of tlapm do.

- [#3115](https://github.com/aidenybai/tla-ts/pull/3115) [`b9f798e`](https://github.com/aidenybai/tla-ts/commit/b9f798e167e1c59f4c688fa90f2ac55e7c0ef507) Thanks [@aidenybai](https://github.com/aidenybai)! - Starts a check of TypeScript or JavaScript without preparing JS.tla again on a Node other than the one that built the package, such as Node 24. A small check there runs about a fifth of the instructions that it did, and no longer prints a note about the wait.

- [#3085](https://github.com/aidenybai/tla-ts/pull/3085) [`c0c53df`](https://github.com/aidenybai/tla-ts/commit/c0c53dfcd845694c8919455a484a78a63842db74) Thanks [@aidenybai](https://github.com/aidenybai)! - `check()` finishes a model whose state the fast engine can't keep, such as one where two variables come to hold one object. It used to report an error where the command line answered.

- [#3114](https://github.com/aidenybai/tla-ts/pull/3114) [`adff64a`](https://github.com/aidenybai/tla-ts/commit/adff64a09ca29f9d8d9f6d248cfcaa8c3f13846b) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks a step that writes `stock[key]! -= 1`, or that sets or deletes the entry a `Map` loop visits, on the fast path.

- [#3169](https://github.com/aidenybai/tla-ts/pull/3169) [`304aa02`](https://github.com/aidenybai/tla-ts/commit/304aa023cd58128a243525a407fe1ea57bc1668e) Thanks [@aidenybai](https://github.com/aidenybai)! - An exported async function with no parameters that resolves to `false` now stops the run even when it doesn't read the module's state. Before, the run passed.

- [#3258](https://github.com/aidenybai/tla-ts/pull/3258) [`22b7ce4`](https://github.com/aidenybai/tla-ts/commit/22b7ce4908f43056c0b2b660296b90b1a2de19ae) Thanks [@aidenybai](https://github.com/aidenybai)! - Fixes hard proofs that tlapm proves and that tla-ts stopped proving. tla-ts sends the solver the same labels as tlapm again.

- [#3159](https://github.com/aidenybai/tla-ts/pull/3159) [`470fa10`](https://github.com/aidenybai/tla-ts/commit/470fa10f0c33536c554ab2f136db79e929fb5041) Thanks [@aidenybai](https://github.com/aidenybai)! - Fixes false theorems that `tla tlapm` and `prove()` proved with `PTL`. A step that holds only in the current state, such as one under `ASSUME NEW f \in {x}` with a variable `x`, no longer counts as true in every state.

- [#3283](https://github.com/aidenybai/tla-ts/pull/3283) [`a9fa42b`](https://github.com/aidenybai/tla-ts/commit/a9fa42bcd7fa659d4eb5a4afd3227ce8ff7e2b9f) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks of code that uses `Buffer` run faster. The step engine now runs the reads of a Buffer's memory itself, where it handed each one to the evaluator before.

- [#3321](https://github.com/aidenybai/tla-ts/pull/3321) [`1c8eb8d`](https://github.com/aidenybai/tla-ts/commit/1c8eb8d2e0e7430594f0fe3eaf7cf4ce4f5bd211) Thanks [@aidenybai](https://github.com/aidenybai)! - A check no longer finds a new state for each `Buffer.from` call. Node cuts small Buffers out of a shared pool, and the position in that pool was part of every state.

- [#3325](https://github.com/aidenybai/tla-ts/pull/3325) [`738d831`](https://github.com/aidenybai/tla-ts/commit/738d831633a81cc9f8e05a1737756a90ebea44bc) Thanks [@aidenybai](https://github.com/aidenybai)! - A Buffer made from base64 or hex text with characters that Node skips, such as line breaks, no longer counts as another state than an equal Buffer.

- [#3326](https://github.com/aidenybai/tla-ts/pull/3326) [`63827e8`](https://github.com/aidenybai/tla-ts/commit/63827e8c1ba094e72517ba414709846aa9f76b3b) Thanks [@aidenybai](https://github.com/aidenybai)! - `Buffer.allocUnsafe(8).writeUInt32BE(7)` and the other number writers no longer stop a check at uninitialized memory. A read of a byte that no write set still does.

- [#3095](https://github.com/aidenybai/tla-ts/pull/3095) [`848b3dc`](https://github.com/aidenybai/tla-ts/commit/848b3dc03b39542dee3a50067361cefd85c78d19) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks every import of a built-in module such as `node:process`, where a file has several of the same module. Before, only the last one counted. A program that Node rejects could pass if it read a name that tla-ts doesn't model through an earlier `import * as`, and a file with an `import type` after an import could stop with "tla-ts can't import".

- [#3293](https://github.com/aidenybai/tla-ts/pull/3293) [`8af6bc0`](https://github.com/aidenybai/tla-ts/commit/8af6bc0df1ada36e6a9a5c40f77a2b919a2b8165) Thanks [@aidenybai](https://github.com/aidenybai)! - Compiles a file faster when an export takes an untyped or `any` parameter. tla-ts looks through the package for calls of such an export, and now parses each file that makes one only once.

- [#3104](https://github.com/aidenybai/tla-ts/pull/3104) [`09fc361`](https://github.com/aidenybai/tla-ts/commit/09fc361208052243014c6ac507bec2d92a150ae9) Thanks [@aidenybai](https://github.com/aidenybai)! - Runs a TypeScript model's `try`, `catch` and `finally` statements, and its steps that call `process.exit()`, on the fast path.

- [#3096](https://github.com/aidenybai/tla-ts/pull/3096) [`c414dca`](https://github.com/aidenybai/tla-ts/commit/c414dcaf3af53b3f54831fcfe0fdf6da66064be7) Thanks [@aidenybai](https://github.com/aidenybai)! - A model where one function has a `catch`, or uses `instanceof` with an error class, now runs its other functions on the fast path. Before, one such function kept the whole model off it. A job queue with 3,085 states takes 2.1 s of CPU time instead of 6.0 s.

- [#3040](https://github.com/aidenybai/tla-ts/pull/3040) [`1509116`](https://github.com/aidenybai/tla-ts/commit/1509116e360bb29bc599a5d6a82c62e199da5b0e) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla -checkTypes` checks each value against the parameter types, return types and casts that your TypeScript code writes. It fails where a value is outside its type, and names the function, its arguments and the line.

- [#3208](https://github.com/aidenybai/tla-ts/pull/3208) [`ada4283`](https://github.com/aidenybai/tla-ts/commit/ada42830095fafd370afbd33a51a37c4fcd8d9ac) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks a class whose constructor takes arguments and whose methods call `console` or `structuredClone`.

- [#3101](https://github.com/aidenybai/tla-ts/pull/3101) [`5682744`](https://github.com/aidenybai/tla-ts/commit/56827441c060b7c6393f7893031f72af59fa10d6) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks an exported class up to 5 times faster. Its methods now run on the same fast path as a module's functions.

- [#3091](https://github.com/aidenybai/tla-ts/pull/3091) [`0bfda42`](https://github.com/aidenybai/tla-ts/commit/0bfda4248bcb360a81dce685bdfa3ae86b9eb069) Thanks [@aidenybai](https://github.com/aidenybai)! - Clicks the links of a React component and what they hold. After a click that leaves the page, tla-ts checks the invariants and fires no further event. Before, it never clicked them, so a bug in such a handler passed.

- [#3054](https://github.com/aidenybai/tla-ts/pull/3054) [`f2693b1`](https://github.com/aidenybai/tla-ts/commit/f2693b19158b75f3b64f981c5bb895777939cb21) Thanks [@aidenybai](https://github.com/aidenybai)! - A program whose imports compare the host's clock many times as they load, such as one that imports all of `lodash-es`, can now be checked. The check takes each way that the comparisons can go, and merges the ways that end in the same state after each module.

- [#3104](https://github.com/aidenybai/tla-ts/pull/3104) [`09fc361`](https://github.com/aidenybai/tla-ts/commit/09fc361208052243014c6ac507bec2d92a150ae9) Thanks [@aidenybai](https://github.com/aidenybai)! - Runs more of a TypeScript model's functions on the fast path: destructured and rest parameters, `Object.assign`, `Object.hasOwn`, `key in record` and `text.split(separator)`.

- [#3240](https://github.com/aidenybai/tla-ts/pull/3240) [`6faf1ee`](https://github.com/aidenybai/tla-ts/commit/6faf1ee0adc6bdc30d85f85c6a923ec8529f1b6a) Thanks [@aidenybai](https://github.com/aidenybai)! - Makes `compile()` faster on a file that imports many others. It parses each file once, where it parsed some files four times. It also reads a project that targets ES5 as Node does, where it rejected some names in the files it imports.

- [#3186](https://github.com/aidenybai/tla-ts/pull/3186) [`e00a4e1`](https://github.com/aidenybai/tla-ts/commit/e00a4e1b7739be33026bbbdd44ab0fbe0977a187) Thanks [@aidenybai](https://github.com/aidenybai)! - Gives a program every global of Node that it can read through `globalThis` by a computed name ([#2748](https://github.com/aidenybai/tla-ts/issues/2748)).

- [#3146](https://github.com/aidenybai/tla-ts/pull/3146) [`0185c32`](https://github.com/aidenybai/tla-ts/commit/0185c3251d488a572014a046776bc9a3bff5bc7b) Thanks [@aidenybai](https://github.com/aidenybai)! - Fix checks that stopped with "tla-ts can't call a function that its script names nowhere else". This happened when a program reached a method only through a computed name, such as `handlers[name](1)`.

- [#3045](https://github.com/aidenybai/tla-ts/pull/3045) [`7dfca95`](https://github.com/aidenybai/tla-ts/commit/7dfca95fba418e489ce4c7e626e79d07f2a18ac3) Thanks [@aidenybai](https://github.com/aidenybai)! - Runs `console.log` and the other methods of `console` that write, with objects and errors as arguments. Before, a check stopped where a program wrote an object. It still stops where Node runs the program's own code to format one, such as a custom inspect method.

- [#3151](https://github.com/aidenybai/tla-ts/pull/3151) [`cfd4cc7`](https://github.com/aidenybai/tla-ts/commit/cfd4cc76b29ad1ce697be39e677f166ea392ae7c) Thanks [@aidenybai](https://github.com/aidenybai)! - tla-ts now keeps a `const enum` that a file declares next to a re-export, where the project sets neither `isolatedModules` nor `verbatimModuleSyntax`. Before, the enum was missing when another file imported it, and the check stopped as the program loaded.

- [#3117](https://github.com/aidenybai/tla-ts/pull/3117) [`2b1f633`](https://github.com/aidenybai/tla-ts/commit/2b1f633399cad8929e112830614d252a1cc4a4e6) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks some specs up to 6 times faster: those that test membership in a named infinite set, such as `TxIDs == Nat \X Nat` or `Ts == Nat \ {0}`, or in an operator's set that is empty for some arguments, such as `Quorums(S)` for `S = {}`. One such test made the whole check run on the slower interpreter.

- [#3013](https://github.com/aidenybai/tla-ts/pull/3013) [`76b4c6c`](https://github.com/aidenybai/tla-ts/commit/76b4c6cb802294066c9a768f6fc9d1c7085fa4fa) Thanks [@aidenybai](https://github.com/aidenybai)! - Fixes a state count that was too high where a step declares a class and keeps an object of it. The check counted equal states as different ones, depending on what the program had made before the object.

- [#3166](https://github.com/aidenybai/tla-ts/pull/3166) [`1b4e17d`](https://github.com/aidenybai/tla-ts/commit/1b4e17d405dd1a8ff86f900ef8c8d693bddce9a0) Thanks [@aidenybai](https://github.com/aidenybai)! - With TLC 1.7.4 selected, a `-continue` run that finds a violation prints the depth and the average outdegree of the state graph, as TLC 1.7.4 does.

- [#2808](https://github.com/aidenybai/tla-ts/pull/2808) [`f435f91`](https://github.com/aidenybai/tla-ts/commit/f435f91edcff96cdc4d7d510bd7efa38b4e6db09) Thanks [@aidenybai](https://github.com/aidenybai)! - Adds a contract language in TypeScript. A `.tla.ts` file that imports `TLA` proves what each function of a module does, or holds a whole TLA+ specification. `tla translate` writes the specification as a `.tla` file, so a proof or a model can extend it.

- [#2981](https://github.com/aidenybai/tla-ts/pull/2981) [`da83af1`](https://github.com/aidenybai/tla-ts/commit/da83af197d506312c1bf1a7db11660ded0d2aefd) Thanks [@aidenybai](https://github.com/aidenybai)! - Compiles a class with a decorator as `tsc` does when the project has a `tsconfig.json`, also where the class has no fields. Before, such a file stopped with a syntax error, because Node can't run decorators.

- [#3170](https://github.com/aidenybai/tla-ts/pull/3170) [`4ccb69e`](https://github.com/aidenybai/tla-ts/commit/4ccb69ec3a4f5ad2f69d16259133e5197937a4e6) Thanks [@aidenybai](https://github.com/aidenybai)! - Check a function that a module only exports with `export default name`. The check stopped with an undefined identifier before.

- [#3164](https://github.com/aidenybai/tla-ts/pull/3164) [`5f7505c`](https://github.com/aidenybai/tla-ts/commit/5f7505cd316b2171c93bc60aadf56c3d0b0b8a2e) Thanks [@aidenybai](https://github.com/aidenybai)! - Check reducers with default or destructured parameters faster, such as `(state = initial, action)`. A step that maps over the state's list no longer moves to the full engine.

- [#3312](https://github.com/aidenybai/tla-ts/pull/3312) [`9858969`](https://github.com/aidenybai/tla-ts/commit/98589698f52e6a072d915a29a87b2858f8d8214f) Thanks [@aidenybai](https://github.com/aidenybai)! - Calls a function with each value that a `Set` holds, or each key of a `Map`, when it passes its parameter to `delete`, as it does for `has`. Before, a function such as `unsubscribe(listener)` never removed anything in a check, because each call got a new object.

- [#3227](https://github.com/aidenybai/tla-ts/pull/3227) [`f6049ed`](https://github.com/aidenybai/tla-ts/commit/f6049edd0802caf6e9be7d70bd70843195bb3e3e) Thanks [@aidenybai](https://github.com/aidenybai)! - Compile a file faster when its functions take objects that other functions build. `effect/src/Effect.ts` takes about 10% less CPU.

- [#3044](https://github.com/aidenybai/tla-ts/pull/3044) [`837d12d`](https://github.com/aidenybai/tla-ts/commit/837d12dc2178922604749aadaab343b0edb7daca) Thanks [@aidenybai](https://github.com/aidenybai)! - Reports an error that an argument of a call throws where the function doesn't use that argument, such as `greet(user, user.address.city)` for a user without an address. Before, a model could pass without the error.

- [#3195](https://github.com/aidenybai/tla-ts/pull/3195) [`daf855a`](https://github.com/aidenybai/tla-ts/commit/daf855a2b3d3fab6b36b81f55cc241cbbe65d28f) Thanks [@aidenybai](https://github.com/aidenybai)! - Stop `some` and `every` at the element that decides, as JavaScript does, where a TypeScript program's steps and checks run natively. A callback that would overflow the stack on a later element no longer ends the check with an error, and searches that recurse inside `some` or `every` run faster.

- [#3173](https://github.com/aidenybai/tla-ts/pull/3173) [`a2cbef8`](https://github.com/aidenybai/tla-ts/commit/a2cbef8f99667ecebf5fdfde716062334968712d) Thanks [@aidenybai](https://github.com/aidenybai)! - `check()` finishes with an edited config where the model has to start again on the full engine. Before, even an added comment made it stop with "tla-ts can't keep an object that two places hold in a model's lowered state yet".

- [#3039](https://github.com/aidenybai/tla-ts/pull/3039) [`ed726d1`](https://github.com/aidenybai/tla-ts/commit/ed726d1ca6fa0ec008199cb0a196361ab49e50b1) Thanks [@aidenybai](https://github.com/aidenybai)! - Fixes `check()` ignoring your edits to a compiled spec when the program runs an `eval` string or needs a locale answer from the host. An edited config now stays in force. An edited source or refinement module stops the check with `TlaUnsupportedError`, because the edit can't be carried over. A check that starts again on the full engine no longer passes a program that violates your edited refinement module.

- [#3049](https://github.com/aidenybai/tla-ts/pull/3049) [`0aa0949`](https://github.com/aidenybai/tla-ts/commit/0aa09492462f534d7a5b46482134dbea7495ebb8) Thanks [@aidenybai](https://github.com/aidenybai)! - React checks can find elements by selector. `closest`, `matches` and `querySelector` work on elements, `querySelector` works on the document, and `parentElement` is there too. A selector can name a tag, an id, classes and attributes, such as `button.preview[data-open="true"]`. A check stops with an error at any other selector ([#2717](https://github.com/aidenybai/tla-ts/issues/2717)).

- [#3301](https://github.com/aidenybai/tla-ts/pull/3301) [`5628e43`](https://github.com/aidenybai/tla-ts/commit/5628e43d8ebf177d6a4eb245daf468629ddc1c4e) Thanks [@aidenybai](https://github.com/aidenybai)! - Ends a check that a number would keep going for ever, such as the id Effect gives each fiber, once it proves that nothing reads the number. The check then exits with code 0 and a note that names the number ([#1857](https://github.com/aidenybai/tla-ts/issues/1857)).

- [#3241](https://github.com/aidenybai/tla-ts/pull/3241) [`4299063`](https://github.com/aidenybai/tla-ts/commit/429906305d60b25cb07f7126950cf21ff2317037) Thanks [@aidenybai](https://github.com/aidenybai)! - Skip an exported function at once when its loop repeats the same turn and only adds to an array. tla-ts used to fill Node's heap before it skipped such a function.

- [#3102](https://github.com/aidenybai/tla-ts/pull/3102) [`34eeeea`](https://github.com/aidenybai/tla-ts/commit/34eeeea1ccb0ec350f353c750773443a83fd2374) Thanks [@aidenybai](https://github.com/aidenybai)! - Runs more loops of a TypeScript model's steps on the fast path, such as `for (const [id, session] of sessions) if (--session.ttl === 0) sessions.delete(id)`, loops over `Object.entries(record)` that change the values, and `const [oldest] = cache.keys()`.

- [#3116](https://github.com/aidenybai/tla-ts/pull/3116) [`7412f47`](https://github.com/aidenybai/tla-ts/commit/7412f470e0159cc8f5f9b5c62bb3fd7fc015ea47) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks a step whose helper calls `process.exit()`, such as `must(stock[key] > 0)`, on the fast path.

- [#3172](https://github.com/aidenybai/tla-ts/pull/3172) [`a27fcd0`](https://github.com/aidenybai/tla-ts/commit/a27fcd03dff3728528cff365e55921c889af4e82) Thanks [@aidenybai](https://github.com/aidenybai)! - Check a module faster when it exports its functions in a list such as `export { add, remove }`, or through `export default`.

- [#3347](https://github.com/aidenybai/tla-ts/pull/3347) [`4e8366f`](https://github.com/aidenybai/tla-ts/commit/4e8366f70be20387d044dcaefc82c6afb93483bc) Thanks [@aidenybai](https://github.com/aidenybai)! - Prints TLC's `-coverage` counts when a quantifier over a set such as `S \X T` stops because two values can't be compared.

- [#2108](https://github.com/aidenybai/tla-ts/pull/2108) [`b6fd700`](https://github.com/aidenybai/tla-ts/commit/b6fd70055281fe2a3d80d0bd7afb9ce2021561de) Thanks [@aidenybai](https://github.com/aidenybai)! - Starts a TypeScript model that no `tsconfig.json` includes faster: tla-ts no longer reads TypeScript's whole library for a model that uses only core globals. The CPU time of a small model falls by about 13%.

- [#3102](https://github.com/aidenybai/tla-ts/pull/3102) [`34eeeea`](https://github.com/aidenybai/tla-ts/commit/34eeeea1ccb0ec350f353c750773443a83fd2374) Thanks [@aidenybai](https://github.com/aidenybai)! - Runs `new Map(...)`, `Object.fromEntries(...)`, `map.entries()` and a spread of a `Map` on the fast path in a TypeScript model's steps, such as `tasks = new Map([...tasks].filter(([key]) => key !== id))`.

- [#3085](https://github.com/aidenybai/tla-ts/pull/3085) [`c0c53df`](https://github.com/aidenybai/tla-ts/commit/c0c53dfcd845694c8919455a484a78a63842db74) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks TypeScript models faster. More of a model's functions run on the fast path, which skips the full JavaScript semantics:

  - functions that find an item in a list and change it, or take an item off one list and add it to another
  - `String`, `Number`, `Boolean`, `Infinity` and `NaN`
  - loops, `switch`, `throw`, destructuring, optional chaining, template strings, bitwise operators, `Math.min`, `Math.max` and most array methods
  - functions from imported files that also export a table, an object or a class that the model reads
  - models whose starting values come from a function, as in `let board = makeBoard(3)`

  A job queue with 3,085 states takes 1.3 s of CPU time instead of 5.3 s.

  This also fixes a wrong pass: Node throws a `TypeError` where a function declares a `using` variable with an object that has no `Symbol.dispose` method.

- [#3049](https://github.com/aidenybai/tla-ts/pull/3049) [`0aa0949`](https://github.com/aidenybai/tla-ts/commit/0aa09492462f534d7a5b46482134dbea7495ebb8) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks run faster where the code raises, shifts or masks BigInts, creates typed arrays from a length, or declares several variables in a loop's block. Effect's `Rational.ts` takes 9% less CPU and `Graph.ts` 4% less.

- [#3109](https://github.com/aidenybai/tla-ts/pull/3109) [`ffd45be`](https://github.com/aidenybai/tla-ts/commit/ffd45be596f077bca6a231c5044b2fb547b67b5e) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks a step whose `reduce` callback fills its accumulator, such as `rows.reduce((counts, row) => { counts[row.id] = 1; return counts; }, {})`, on the fast path.

- [#3340](https://github.com/aidenybai/tla-ts/pull/3340) [`d843ed4`](https://github.com/aidenybai/tla-ts/commit/d843ed4a7f0d611d5f91492d60e2f20c0db8628a) Thanks [@aidenybai](https://github.com/aidenybai)! - `-dfid` could skip states and miss a violation, without an error, once a check had cached more than 2^20 values. So could a check of a spec with a character such as `→` in a string, which could also crash with `Division by zero`. A value took the fingerprint of another value. Versions 0.0.23 to 0.0.25 have this fault.

- [#3129](https://github.com/aidenybai/tla-ts/pull/3129) [`44b28ab`](https://github.com/aidenybai/tla-ts/commit/44b28ab30b311cdac3829b5aa47d415ef6b854bf) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks a step that changes the entry its helper finds, such as `getTicket(id).status = "done"`, on the fast path.

- [#3175](https://github.com/aidenybai/tla-ts/pull/3175) [`1a56d28`](https://github.com/aidenybai/tla-ts/commit/1a56d282aeee0699ad528c4924b0d7d6b2bf733c) Thanks [@aidenybai](https://github.com/aidenybai)! - Check steps faster when they look up an entry of a list and then update the list, such as a job queue's.

- [#3155](https://github.com/aidenybai/tla-ts/pull/3155) [`85b8503`](https://github.com/aidenybai/tla-ts/commit/85b850316462e35537a8e19fd93f6520c533e8c0) Thanks [@aidenybai](https://github.com/aidenybai)! - Check models faster that keep a table of functions, frozen data or an error class at the top of the file. These constants used to send the whole model to the full engine. A model of price plans with 2,744 states takes 1.9 s of CPU time instead of 9.4 s.

- [#3127](https://github.com/aidenybai/tla-ts/pull/3127) [`4098328`](https://github.com/aidenybai/tla-ts/commit/409832860c989eae6d0cfcdcce847dd341d88505) Thanks [@aidenybai](https://github.com/aidenybai)! - Compares two sets of functions by their sizes before it lists their functions. A spec that checks membership in a `UNION` of such sets runs faster: `MCLeastCircularSubstringMedium` takes about 90% fewer CPU instructions.

- [#2769](https://github.com/aidenybai/tla-ts/pull/2769) [`888dadc`](https://github.com/aidenybai/tla-ts/commit/888dadcc01d9e52a6f1312eb9c9590c900b85449) Thanks [@aidenybai](https://github.com/aidenybai)! - Evaluates more CommunityModules operators the way TLC does in Java: `Quantify`, `kSubset`, `FoldBag`, `choose`, `Reduce`, `SimplePath`, `AreConnectedIn` and `IsStronglyConnected`. Their errors and `-coverage` lines now match TLC's, and large cases such as `Cardinality(kSubset(15, 1..30))` finish.

- [#3216](https://github.com/aidenybai/tla-ts/pull/3216) [`3515496`](https://github.com/aidenybai/tla-ts/commit/3515496b9e38b803651016120801452df7eaa01c) Thanks [@aidenybai](https://github.com/aidenybai)! - Compiles a class that holds a growing type of itself, such as a `Box<T>` with a field of type `ReadonlySet<Box<Box<T>>>`. tla-ts ran out of memory. It now checks the class without that field and says so in a note.

- [#3154](https://github.com/aidenybai/tla-ts/pull/3154) [`5ce0d0b`](https://github.com/aidenybai/tla-ts/commit/5ce0d0b8b2f2eed70da2ca15a4474fb3ee9150ba) Thanks [@aidenybai](https://github.com/aidenybai)! - Read the right variable where a function declares a name that the file also declares. A step that used its own variable or function before the line that declares it could read the file's one instead, which gave a wrong answer.

- [#3235](https://github.com/aidenybai/tla-ts/pull/3235) [`8342341`](https://github.com/aidenybai/tla-ts/commit/83423412efaaf65f132b3b506a9a28282298fe27) Thanks [@aidenybai](https://github.com/aidenybai)! - Compiles `import path = require("node:path")` and `export =` in a CommonJS file that a `tsconfig.json` includes, as tsc does. Before, tla-ts stopped at them with Node's error, and a `.tsx` file failed with a false `ReferenceError`.

- [#3144](https://github.com/aidenybai/tla-ts/pull/3144) [`5cba913`](https://github.com/aidenybai/tla-ts/commit/5cba91324879cc3b378a42338d919479c3e22b92) Thanks [@aidenybai](https://github.com/aidenybai)! - Prints an error that the engine throws in an imported file, such as a call of `undefined`, as Node does, with the file's line and exit code 1. Before, the run ended with exit code 75 and no line.

- [#3226](https://github.com/aidenybai/tla-ts/pull/3226) [`12d067e`](https://github.com/aidenybai/tla-ts/commit/12d067e837a3abd4eeae6a1d5d5d694634053ab6) Thanks [@aidenybai](https://github.com/aidenybai)! - Compiles a TypeScript file whose syntax Node can't strip when its `tsconfig.json` doesn't list the file but a file it lists imports it, as tsc does. Before, tla-ts stopped with Node's error.

- [#3245](https://github.com/aidenybai/tla-ts/pull/3245) [`b278b51`](https://github.com/aidenybai/tla-ts/commit/b278b51e52f4ef1128291e59f8449699cab070e9) Thanks [@aidenybai](https://github.com/aidenybai)! - Finds bugs in an exported function that changes or reads state only through a file it imports. Before, tla-ts could call such a function in the first state only, and report no error for a program that breaks later.

- [#3092](https://github.com/aidenybai/tla-ts/pull/3092) [`9110e6b`](https://github.com/aidenybai/tla-ts/commit/9110e6b41b1fb7ad48c4aee126a75cda84627498) Thanks [@aidenybai](https://github.com/aidenybai)! - Stops at a color, date, file, month, range, time or week input of a React component with "tla-ts can't choose the values a user enters in an input of type date". Before, such an input got `"a"` and `"b"`, which no user can enter. Hidden inputs get no event.

- [#3157](https://github.com/aidenybai/tla-ts/pull/3157) [`c0c7647`](https://github.com/aidenybai/tla-ts/commit/c0c7647976f62d2cdf5375036cef93018140893f) Thanks [@aidenybai](https://github.com/aidenybai)! - Check loops that read arrays of whole numbers or use bit operators such as `|` and `>>` faster. A model whose step runs 600 turns of a loop with `| 0` takes 1.2 s of CPU time instead of 9.8 s.

- [#3147](https://github.com/aidenybai/tla-ts/pull/3147) [`4ba1794`](https://github.com/aidenybai/tla-ts/commit/4ba179498a5364cc3f80172474b2e47c3a6f326e) Thanks [@aidenybai](https://github.com/aidenybai)! - Check functions that loop over whole numbers faster. A model whose step runs a loop of 600 sums takes 1.2 s of CPU time instead of 13 s. Some of these loops had become slower than in 0.0.25.

- [#3353](https://github.com/aidenybai/tla-ts/pull/3353) [`3bd7cad`](https://github.com/aidenybai/tla-ts/commit/3bd7cad2879bcf84d64774f228f4058e2a09e4b1) Thanks [@aidenybai](https://github.com/aidenybai)! - On Node 22, a program that uses `Buffer`, `Intl` or `toLocaleUpperCase` no longer crashes with "Reflect.get called on non-object". Node 22 has no `Intl.DurationFormat`, and tla-ts now reads only the `Intl` services that the running Node has.

- [#3082](https://github.com/aidenybai/tla-ts/pull/3082) [`3a334fb`](https://github.com/aidenybai/tla-ts/commit/3a334fb1494f6da9e15cc5731ef2be5838f95103) Thanks [@aidenybai](https://github.com/aidenybai)! - A spec that joins strings with `\o`, or takes their length with `Len`, now runs on the fast checker ([#2894](https://github.com/aidenybai/tla-ts/issues/2894)). The fast checker also ordered the strings of a set such as `{k \o "1" : k \in {"a"}}` by where the spec builds them. TLC orders them by when a step first builds them, and a `CHOOSE` over such strings could pick another one.

- [#3290](https://github.com/aidenybai/tla-ts/pull/3290) [`0441070`](https://github.com/aidenybai/tla-ts/commit/0441070ef536f579d77e23b2d08619e1ffeb4c9b) Thanks [@aidenybai](https://github.com/aidenybai)! - Gives the right column for a syntax error on the first line of a JavaScript file. Before, the column counted text that tla-ts adds in front of the file.

- [#3262](https://github.com/aidenybai/tla-ts/pull/3262) [`281c242`](https://github.com/aidenybai/tla-ts/commit/281c2429d97bf0e1e1188353836a873148b046ec) Thanks [@aidenybai](https://github.com/aidenybai)! - Check exported functions with less work. After a call that wrote to an older object, tla-ts built every object and environment the call had made only to see whether the state changed. It now builds them only when the state did change.

- [#3049](https://github.com/aidenybai/tla-ts/pull/3049) [`0aa0949`](https://github.com/aidenybai/tla-ts/commit/0aa09492462f534d7a5b46482134dbea7495ebb8) Thanks [@aidenybai](https://github.com/aidenybai)! - Fixes a wrong `RangeError` for large BigInts. `2n ** 1000001n` and `0n << 2n ** 70n` threw in a check, though Node computes both ([#2725](https://github.com/aidenybai/tla-ts/issues/2725)). Where Node computes a value that tla-ts can't, the check now stops with an error that says so.

- [#3230](https://github.com/aidenybai/tla-ts/pull/3230) [`45c616e`](https://github.com/aidenybai/tla-ts/commit/45c616e17eb58fc9514928de60fb231753dc6089) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks programs that build functions from text deep inside other calls, such as Ajv with its default options. Before, the check of such a program could take more than 15 minutes.

- [#3225](https://github.com/aidenybai/tla-ts/pull/3225) [`fd55816`](https://github.com/aidenybai/tla-ts/commit/fd55816ed5b9ec9e32f6b868e0bf77b1df120f3d) Thanks [@aidenybai](https://github.com/aidenybai)! - Compile a file faster when its package calls its exports many times. `effect/src/Array.ts` takes about 17% less CPU.

- [#3239](https://github.com/aidenybai/tla-ts/pull/3239) [`991ca24`](https://github.com/aidenybai/tla-ts/commit/991ca246704905ec61011ecfee034f89ba11c889) Thanks [@aidenybai](https://github.com/aidenybai)! - Compiles a TypeScript project with many `export * from` files faster, if its `tsconfig.json` sets neither `isolatedModules` nor `verbatimModuleSyntax`. A model on Valibot's source, which has 245 such files, takes 45.6 billion instructions instead of 355.6 billion.

- [#3297](https://github.com/aidenybai/tla-ts/pull/3297) [`32b6e18`](https://github.com/aidenybai/tla-ts/commit/32b6e1832c353fa1e55168dedb91e3da0ece4404) Thanks [@aidenybai](https://github.com/aidenybai)! - tla-ts now checks a model whose `await` or `yield` comes in the second half of a block with more than 64 statements. Before, it stopped with "tla-ts can't keep a suspended call that holds a state in a model's state yet".

- [#3089](https://github.com/aidenybai/tla-ts/pull/3089) [`30fff73`](https://github.com/aidenybai/tla-ts/commit/30fff73793740c30b8dec53ae82710eed51e1abb) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks a TypeScript module with many starting states faster. A class with 40 starting states takes 88% fewer CPU instructions.

- [#3305](https://github.com/aidenybai/tla-ts/pull/3305) [`188b2e3`](https://github.com/aidenybai/tla-ts/commit/188b2e3bedacafff1663351e39e862c943d9722b) Thanks [@aidenybai](https://github.com/aidenybai)! - Calls a function with each key of a `Map` that it passes its parameter to with `get`, as it does for `has`. Before, a check could pass without running the code behind a test such as `if (costs.get(item) !== undefined) { … }`.

- [#3130](https://github.com/aidenybai/tla-ts/pull/3130) [`107f95e`](https://github.com/aidenybai/tla-ts/commit/107f95e1fa35f0ad280d3c271800632180b8216e) Thanks [@aidenybai](https://github.com/aidenybai)! - Counts the states of a model that runs a regular expression once each. Before, states that differed only by the last match counted as different states.

- [#3134](https://github.com/aidenybai/tla-ts/pull/3134) [`d8cd453`](https://github.com/aidenybai/tla-ts/commit/d8cd45345d5cb0a2cc4003b3223c58a9b3c8e264) Thanks [@aidenybai](https://github.com/aidenybai)! - Runs `pattern.test(text)` on the fast path. A regular expression in one function no longer moves the whole model to the full engine: only the functions that use `exec`, `match`, `replace` or `split` with it run there. A sign-up form with 5,423 states takes 4.9 s of CPU time instead of 20.2 s.

- [#3236](https://github.com/aidenybai/tla-ts/pull/3236) [`67533cd`](https://github.com/aidenybai/tla-ts/commit/67533cd88e11f59b9024cdc36567a82a980c8314) Thanks [@aidenybai](https://github.com/aidenybai)! - An exported function with no parameters whose return type may be a boolean but needn't be, such as `boolean | undefined` or `any`, now stops the run when it returns `false`, even when it doesn't read the module's state. Before, the run passed.

- [#3266](https://github.com/aidenybai/tla-ts/pull/3266) [`5d06120`](https://github.com/aidenybai/tla-ts/commit/5d06120fc249277cf8e4978c7f6648d32b7b1f0c) Thanks [@aidenybai](https://github.com/aidenybai)! - Prints the fields of the records in a set in TLC's order after `=` or `\in` compares the set with a model value, and counts that comparison in `-coverage` as TLC does.

- [#3110](https://github.com/aidenybai/tla-ts/pull/3110) [`8410421`](https://github.com/aidenybai/tla-ts/commit/84104210ba4d35f92fd185a4ede976440531394e) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks a model that keeps its state in `const cart = new Cart()`, or that starts from the member of a constant such as `Status.Open`, on the fast path. A cart model with 986 states takes 46% less CPU.

- [#3188](https://github.com/aidenybai/tla-ts/pull/3188) [`bdd99e6`](https://github.com/aidenybai/tla-ts/commit/bdd99e63869aec51351e480fb73171ca6a891db6) Thanks [@aidenybai](https://github.com/aidenybai)! - A check of an ES module now reads a top-level `this` as `undefined`, and no longer finds the module's own functions and variables on `globalThis`. Before, a check could report a violation that Node never reaches, or miss one that it does.

- [#3097](https://github.com/aidenybai/tla-ts/pull/3097) [`4916fd1`](https://github.com/aidenybai/tla-ts/commit/4916fd13fc386fce8da1c39235772022cac8e82b) Thanks [@aidenybai](https://github.com/aidenybai)! - Runs more of a TypeScript model's functions on the fast path:

  - helpers that change the object they're given, such as `claim(worker, task)`
  - `Map` entries that a function gets and changes, and loops over a `Map` or a filtered list that change what they visit
  - `forEach`, `for...in`, labelled `break` and `condition && change()`
  - objects and arrays that a function builds step by step before it stores them
  - functions declared inside a function, which can read its parameters
  - default parameters, rest patterns, `delete`, `??=`, `||=`, `&&=` and swaps such as `[a, b] = [b, a]`
  - `list.length = 0`, `flatMap`, `reverse`, `clear`, `Number.parseInt` and string methods such as `padStart`

  A task tracker with 86,445 states takes 22 s of CPU time instead of 405 s.

  A function expression with its own name, such as `const count = function step() { … }`, now calls itself where the module also has a function `step`. The fast path called the other one.

- [#3091](https://github.com/aidenybai/tla-ts/pull/3091) [`0bfda42`](https://github.com/aidenybai/tla-ts/commit/0bfda4248bcb360a81dce685bdfa3ae86b9eb069) Thanks [@aidenybai](https://github.com/aidenybai)! - Calls an exported function as a step of a mounted React component when the file has no state of its own. Before, a crash behind that function passed.

- [#3167](https://github.com/aidenybai/tla-ts/pull/3167) [`120efc6`](https://github.com/aidenybai/tla-ts/commit/120efc6b1b45fb370bc7fffe20f3fc6fbd935dae) Thanks [@aidenybai](https://github.com/aidenybai)! - Check steps that move a value from one variable to another faster, such as undo and redo.

- [#3244](https://github.com/aidenybai/tla-ts/pull/3244) [`74e3ee5`](https://github.com/aidenybai/tla-ts/commit/74e3ee575def83323e4187732816586ba6da158e) Thanks [@aidenybai](https://github.com/aidenybai)! - Starts a TypeScript check faster. tla-ts no longer builds the syntax tree of every generated definition to look for characters above U+00FF in its strings.

- [#3110](https://github.com/aidenybai/tla-ts/pull/3110) [`8410421`](https://github.com/aidenybai/tla-ts/commit/84104210ba4d35f92fd185a4ede976440531394e) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks a model that calls `console.log` or `structuredClone` on the fast path.

- [#3183](https://github.com/aidenybai/tla-ts/pull/3183) [`9c00ef9`](https://github.com/aidenybai/tla-ts/commit/9c00ef96d3552feee26ca7c7521b890b5012ac29) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks code with generators faster, such as Effect programs written with `Effect.gen`. Effect's `TxHashSet.ts` takes 25% less CPU, `TxPubSub.ts` 18% less and `TxHashMap.ts` 16% less.

- [#3275](https://github.com/aidenybai/tla-ts/pull/3275) [`4068240`](https://github.com/aidenybai/tla-ts/commit/4068240b909b7cc8e7f4190af576f2df3ec4402b) Thanks [@aidenybai](https://github.com/aidenybai)! - Stops a check where `bind` reads a function's length or name made from `Math.random`, or a proxy trap compares such a value with a frozen property. Before, the check went on with a length of 0 or an empty name, or took the two values as different.

- [#3158](https://github.com/aidenybai/tla-ts/pull/3158) [`2aa7914`](https://github.com/aidenybai/tla-ts/commit/2aa79145724621eb8952ee2bded60af70ef52959) Thanks [@aidenybai](https://github.com/aidenybai)! - Splits and matches text with a regular expression in much less time. A model that parses HTTP headers takes about a quarter of the instructions, and a command tokenizer with 1,601 states about a sixth.

- [#3165](https://github.com/aidenybai/tla-ts/pull/3165) [`56ed454`](https://github.com/aidenybai/tla-ts/commit/56ed45495dfc0f7e6d386799e3dfb210182e42f1) Thanks [@aidenybai](https://github.com/aidenybai)! - `-coverage` counts the same draws as TLC for a set of records with a lazy component when a comparison finds it inside a tuple, record or set, and when a trace prints only the initial state.

- [#3324](https://github.com/aidenybai/tla-ts/pull/3324) [`a871098`](https://github.com/aidenybai/tla-ts/commit/a87109898d3b560e7b172c3742ea703fab58183d) Thanks [@aidenybai](https://github.com/aidenybai)! - Runs `process.nextTick` in the order Node runs it: before promise callbacks in most programs, and after them where Node does that, such as in an ES module with top-level `await`. `util.callbackify` now works too. Before, both stopped with "tla-ts can't run the host's process" or "tla-ts can't run Node's process.nextTick".

- [#3304](https://github.com/aidenybai/tla-ts/pull/3304) [`e854e76`](https://github.com/aidenybai/tla-ts/commit/e854e76f66363356f2394257bb807e7679f0957f) Thanks [@aidenybai](https://github.com/aidenybai)! - Runs Node's own `node:util` in a checked program: `format`, `inspect`, `inherits`, `deprecate`, `promisify` and every check in `types`. Before, a program that used them stopped with "tla-ts can't run the host's util". A part that tla-ts doesn't model yet, such as `parseArgs`, stops with its name.

- [#3091](https://github.com/aidenybai/tla-ts/pull/3091) [`0bfda42`](https://github.com/aidenybai/tla-ts/commit/0bfda4248bcb360a81dce685bdfa3ae86b9eb069) Thanks [@aidenybai](https://github.com/aidenybai)! - Changes a number input of a React component to `""`, `"0"` and `"1"`. Before, it got the letters `"a"` and `"b"`, which a browser drops. The output now lists the values it tries in each kind of field.

- [#3109](https://github.com/aidenybai/tla-ts/pull/3109) [`ffd45be`](https://github.com/aidenybai/tla-ts/commit/ffd45be596f077bca6a231c5044b2fb547b67b5e) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks a step that reads or writes an object's number keys, such as `scores[id] = (scores[id] ?? 0) + 1`, on the fast path.

- [#3238](https://github.com/aidenybai/tla-ts/pull/3238) [`d22fdc0`](https://github.com/aidenybai/tla-ts/commit/d22fdc097e53e21dba4b71069d9ea00386a7954e) Thanks [@aidenybai](https://github.com/aidenybai)! - A type that a file declares itself and names `Set`, `Map`, `ReadonlySet`, `ReadonlyMap` or `Iterable` is no longer taken for JavaScript's. Before, a check called the export with real sets or maps, so it could miss an error, and a proof read the type as a set. A `Map` type with one type parameter crashed.

- [#3337](https://github.com/aidenybai/tla-ts/pull/3337) [`64f17bf`](https://github.com/aidenybai/tla-ts/commit/64f17bf48637797e138a875af02d1805464db818) Thanks [@aidenybai](https://github.com/aidenybai)! - Reads a package in `node_modules` that has no `package.json` as Node does, without the module type of the project around it. Before, such a CommonJS package in a `"type": "module"` project ended the check with an error.

- [#3201](https://github.com/aidenybai/tla-ts/pull/3201) [`567988f`](https://github.com/aidenybai/tla-ts/commit/567988fc3ea7099fb1409e0dcdde9fcd9d579514) Thanks [@aidenybai](https://github.com/aidenybai)! - Leaves unused library code out of a check when a CommonJS package has the word `with`, `eval` or `import(` only in a comment or a string. Before, one such word made the check compile every library in full. A check of a schema parsed with `valibot` beside `encodeurl` runs about a third fewer instructions.

- [#3247](https://github.com/aidenybai/tla-ts/pull/3247) [`6459715`](https://github.com/aidenybai/tla-ts/commit/64597157543a664d576a36bbbf47b99aa83694f1) Thanks [@aidenybai](https://github.com/aidenybai)! - A check now stops when a program's own constructor would get the memory of Node's Buffer pool, instead of telling it that the first Buffer starts at 0.

- [#3176](https://github.com/aidenybai/tla-ts/pull/3176) [`f2ac50c`](https://github.com/aidenybai/tla-ts/commit/f2ac50c952b31efcb02b7a0105e422c2be196e1d) Thanks [@aidenybai](https://github.com/aidenybai)! - Stop `tla tlapm` and `prove` from skipping a step that assigns `a && b` when `b` is false, which could prove a false invariant.

- [#3049](https://github.com/aidenybai/tla-ts/pull/3049) [`0aa0949`](https://github.com/aidenybai/tla-ts/commit/0aa09492462f534d7a5b46482134dbea7495ebb8) Thanks [@aidenybai](https://github.com/aidenybai)! - A check can read the stack of an error made in a function that is called or constructed through a proxy. It stopped with "tla-ts can't tell the position V8 gives this frame" before.

- [#3210](https://github.com/aidenybai/tla-ts/pull/3210) [`4586ef7`](https://github.com/aidenybai/tla-ts/commit/4586ef7ac801dca1bc75a4a1f51c58d9aed239f3) Thanks [@aidenybai](https://github.com/aidenybai)! - Keeps the fast search on when you raise `-maxSetSize` above 1,000,000. A larger bound turned it off, which at least doubled the instructions on 13 of 43 specs with 1,000 states or more.

- [#3313](https://github.com/aidenybai/tla-ts/pull/3313) [`894d0ff`](https://github.com/aidenybai/tla-ts/commit/894d0ffc6e8cafe2896b18c37ed1c540e2820e02) Thanks [@aidenybai](https://github.com/aidenybai)! - Checking a function that takes a type guard, such as `(value: A | B) => value is A`, is faster. For Effect's `Result.ts`, the whole check takes about 13% less CPU time.

- [#3102](https://github.com/aidenybai/tla-ts/pull/3102) [`34eeeea`](https://github.com/aidenybai/tla-ts/commit/34eeeea1ccb0ec350f353c750773443a83fd2374) Thanks [@aidenybai](https://github.com/aidenybai)! - Runs reducers of a TypeScript model on the fast path. A step such as `state = reduce(state, action)` keeps the parts of the state that the reducer doesn't change, and a model whose state has a field with an action's name no longer runs with the full semantics.

- [#3261](https://github.com/aidenybai/tla-ts/pull/3261) [`96532cb`](https://github.com/aidenybai/tla-ts/commit/96532cbcb15f9aa43f123c8418d7f727530ef188) Thanks [@aidenybai](https://github.com/aidenybai)! - Free a checked file's memory before the next file in a `-shared` run. A file with a regular expression kept its whole heap until the run ended: after Effect's `Channel.ts`, 2.5 GB stayed in use, and now 0.3 GB does.

- [#3142](https://github.com/aidenybai/tla-ts/pull/3142) [`1abb2a7`](https://github.com/aidenybai/tla-ts/commit/1abb2a732ad37c5c91a8d17282f3a2f347360071) Thanks [@aidenybai](https://github.com/aidenybai)! - Fix checks that never finished when an exported function calls `eval` or `Function`. Every call made a new state, even when nothing else changed.

- [#3270](https://github.com/aidenybai/tla-ts/pull/3270) [`bae12c2`](https://github.com/aidenybai/tla-ts/commit/bae12c28e1266e892211950074d5ab0b595c6eae) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks a model faster when it keeps a large library's objects in memory and a step replaces an object or a closure with a new one of the same shape, as `cart = step(cart)` does. A shopping cart that decodes its input with Effect's Schema now takes 17 s to check, down from 25 s.

- [#3229](https://github.com/aidenybai/tla-ts/pull/3229) [`8931266`](https://github.com/aidenybai/tla-ts/commit/8931266fb54b63b85c789d297fb87f612bba8237) Thanks [@aidenybai](https://github.com/aidenybai)! - Loads `lib.ts` for `require("./lib")` or `require("./lib.js")` in a CommonJS project whose `tsconfig.json` includes both files, as Node does with tsc's output. Before, tla-ts stopped with `Cannot find module`.

- [#3079](https://github.com/aidenybai/tla-ts/pull/3079) [`999f331`](https://github.com/aidenybai/tla-ts/commit/999f3311108bc9e50d52a0cf3b1099ff8bd07931) Thanks [@aidenybai](https://github.com/aidenybai)! - Fixes a check of several files, or one longer than 3 seconds, that stopped with "in a model's lowered state yet" where a check of the same file alone went on.

- [#3272](https://github.com/aidenybai/tla-ts/pull/3272) [`7c63d96`](https://github.com/aidenybai/tla-ts/commit/7c63d964ee9b32d25785a41c9cf14db3abf15cd7) Thanks [@aidenybai](https://github.com/aidenybai)! - Names a function whose returned function keeps state between calls, such as `makeNext` that returns `() => ++count`, when nothing calls the returned function. Before, nothing said that the check left it out.

- [#3113](https://github.com/aidenybai/tla-ts/pull/3113) [`7a911f4`](https://github.com/aidenybai/tla-ts/commit/7a911f4c883fd248c4ddad4430a272ee55169729) Thanks [@aidenybai](https://github.com/aidenybai)! - Treats a `const` object as state when a step changes it through what a function returns, such as `getRow(id).left -= 1`. Such a step may now call `process.exit()`, and traces show the object instead of `heap = 990`.

- [#3280](https://github.com/aidenybai/tla-ts/pull/3280) [`9153c9c`](https://github.com/aidenybai/tla-ts/commit/9153c9c3ffe410fcb71ec96a2727c7d9b0f4e85a) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks `-invlevel` and any `-inv` expression on a TypeScript file. Before, both failed unless `-inv` was given the name of an exported function.

- [#3081](https://github.com/aidenybai/tla-ts/pull/3081) [`0716414`](https://github.com/aidenybai/tla-ts/commit/0716414924dfe113bafb8062126a607200efa071) Thanks [@aidenybai](https://github.com/aidenybai)! - Fixes a check that stopped with an error when the config of a `@refines` module set a constant to names such as `Names = {a, b}`. A check whose compiled source or config was edited could also pass a false invariant. Both read the runtime's tables in the wrong order.

- [#2770](https://github.com/aidenybai/tla-ts/pull/2770) [`19c49d0`](https://github.com/aidenybai/tla-ts/commit/19c49d023ecb5232cf1e37dfa9bcd9189e69f75d) Thanks [@aidenybai](https://github.com/aidenybai)! - Adds `tla same <file>:<function> <file>:<function>`, which proves that two TypeScript functions do the same for every input, or shows an input where they differ. When it can't tell, it says why. It needs Z3 on the `PATH`.

- [#3300](https://github.com/aidenybai/tla-ts/pull/3300) [`284e65b`](https://github.com/aidenybai/tla-ts/commit/284e65b445a3514550976d008f3df4b3c631fcbf) Thanks [@aidenybai](https://github.com/aidenybai)! - Names React's scheduler when its comparisons of times stop a check, such as after an effect or a removed element. Before, the message named only the host's clock.

- [#3291](https://github.com/aidenybai/tla-ts/pull/3291) [`a05c21c`](https://github.com/aidenybai/tla-ts/commit/a05c21c3ccaa0695468b46aec8d9c20710c6dfb1) Thanks [@aidenybai](https://github.com/aidenybai)! - Fixes a crash on a file in a `tsconfig.json` project that imports a name from itself that it doesn't export.

- [#3250](https://github.com/aidenybai/tla-ts/pull/3250) [`c0dd54b`](https://github.com/aidenybai/tla-ts/commit/c0dd54bec229bc7c508eea6ed9543d906bf15d46) Thanks [@aidenybai](https://github.com/aidenybai)! - Prove with Z3 one step of TypeScript proofs that Z3 often left to Zenon or Isabelle.

- [#3279](https://github.com/aidenybai/tla-ts/pull/3279) [`8b36f2d`](https://github.com/aidenybai/tla-ts/commit/8b36f2db9ff22225c3dc9a512f99a7315740dd1c) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks functions that return promises faster. A check of `Effect.runPromiseExit` spends about half as long on its steps.

- [#3316](https://github.com/aidenybai/tla-ts/pull/3316) [`eacb983`](https://github.com/aidenybai/tla-ts/commit/eacb9836ccf40d1b9f330b3606d14f9de94b9386) Thanks [@aidenybai](https://github.com/aidenybai)! - Checking a model with a large heap and more than 512 states is faster. Effect's `Codegen.ts` takes less than half the time.

- [#3162](https://github.com/aidenybai/tla-ts/pull/3162) [`3712215`](https://github.com/aidenybai/tla-ts/commit/37122159f9643508d04827fbf2e9d0b85eafec1d) Thanks [@aidenybai](https://github.com/aidenybai)! - Check models that put a constant in their state faster, such as a reducer whose reset returns `initial`. A cart reducer with 3,405 states takes 2.1 s of CPU time instead of 15.4 s.

- [#3108](https://github.com/aidenybai/tla-ts/pull/3108) [`472ebfa`](https://github.com/aidenybai/tla-ts/commit/472ebfad0c7e3f3937ae0c773f0fc15f66af5729) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks a step that gets or creates a `Map` or object entry and then changes it, such as `const list = groups.get(id) ?? []; list.push(name); groups.set(id, list)`, up to four times faster.

- [#3168](https://github.com/aidenybai/tla-ts/pull/3168) [`8350b27`](https://github.com/aidenybai/tla-ts/commit/8350b2701a31127e0b2782a1dea1f3d5e893a511) Thanks [@aidenybai](https://github.com/aidenybai)! - Stop `tla tlapm` and `prove` from proving a program as if two parts of its state held separate copies of one object.

- [#2771](https://github.com/aidenybai/tla-ts/pull/2771) [`c0a8eac`](https://github.com/aidenybai/tla-ts/commit/c0a8eac7b17907ff5af38baf47e1e85364d5e724) Thanks [@aidenybai](https://github.com/aidenybai)! - A trace now shows every entry of a Map or Set whose entries share one TLA+ value, such as the keys `NaN` and `"NaN"`: it prints the text of Node's `util.inspect`, also in `-dumpTrace json` and in the labels of `-dump dot` ([#2771](https://github.com/aidenybai/tla-ts/issues/2771)).

- [#3070](https://github.com/aidenybai/tla-ts/pull/3070) [`9854ff6`](https://github.com/aidenybai/tla-ts/commit/9854ff6ee68323a48a73d082cd610a722e18973a) Thanks [@aidenybai](https://github.com/aidenybai)! - Shows the fields of a class instance in a trace when a model holds the instance in a constant. For `const cart = new Cart()`, each state printed only `heap = 993`.

- [#3334](https://github.com/aidenybai/tla-ts/pull/3334) [`6bbdbe7`](https://github.com/aidenybai/tla-ts/commit/6bbdbe7ee6d51e8597a918713728ddb618824b6e) Thanks [@aidenybai](https://github.com/aidenybai)! - Starts a check faster when a step of the model always reads the clock, such as with `Date.now()`. Before, tla-ts compiled such a model twice.

- [#3317](https://github.com/aidenybai/tla-ts/pull/3317) [`13b4f38`](https://github.com/aidenybai/tla-ts/commit/13b4f38bc27b615c7ccf6887361ce7d38bef1c6e) Thanks [@aidenybai](https://github.com/aidenybai)! - Skip a function that reads the program's state when tla-ts can't build any value for one of its parameters, and check the others. Before, the whole check stopped with exit 75.

- [#3111](https://github.com/aidenybai/tla-ts/pull/3111) [`193bca8`](https://github.com/aidenybai/tla-ts/commit/193bca891c14c4c808b97a2503b0e8f0db58c080) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks a model that calls `sort`, `reverse`, `toSorted` or `toReversed` on an array it keeps on the fast path. A task board model with 35,358 states takes 5 s of CPU instead of 29 s.

- [#3174](https://github.com/aidenybai/tla-ts/pull/3174) [`fab7999`](https://github.com/aidenybai/tla-ts/commit/fab79998d10dfda12c3bbac8ef67e2d255087020) Thanks [@aidenybai](https://github.com/aidenybai)! - Sort the sets inside a set's records, tuples and functions where TLC sorts them, so a later error in one of them gives TLC's message.

- [#3160](https://github.com/aidenybai/tla-ts/pull/3160) [`447ed59`](https://github.com/aidenybai/tla-ts/commit/447ed597eaf0934a4a6ae595db6da3b76813de37) Thanks [@aidenybai](https://github.com/aidenybai)! - Prints the error of an undeclared function that a spread calls, as in `{ first: 1, ...missing() }` or `[1, ...missing()]`, with the line and column that Node prints. Before, the check ended with exit code 75.

- [#3215](https://github.com/aidenybai/tla-ts/pull/3215) [`2090f5d`](https://github.com/aidenybai/tla-ts/commit/2090f5d421df4c63d94364ae8643879355ea49f5) Thanks [@aidenybai](https://github.com/aidenybai)! - Read an import again when it changes on disk while a run checks several files. A later file used the old import, so a broken invariant could pass.

- [#3047](https://github.com/aidenybai/tla-ts/pull/3047) [`e2ef9f5`](https://github.com/aidenybai/tla-ts/commit/e2ef9f53620db72e4da67a17dad6de95a76327c6) Thanks [@aidenybai](https://github.com/aidenybai)! - Starts a check of a small TypeScript module about 10% faster.

- [#3177](https://github.com/aidenybai/tla-ts/pull/3177) [`cdcf011`](https://github.com/aidenybai/tla-ts/commit/cdcf011ce49618ac8413fc56c044ad4301caf4a8) Thanks [@aidenybai](https://github.com/aidenybai)! - Prove programs whose steps store new functions in the state, such as a `valibot` schema built from an argument.

- [#3149](https://github.com/aidenybai/tla-ts/pull/3149) [`595c2e7`](https://github.com/aidenybai/tla-ts/commit/595c2e763bd1353eab8186bfef315754b1163ca8) Thanks [@aidenybai](https://github.com/aidenybai)! - Writes the values of a trace file and of `IOSerialize` into one growing byte buffer. A check whose trace holds a large set runs faster: `InitStateBug` takes about 30% less time and uses less than half the memory.

- [#3185](https://github.com/aidenybai/tla-ts/pull/3185) [`825a176`](https://github.com/aidenybai/tla-ts/commit/825a17605c4e79edfb002ea3a025cd92247763cc) Thanks [@aidenybai](https://github.com/aidenybai)! - A step that raises a counter inside an expression, such as `jobs.push({ id: nextId++ })`, runs on the fast path.

- [#3192](https://github.com/aidenybai/tla-ts/pull/3192) [`f391bc2`](https://github.com/aidenybai/tla-ts/commit/f391bc28540f7fdffd0f1f6b1b0e8e44dd223c02) Thanks [@aidenybai](https://github.com/aidenybai)! - A model that keeps its state in one object with methods, such as `const store = { total: 0, inc() { this.total += 1; } }`, runs on the fast path. A task store with 4,360 states checks about 8 times faster.

- [#3338](https://github.com/aidenybai/tla-ts/pull/3338) [`59c20b0`](https://github.com/aidenybai/tla-ts/commit/59c20b02fceb36c887e1867adffd3029d6d932a2) Thanks [@aidenybai](https://github.com/aidenybai)! - Runs Node's `string_decoder` module. A program that imported it used to stop with "tla-ts can't load the module node:string_decoder".

- [#3235](https://github.com/aidenybai/tla-ts/pull/3235) [`8342341`](https://github.com/aidenybai/tla-ts/commit/83423412efaaf65f132b3b506a9a28282298fe27) Thanks [@aidenybai](https://github.com/aidenybai)! - Says how to run a TypeScript file whose syntax Node can't strip, such as an enum, when no `tsconfig.json` includes the file. The note follows Node's own error, which stays the same.

- [#3012](https://github.com/aidenybai/tla-ts/pull/3012) [`3cb4891`](https://github.com/aidenybai/tla-ts/commit/3cb48912de70544626da21cdc95b088ee9026b27) Thanks [@aidenybai](https://github.com/aidenybai)! - Runs `structuredClone` as Node does for plain objects, class instances, arrays, `Map`, `Set` and `Date`, including the `DataCloneError` for a function or a symbol. Before, a check stopped where a program called it.

- [#3194](https://github.com/aidenybai/tla-ts/pull/3194) [`3d9f633`](https://github.com/aidenybai/tla-ts/commit/3d9f633f5db512a1f80be0ddd658e7cd0044951d) Thanks [@aidenybai](https://github.com/aidenybai)! - A `SYMMETRY` over sets of five or more model values starts sooner. `Permutations(P) \cup Permutations(Q)` over two sets of five takes 100 billion instructions before the change and 5 billion after.

- [#3219](https://github.com/aidenybai/tla-ts/pull/3219) [`4975a47`](https://github.com/aidenybai/tla-ts/commit/4975a47ab6563aff97f18847dc4a7d654c2d7e92) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks a file whose export has a name that tla-ts uses in its own spec, such as `run`, `e1` or `Completed`. tla-ts stopped at such a file with "can't name run in TLA+".

- [#3273](https://github.com/aidenybai/tla-ts/pull/3273) [`31c6613`](https://github.com/aidenybai/tla-ts/commit/31c66130fecad185ba6749debe56ec773e38a3f8) Thanks [@aidenybai](https://github.com/aidenybai)! - Calls a function with each key of a `Map` that it tests its parameter against, as it does for a `Set`. Before, a check could pass without running the code behind a test such as `if (costs.has(item)) { … }`, with only a note about it.

- [#2785](https://github.com/aidenybai/tla-ts/pull/2785) [`d64a2dc`](https://github.com/aidenybai/tla-ts/commit/d64a2dc2c53ec06175f175586e2e16c84a585a5f) Thanks [@aidenybai](https://github.com/aidenybai)! - Calls a function with each value of a Set or an array that it tests its parameter against, wherever the test is. Before, a check could pass without running the code behind a test such as `if (items.has(item)) { … }`.

- [#3200](https://github.com/aidenybai/tla-ts/pull/3200) [`c11f5f4`](https://github.com/aidenybai/tla-ts/commit/c11f5f4453666351538d8d25c4ce3c50ac8a7436) Thanks [@aidenybai](https://github.com/aidenybai)! - Compiles TypeScript files that build many objects faster. tla-ts no longer parses TLA+ text to compare the values that two constructor calls take.

- [#3197](https://github.com/aidenybai/tla-ts/pull/3197) [`c2ef624`](https://github.com/aidenybai/tla-ts/commit/c2ef62431b5c5f362fde6504c4cc69e8548959cf) Thanks [@aidenybai](https://github.com/aidenybai)! - A step that throws and catches an error class of the model's own file, such as `class OutOfStock extends Error {}`, runs on the fast path. A bank model that rejects many of its transfers checks 4.5 times faster.

- [#3299](https://github.com/aidenybai/tla-ts/pull/3299) [`d4f308b`](https://github.com/aidenybai/tla-ts/commit/d4f308bea2539cba002204b188417e47c0ced7fe) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks of code that makes typed arrays over an `ArrayBuffer` run faster. The step engine now makes these arrays itself, which also covers every small `Buffer`.

- [#3153](https://github.com/aidenybai/tla-ts/pull/3153) [`0df2105`](https://github.com/aidenybai/tla-ts/commit/0df21059b69fd99081a26cbee4e5f228ca4fa07a) Thanks [@aidenybai](https://github.com/aidenybai)! - tla-ts now leaves out the imports and exports that tsc leaves out in a package whose `package.json` has no `type`, such as an import of an interface without the word `type`. Before, the check stopped as the program loaded. Working out which re-exports are types also takes less time, as it no longer loads TypeScript's standard library.

- [#3100](https://github.com/aidenybai/tla-ts/pull/3100) [`d56a1cf`](https://github.com/aidenybai/tla-ts/commit/d56a1cfed854206e76716a5d0e7696df435ddc9e) Thanks [@aidenybai](https://github.com/aidenybai)! - An error for an undeclared name now shows the same line and column as Node does in object literals, templates, spreads, class fields and assignments, where the run ended with exit code 75, and in arrow functions and loop conditions, where the column could be wrong.

- [#3100](https://github.com/aidenybai/tla-ts/pull/3100) [`d56a1cf`](https://github.com/aidenybai/tla-ts/commit/d56a1cfed854206e76716a5d0e7696df435ddc9e) Thanks [@aidenybai](https://github.com/aidenybai)! - When a run ends because a constant that the project only declares, such as `__DEV__`, isn't defined, tla-ts now says where it's declared and how to set it ([#2952](https://github.com/aidenybai/tla-ts/issues/2952)).

- [#3178](https://github.com/aidenybai/tla-ts/pull/3178) [`3d95094`](https://github.com/aidenybai/tla-ts/commit/3d95094f2a7d38179c3481ffa611551f5ec26080) Thanks [@aidenybai](https://github.com/aidenybai)! - A model that copies or stores an error's stack now runs, where the check stopped at the first read of `error.stack`. Node never makes the calls that a model's check makes, so tla-ts keeps such a stack as text it can't tell, and stops with a message where the model looks at that text.

- [#3207](https://github.com/aidenybai/tla-ts/pull/3207) [`411b4a0`](https://github.com/aidenybai/tla-ts/commit/411b4a08a2d7889b69f711c848c5a4b0ecc72706) Thanks [@aidenybai](https://github.com/aidenybai)! - Reports a violation whose trace holds a state that tla-ts can't print. With an `ALIAS` or a `VIEW`, tla-ts could print only the error and leave out the violation and its trace. Under `-coverage`, or when the next-state action printed something, it printed the error twice.

- [#3218](https://github.com/aidenybai/tla-ts/pull/3218) [`9dfc663`](https://github.com/aidenybai/tla-ts/commit/9dfc663915fcc35e1192ded3edcfb86330be84ba) Thanks [@aidenybai](https://github.com/aidenybai)! - Read a type that only a package in the project's `types` declares, such as `NodeJS.UncaughtExceptionOrigin`. tla-ts took some of these types as `any`, skipped the functions that take them, and could pass a broken invariant.

- [#3171](https://github.com/aidenybai/tla-ts/pull/3171) [`eb1782a`](https://github.com/aidenybai/tla-ts/commit/eb1782a7c89245c43135a6829202b3ab1fb1ffe1) Thanks [@aidenybai](https://github.com/aidenybai)! - Names the methods of a returned object that no call reaches, such as `add` of the object that `createCounter()` returns. Before, nothing said that the check left them out.

- [#3206](https://github.com/aidenybai/tla-ts/pull/3206) [`d6023da`](https://github.com/aidenybai/tla-ts/commit/d6023da6850eef6b613d8a7ad96bc17cc73ea8f2) Thanks [@aidenybai](https://github.com/aidenybai)! - Says where in the spec a value that can't be fingerprinted was built when the spec has a `VIEW`, as TLC does.

- [#3105](https://github.com/aidenybai/tla-ts/pull/3105) [`ac236c1`](https://github.com/aidenybai/tla-ts/commit/ac236c1f22e91d2cfeb1f93e1ad14c62333d1631) Thanks [@aidenybai](https://github.com/aidenybai)! - A JSON object or another record with thousands of fields no longer slows a check in proportion to the square of its field count. A check that reads an object with 20,000 keys now takes about a third of the CPU time.

- [#3119](https://github.com/aidenybai/tla-ts/pull/3119) [`2a57a99`](https://github.com/aidenybai/tla-ts/commit/2a57a992074a56d2a23146a27594a33fdfe103b4) Thanks [@aidenybai](https://github.com/aidenybai)! - Uses the workers of a TypeScript or JavaScript check whose state holds the result of a function with effects, such as the state of a model that imports `lodash-es` or `zod`. The check used to discard what its workers found and search every state on one thread.

## 0.0.25

### Patch Changes

- [#2731](https://github.com/aidenybai/tla-ts/pull/2731) [`a336b2a`](https://github.com/aidenybai/tla-ts/commit/a336b2aefbb3ea3f71257d8c5679095432bdfa05) Thanks [@aidenybai](https://github.com/aidenybai)! - Checks more of real TypeScript. Each public method of an exported class now runs as a step of one instance ([#2322](https://github.com/aidenybai/tla-ts/issues/2322)). If such a check passes 1,000 states, tla-ts stops it, names the class and exits with code 75 ([#2715](https://github.com/aidenybai/tla-ts/issues/2715), [#2757](https://github.com/aidenybai/tla-ts/issues/2757)). This includes a class whose states end after more than 1,000. To check all of them, add a `@constraint` method to the class that always returns `true`. Timers with a delay run where no other task is ready ([#2113](https://github.com/aidenybai/tla-ts/issues/2113)), Node's `buffer` ([#2360](https://github.com/aidenybai/tla-ts/issues/2360)) and `diagnostics_channel` ([#2435](https://github.com/aidenybai/tla-ts/issues/2435)) modules run, and `-calls` sets how many calls of each function a service runs at once ([#2650](https://github.com/aidenybai/tla-ts/issues/2650)). Projects load relative imports without an extension under Node10 resolution ([#2664](https://github.com/aidenybai/tla-ts/issues/2664)), workspace packages through tsconfig `paths` ([#2678](https://github.com/aidenybai/tla-ts/issues/2678)) and files of referenced projects ([#2625](https://github.com/aidenybai/tla-ts/issues/2625)). TypeScript files check on Windows ([#2497](https://github.com/aidenybai/tla-ts/issues/2497)). Values are checked against return types in native code, which takes 34% less CPU on Effect's `Chunk.ts` and 20% less on `Option.ts` ([#2671](https://github.com/aidenybai/tla-ts/issues/2671)). A fault in an action's trace now names the action, its arguments and its line ([#2252](https://github.com/aidenybai/tla-ts/issues/2252)), and a stopped check names the export ([#2697](https://github.com/aidenybai/tla-ts/issues/2697)). The compile cache on disk is off by default; set `TLA_TS_MODULE_UNITS=1` to turn it on ([#2597](https://github.com/aidenybai/tla-ts/issues/2597)). The release also has fixes for coverage, liveness, `-dfid`, `-generate`, symmetry, traces and the prover that match TLC and Z3 in more cases.

- [#2767](https://github.com/aidenybai/tla-ts/pull/2767) [`27fbbd9`](https://github.com/aidenybai/tla-ts/commit/27fbbd947b1526121967459016fcfe9af30a4995) Thanks [@aidenybai](https://github.com/aidenybai)! - `tla tlapm` and `prove()` now run the solvers installed on your machine instead of solvers written in TypeScript. They look for Z3, cvc5, veriT, Yices, Zenon, Isabelle, LS4, SPASS, E and Zipperposition in TLAPS's directory and then on the `PATH`. By default they try an SMT solver, Zenon and Isabelle in that order, as TLAPS does. `--method` and the new `backends` option choose other solvers and time limits, and `"tlapm"` gives the whole module to TLAPS. An obligation whose solver isn't installed reports which one to install. Checking a model with `tla` still needs no solver.

  `prove()` keeps each solver's results in `.tla-proofs` and reuses them on the next run. The new `cache` option sets another directory, and `cache: false` keeps nothing. Z3 and cvc5 stay running between obligations, and a later solver starts early when a core is idle.

- [#2957](https://github.com/aidenybai/tla-ts/pull/2957) [`3746113`](https://github.com/aidenybai/tla-ts/commit/374611369d5355ba5a61f2cde1b7ef209a3697f0) Thanks [@aidenybai](https://github.com/aidenybai)! - Fixes a wrong state count for a function expression with its own name, such as `const count = function step() { … step() … }`. Where the module had another function `step`, the check called that one.

- [#3014](https://github.com/aidenybai/tla-ts/pull/3014) [`8a80cf2`](https://github.com/aidenybai/tla-ts/commit/8a80cf229aaffd708b591c4d38ad6cca225ad3b5) Thanks [@aidenybai](https://github.com/aidenybai)! - Fixes a wrong answer in models where an inner variable has the name of an object parameter around it. Inside `(item: { tag: string }) => …`, `const item = { tag: "b" }; return item.tag;` in a block read the tag of the outer `item`.

## 0.0.24

### Patch Changes

- [#2347](https://github.com/aidenybai/tla-ts/pull/2347) [`6644ef6`](https://github.com/aidenybai/tla-ts/commit/6644ef684fd09e23dfbe64255482123fee5a0784) Thanks [@aidenybai](https://github.com/aidenybai)! - Fixes the 0.0.23 crash on Node 24, where every TypeScript check stopped with `TypeError: toBase64 is not a function` ([#2343](https://github.com/aidenybai/tla-ts/issues/2343)). Effect checks now run up to 10× faster ([#2317](https://github.com/aidenybai/tla-ts/issues/2317)), with a faster typed tier for records read by a computed key. It also includes 36 other fixes and 4 features merged since 0.0.23, mostly in TypeScript checks, React and TLC parity.

## 0.0.23

### Patch Changes

- [#2291](https://github.com/aidenybai/tla-ts/pull/2291) [`d625082`](https://github.com/aidenybai/tla-ts/commit/d625082935f4df6da4f1140cd408be38b40c1d1e) Thanks [@aidenybai](https://github.com/aidenybai)! - Check TypeScript faster and on more of it, and match TLC in more places. Compile and check run through lazily loaded program code and native fragments, so Effect's programmatic checks run about 3.9 times faster. TypeScript checks now call async exports and check what their promises settle to, pass callbacks that return promises, pass a live and an aborted AbortSignal, call a rest parameter only with the argument lists its tuple type allows, list NoInfer type arguments, fail on any throw from a function tagged `@throws {never}`, and read `@refines`, `@view`, `@symmetric` and `@actionConstraint` across imported modules. `-github` prints annotations for failing exports, a GitHub Action compares a pull request's base and head, and `prove` proves the TypeScript that `compile` compiled. Node's Headers, Response, AsyncLocalStorage and `node:stream` run, and a binary Buffer encodes in base64. Fixes: RandomSubset and RandomSetOfSubsets draw in TLC's order; EXCEPT keys, SUBSET sizes and unsorted values compare and hash as TLC does; a LET instance applies the connective it substitutes; coverage walks LET definitions under instanced RECURSIVE operators; the trace reevaluates Init after a warning; a printed VIEW evaluates on the unassigned variables of an incomplete successor; a UNION whose first set fails to enumerate fingerprints as TLC's UnionValue does; comments before `with` parse in linear time; and return checks accept primitives and honest type predicates.

## 0.0.22

### Patch Changes

- [#2064](https://github.com/aidenybai/tla-ts/pull/2064) [`d5424c0`](https://github.com/aidenybai/tla-ts/commit/d5424c03b07b9c89c9208b816dc99b97ee5d5c9c) Thanks [@aidenybai](https://github.com/aidenybai)! - Check TypeScript faster and match TLC in more places. Program code is analyzed lazily, native code compiles directly, and React server rendering crosses into the step engine 97.7% less often, so toggle.tsx checks about 30% faster. A model's state now keeps Map, Set, string, RegExp string and for-in iterators and the functions pending built-ins leave behind, and Node's EventTarget, Event and CustomEvent run. Fixes: models with typed model values fingerprint, permute, sort and look up values as TLC does; a function built with @@ or Bags stays unsorted until TLC would sort it; coverage and traces follow TLC around values that fail to sort or fingerprint; engine errors and uncaught errors print Node's messages; private elements on non-extensible objects follow ECMA-262; a generator suspended among evaluated operands keeps its place; and angle-bracket type assertions compile in a project.

## 0.0.21

### Patch Changes

- [#1590](https://github.com/aidenybai/tla-ts/pull/1590) [`1a9922e`](https://github.com/aidenybai/tla-ts/commit/1a9922ec72206c71f961d07493b497442399cf61) Thanks [@aidenybai](https://github.com/aidenybai)! - Check TypeScript faster in the native step engine. A function's program code fragments compile inline into their parent, a check step's last argument converts in its call's native run, the state's realm id lives in a native field, and startup scans only replayed definitions, so Config.ts at 4 workers takes about 7% less CPU. Fixes: a parameter typed as a 0- or 1-element tuple or as a record with numeric keys now checks instead of stopping the file, an integer literal past TLC's range skips only its export with a note, a TypeScript file that doesn't exist is reported instead of crashing, an export with a trailing optional parameter tla-ts can't list is called without it, and joining no items no longer recurses forever.

## 0.0.20

### Patch Changes

- [#1538](https://github.com/aidenybai/tla-ts/pull/1538) [`eaefc53`](https://github.com/aidenybai/tla-ts/commit/eaefc53e69a5be998721fe8e51610067cde27e7d) Thanks [@aidenybai](https://github.com/aidenybai)! - Check TypeScript faster with several workers. Each worker now drops a successor it has already seen as soon as it makes it, instead of holding it to the end of the expansion. Effect's Config.ts uses about a quarter less CPU at 4 workers, with the same output.

## 0.0.19

### Patch Changes

- [#1522](https://github.com/aidenybai/tla-ts/pull/1522) [`3924221`](https://github.com/aidenybai/tla-ts/commit/392422126a0407bfdc0171425ec2c43fc8a2103c) Thanks [@aidenybai](https://github.com/aidenybai)! - Check TypeScript faster. The step engine now runs more of JavaScript natively instead of through JS.tla: BigInt arithmetic and comparisons, WeakMap keys, splicing arrays, closing iterators, a module's context, entering a block, loop or `catch` scope, and TLA+'s `Len`, `Head`, `Tail` and `\o`. Each expansion reuses a conversion it already made, two states compare their heap sizes before either is built, and canonical states skip pages with no rejected promises. Plain TLA+ checks start faster: the standard modules' tokens are read from recorded data, and SANY's semantic generator loads only when SANY analyzes a spec. The typed tier keeps a spec whose action primes a variable through a parameter or a definition. Under liveness checking, `-dump` writes a state's stuttering step when its next states fail to evaluate, as TLC does.

## 0.0.18

### Patch Changes

- [#1518](https://github.com/aidenybai/tla-ts/pull/1518) [`1ab8858`](https://github.com/aidenybai/tla-ts/commit/1ab885839c5172ef93d05ee1a839b85411d59a3a) Thanks [@aidenybai](https://github.com/aidenybai)! - Check Effect's HashMap.ts and Option.ts again. Since 0.0.17, a type with one constructor whose every call throws, such as `Option.gen`, stopped the whole check, even when the type's other constructors built values. tla-ts now stops only when no constructor of a type builds a value. Native array loops fall back to JS.tla when an array's prototype turns exotic during the loop, so a proxy's `has` trap runs as it does in Node. A fault now shows the arguments of the call it comes from, a printed VIEW is evaluated at the level of the state it prints, each loaded file compiles once, and plain TLA+ checks start faster.

## 0.0.17

### Patch Changes

- [#1501](https://github.com/aidenybai/tla-ts/pull/1501) [`9a33368`](https://github.com/aidenybai/tla-ts/commit/9a3336858f3d8fcd596f1a6ac9b96657ceebeee0) Thanks [@aidenybai](https://github.com/aidenybai)! - Check more of real TypeScript programs. `process.getBuiltinModule` returns the module that `require` would, `node:v8`, `node:url` and `node:zlib` import and stop only where a program calls into them, a bundler project loads a relative import without an extension, and values build from classes that a type-only import names. A check now stops with a message, instead of guessing, at a `module.exports` that holds a function by its name and at a constructor whose every value throws. Workers launch faster: the program's layout is copied into shared memory once, and a namespace finds an export by binary search.

## 0.0.16

### Patch Changes

- [#1481](https://github.com/aidenybai/tla-ts/pull/1481) [`c729991`](https://github.com/aidenybai/tla-ts/commit/c72999159115e22674cb8ad3c28ee25b8028472e) Thanks [@aidenybai](https://github.com/aidenybai)! - Check TypeScript faster. An action's call and the jobs it queues run as one native hook, and `Function.prototype.apply`, `Map` and `Set` run natively, so three expansions of Effect.ts take about 15% less CPU. A canonical state reads fields by shape slot and copies unchanged slots in runs, and a page takes its new records in one write, which cuts Config.ts's page writes from 40 to 25 s of CPU. A check that launches no workers no longer builds the workers' plain record, which saves about 0.5 s on Brand.ts, and compiling a module skips empty constructor groups.

## 0.0.15

### Patch Changes

- [#1468](https://github.com/aidenybai/tla-ts/pull/1468) [`886742f`](https://github.com/aidenybai/tla-ts/commit/886742f3338b990e5567c7d7fa436e9a1e4b0271) Thanks [@aidenybai](https://github.com/aidenybai)! - Check TypeScript faster on several workers and in the native step engine. A worker builds a function's compiled body the first time it reads it, and sends a successor it repeats within one expansion once, so Config.ts at 4 workers takes 7% less CPU and 32% less memory. The step engine destructures objects and builds RegExp literals natively, which cuts 1.6M heap crossings from three expansions of Effect.ts. Parsed source ranges are two token ids, not objects. Two fixes: a rebuilt trace reseeds its generator for the state TLC has current, and a postcondition sees a rebuilt successor as TLC's does.

## 0.0.14

### Patch Changes

- [#1452](https://github.com/aidenybai/tla-ts/pull/1452) [`5f57b41`](https://github.com/aidenybai/tla-ts/commit/5f57b41494063a4ffa6e278001002668d1389c4c) Thanks [@aidenybai](https://github.com/aidenybai)! - Checking real TypeScript gets faster and more exact. A `-shared` run now checks each file against its own program, so every file prints what it prints alone, and 138 Effect files take 20% less CPU than one run per file. Check workers keep the native heap's arrays in V8's fast mode, which cuts worker CPU on Effect's Config.ts by 16%. Sets of up to 32 elements sort faster in compiled code, and the step engine checks set membership natively. Functions with `Set` or `Map` parameters no longer report a false violation when the program never names those types. When tla-ts itself crashes, the CLI prints the error and a link that opens a prefilled GitHub issue. `-continue` traces and TLC's random values now print as TLC prints them. `tla-ts prove` no longer runs tlapm from `PATH`; it reports that tla-ts has no tlapm backend.

## 0.0.13

### Patch Changes

- [#1405](https://github.com/aidenybai/tla-ts/pull/1405) [`7123a02`](https://github.com/aidenybai/tla-ts/commit/7123a02a9276e2e7561c2e1a94684bb7912c49de) Thanks [@aidenybai](https://github.com/aidenybai)! - Check TypeScript faster and report more of it by name. Effect's `Channel.ts` checks within Node's default heap again. The step engine runs `try`, `Array.prototype.find`, `new Error(message, { cause })` and the check for whether a program exits in native code, and it reads an object's rejection flag only where one can be set. Mounting a React component in development mode takes 34 s instead of 20 minutes. A false invariant of a module without state is reported by its name, and a script model's errors point to their place in its source. `AbortSignal.any` follows its source signals as in Node, `AbortSignal.timeout` aborts its signal the way Node's unref'd timer does, and a program can compare the host clock's times with a number off its grid. `TLCGet("level")` reads TLC's levels during liveness checking, and the old-style `cvc3`, `cvc33` and `yices3` methods map to tlapm's.

## 0.0.12

### Patch Changes

- [#1274](https://github.com/aidenybai/tla-ts/pull/1274) [`bef3b79`](https://github.com/aidenybai/tla-ts/commit/bef3b792f0abc0b57e4f66cc4924a4eba3e7d916) Thanks [@aidenybai](https://github.com/aidenybai)! - Check TypeScript faster and closer to Node and TLC. TypeScript checks run in a native step engine by default, and workers expand compiled states on their own threads. `process.exit` replaces the `@initially`, `@noDeadlock` and `@terminating` tags. `@assume`, `@actionConstraint`, `@postcondition` and `@view` are gone, and `@always` needs the state before the step as its parameter. Checks render React components and fire user events, run `eval` and `Function` on strings the program spells out or builds as it runs, import Node's `events`, `util`, `process` and `path`, and follow a tsconfig's `paths`. An export that runs out of heap stops alone while the others are checked, and a check that reaches something tla-ts leaves out exits 75. The evaluator and checker match TLC in more places, including set printing and sorting, `-maxSetSize`, coverage and liveness.

## 0.0.11

### Patch Changes

- [#1002](https://github.com/aidenybai/tla-ts/pull/1002) [`9a5e784`](https://github.com/aidenybai/tla-ts/commit/9a5e784e2b2fa10ae12bdf82bff8cea479fd7bbb) Thanks [@aidenybai](https://github.com/aidenybai)! - Check TypeScript faster and check real projects: JS.tla runs natively, successor workers get only new states, startup skips work a check doesn't read, `.js` imports load their `.ts` sources, enums and parameter properties compile as tsc does, exports that take objects get inputs from the program's own constructors, a check fails only on an engine error, and a check that calls no export says so.

## 0.0.10

### Patch Changes

- Check TypeScript files. `tla-ts bank.ts` compiles `bank.ts` to `Bank.tla` and `Bank.cfg`, writes them beside it, and checks them like a TLA+ spec, with the same output and exit codes. `docs/typescript.md` describes what compiles and the JSDoc tags for properties, fairness and options ([#330](https://github.com/aidenybai/tla-ts/issues/330)).

- Mark the end states of a TypeScript model with `@terminating` on a boolean function. States where it holds take a step that changes nothing, like PlusCal's `Terminating`, so they aren't deadlocks, and deadlock checking stays on for the rest ([#446](https://github.com/aidenybai/tla-ts/issues/446), [#465](https://github.com/aidenybai/tla-ts/issues/465)).

- Read only the first word after `@leadsTo` as its target in a TypeScript model, so a description on the lines after the tag no longer fails the compile with "names an unknown function" ([#447](https://github.com/aidenybai/tla-ts/issues/447), [#464](https://github.com/aidenybai/tla-ts/issues/464)).

- Keep a check's workers when the search creates strings, and check the model again on one worker only when the search orders two of them ([#436](https://github.com/aidenybai/tla-ts/issues/436)).

- Use less memory on long evaluations. A lazy function keeps only the bindings its body reads, and a value that reads no variable drops the scope it was computed in ([#359](https://github.com/aidenybai/tla-ts/issues/359)).

- Report TLC's error when comparing stored values of different types, such as a record and a tuple. Their hashes used to decide the comparison first, so the check passed where TLC fails ([#366](https://github.com/aidenybai/tla-ts/issues/366)).

- The SMT solver stops watching the garbage collector however a check ends. A problem without `check-sat`, an unsupported input, or a stack overflow ended the check without releasing its resource limit, so a `GCProfiler` it had started near the heap limit kept running in the caller's process ([#376](https://github.com/aidenybai/tla-ts/issues/376)).

- When a temporal property fails to evaluate, the trace tla-ts prints for the failure now reads `TLCGet("level")` of the search, as TLC's does. The liveness checker left its source state set when an evaluation threw, so every step of the trace read the level of the state it last checked ([#375](https://github.com/aidenybai/tla-ts/issues/375)).

- With `-continue`, an `ALIAS` no longer changes what `TLCGet("level")` and `Trace` read in the rest of the search. Printing a trace with an alias left both pinned to the trace's last state, so a later invariant that read the level could fail where TLC's holds ([#374](https://github.com/aidenybai/tla-ts/issues/374)).

- Compile a function defined in a `LET`, such as `LET f[x \in S] == ...`, once instead of each time the `LET` is evaluated. The mongodb-txns `ClientCentricTests` falls from 47.4 G to 41.6 G instructions and from 372 MB to 113 MB, and `MCKVsnap` from 115.3 G to 105.3 G and from 488 MB to 294 MB ([#373](https://github.com/aidenybai/tla-ts/issues/373)).

- Evaluate an `INSTANCE` substitution once each time an instantiated operator is evaluated, as TLC does with a lazy value, instead of at each use. A substitution that prints now prints as often as in TLC. The summerset `MultiPaxos_MC`, which checks a refinement with `proposed <- proposedSet`, falls from 967 G to 756 G instructions ([#372](https://github.com/aidenybai/tla-ts/issues/372)).

## 0.0.9

### Patch Changes

- Check a spec whose union mixes tuples and strings, as TLC does. It used to fail to fingerprint the set ([#362](https://github.com/aidenybai/tla-ts/issues/362), [#378](https://github.com/aidenybai/tla-ts/issues/378)).

- Parse a recursive operator that passes an operator parameter to itself ([#363](https://github.com/aidenybai/tla-ts/issues/363), [#378](https://github.com/aidenybai/tla-ts/issues/378)).

- Lint a constant definition with many records in linear time instead of quadratic time ([#361](https://github.com/aidenybai/tla-ts/issues/361), [#378](https://github.com/aidenybai/tla-ts/issues/378)).

- Warn when a parallel check falls back to one worker because the search created a string. The CLI names the string on stderr, and `onProgress` gets a `sequential-fallback` event ([#360](https://github.com/aidenybai/tla-ts/issues/360), [#378](https://github.com/aidenybai/tla-ts/issues/378)).

- Support `-continue`. `tla-ts Spec.tla -continue` prints each invariant and action property violation and keeps exploring, like TLC, instead of rejecting the flag. `check()` takes `isContinued` and reports each violation to `onProgress` as a `violation` event. A continued check runs on one worker ([#358](https://github.com/aidenybai/tla-ts/issues/358)).

- Compile specs faster and evaluate them as TLC does. One pass over the definitions computes their levels, effects and read variables, and the evaluator's value caches are gone, so operators and lazy functions evaluate again at each use. State checking is 5 to 15% slower without the fingerprinter's value cache, and a check no longer shares TLC's own modules with earlier checks in the process ([#357](https://github.com/aidenybai/tla-ts/issues/357)).

- Read TLA+ source faster. The lexer classifies characters by code through one table instead of testing them with regular expressions, and tries only the operators that start with the current character ([#355](https://github.com/aidenybai/tla-ts/issues/355)).

## 0.0.8

### Patch Changes

- Start checking small specs faster. TLC's orders reuse the parse of the root module, the contexts of TLC's own modules are built once per process, and SANY's context tables hash each name once ([#353](https://github.com/aidenybai/tla-ts/issues/353)).

- Let Bun collect garbage during parallel model checking. Each worker now takes a short break about every 100 ms of a level, so ten workers on a large model no longer use more memory than the machine has ([#352](https://github.com/aidenybai/tla-ts/issues/352)).

- Check specs in hosts that disallow code generation from strings, such as Cloudflare Workers or a page whose CSP lacks `'unsafe-eval'`. `check()` used to throw an `EvalError` there. It now evaluates with the interpreter instead of generated code ([#351](https://github.com/aidenybai/tla-ts/issues/351)).

- Check specs with less CPU time. The checker reads and parses a spec's modules once instead of once for each order TLC uses, and parses TLC's own modules once per process ([#350](https://github.com/aidenybai/tla-ts/issues/350)).

## 0.0.7

### Patch Changes

- Check actions faster when other guards come before their label guard, as in `turn = self /\ pc[self] = "a"` ([#342](https://github.com/aidenybai/tla-ts/issues/342)).

- Fingerprint stored states faster by keeping the fingerprints of shared values from one level to the next ([#341](https://github.com/aidenybai/tla-ts/issues/341)).

- Check `UNCHANGED` faster on specs with many variables. It copies the state once instead of once for each variable it names ([#340](https://github.com/aidenybai/tla-ts/issues/340)).

## 0.0.6

### Patch Changes

- Fix `prove` never returning under Node on `\A n \in Nat : n + n = 3 * n BY SMT`. Factoring a polynomial with a large discriminant no longer loops, so the SMT solver answers unknown at its time limit ([#334](https://github.com/aidenybai/tla-ts/issues/334)). Fix `prove` under Bun, which spent most of its time reading heap statistics. A module that took 45.4 s and failed a proof now proves in 241 ms ([#335](https://github.com/aidenybai/tla-ts/issues/335)).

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
