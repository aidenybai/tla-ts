// What an instance inherits from, what `new Object` creates, which functions have a "prototype", and what else sentences of §20 to §27 say
// otherwise than the steps (docs/spec-issues/what-instances-are.md).
function Other() {}
Other.prototype = {};
const inherits = (C, ...args) => Object.prototype.isPrototypeOf.call(C.prototype, Reflect.construct(C, args, Other));
log(...[Map, Set, WeakMap, WeakSet, Date, Boolean, Number, String, RegExp, Error, TypeError, Array, Int8Array].map((C) => inherits(C)));
log(inherits(Promise, () => {}), inherits(ArrayBuffer, 1), inherits(DataView, new ArrayBuffer(1)), inherits(WeakRef, {}), inherits(FinalizationRegistry, () => {}));
function* numbers() {}
const first = numbers.prototype;
numbers.prototype = {};
log(first.isPrototypeOf(numbers()), Object.getPrototypeOf(first).isPrototypeOf(numbers()));
try { late; } catch (e) { log(e.name); }
let late;
log(new Object(log) === log);
const subclass = (C) => class extends C { constructor(...args) { return Reflect.construct(C, args, new.target); } };
log(...[class extends Map {}, subclass(Map)].map((C) => new C([[1, 2]]).get(1)), ...[Set, Array, Date, Error, Function].map((C) => new (subclass(C))() instanceof C), new (subclass(Promise))(() => {}) instanceof Promise);
const bound = log.bind();
log("prototype" in bound, typeof new (function () {}.bind())());
log(Object.getOwnPropertyDescriptor(class {}, "prototype").writable, typeof class { static name = 1; }.name);
Object.defineProperty(Other, "length", { value: Infinity });
log(Other.bind().length);
const buffer = new ArrayBuffer(8);
const bytes = new Uint8Array(buffer);
buffer.transfer();
bytes[0] = 1;
log(buffer.resizable, buffer.byteLength, bytes[0]);
log("ab".at.call(12, 0), "".padEnd.call(1, 2, "0"), "".isWellFormed.call(1), "".toWellFormed.call(1), "".replaceAll.call(11, 1, 2), [...""[Symbol.iterator].call(12)].length);
/* all:
false false false false false false false false false false false false false
false false false false false
false false
"ReferenceError"
true
2 2 true true true true true true
false "object"
false "number"
Infinity
false 0 undefined
"1" "10" true "1" "22" 2
*/
