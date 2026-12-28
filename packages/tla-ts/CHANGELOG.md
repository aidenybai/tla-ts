# tla-ts

## 0.0.34

### Patch Changes

- 03ac4ec: Reports the same error as TLC when a spec compares `Any` with another value. A trace whose violating state holds `Any` now also prints what the steps before it print, as TLC does.
- d05d24d: `tla tlapm` no longer proves a false contract whose `TLA.assume` reads state that the call changes.
- b89b39f: A `TLA.assume` at the top level of a file can contain `*/` or `@`. `*/` stopped both commands, and `@` crashed `tla tlapm`.
- 78c8271: Checks async code that throws and catches errors faster.
- 8d4528a: `tla tlapm` proves the `TLA.loopInvariant` of an exported function that has no `TLA.contract`. Before, it passed a false one.
- 94f9d72: Loads a package that tests for `Blob.prototype.stream`, as `fetch-blob` does. A call of `stream` stops the check with an error.
- 7aa0d16: Stops by name where a program reads the stack that `Error.captureStackTrace` puts on an error whose message Node writes and tla-ts doesn't know. The stack used to leave the message out.
- 5cd12d1: `tla` skips the values that `TLA.assume` leaves out when the assumption is inside a `try` with a `catch`. It used to run the `catch` for them and report a false violation.
- c8ab1d9: Calls the static methods, getters, overloaded methods, methods with a quoted name, and function fields of an exported class. A class with such a member can now have more states, so a file that passed can stop at the limit of 1,000 states and exit with code 75.
- 799a016: Throws Node's `DataCloneError` where `structuredClone` gets a `Headers`. The check used to copy it as `{}`.
- d4a1dec: `tla tlapm` no longer proves `TLA.unchanged` or `TLA.eq` of an object, array, Map or Set that a call changed. Both commands compare the messages of errors, and tell apart Sets and Maps that hold an object different numbers of times.
- b810e0d: Tells two clock reads apart in a check that compares a state with the one `before` it, and in a fair action. A step that replaced a `Date.now()` or `performance.now()` value used to look as if it kept the value, so a false check could pass.
- b191f80: Limits the argument lists of an exported class's constructor, as for a function. A class whose constructor has too many now gets a line that says why tla-ts skips it. Before, such a check could run out of memory.
- fbceb74: Adds laws, invariants and contracts that you write in ordinary TypeScript with `TLA` from `tla`, such as `TLA.forall`, `TLA.invariant` and `TLA.contract`. `tla` checks them and `tla tlapm` proves them, over classes, callbacks, thrown errors and npm packages. The `TLA` functions replace the JSDoc tags: write `TLA.fair(action)` instead of `@fair`, and each old tag now fails with the call to use.
- 73730f2: Ends a check of a throttle or a rate limiter beside a counter that nothing reads, such as a number of calls. The proof about such a counter now skips a state whose times another of its states already allows.
- c71287f: `tla <directory>` checks the `TLA` laws in its files, and a `TLA.always` or `TLA.constraint` that the entry re-exports sees the state before the step.
- f711c37: Treats an element of a mounted React component, `document`, `window` and an event as instances of `Object`, as a browser does. `element instanceof Object` used to be `false`. `String(element)` gave `[object Object]` and now stops the check with an error.
- c36fa28: Shows the arguments of a call that tla-ts takes from the program's own code in every file that names a step: `-dump dot,actionlabels`, `-dumpTrace` and `-simulate file=`. These files showed the number of the call.
- 9d41f48: With `-coverage`, counting an empty product or set of functions no longer fails a check when one of its components can't be sorted, such as `{2, <<1>>} \X {}`.
- 7f6c4ab: Ends a check of a model that keeps a time from the host's clock in a program that uses `node:zlib`. The check kept every state that a later time gives, so it never ended.
- 803173f: Lists the same positions as TLC when an expression inside a set of sets fails as the state is fingerprinted. The list could repeat positions and add the operands of the failing expression.
- 3a5cf69: Uses less stack to prepare long functions for a check. The walks that resolve names, find an operator's level and find the definitions it reads no longer take a call for each nested `LET` body and `ELSE` branch.
- 3256eb8: `tla` checks a `TLA.loopInvariant` of a `for (;;)` loop. It stopped with an error before.
- 5904df7: `TLA.modifies` sees more writes. `tla` missed a write to a static field of a class without a constructor. `tla tlapm` missed `Object.freeze` and a change of a property's attributes.
- a785ba9: Names the handlers of a React component that tla-ts never calls, such as `onFocus` or `onKeyDown`. It fires only clicks, submits and changes, so a component whose `onFocus` handler throws passed without a line about that handler.
- 50948ad: Runs `validateHeaderName`, `validateHeaderValue`, `isValidHeaderName` and `isValidHeaderValue` of `node:http`, and reads its `STATUS_CODES` and `METHODS`. The check used to stop at each of them.
- bc6910f: `TLA.fair` and `TLA.strongFair` work on an action that the checked file re-exports, and on an action that `TLA.contract` wraps. `tla` used to ignore them there and report a run that never calls the action.
- c105200: `TLA.leadsTo` works in a file that the checked file re-exports and in a directory. Its second function can hold a `//` comment.
- d6c9885: `tla tlapm` knows the types inside a file that another file imports or re-exports. It used to lose the type of a parameter in a nested `TLA.forall` there, so it refused or couldn't prove a true law.
- 11d3ee3: Refuses a law or a contract whose `TLA.assume` and `TLA.assumes` facts can never all be true. `tla` exits with 75 when none of its calls meets them, and `tla tlapm` exits with 255 when it can show that no input does. A loop invariant that is false as its loop starts now always fails the proof, and a file that holds only `TLA.forall` laws can call `TLA.assume(fact)` inside them.
- 55aa9dc: Says when tla-ts calls a function with only some of the values that its parameter's type allows, such as a `Box<S["Type"]>` that the file builds only with `boxNumber()`. The note reads `tla-ts calls decode only with …`, and the closing line no longer counts the function as checked. Before, such a check passed without a warning.
- a7c11fa: Calls the methods, getters and static methods that an exported class inherits from a class in your program. It prints a line for a base from a package or from JavaScript itself, such as `Map`. A class with such a base can now have more states, so a file that passed can stop at the limit of 1,000 states and exit with code 75.
- 3c0c04f: Fixes a proof that removed an array element which JavaScript can't delete, for example with `list.length = 0`. Array methods in proofs now also write in the standard's order, so an array that a failed `splice`, `shift` or `unshift` leaves behind is the one that Node leaves.
- 2dcdb11: Warns when an option or a check keeps every state of a model that stores a time, since such a check may not end. `-coverage`, `-continue` and a temporal property do so, for example. The warning names what keeps the states.
- bdcecd7: `tla` and `tla tlapm` say how to import `TLA` where they can't read an import, rather than report a spec of 56 million characters.
- d3bc33e: Comparing two sets with `=`, or looking up a function key, now fails as TLC does on elements that can't be compared, such as `(UNION SUBSET {{1} \X {1, 2}}) = UNION SUBSET {{"a"} \X {1}}`.
- c861270: Stops `check` with an error when an exported class passes 1,000 states. It returned `success` before, although it had left out the later states.
- 4a25e71: Stops by name where a program reads an error's stack that runs through one of Node's modules, such as `node:events` or `node:util`. The check used to go on with tla-ts's own file and line for that frame.
- 7f2ce6f: Makes `check` return an error when it can call none of a file's exports. It returned `success` before, although it had checked nothing.
- 54b4d7f: Makes `check` return an error for a law or a contract whose assumptions no call meets. It returned `success` before, although it had checked nothing about it.
- 4098d54: Loads a CommonJS package that esbuild or TypeScript built with `import *` of node:fs, node:http or another module of Node that tla-ts only stands in for. These builds list the names of the module, where the check stopped.
- 78f4865: Shows the arguments of a call that tla-ts takes from the program's own code, such as `arguments |-> <<>>` for `next()`. A fault and a step of a trace showed the number of the call instead, such as `<<1>>`.
- 7c85654: Tells a literal type such as `0.5`, `4294967296` or `5n` from every other number or bigint. A function with the return type `0.5` that returns 0.7 is now reported, and the type predicate `value is 0.5` no longer accepts every number.
- 5b20643: A top-level `TLA.assume` takes a named function and facts about the state as the program loads. `TLA.assume` in an invariant or a temporal property is an error, because it would hide states.
- acd7b5f: Load 17 more Node modules, such as `node:readline`, `node:tls` and `node:assert`. `node:path/posix`, `node:path/win32` and `node:util/types` work, and the others stop the check by name where the program uses a member without a model.
- adfc8d9: `tla` checks a `TLA.loopInvariant` only on the calls that the function's `TLA.contract` covers, as `tla tlapm` does.
- e67aa56: Names the error where an invariant, a law, a step or a file's top-level code throws one whose message Node writes, such as `URIError`. The check used to say that it can't read the message, and exited with 75.
- ec31f16: Checking a TypeScript file whose export takes `any` starts faster in a large package. tla-ts reads only the files that call that export, not every file that calls another export of the same module.
- f43d9e3: Checks async functions faster. A function that awaits, also inside `try` and `catch`, now stops and goes on in native code.
- 09369ce: Checks async functions and generators faster where a loop awaits or yields. The whole loop now runs as native code.
- 19724f5: Checks code that compares and adds `Date.now()` times faster. A cache with expiry times takes 5.5 s instead of 7.5 s.
- 35d8a65: Checks async functions faster where an expression goes on after an `await`, as in `total += await read()`, and where a `finally` block awaits.
- c3ed942: Stores a `Date.now()` time in a `Map` faster.
- 19f29d4: `tla tlapm` proves laws and contracts that need a `TLA.forall` to be false, or that assume one, when its parameters have finite types. It used to report such a law as unproved.
- 9f39bad: Says when tla-ts builds a parameter only with values that leave out part of its type, such as an `Outcome<string>` that the file builds only with `fail(): Outcome<never>`. The note reads `tla-ts calls decode only with …`, and the closing line no longer counts the function as checked. Before, such a check passed without a warning.
- aa94647: Prints a note when a function throws an error of its own in a state, such as `"parse throws (not a violation): bad a"`. tla-ts printed this note only for a function that reads no state. Exit codes stay the same.
- 8e778dc: Mounts the React components of a project whose `@types/react` is older than 18.2.6 in a file that needs those types, such as one that imports `MouseEvent`. tla-ts called them as plain functions, so a check could pass though a click throws.
- ff89c5e: `tla` no longer gives a wrong result for a program whose recursion almost fills the check's stack. A check that overflowed its stack while it loaded the program could go on with half-made native code. It could then miss a violation or report one that doesn't exist.
- 475b832: Compiles files that export many functions faster. tla-ts searched the values of each parameter twice, and now searches them once.
- f93db23: Compiles a model whose types declare `AbortSignal` without `AbortSignal.any`, as `@types/react-dom` does in a program without the DOM library. An exported function with such a parameter used to stop the compile with a TypeError.
- c624165: Leaves `@constraint`, `@actionConstraint` and `@view` functions out of the invariants that `tla tlapm` proves about a TypeScript file, so one file can bound its model check and still be proved for every value.
- 54501c8: `TLA.forall` and `TLA.exists` no longer ignore the set you pass. Both commands ignored it for a function without parameters, and `tla tlapm` ignored it for a function with typed parameters.
- a52781b: `tla tlapm` proves the laws of a file that the checked file exports as a namespace, with `export * as door from "./door.ts"`. It used to skip them and report success. It also reads every law that `export *` brings in the same way as one in the file itself.
- 5f3b771: Refuse to prove a program whose check has a return type that may be a boolean but need not be, instead of leaving the check out.
- e8b4433: Fix a check that has to compile the program again to run a Node module, such as `node:util`. It printed one note twice and left out the note of the export that used the module first.
- 3f15258: `tla tlapm` no longer proves a false contract that calls a function in `pre` which writes to a `Map` or a `Set`. The write used to change the state from before the call too.
- a8685e7: `tla tlapm` no longer proves a false law whose inner `TLA.forall` or `TLA.exists` calls `TLA.assume`, and both commands read `TLA.assume(() => fact)` in a contract.
- 536d86f: `TLA.view` works when `tla` checks a directory. It used to hide which calls ran and what they returned, so `tla` could report that a correct service isn't linearizable. The view now applies to the states where no call is running.
- 5e3ec5f: Checks an async function that returns `Date.now()` or `Math.random()`, where the check stopped before.
- 0bc8eb4: Read a class that a Node module shares with the global object as the same object, as Node does. `require("node:buffer").Blob === Blob` was false before, and so were `File`, `atob`, `btoa`, `util.TextDecoder` and `crypto.webcrypto`. `node:url` and other modules also keep Node's own class after a program replaces the global.
- 36ad2d3: Tells an `AbortSignal` by its class as Node does, through `instanceof`, `Object.getPrototypeOf(signal).constructor.name` and `Symbol.toStringTag`. node-fetch 2 and 3 test the `signal` option this way, and the check used to stop there.
- 4b5fcf1: Prints a line that names the members of an exported class or object that the check doesn't call, such as getters, static methods and inherited methods. Before, a run could pass without a word about them.
- 572125b: `tla tlapm` proves the `TLA.invariant` calls of a program whose state never changes. Beside a law or a contract it skipped them, so a false invariant passed, and without one it stopped.
- 6b6cada: Run a file that imports every export of a Node module of which tla-ts models a part, such as `import * as WorkerThreads from "node:worker_threads"`. A member without a model stops the check by name where the program reads it.
- 898afc0: Keeps the object that an assignment such as `box[key] = await value` uses as its key while it waits. The check used to lose that object, and could write another object's name as the key.
- 9448550: Runs `TextDecoder` for UTF-8, both the global and the one from `node:util`, with `fatal`, `ignoreBOM` and `stream`. The check used to stop at its first `decode`. Another encoding still stops, by name.
- adf29d2: `tla` checks the states that a re-exported function reaches when it changes the state and then throws. It used to explore no state if no call both changed the state and returned, so it could pass a file whose invariant fails.
- d3a5d10: Prints the first line of an uncaught exception as Node does where an ES module read or set the error's stack before it threw the error, where the error has no frames, and where the module throws a value that isn't an object.
- 81d6490: `check({ ...spec, trace })` and `npx tla <file> --trace <path>` check whether a spec allows the states that real code recorded. They name the first step that the spec doesn't allow, and the CLI then exits with 15.
- 0c6e7dc: Says why a check of a directory can call none of its functions, such as a parameter of type `1 | "1"`. It said that the directory exports no function.
- 235c569: `tla` checks `TLA.eventually`, `TLA.leadsTo` and `TLA.refines` in a program whose actions never change its state. It used to pass them without looking at any state.
- 3262354: `tla` checks a directory whose calls take, return or throw text such as `é` or `😀`. It used to stop with `tla-ts can't show a string of a character TLA+ strings lack`. A trace shows such a character by its code, as in `main.set('\\u00E9')`.
- eb1e8d8: `tla` refuses a contract or a law whose assumptions no call meets in a directory and in a file that the entry re-exports, not only in the entry.
- 1e62f18: Runs `URL` on Node 26.8 and later, with `fileURLToPath`, `pathToFileURL`, `urlToHttpOptions`, `domainToASCII` and `domainToUnicode` of `node:url`. The check used to stop at the first use of one of them. A host with characters outside ASCII still stops, by name.
- 53a4b5d: Runs `url.parse`, `url.format`, `url.resolve`, `url.resolveObject` and `url.Url` of `node:url` on Node 26.8 and later. The check used to stop at the first use of one of them.
- c458ccd: Runs `URLSearchParams`, both the global and the one from `node:url`. The check used to stop at its first use.
- 284a90e: Explores two states whose `TLA.view` values differ only in a private field, a closure variable, a class or another part that a trace doesn't show. The check counted them as one state and could pass although an invariant fails in the second one. A view that returns a time from the host's clock inside a `Date` now stops the check, as a view that returns `Date.now()` does.
- ee654ff: Checks a large spec with a `VIEW` and temporal properties with the compiled search, when the `VIEW` is a tuple of the spec's variables. The interpreter starts the search and hands it over once enough states are queued, so a small spec costs what it did before. The compiled search now also compares functions, inside other functions, whose keys may be integers or model values.
- 9254346: No longer reports a run where one read of `performance.now()` equals a time between two nanoseconds, such as `5.001953125`, which Node can't return in the first 24.8 days of a process.
- 30be0c8: Proves programs that use all of `eventemitter3`, `superjson`, `qs`, `immer`, `cron-parser` and `semver` with `tla tlapm`. A proof can now run `URL`, a symbol's `description`, writes to an error's `stack` and the text of a TypeScript function. It also proves programs in which a package replaces an object that it made as it loaded. An error with a `code` from Node has a prototype of its own, as in Node.

## 0.0.33

### Patch Changes

- d9e9a7c: Stops blaming correct code when a program calls a callback with an argument that tla-ts didn't list. The callback returned `undefined`, even where its type doesn't allow that, so `onValue(1000).x` failed the check. It now returns one of its own listed results. A callback that is a type predicate now tests every argument against its type.
- 0973501: Runs `-simulate`, `-generate` and `-dfid` on a TypeScript model that calls a function of node:util, node:stream, node:crypto or node:zlib, or `eval` with a string that the program builds. They stopped with "tla-ts can't", though a normal check ran the same model.
- 8c74158: Loads a CommonJS package that Rollup, TypeScript or Babel built with an import of node:http, node:https, node:url or another module of Node that tla-ts only stands in for. The check stopped at `"default" in http` or `http.__esModule` when the package loaded.
- 62b2699: Runs Node's punycode in a package under node_modules that requires it, so a check loads node-fetch 2, whatwg-url and tr46. Where Node prints its deprecation warning, such as in the program's own files, the check still stops.
- 1df0307: Proves that nothing reads an endless counter faster on several workers. The workers now also take the proof's states where fewer states than workers wait. With 8 workers, the check of Effect's `Effect.ts` took 12 minutes instead of 20 in one pair of runs. It takes as long as before with 4 workers, which already shared its proof.
- 784a911: Starts faster when an invariant reaches a lot of code. A script that calls `gzipSync` once takes about 3 s less.
- 723bb80: Loads CommonJS files faster by running sloppy functions in the native engine. `ramda` takes about 19% less CPU to load.
- 9e8f05e: Fixes slow checks with `-coverage`. Since 0.0.32, each step searched the whole new state for sets that aren't listed yet, and one small class took nine times as long to check.
- f97628e: Check a file faster when its functions return many values outside their declared types. The check of Effect's `Channel.ts` takes about 5% less CPU time.
- 8da0905: Prints the trace of a violation much sooner where many steps lead out of the state before it and the states are large. Where a value of the violating state fails to evaluate, the trace now also prints what the steps before it print, as TLC does.

## 0.0.32

### Patch Changes

- 8341674: Decompresses Brotli with Node's `node:zlib`: `brotliDecompress`, `brotliDecompressSync`, `createBrotliDecompress` and `BrotliDecompress`, with dictionaries and parameters. Each stopped by name before.
- 1fc0ffc: Compresses Brotli with Node's `node:zlib` at qualities 4, 10 and 11: `brotliCompress`, `brotliCompressSync`, `createBrotliCompress` and `BrotliCompress`. Each stopped by name before. The other qualities still stop by name.
- c4e0c44: Stops with a result, rather than on the heap limit, where a function returns a template literal of a counter that nothing else reads, as solid-js's `createUniqueId` does.
- 8671cea: Puts only the environment variables that a program reads into its compiled code. The compiled code of a program that uses `process` changes once, and then stays the same when other variables change. A program that lists all of `process.env` still gets every variable.
- 58ee395: `-coverage` now counts the comparisons TLC makes when it sorts a function's keys, where a filter or `DOMAIN` returned keys such as `SUBSET S`.
- 920fbd1: Check a model faster when a step calls a function of node:util, node:stream, node:crypto or node:zlib. tla-ts no longer runs that step a second time before it compiles the library in.
- 4af83d5: Runs `setInterval` and `clearInterval` in a program that runs once, such as a script or a test, until the program clears the interval. A model that starts an interval still stops, and the message now says why.
- 8d9e6f5: Runs the promise jobs and timers that an action queues before it throws. Before, the check and the proof dropped them, and could pass an invariant that they break.
- e183b16: Prints a note when an action sets a timer, calls `setImmediate`, posts a message to a `MessagePort` or starts work in `node:zlib`. tla-ts runs that callback before the next action, so a check doesn't cover another action that runs first. The note names the function and its line. State counts and exit codes stay the same.

## 0.0.31

### Patch Changes

- cfc29d7: Asks nothing as it prints the trace of a violation with an `ALIAS` that uses `PickSuccessor`, unless a constraint excludes the last state, and names the action in the question that a simulation asks.
- 1cd60a1: An `ALIAS` now reads `TLCGet("level")'` as the next state's level, and reads the level, the action and `Trace` of a last state that leaves a variable unassigned, as TLC does.
- 1846b18: Counts the same comparisons as TLC under `-coverage` when a step applies or updates a function whose keys are sets, tuples or functions.
- d3ee2ee: Names the array limit when a TypeScript or JavaScript check needs a set or sequence of more than 134,217,728 elements. It printed TLC's "Java heap space", which reads as a memory failure. TLA+ specs keep TLC's message.
- ab6200f: Fixes a false proof of programs that tell an async or generator function from an ordinary one, such as by `constructor.name`. The proof took all three for ordinary functions.
- 3586232: Compiles TypeScript files that build many objects faster. tla-ts reads the values that a constructor call takes in one pass when it compares them with those of other calls.
- 051e470: Fixes a false proof of programs that read the `length` or `name` of one of JavaScript's own functions, such as `Object.keys.length`, or that compare two names of one function.
- d3c81fd: Checks a TypeScript program on Node's own globals when you call tla-ts from code that has added, removed or replaced some, such as a test framework, a polyfill or fake timers. Before, the program saw the changed globals, and its verdict could change with them.

  The CLI and the library also follow a file in `NODE_OPTIONS` or `--require` that replaces a global, such as `fetch`. Before, both kept the global that tla-ts was built with.

- 30ec407: Shows in a trace how two stored times from the host's clock compare, such as "Date.now() read 2, below Date.now() read 1". A trace now names a stored time by its read even when the state holds only one.
- 72cf2bb: Tests an `AbortController` with `instanceof AbortController`, where the model check stopped before.
- b9f4549: Runs `-dfid` on a large TypeScript program. tla-ts gave such a program four workers by default and then stopped, because a depth-first search takes one.
- 5e8ff3a: Stop `find` and `findIndex` at the element that matches, as JavaScript does, where a TypeScript program's steps and checks run natively. A callback that would overflow the stack on a later element no longer ends the check with an error.
- 95d3e3b: `TLCGet("diameter")` and `TLCGet("stats").diameter` now read as 1 in a `POSTCONDITION` when the search keeps no initial state, as in TLC. They read as 0 before.
- d76e5d8: With `-coverage`, `-simulate` and `-generate` now count the comparisons between the states of a violation's trace as often as TLC does. The counts were off when a step replaced a tuple or a record with a function.
- 469fcc4: Stop a check at `maxHeapObjects` in code that can suspend at an `await` or a `yield`, and in sloppy functions.
- 93cd070: Say when a function returns a value outside a return type that names a type parameter. The note gives the type that the check used for the parameter. `-checkTypes` fails there.
- 5ca8f90: In a run of several files, a file that fills Node's heap no longer ends the run. tla-ts leaves out the function that filled the heap, or stops at that file, and then checks the later files. Before, it skipped them without a note.
- 8f600e5: Ends the check of a small model whose counter goes through a helper, such as `count = next(count)` where `next` adds 1, when nothing reads the number. It used to count until the heap was full and stop with exit code 255. tla-ts now names the counter and exits with 0.
- 0755024: A proof now reads the `code` of an error that Node's own functions throw, such as `ERR_OUT_OF_RANGE` from `Buffer.alloc(-1)`. Before, it read `undefined`, so it could prove a claim that is false in Node.
- 3fdf036: Checks TypeScript with nested async calls faster. Each layer of `await` nearly doubled the work of a call, and now adds the same small amount.
- bbd5ec0: Ends the check of a small model that counts up for ever, such as one that only runs `store.count++`, when nothing reads the number. It used to count until the heap was full and stop with exit code 255. tla-ts now names the counter and exits with 0, as it already did for larger programs.
- f17eef1: Resolve a mapped type such as `Partial<T>` for the type that a check gives `T`. A function that returns a number as `Partial<T>` no longer gets a false note, or a failure with `-checkTypes`. TLA-ts now also checks the fields of `Partial`, `Required`, `Readonly`, `Pick`, `Omit` and `Record` types.
- 65aca52: Check a spec faster when it compares a sequence, function, tuple or set with a model value, as in `x = NIL`. Such a comparison no longer makes tla-ts restart the search on its slower evaluator.
- dd3e0d0: Checks a loop in an async function or a generator faster when nothing in the loop awaits or yields. tla-ts now runs the whole loop as native code instead of evaluating each turn.
- 69b792d: Starts checks of functions with many object arguments faster.
- 6353cf4: Keeps the pool that Node takes small Buffers from out of the state on Node 26.0.0 to 26.7.0. An action that made a small Buffer there gave up to 8,192 states instead of 2, and an invariant that made one stopped.
- 949f1cf: Compiles TypeScript faster when its types hold themselves. Finding the values of such types took most of the compile of Effect's largest files. tla-ts now lists a type once for each set of outer types that changes the list.
- d315613: Creates the unit cache with access for its owner only.
- 9e54615: Accept a primitive for an object type that names a type parameter. A program that passes a string as `Iterable<T>`, `ArrayLike<T>` or `{ length: T }` no longer fails with `-checkTypes`.
- 71311cc: Reads `process.domain` as `null`, as Node does until a program loads the `domain` module. `asap` reads it before each flush, so callbacks and async filters of `nunjucks` stopped. A write to `process.domain` and the `domain` module still stop.
- 6680797: Gives `setTimeout` and `setImmediate` their `util.promisify.custom` property, as Node does. Reading it gave `undefined` in a program that didn't use `util.promisify`.
- 0b532aa: Proves programs that read `process.platform`, whose value is the one that Node gives where the proof runs.
- 8ce119e: Calls a function that a file only re-exports, such as valibot's `any()` through `export *`, to build the values of another export's parameter.
- 3bd292b: Reports the error that a program throws after it replaces a built-in, such as `Object.assign = () => { throw new Error("replaced"); }` in a CommonJS file, or `const target = Object; target.assign = …` in a module. Before, tla-ts dropped a call to the built-in whose result nothing used, so the check passed.
- c29c861: Lets a program read the methods of `http.ServerResponse.prototype`, and use `instanceof` with a class of `fs`, `net`, `http` and the other modules that read the host. `compression` does both, so it stopped before it ran. It now compresses a response object that the program provides. Calling one of these methods, or creating a `ServerResponse`, still stops. Two names that are one function in Node, such as `net.connect` and `net.createConnection`, are now equal.
- 9c52b3a: Checks programs that make a `DOMException` or a subclass of it, by running Node's own source of the class.
- fe7a6e3: Checks TypeScript and JavaScript in Jest and in Vitest's `vmThreads` and `vmForks` pools, where `compile()` failed on a file of a package without `"type": "module"`, and on any `import` in Jest.
- 28c3c7d: Check a class whose constructor takes objects in much less memory. The starting objects now share the parts of the JavaScript heap that are equal.
- 64bc79e: Checks temporal properties and fairness faster under `-coverage`. tla-ts now evaluates a liveness check once for each state or step unless the check adds to a cost in the coverage report. `SchedulingAllocator` in `tlaplus/Examples` takes 8 times fewer CPU instructions.
- c15c425: Checks a model with cheap steps faster on several workers. The search now measures how long it waits for its workers and expands the states itself while that takes longer than the steps.
- 0e477d9: Stops a check at once when a step runs a loop that only adds to an array for ever. Before, tla-ts found the loop, then ran the step again and never ended.
- 1dbe672: `-simulate` now keeps the real `TLCGet("level")` of a state that repeats the one before it, after an invariant or a constraint reads `Trace`. It read as 0 before.
- dd88117: Runs `node:timers` and `node:timers/promises`, and `util.promisify` of `setTimeout` and `setImmediate`. A program that used them stopped. `setInterval` of `timers/promises` and the option `ref: false` still stop.
- 4315593: Fixes a crash when one process checks several programs and a later program uses a runtime operator that the earlier ones didn't.
- d8962db: Fixes an outdated hash that a check on several workers could give a state after a clock time in it was renumbered. No check is known to report a different result because of it.
- 7d69600: Takes each order in which Node can finish zlib's work among timers, immediates and other zlib work. A program with two pending `gzip` calls stopped. A trace names the order that a step took in the row `task order`.

## 0.0.30

### Patch Changes

- 86e5fcc: Takes each way where a `switch`, `includes`, `indexOf`, `lastIndexOf`, `Object.is`, a `Map` or a `Set` compares a time from `Date.now()` or `performance.now()`.
- 1eab62a: Counts the same comparisons as TLC under `-coverage` when `\cup`, `\cap`, `\` or a product reads a filter over a set that mixes tuples with functions.
- 9ca384b: Runs `gzip`, `gunzip`, `deflate`, `inflate`, `unzip` and the CRCs of Node's `zlib`, at once, with callbacks and as streams. Two of zlib's calls that are pending together stop, because Node can finish them in either order. Brotli, Zstandard and ZIP archives still stop. This needs Node 26. Before 26.14, `reset()` stops, because it works differently there. A Node built on the system's zlib stops too, because its compressed bytes can differ. On Node 22 and 24, `zlib` stops as before.
- 6f56f71: Ends a check of a throttle, a rate limiter or a step that times itself. Before, each step made a new state whose times an earlier state already allowed, so the check never ended. A check of any model that stores a time from `Date.now()` or `performance.now()` can now report fewer states.
- a715146: Ends a check early again where a counter that nothing reads is 2^30 or more, such as `store.count++` from 3000000000. A counter within 500,000 of 2^53 doesn't end the check early, as `++` stops changing it there.

## 0.0.29

### Patch Changes

- ffac9cc: Matches TLC where an action generates more successors than `-maxSetSize` allows, or leaves a variable unassigned in one of them: the error, the state counts and the `-coverage` counts are now the same.
- 4de9f3c: Searches a `Buffer` from an offset such as 1.7 where Node does, so `Buffer.from("abcabc").indexOf("b", 1.7)` is 1. An end of `Infinity` stops, because Node's result depends on the processor.
- e8e4651: Prints a record's fields in TLC's order when `PrintT` or `TLCFP` reads a filter that TLC has already evaluated, such as after `Cardinality(W) = 0`.
- 294ad3a: Counts an initial state that leaves a variable unassigned in the `-coverage` of `Init`, as TLC does under `-dfid`, `-simulate` and `-generate`.
- deaa74a: Skips an exported function whose loop never ends when you check several files, as it does for one file. Before, `tla-ts loop.ts other.ts` stopped `loop.ts` with a `TlaEndlessLoopError` and checked none of its functions.
- 48c1eda: Counts what `IsFiniteSet` draws from a `SUBSET` whose base fails, as TLC does with `-coverage`.
- 48c1eda: Counts the comparisons of tuples with functions in a product or a function over a filtered set, as TLC does with `-coverage`.
- 412ad4f: Names the Node release to use when a check stops at a built-in module that a newer Node runs. On Node 24, `Buffer`, `util`, `stream` and `crypto` stop with a message that ends in, for example, "(use Node 26.11 or later)".
- b25f97c: Prints a record's fields in TLC's order after a filter such as `{x \in ({r} \X {1, 2}) \X {1} : P(x)}` reads the record from a product inside a product.
- cbc2135: Runs `Buffer` as the Node 26 release that runs tla-ts does. Before 26.15, base64 and hex text with a character above U+00FF decodes to other bytes, and before 26.11, a UTF-16 search from an odd offset starts one byte earlier. On 26.0.0, `indexOf`, `lastIndexOf` and `includes` stop. On Node 22 and 24, any use of `Buffer` stops with an error that names it. Before, common calls on Node 22 gave wrong results.
- 5904582: Stops passing a program wrongly when a number grows for ever and an invariant such as `count + 1 - 1 === count` fails only once the number is large enough to round. A comparison of two copies of a growing number now ends the shortcut that skipped those states, so such a program may stop at a limit where it passed before.
- 6f8073c: A project that turns `strictNullChecks` off no longer fails `-checkTypes` for code that TypeScript accepts, such as a function that returns `null` as a `number`. The flag prints a note and checks no type of the program. A run without the flag no longer compares its return types.
- 1d559d3: Counts lazy functions as TLC does when an initial state fails under `-dfid` with `-coverage`, and reports an incomplete initial state that follows the failing one.
- ccbeebc: Stops by name at `util.getSystemErrorMap` and `util.getSystemErrorMessage`. Before, tla-ts reported a `TypeError` that Node doesn't throw.

## 0.0.28

### Patch Changes

- fe01e36: Shows a time from `Date.now()` or `performance.now()` in a trace as the times it can be, such as "a time from Date.now() of 101 or more". A state with two times names each by its read, such as "Date.now() read 2". Before, the trace printed the whole heap instead of the variables.
- ac54e8e: Checking a class with many starting objects is faster. A model with about 2,600 of them takes about a quarter of the time.
- a652bf0: Accepts a filter over a large `SUBSET`, such as `{s \in SUBSET (1..40) : TRUE}`, with `-coverage` where TLC does. The check reported an overflow before.
- 16cf035: List the domain of a function over a product faster by checking once whether it is sorted.
- 646de44: Stops at `maxHeapObjects` where `eval` runs a loop itself, and runs that loop faster.
- 475a2b6: Prints a record in TLC's field order after `Cardinality(S)` and a filter or `\` read the same set `S`.
- 083828e: Never takes a time from `Date.now()` to equal a fraction of a millisecond, such as in `Date.now() === 0.5`.
- 69afdc0: Reports the error that TLC reports when it can't sort the keys of a function such as `[e \in ({{2, "s"}} \X {1, 2}) |-> 1]`. The check passed before. A record that two of the keys share now prints its fields in TLC's order too.
- b57cee1: Runs Node's hashes, HMACs, secret keys and `timingSafeEqual` from `crypto`, so `jsonwebtoken` can sign and verify with HS256, HS384 and HS512. The digests are MD5, SHA-1, SHA-224, SHA-256, SHA-384 and SHA-512. Other digests, ciphers, signatures and PEM keys still stop. This needs Node 26.11.0 or a later release of Node 26. On another Node, `crypto` stops as before.
- df5e9e5: A slow check of a file with several classes prints each of its notes once. It used to repeat them each time it left out one more class and started again.
- f114118: `-checkTypes` now checks what a returned promise settles to in functions that aren't `async`. Such a function could promise a `number` and settle to a string, and the check passed. A run without the flag names these functions in its note.
- c4f6790: Evaluates a function's body before it sorts a domain such as `S \X ([{1} -> {1}] \X T)`, so an error in the body is reported as in TLC.

## 0.0.27

### Patch Changes

- 72a144f: Reads the type of a member that a package in the project's `types` adds to a built-in object, such as `Error.stackTraceLimit` from `@types/node`, when an imported function returns it. A check took the type as `any`, skipped each function that took it, and could pass on a file whose invariant fails.
- b7f8890: Check programs that use the `debug` package. A program can now list the names in `process.env`, copy it with a spread and read a variable's property descriptor. `tty.isatty` answers for the three standard streams. Writing to `process.env` still stops the check.
- fdcaeb8: Keeps the fields of a record in written order, as TLC does, while a set literal holds a set such as `S \X T` or `SUBSET S` that nothing has read.
- a31ab6c: Reports the same failing comparison as TLC when a product holds another product, as in `S \X (T \X U)`.
- a851e90: Runs Node's `stream` and `stream/promises` modules in a check on Node 26: `Readable`, `Writable`, `Duplex`, `Transform`, `pipeline`, `finished`, `compose` and the operators. A program that used them stopped with "tla-ts can't run Node's stream". It still does on Node 22 and 24, and a conversion to or from a web stream still stops.
- 1066286: Runs `Buffer` in a TypeScript or JavaScript check on every Node 26 release. A check that used `Buffer` stopped with "tla-ts can't run Node's buffer, which it doesn't model yet" on each release except 26.15.1.
- 43a25f6: Prints a class instance with a string `href` through Node's `util.inspect` and `util.format` on Node 26.0.0 to 26.13.1. A check there threw a `TypeError`, so a program that caught it got a wrong result, such as a false violation. An inspected `ArrayBuffer` now stops by name on these releases too. On Node 26.0.0, `util.types.isDataView` was missing, which broke `util.inspect` for most objects.
- 4303401: Keeps a function that a module uses only as a default in a destructured parameter or `catch` pattern, such as `make({ isFile = defaultIsFile })`. A TypeScript or JavaScript check of that module reported "defaultIsFile is not defined".
- 878f585: Prints the fields of a record in TLC's order after a quantifier, set or function reads a set such as `S \X T` or `[g : S]` that holds the record.
- 7c07bc3: Names the functions whose returned values tla-ts checks against their declared return types only with `-checkTypes`: those that read or write state, and class methods. Before, a wrong value from one of them passed without a word.
- d0587b7: Prints the same call stack and `-coverage` counts as TLC when a message prints a product whose elements can't be compared.
- 358fbe7: Loop over a Map or a Set faster. Each step of a loop, a spread or a destructuring made an object that no program can see. It no longer does.
- b58dd1a: Reports the same error as TLC with `-coverage` when one side of a `\cup` isn't a set.
- 719df40: Check programs that call listeners faster. A callback that returns nothing now returns at once instead of searching a table of its arguments. An event emitter whose listeners grow to 1,000 takes a third of the time.

## 0.0.26

### Patch Changes

- 27590b2: Names the line of your file where an action throws, in a file whose JSX, enums or decorators tla-ts compiles first. Before, the line came from the compiled code.
- 5f8ef84: Treats a `const` object as state when a step changes it through another name, such as `const row = rows[index]; row.left -= 1`, a loop variable or a helper's parameter. Such a step may now call `process.exit()` or return a value, and traces show the object.
- 055abd1: Reject an expression whose operators have no order of precedence, such as `x % 2 + 1`, in `tla tlapm`, as `tla` and newer versions of tlapm do.
- b9f798e: Starts a check of TypeScript or JavaScript without preparing JS.tla again on a Node other than the one that built the package, such as Node 24. A small check there runs about a fifth of the instructions that it did, and no longer prints a note about the wait.
- c0c53df: `check()` finishes a model whose state the fast engine can't keep, such as one where two variables come to hold one object. It used to report an error where the command line answered.
- adff64a: Checks a step that writes `stock[key]! -= 1`, or that sets or deletes the entry a `Map` loop visits, on the fast path.
- 304aa02: An exported async function with no parameters that resolves to `false` now stops the run even when it doesn't read the module's state. Before, the run passed.
- 22b7ce4: Fixes hard proofs that tlapm proves and that tla-ts stopped proving. tla-ts sends the solver the same labels as tlapm again.
- 470fa10: Fixes false theorems that `tla tlapm` and `prove()` proved with `PTL`. A step that holds only in the current state, such as one under `ASSUME NEW f \in {x}` with a variable `x`, no longer counts as true in every state.
- a9fa42b: Checks of code that uses `Buffer` run faster. The step engine now runs the reads of a Buffer's memory itself, where it handed each one to the evaluator before.
- 1c8eb8d: A check no longer finds a new state for each `Buffer.from` call. Node cuts small Buffers out of a shared pool, and the position in that pool was part of every state.
- 738d831: A Buffer made from base64 or hex text with characters that Node skips, such as line breaks, no longer counts as another state than an equal Buffer.
- 63827e8: `Buffer.allocUnsafe(8).writeUInt32BE(7)` and the other number writers no longer stop a check at uninitialized memory. A read of a byte that no write set still does.
- 848b3dc: Checks every import of a built-in module such as `node:process`, where a file has several of the same module. Before, only the last one counted. A program that Node rejects could pass if it read a name that tla-ts doesn't model through an earlier `import * as`, and a file with an `import type` after an import could stop with "tla-ts can't import".
- 8af6bc0: Compiles a file faster when an export takes an untyped or `any` parameter. tla-ts looks through the package for calls of such an export, and now parses each file that makes one only once.
- 09fc361: Runs a TypeScript model's `try`, `catch` and `finally` statements, and its steps that call `process.exit()`, on the fast path.
- c414dca: A model where one function has a `catch`, or uses `instanceof` with an error class, now runs its other functions on the fast path. Before, one such function kept the whole model off it. A job queue with 3,085 states takes 2.1 s of CPU time instead of 6.0 s.
- 1509116: `tla -checkTypes` checks each value against the parameter types, return types and casts that your TypeScript code writes. It fails where a value is outside its type, and names the function, its arguments and the line.
- ada4283: Checks a class whose constructor takes arguments and whose methods call `console` or `structuredClone`.
- 5682744: Checks an exported class up to 5 times faster. Its methods now run on the same fast path as a module's functions.
- 0bfda42: Clicks the links of a React component and what they hold. After a click that leaves the page, tla-ts checks the invariants and fires no further event. Before, it never clicked them, so a bug in such a handler passed.
- f2693b1: A program whose imports compare the host's clock many times as they load, such as one that imports all of `lodash-es`, can now be checked. The check takes each way that the comparisons can go, and merges the ways that end in the same state after each module.
- 09fc361: Runs more of a TypeScript model's functions on the fast path: destructured and rest parameters, `Object.assign`, `Object.hasOwn`, `key in record` and `text.split(separator)`.
- 6faf1ee: Makes `compile()` faster on a file that imports many others. It parses each file once, where it parsed some files four times. It also reads a project that targets ES5 as Node does, where it rejected some names in the files it imports.
- e00a4e1: Gives a program every global of Node that it can read through `globalThis` by a computed name (#2748).
- 0185c32: Fix checks that stopped with "tla-ts can't call a function that its script names nowhere else". This happened when a program reached a method only through a computed name, such as `handlers[name](1)`.
- 7dfca95: Runs `console.log` and the other methods of `console` that write, with objects and errors as arguments. Before, a check stopped where a program wrote an object. It still stops where Node runs the program's own code to format one, such as a custom inspect method.
- cfd4cc7: tla-ts now keeps a `const enum` that a file declares next to a re-export, where the project sets neither `isolatedModules` nor `verbatimModuleSyntax`. Before, the enum was missing when another file imported it, and the check stopped as the program loaded.
- 2b1f633: Checks some specs up to 6 times faster: those that test membership in a named infinite set, such as `TxIDs == Nat \X Nat` or `Ts == Nat \ {0}`, or in an operator's set that is empty for some arguments, such as `Quorums(S)` for `S = {}`. One such test made the whole check run on the slower interpreter.
- 76b4c6c: Fixes a state count that was too high where a step declares a class and keeps an object of it. The check counted equal states as different ones, depending on what the program had made before the object.
- 1b4e17d: With TLC 1.7.4 selected, a `-continue` run that finds a violation prints the depth and the average outdegree of the state graph, as TLC 1.7.4 does.
- f435f91: Adds a contract language in TypeScript. A `.tla.ts` file that imports `TLA` proves what each function of a module does, or holds a whole TLA+ specification. `tla translate` writes the specification as a `.tla` file, so a proof or a model can extend it.
- da83af1: Compiles a class with a decorator as `tsc` does when the project has a `tsconfig.json`, also where the class has no fields. Before, such a file stopped with a syntax error, because Node can't run decorators.
- 4ccb69e: Check a function that a module only exports with `export default name`. The check stopped with an undefined identifier before.
- 5f7505c: Check reducers with default or destructured parameters faster, such as `(state = initial, action)`. A step that maps over the state's list no longer moves to the full engine.
- 9858969: Calls a function with each value that a `Set` holds, or each key of a `Map`, when it passes its parameter to `delete`, as it does for `has`. Before, a function such as `unsubscribe(listener)` never removed anything in a check, because each call got a new object.
- f6049ed: Compile a file faster when its functions take objects that other functions build. `effect/src/Effect.ts` takes about 10% less CPU.
- 837d12d: Reports an error that an argument of a call throws where the function doesn't use that argument, such as `greet(user, user.address.city)` for a user without an address. Before, a model could pass without the error.
- daf855a: Stop `some` and `every` at the element that decides, as JavaScript does, where a TypeScript program's steps and checks run natively. A callback that would overflow the stack on a later element no longer ends the check with an error, and searches that recurse inside `some` or `every` run faster.
- a2cbef8: `check()` finishes with an edited config where the model has to start again on the full engine. Before, even an added comment made it stop with "tla-ts can't keep an object that two places hold in a model's lowered state yet".
- ed726d1: Fixes `check()` ignoring your edits to a compiled spec when the program runs an `eval` string or needs a locale answer from the host. An edited config now stays in force. An edited source or refinement module stops the check with `TlaUnsupportedError`, because the edit can't be carried over. A check that starts again on the full engine no longer passes a program that violates your edited refinement module.
- 0aa0949: React checks can find elements by selector. `closest`, `matches` and `querySelector` work on elements, `querySelector` works on the document, and `parentElement` is there too. A selector can name a tag, an id, classes and attributes, such as `button.preview[data-open="true"]`. A check stops with an error at any other selector (#2717).
- 5628e43: Ends a check that a number would keep going for ever, such as the id Effect gives each fiber, once it proves that nothing reads the number. The check then exits with code 0 and a note that names the number (#1857).
- 4299063: Skip an exported function at once when its loop repeats the same turn and only adds to an array. tla-ts used to fill Node's heap before it skipped such a function.
- 34eeeea: Runs more loops of a TypeScript model's steps on the fast path, such as `for (const [id, session] of sessions) if (--session.ttl === 0) sessions.delete(id)`, loops over `Object.entries(record)` that change the values, and `const [oldest] = cache.keys()`.
- 7412f47: Checks a step whose helper calls `process.exit()`, such as `must(stock[key] > 0)`, on the fast path.
- a27fcd0: Check a module faster when it exports its functions in a list such as `export { add, remove }`, or through `export default`.
- 4e8366f: Prints TLC's `-coverage` counts when a quantifier over a set such as `S \X T` stops because two values can't be compared.
- b6fd700: Starts a TypeScript model that no `tsconfig.json` includes faster: tla-ts no longer reads TypeScript's whole library for a model that uses only core globals. The CPU time of a small model falls by about 13%.
- 34eeeea: Runs `new Map(...)`, `Object.fromEntries(...)`, `map.entries()` and a spread of a `Map` on the fast path in a TypeScript model's steps, such as `tasks = new Map([...tasks].filter(([key]) => key !== id))`.
- c0c53df: Checks TypeScript models faster. More of a model's functions run on the fast path, which skips the full JavaScript semantics:

  - functions that find an item in a list and change it, or take an item off one list and add it to another
  - `String`, `Number`, `Boolean`, `Infinity` and `NaN`
  - loops, `switch`, `throw`, destructuring, optional chaining, template strings, bitwise operators, `Math.min`, `Math.max` and most array methods
  - functions from imported files that also export a table, an object or a class that the model reads
  - models whose starting values come from a function, as in `let board = makeBoard(3)`

  A job queue with 3,085 states takes 1.3 s of CPU time instead of 5.3 s.

  This also fixes a wrong pass: Node throws a `TypeError` where a function declares a `using` variable with an object that has no `Symbol.dispose` method.

- 0aa0949: Checks run faster where the code raises, shifts or masks BigInts, creates typed arrays from a length, or declares several variables in a loop's block. Effect's `Rational.ts` takes 9% less CPU and `Graph.ts` 4% less.
- ffd45be: Checks a step whose `reduce` callback fills its accumulator, such as `rows.reduce((counts, row) => { counts[row.id] = 1; return counts; }, {})`, on the fast path.
- d843ed4: `-dfid` could skip states and miss a violation, without an error, once a check had cached more than 2^20 values. So could a check of a spec with a character such as `→` in a string, which could also crash with `Division by zero`. A value took the fingerprint of another value. Versions 0.0.23 to 0.0.25 have this fault.
- 44b28ab: Checks a step that changes the entry its helper finds, such as `getTicket(id).status = "done"`, on the fast path.
- 1a56d28: Check steps faster when they look up an entry of a list and then update the list, such as a job queue's.
- 85b8503: Check models faster that keep a table of functions, frozen data or an error class at the top of the file. These constants used to send the whole model to the full engine. A model of price plans with 2,744 states takes 1.9 s of CPU time instead of 9.4 s.
- 4098328: Compares two sets of functions by their sizes before it lists their functions. A spec that checks membership in a `UNION` of such sets runs faster: `MCLeastCircularSubstringMedium` takes about 90% fewer CPU instructions.
- 888dadc: Evaluates more CommunityModules operators the way TLC does in Java: `Quantify`, `kSubset`, `FoldBag`, `choose`, `Reduce`, `SimplePath`, `AreConnectedIn` and `IsStronglyConnected`. Their errors and `-coverage` lines now match TLC's, and large cases such as `Cardinality(kSubset(15, 1..30))` finish.
- 3515496: Compiles a class that holds a growing type of itself, such as a `Box<T>` with a field of type `ReadonlySet<Box<Box<T>>>`. tla-ts ran out of memory. It now checks the class without that field and says so in a note.
- 5ce0d0b: Read the right variable where a function declares a name that the file also declares. A step that used its own variable or function before the line that declares it could read the file's one instead, which gave a wrong answer.
- 8342341: Compiles `import path = require("node:path")` and `export =` in a CommonJS file that a `tsconfig.json` includes, as tsc does. Before, tla-ts stopped at them with Node's error, and a `.tsx` file failed with a false `ReferenceError`.
- 5cba913: Prints an error that the engine throws in an imported file, such as a call of `undefined`, as Node does, with the file's line and exit code 1. Before, the run ended with exit code 75 and no line.
- 12d067e: Compiles a TypeScript file whose syntax Node can't strip when its `tsconfig.json` doesn't list the file but a file it lists imports it, as tsc does. Before, tla-ts stopped with Node's error.
- b278b51: Finds bugs in an exported function that changes or reads state only through a file it imports. Before, tla-ts could call such a function in the first state only, and report no error for a program that breaks later.
- 9110e6b: Stops at a color, date, file, month, range, time or week input of a React component with "tla-ts can't choose the values a user enters in an input of type date". Before, such an input got `"a"` and `"b"`, which no user can enter. Hidden inputs get no event.
- c0c7647: Check loops that read arrays of whole numbers or use bit operators such as `|` and `>>` faster. A model whose step runs 600 turns of a loop with `| 0` takes 1.2 s of CPU time instead of 9.8 s.
- 4ba1794: Check functions that loop over whole numbers faster. A model whose step runs a loop of 600 sums takes 1.2 s of CPU time instead of 13 s. Some of these loops had become slower than in 0.0.25.
- 3bd7cad: On Node 22, a program that uses `Buffer`, `Intl` or `toLocaleUpperCase` no longer crashes with "Reflect.get called on non-object". Node 22 has no `Intl.DurationFormat`, and tla-ts now reads only the `Intl` services that the running Node has.
- 3a334fb: A spec that joins strings with `\o`, or takes their length with `Len`, now runs on the fast checker (#2894). The fast checker also ordered the strings of a set such as `{k \o "1" : k \in {"a"}}` by where the spec builds them. TLC orders them by when a step first builds them, and a `CHOOSE` over such strings could pick another one.
- 0441070: Gives the right column for a syntax error on the first line of a JavaScript file. Before, the column counted text that tla-ts adds in front of the file.
- 281c242: Check exported functions with less work. After a call that wrote to an older object, tla-ts built every object and environment the call had made only to see whether the state changed. It now builds them only when the state did change.
- 0aa0949: Fixes a wrong `RangeError` for large BigInts. `2n ** 1000001n` and `0n << 2n ** 70n` threw in a check, though Node computes both (#2725). Where Node computes a value that tla-ts can't, the check now stops with an error that says so.
- 45c616e: Checks programs that build functions from text deep inside other calls, such as Ajv with its default options. Before, the check of such a program could take more than 15 minutes.
- fd55816: Compile a file faster when its package calls its exports many times. `effect/src/Array.ts` takes about 17% less CPU.
- 991ca24: Compiles a TypeScript project with many `export * from` files faster, if its `tsconfig.json` sets neither `isolatedModules` nor `verbatimModuleSyntax`. A model on Valibot's source, which has 245 such files, takes 45.6 billion instructions instead of 355.6 billion.
- 32b6e18: tla-ts now checks a model whose `await` or `yield` comes in the second half of a block with more than 64 statements. Before, it stopped with "tla-ts can't keep a suspended call that holds a state in a model's state yet".
- 30fff73: Checks a TypeScript module with many starting states faster. A class with 40 starting states takes 88% fewer CPU instructions.
- 188b2e3: Calls a function with each key of a `Map` that it passes its parameter to with `get`, as it does for `has`. Before, a check could pass without running the code behind a test such as `if (costs.get(item) !== undefined) { … }`.
- 107f95e: Counts the states of a model that runs a regular expression once each. Before, states that differed only by the last match counted as different states.
- d8cd453: Runs `pattern.test(text)` on the fast path. A regular expression in one function no longer moves the whole model to the full engine: only the functions that use `exec`, `match`, `replace` or `split` with it run there. A sign-up form with 5,423 states takes 4.9 s of CPU time instead of 20.2 s.
- 67533cd: An exported function with no parameters whose return type may be a boolean but needn't be, such as `boolean | undefined` or `any`, now stops the run when it returns `false`, even when it doesn't read the module's state. Before, the run passed.
- 5d06120: Prints the fields of the records in a set in TLC's order after `=` or `\in` compares the set with a model value, and counts that comparison in `-coverage` as TLC does.
- 8410421: Checks a model that keeps its state in `const cart = new Cart()`, or that starts from the member of a constant such as `Status.Open`, on the fast path. A cart model with 986 states takes 46% less CPU.
- bdd99e6: A check of an ES module now reads a top-level `this` as `undefined`, and no longer finds the module's own functions and variables on `globalThis`. Before, a check could report a violation that Node never reaches, or miss one that it does.
- 4916fd1: Runs more of a TypeScript model's functions on the fast path:

  - helpers that change the object they're given, such as `claim(worker, task)`
  - `Map` entries that a function gets and changes, and loops over a `Map` or a filtered list that change what they visit
  - `forEach`, `for...in`, labelled `break` and `condition && change()`
  - objects and arrays that a function builds step by step before it stores them
  - functions declared inside a function, which can read its parameters
  - default parameters, rest patterns, `delete`, `??=`, `||=`, `&&=` and swaps such as `[a, b] = [b, a]`
  - `list.length = 0`, `flatMap`, `reverse`, `clear`, `Number.parseInt` and string methods such as `padStart`

  A task tracker with 86,445 states takes 22 s of CPU time instead of 405 s.

  A function expression with its own name, such as `const count = function step() { … }`, now calls itself where the module also has a function `step`. The fast path called the other one.

- 0bfda42: Calls an exported function as a step of a mounted React component when the file has no state of its own. Before, a crash behind that function passed.
- 120efc6: Check steps that move a value from one variable to another faster, such as undo and redo.
- 74e3ee5: Starts a TypeScript check faster. tla-ts no longer builds the syntax tree of every generated definition to look for characters above U+00FF in its strings.
- 8410421: Checks a model that calls `console.log` or `structuredClone` on the fast path.
- 9c00ef9: Checks code with generators faster, such as Effect programs written with `Effect.gen`. Effect's `TxHashSet.ts` takes 25% less CPU, `TxPubSub.ts` 18% less and `TxHashMap.ts` 16% less.
- 4068240: Stops a check where `bind` reads a function's length or name made from `Math.random`, or a proxy trap compares such a value with a frozen property. Before, the check went on with a length of 0 or an empty name, or took the two values as different.
- 2aa7914: Splits and matches text with a regular expression in much less time. A model that parses HTTP headers takes about a quarter of the instructions, and a command tokenizer with 1,601 states about a sixth.
- 56ed454: `-coverage` counts the same draws as TLC for a set of records with a lazy component when a comparison finds it inside a tuple, record or set, and when a trace prints only the initial state.
- a871098: Runs `process.nextTick` in the order Node runs it: before promise callbacks in most programs, and after them where Node does that, such as in an ES module with top-level `await`. `util.callbackify` now works too. Before, both stopped with "tla-ts can't run the host's process" or "tla-ts can't run Node's process.nextTick".
- e854e76: Runs Node's own `node:util` in a checked program: `format`, `inspect`, `inherits`, `deprecate`, `promisify` and every check in `types`. Before, a program that used them stopped with "tla-ts can't run the host's util". A part that tla-ts doesn't model yet, such as `parseArgs`, stops with its name.
- 0bfda42: Changes a number input of a React component to `""`, `"0"` and `"1"`. Before, it got the letters `"a"` and `"b"`, which a browser drops. The output now lists the values it tries in each kind of field.
- ffd45be: Checks a step that reads or writes an object's number keys, such as `scores[id] = (scores[id] ?? 0) + 1`, on the fast path.
- d22fdc0: A type that a file declares itself and names `Set`, `Map`, `ReadonlySet`, `ReadonlyMap` or `Iterable` is no longer taken for JavaScript's. Before, a check called the export with real sets or maps, so it could miss an error, and a proof read the type as a set. A `Map` type with one type parameter crashed.
- 64f17bf: Reads a package in `node_modules` that has no `package.json` as Node does, without the module type of the project around it. Before, such a CommonJS package in a `"type": "module"` project ended the check with an error.
- 567988f: Leaves unused library code out of a check when a CommonJS package has the word `with`, `eval` or `import(` only in a comment or a string. Before, one such word made the check compile every library in full. A check of a schema parsed with `valibot` beside `encodeurl` runs about a third fewer instructions.
- 6459715: A check now stops when a program's own constructor would get the memory of Node's Buffer pool, instead of telling it that the first Buffer starts at 0.
- f2ac50c: Stop `tla tlapm` and `prove` from skipping a step that assigns `a && b` when `b` is false, which could prove a false invariant.
- 0aa0949: A check can read the stack of an error made in a function that is called or constructed through a proxy. It stopped with "tla-ts can't tell the position V8 gives this frame" before.
- 4586ef7: Keeps the fast search on when you raise `-maxSetSize` above 1,000,000. A larger bound turned it off, which at least doubled the instructions on 13 of 43 specs with 1,000 states or more.
- 894d0ff: Checking a function that takes a type guard, such as `(value: A | B) => value is A`, is faster. For Effect's `Result.ts`, the whole check takes about 13% less CPU time.
- 34eeeea: Runs reducers of a TypeScript model on the fast path. A step such as `state = reduce(state, action)` keeps the parts of the state that the reducer doesn't change, and a model whose state has a field with an action's name no longer runs with the full semantics.
- 96532cb: Free a checked file's memory before the next file in a `-shared` run. A file with a regular expression kept its whole heap until the run ended: after Effect's `Channel.ts`, 2.5 GB stayed in use, and now 0.3 GB does.
- 1abb2a7: Fix checks that never finished when an exported function calls `eval` or `Function`. Every call made a new state, even when nothing else changed.
- bae12c2: Checks a model faster when it keeps a large library's objects in memory and a step replaces an object or a closure with a new one of the same shape, as `cart = step(cart)` does. A shopping cart that decodes its input with Effect's Schema now takes 17 s to check, down from 25 s.
- 8931266: Loads `lib.ts` for `require("./lib")` or `require("./lib.js")` in a CommonJS project whose `tsconfig.json` includes both files, as Node does with tsc's output. Before, tla-ts stopped with `Cannot find module`.
- 999f331: Fixes a check of several files, or one longer than 3 seconds, that stopped with "in a model's lowered state yet" where a check of the same file alone went on.
- 7c63d96: Names a function whose returned function keeps state between calls, such as `makeNext` that returns `() => ++count`, when nothing calls the returned function. Before, nothing said that the check left it out.
- 7a911f4: Treats a `const` object as state when a step changes it through what a function returns, such as `getRow(id).left -= 1`. Such a step may now call `process.exit()`, and traces show the object instead of `heap = 990`.
- 9153c9c: Checks `-invlevel` and any `-inv` expression on a TypeScript file. Before, both failed unless `-inv` was given the name of an exported function.
- 0716414: Fixes a check that stopped with an error when the config of a `@refines` module set a constant to names such as `Names = {a, b}`. A check whose compiled source or config was edited could also pass a false invariant. Both read the runtime's tables in the wrong order.
- 19c49d0: Adds `tla same <file>:<function> <file>:<function>`, which proves that two TypeScript functions do the same for every input, or shows an input where they differ. When it can't tell, it says why. It needs Z3 on the `PATH`.
- 284e65b: Names React's scheduler when its comparisons of times stop a check, such as after an effect or a removed element. Before, the message named only the host's clock.
- a05c21c: Fixes a crash on a file in a `tsconfig.json` project that imports a name from itself that it doesn't export.
- c0dd54b: Prove with Z3 one step of TypeScript proofs that Z3 often left to Zenon or Isabelle.
- 8b36f2d: Checks functions that return promises faster. A check of `Effect.runPromiseExit` spends about half as long on its steps.
- eacb983: Checking a model with a large heap and more than 512 states is faster. Effect's `Codegen.ts` takes less than half the time.
- 3712215: Check models that put a constant in their state faster, such as a reducer whose reset returns `initial`. A cart reducer with 3,405 states takes 2.1 s of CPU time instead of 15.4 s.
- 472ebfa: Checks a step that gets or creates a `Map` or object entry and then changes it, such as `const list = groups.get(id) ?? []; list.push(name); groups.set(id, list)`, up to four times faster.
- 8350b27: Stop `tla tlapm` and `prove` from proving a program as if two parts of its state held separate copies of one object.
- c0a8eac: A trace now shows every entry of a Map or Set whose entries share one TLA+ value, such as the keys `NaN` and `"NaN"`: it prints the text of Node's `util.inspect`, also in `-dumpTrace json` and in the labels of `-dump dot` (#2771).
- 9854ff6: Shows the fields of a class instance in a trace when a model holds the instance in a constant. For `const cart = new Cart()`, each state printed only `heap = 993`.
- 6bbdbe7: Starts a check faster when a step of the model always reads the clock, such as with `Date.now()`. Before, tla-ts compiled such a model twice.
- 13b4f38: Skip a function that reads the program's state when tla-ts can't build any value for one of its parameters, and check the others. Before, the whole check stopped with exit 75.
- 193bca8: Checks a model that calls `sort`, `reverse`, `toSorted` or `toReversed` on an array it keeps on the fast path. A task board model with 35,358 states takes 5 s of CPU instead of 29 s.
- fab7999: Sort the sets inside a set's records, tuples and functions where TLC sorts them, so a later error in one of them gives TLC's message.
- 447ed59: Prints the error of an undeclared function that a spread calls, as in `{ first: 1, ...missing() }` or `[1, ...missing()]`, with the line and column that Node prints. Before, the check ended with exit code 75.
- 2090f5d: Read an import again when it changes on disk while a run checks several files. A later file used the old import, so a broken invariant could pass.
- e2ef9f5: Starts a check of a small TypeScript module about 10% faster.
- cdcf011: Prove programs whose steps store new functions in the state, such as a `valibot` schema built from an argument.
- 595c2e7: Writes the values of a trace file and of `IOSerialize` into one growing byte buffer. A check whose trace holds a large set runs faster: `InitStateBug` takes about 30% less time and uses less than half the memory.
- 825a176: A step that raises a counter inside an expression, such as `jobs.push({ id: nextId++ })`, runs on the fast path.
- f391bc2: A model that keeps its state in one object with methods, such as `const store = { total: 0, inc() { this.total += 1; } }`, runs on the fast path. A task store with 4,360 states checks about 8 times faster.
- 59c20b0: Runs Node's `string_decoder` module. A program that imported it used to stop with "tla-ts can't load the module node:string_decoder".
- 8342341: Says how to run a TypeScript file whose syntax Node can't strip, such as an enum, when no `tsconfig.json` includes the file. The note follows Node's own error, which stays the same.
- 3cb4891: Runs `structuredClone` as Node does for plain objects, class instances, arrays, `Map`, `Set` and `Date`, including the `DataCloneError` for a function or a symbol. Before, a check stopped where a program called it.
- 3d9f633: A `SYMMETRY` over sets of five or more model values starts sooner. `Permutations(P) \cup Permutations(Q)` over two sets of five takes 100 billion instructions before the change and 5 billion after.
- 4975a47: Checks a file whose export has a name that tla-ts uses in its own spec, such as `run`, `e1` or `Completed`. tla-ts stopped at such a file with "can't name run in TLA+".
- 31c6613: Calls a function with each key of a `Map` that it tests its parameter against, as it does for a `Set`. Before, a check could pass without running the code behind a test such as `if (costs.has(item)) { … }`, with only a note about it.
- d64a2dc: Calls a function with each value of a Set or an array that it tests its parameter against, wherever the test is. Before, a check could pass without running the code behind a test such as `if (items.has(item)) { … }`.
- c11f5f4: Compiles TypeScript files that build many objects faster. tla-ts no longer parses TLA+ text to compare the values that two constructor calls take.
- c2ef624: A step that throws and catches an error class of the model's own file, such as `class OutOfStock extends Error {}`, runs on the fast path. A bank model that rejects many of its transfers checks 4.5 times faster.
- d4f308b: Checks of code that makes typed arrays over an `ArrayBuffer` run faster. The step engine now makes these arrays itself, which also covers every small `Buffer`.
- 0df2105: tla-ts now leaves out the imports and exports that tsc leaves out in a package whose `package.json` has no `type`, such as an import of an interface without the word `type`. Before, the check stopped as the program loaded. Working out which re-exports are types also takes less time, as it no longer loads TypeScript's standard library.
- d56a1cf: An error for an undeclared name now shows the same line and column as Node does in object literals, templates, spreads, class fields and assignments, where the run ended with exit code 75, and in arrow functions and loop conditions, where the column could be wrong.
- d56a1cf: When a run ends because a constant that the project only declares, such as `__DEV__`, isn't defined, tla-ts now says where it's declared and how to set it (#2952).
- 3d95094: A model that copies or stores an error's stack now runs, where the check stopped at the first read of `error.stack`. Node never makes the calls that a model's check makes, so tla-ts keeps such a stack as text it can't tell, and stops with a message where the model looks at that text.
- 411b4a0: Reports a violation whose trace holds a state that tla-ts can't print. With an `ALIAS` or a `VIEW`, tla-ts could print only the error and leave out the violation and its trace. Under `-coverage`, or when the next-state action printed something, it printed the error twice.
- 9dfc663: Read a type that only a package in the project's `types` declares, such as `NodeJS.UncaughtExceptionOrigin`. tla-ts took some of these types as `any`, skipped the functions that take them, and could pass a broken invariant.
- eb1782a: Names the methods of a returned object that no call reaches, such as `add` of the object that `createCounter()` returns. Before, nothing said that the check left them out.
- d6023da: Says where in the spec a value that can't be fingerprinted was built when the spec has a `VIEW`, as TLC does.
- ac236c1: A JSON object or another record with thousands of fields no longer slows a check in proportion to the square of its field count. A check that reads an object with 20,000 keys now takes about a third of the CPU time.
- 2a57a99: Uses the workers of a TypeScript or JavaScript check whose state holds the result of a function with effects, such as the state of a model that imports `lodash-es` or `zod`. The check used to discard what its workers found and search every state on one thread.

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
