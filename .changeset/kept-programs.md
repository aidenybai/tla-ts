---
"tla": patch
---

`tla tlapm` and `prove()` now follow more unusual calls of JavaScript's own functions, so a contract no longer stops at them. Examples are the iterator methods such as `map` and `take`, `containing` of `Intl.Segmenter`, the channels of `node:diagnostics_channel`, a `split` or `replace` whose first argument has its own `Symbol.split` or `Symbol.replace`, a subclass of RegExp, a Proxy of a function, an object as the length of an array, a `concat` with a hole or an unknown length, an `includes` whose start is a parameter, and `JSON.stringify` with an indent that is a parameter.

Where a statement calls code that the prover can't follow, the prover now goes on with the next statement. A contract can still read everything that the statement can't reach. The prover forgets only the fields that the statement may set. It forgets everything in reach where the statement uses a built-in that may write somewhere else, such as `Array.of.call`, or contains syntax that it doesn't know, such as a decorator. Everything includes JavaScript's own objects, such as `Math`, where the program may write into one, hold one as a value or run text as code. Outside a `try`, the function may also throw at that statement, so `!exit.ok || exit.value === args[0]` can prove.

These false claims no longer prove:

- `TLA.eq` and `TLA.unchanged` of a list that holds an object which such a statement changes
- a claim about `map`, `slice` and similar methods of a list with its own `constructor`
- a claim that forgets a getter of a class whose instance is an option for `Intl`
- a claim that a call throws where an object names its method by a BigInt, such as `{ 10n: () => 5 }`
- a claim that a class can't extend a parameter whose type says nothing about it
- a claim about `map`, `slice` or `subarray` of a typed array with its own `constructor`, or about `map` and similar methods of a Proxy that gives one
- a claim that forgets that `Object.freeze` of a prototype makes later writes through its objects throw
- a claim that code throws because it takes a value whose type says nothing for a primitive, such as `"note" in value`, `class extends value`, `Object.create(value)` or `new Array(value)`
- a claim that a field of an argument stays the same, where an export gives the caller an object of the module and the function writes that field of it
- a claim about an iterator that one export stores and another one reads, such as `list.values()`
- a claim that an argument is never a certain object of the module, where an export gives that object to the caller
- a claim that `new` always throws for a constructor that the caller passes
- a claim that a class can always extend a constructor that the caller passes, which fails for a bound one such as `Shape.bind(null)`
- a claim that `path.format` always throws
- a claim that an argument of type `{}` or `object` is never a list, a function or one of JavaScript's own objects, such as `value !== globalThis`
- a claim that an object with an index signature, such as `{ [key: string]: number }`, lacks a key
- a claim that two private fields with the same name in a class and its parent hold the same value
- a claim that a value of a type parameter equals itself, such as `exit.value === args[0].value`, which fails for `NaN`
- a claim about `concat` where a hidden getter of an argument may change what the claim reads
- a claim that depends on a built-in such as `Math.max` or `Array.prototype.push` after `{ ...value }`, where nothing is known about the type of `value` and its getters may replace the built-in
- a claim about a built-in such as `Math.max`, where an export that the prover can't follow replaces it
- a claim that fails when two arguments are the same object, such as arguments of the types `{ a: number; b: number }` and `{ a: number; c: number }`, or two empty lists of different types
- a claim that fails when two arguments are the same function or class, such as two of type `{ (): number; label: number }` that the function writes to
- a claim that fails when two arguments whose types share a key such as `[Symbol.iterator]` are the same object
- a claim that an object with an index signature holds no own `toString` or other key of `Object.prototype`
- a claim about a built-in such as `Math.max`, where the program has its own variable named `Object` whose methods replace it
- a claim that `"toString" in value` is always true for an object with an index signature, which fails for `Object.create(null)`
- a claim that `new make(list)` leaves `list` unchanged, where the caller passes the class `make`
- a claim that `left == right` changes nothing, where nothing is known about the type of either and the `valueOf` of one may run any code
- a claim that an argument of a type such as `{ at: number }` is never a function, a list or an object without a prototype, such as `typeof held === "object"`
- a claim that an argument is always truthy or an object where its type also takes a text or a number, such as `{ length: number }` or `{ toFixed(): string }`
- a claim about the length of `concat` or `flat` with an argument that may be a list
- a claim about a built-in such as `Math.max` after `held instanceof Map`, `Object.getPrototypeOf(held)`, `Object.isFrozen(held)`, `Object.freeze(held)` or `Object.setPrototypeOf(held, null)`, where a Proxy of the caller runs code, or a claim that such a call never throws
- a claim that a field which the function wrote has the type that another argument declares for it
- a claim about `Math` or another built-in object after a write to an argument that it fits, such as `held.abs = own` with `held: { abs: unknown }`
- a claim that fails when the caller passes an object that it passed to an earlier action
- a claim that fails when an argument is an instance of a class with private members, such as `held.#count = 2` inside a static method
- a claim that fails when one instance fits the declared types of two arguments, such as a class and `{ size: number }`
- a claim that `arguments.length` counts an optional argument which the caller left out
- a claim that `{ ...value }` or `value.name` never throws, where the type of `value` doesn't declare what it reads
- a claim about `value instanceof Box` after the program replaces `Box.prototype`, or where `Box` is a bound class
- a claim that takes the result of a function with a contract for a new object, where the function may give an object that the program already holds
- any claim after a call whose contract says that it gives or stores an object that the prover took for another one, such as `exit.value === NONE`
- a claim that `TLA.modifies(() => [])` holds for a function that writes an element of a tuple inside an argument
- a claim that the result of a function with a contract isn't frozen, where the function freezes it
- any claim after a call or a loop that changes two things with the same name to different values, such as `args[0].count` and `args[1].count`, or a variable named `result` and the result of the call
- a claim that two arguments are different objects where the type of one has an index signature that fits a key of the other, such as `{ (): void; a: number }` and `{ [key: string]: any }`
- a claim about all keys of an argument, such as `Object.keys(right).length`, or about a key that its type doesn't name, after the function adds, deletes or redefines a key of another argument, where the caller passes a Proxy of the same object or an object that inherits from it
- a claim about a field of the object that a function with a contract gives, after code of the caller runs, where that function gives an object of the module or a Proxy of one
- a claim that two values are equal because their paths read the same, such as `given.inner.count` and `given["inner.count"]`, or an argument named `fill_1` and what the first call of `fill` changes

A list that is also the pair of another argument, such as `number[]` and `[number, number?]`, has the length and the elements that both types allow. The prover used to stop at a write into it.

The prover now converts the arguments of `DataView`, `ArrayBuffer`, `SharedArrayBuffer` and typed arrays over a buffer in the order in which JavaScript does. An argument that JavaScript never converts no longer runs its `valueOf`. It also runs only those getters of an options object that the called function reads, such as `fatal` of `new TextDecoder("utf-8", options)`, in the order in which it reads them.

`encodeInto` of a TextEncoder and `copy` of a Buffer now count as a write into the list that they fill.

A function that returns a boolean and has a contract may now write module state or call code that the prover can't follow. The claim that it always returns `true` stays. The prover now follows a `using` declaration. It still stops where an error from the disposal hides another error.

An export that the prover leaves out may read a field by a key that only a run knows, such as `held[key]`. Laws beside it prove, and the output says that the export changes nothing that they read. A law still stops where the export writes a key that the law reads, such as `held[key].max = value` beside `Math.max`. It doesn't stop where the export only adds missing keys, such as `if (!Array.prototype.at) Array.prototype.at = at` beside `list.at(0)`.

Where the caller's code may run a callback that counts, as in `count++`, the prover knows that the variable only moves in one direction from the value it held before.

The prover now follows a method that the program runs through `call`, `apply` or `bind`, such as `this.#raise.call(this)`. It also knows the value of a private field that holds a literal and that no code of its class writes.

The prover now looks for code in imported packages that writes what the proof reads. The search runs only when a claim reads something that a package could change. It parses a file only when its text may hold such a write.

The prover now follows a generator that a `for` loop, a spread or `yield*` runs to its end or leaves early. It stops where the program changes the methods of the generator, or where `yield*` takes results that run code as it reads them.

The prover now follows `String`, `Number`, `+`, a template and `==` where they convert a function or a list of the caller, whose own methods may throw or give any text. It knows that such a value may give a BigInt, as in `-value`. It also follows `"key" in value` for a value of any type.

The prover also reads an argument of type `unknown`, `{}` or `object` as the object that the program finds it equal to, as in `value === (item as any)`.

A contract can now read an argument after a write to an object that an export gives to callers, as in `held.count = 5; return given.count`. The prover checks both the case where the argument is that object and the case where it isn't.

The prover no longer runs every function again when a run of one function learns something that only this function uses.

A module list that grows with each call no longer stops a claim that doesn't read it. A program whose state doubles with each call now stops with a message, where the prover used to hang.

Some correct contracts now stop where they proved before. A statement beside the unusual call changes module state in a way that the prover can't describe, such as `list.push(1)` into a module list that the contract reads. The prover already refused these contracts without the unusual call.

The prover now knows that a function with a contract gives a new object where its code only makes new ones. A claim about that object no longer stops when the program changes an argument, such as `delete first.count` beside `"count" in made`.
