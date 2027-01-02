// What the descriptions of some operations say in words and their steps do not keep (docs/spec-issues/descriptions-of-operations.md).
const attempt = (run) => { try { return run(); } catch (error) { return error.name; } };
// PromiseResolve: "It returns a new promise resolved with x."
const promise = Promise.resolve(1);
log(Promise.resolve(promise) === promise);
// EncodeForRegExpEscape: "If cp is white space or an ASCII punctuator, the returned value is an escape sequence. Otherwise, the returned
// value is a String representation of cp itself."
log(RegExp.escape('_'), RegExp.escape('\u2028'), RegExp.escape('\ud800'));
// HasBinding of an Object Environment Record: "if its associated binding object has a property whose name is N".
log(new Function('o', 'const x = 1; with (o) return x')({ x: 2, [Symbol.unscopables]: { x: true } }));
// OrdinaryCreateFromConstructor, with GetPrototypeFromConstructor: "from a constructor's "prototype" property, if it exists".
const noPrototype = function () {};
noPrototype.prototype = 5;
log(Object.getPrototypeOf(Reflect.construct(Map, [], noPrototype)) === Map.prototype);
// AllocateTypedArray: "If the length argument is passed, an ArrayBuffer of that length is also allocated".
log(new Uint16Array(4).buffer.byteLength);
// IsLessThan: "undefined (which indicates that at least one operand is NaN)". So neither of these holds.
log(2n > '1.5', 2n <= '1.5');
// TV: "A template literal component is interpreted by TV as a value of the String type."
log(((strings) => strings[0])`\u{}`);
// SetMutableBinding: "a TypeError is thrown if S is true". This code is not strict, and the first binding is in the global environment.
log(attempt(() => { promise = 1; }), attempt(new Function('const c = 1; c = 2;')));
// LengthOfArrayLike: "the value of the "length" property". ToIntegerOrInfinity: "its Number value with fractional part truncated".
log(Array.prototype.slice.call({ length: '2.7' }).length, 'abc'.at(NaN));
// IsTypedArrayOutOfBounds: "if any of the object's numeric properties reference a value at an index not contained". This one has none.
const buffer = new ArrayBuffer(8, { maxByteLength: 8 });
const none = new Uint8Array(buffer, 8, 0);
buffer.resize(4);
log(attempt(() => none.fill(1)));
// CreateDynamicFunction: "newTarget is the constructor that `new` was initially applied to."
log(Object.getPrototypeOf(Reflect.construct(Function, [], Array)) === Array.prototype);
// ToBigInt: "or throws if an implicit conversion from Number would be required".
log(attempt(() => BigInt.asIntN(8, undefined)), attempt(() => BigInt.asIntN(8, 'x')));
// CreateImmutableBinding of a Global Environment Record: "A binding must not already exist in this Environment Record for N."
const parseFloat = 1;
log(typeof parseFloat);
// DeletePropertyOrThrow: "It throws an exception if the property is not configurable." This one is configurable.
const bytes = new Uint8Array(1);
log(Object.getOwnPropertyDescriptor(bytes, 0).configurable, attempt(() => Array.prototype.pop.call(bytes)));
// CreateGlobalVarBinding: "If a binding already exists, it is reused". This one is inherited.
const inherited = typeof toString;
(0, eval)('var toString');
log(inherited, typeof toString);
// InstanceofOperator: "whether the value of target's "prototype" property is present in V's prototype chain". A bound function has none.
const F = function () {};
const bound = Object.setPrototypeOf(F.bind(), null);
log('prototype' in bound, new F() instanceof bound);
/* all:
true
"_" "\\u2028" "\\ud800"
1
true
8
false false
undefined
"TypeError" "TypeError"
2 "a"
"TypeError"
true
"TypeError" "SyntaxError"
"number"
true "TypeError"
"function" "undefined"
false true
*/
