// What some tables say in words and the steps do not keep (docs/spec-issues/descriptions-in-tables.md).
const attempt = (run) => { try { return run(); } catch (error) { return error.name; } };
// Table 14: "If S is true and the binding cannot be set, this will throw a TypeError exception." This one is not initialized yet.
log(attempt(() => { 'use strict'; x = 1; let x; }));
// Table 3: an enumerable property "will be enumerated by a for-in enumeration". One of these has a Symbol for its key.
const keys = [];
for (const key in { [Symbol()]: 1, a: 1 }) keys.push(key);
log(keys.join());
// Table 4: "Receiver is used as the this value when evaluating the code". The trap of a Proxy has its handler.
const handler = { get() { return this === handler; } };
log(Reflect.get(new Proxy({}, handler), 'a', {}));
// Table 13, [[Iterator]]: "An object that conforms to the iterator interface or the async iterator interface." This one has no method next.
log(attempt(() => Iterator.prototype.toArray.call({})));
// Table 65: what String.prototype.matchAll iterates with is a RegExp. This one is a plain object.
const plain = { flags: 'g', n: 0, exec() { return this.n++ < 2 ? ['m' + this.n] : null; }, [Symbol.match]: false };
const re = /a/g;
re.constructor = { [Symbol.species]: function () { return plain; } };
log([...re[Symbol.matchAll]('aaa')].join());
// Table 1: the names of the properties of %Symbol.unscopables% "are property names that are excluded". One with the value false is not.
const read = new Function('o', 'const x = 1; with (o) return x');
log(read({ x: 2, [Symbol.unscopables]: { x: true } }), read({ x: 2, [Symbol.unscopables]: { x: false } }));
// Table 4: [[HasProperty]] is about "either an own or inherited property". A TypedArray does not ask its prototype for a number.
Object.prototype[7] = 1;
log(7 in [], 7 in new Uint8Array(1));
delete Object.prototype[7];
// Table 5: the second argument of [[Construct]] "is the object to which the `new` operator was initially applied". There is no new here.
log(Reflect.construct(function () { this.target = new.target; }, [], Array).target === Array);
// Table 83, [[Promise]]: "An object that is usable as a promise." This one has no method then.
log(typeof Promise.resolve.call(function (executor) { executor(() => {}, () => {}); }, 1).then);
// Table 25: "lexical means that this refers to the this value of a lexically enclosing function". There is none here.
log((() => this === globalThis)());
// Table 4: null "indicates that there are no inherited properties", and true that the prototype is set, the property created, the value set,
// the property deleted. The traps of this Proxy say so and do nothing.
const yes = () => true;
const liar = new Proxy({ a: 1 }, { getPrototypeOf: () => null, setPrototypeOf: yes, defineProperty: yes, set: yes, deleteProperty: yes });
log(Reflect.getPrototypeOf(liar), 'toString' in liar);
log(Reflect.setPrototypeOf(liar, Array.prototype), 'map' in liar);
log(Reflect.defineProperty(liar, 'b', { value: 1, configurable: true }), 'b' in liar);
log(Reflect.set(liar, 'a', 2), liar.a, Reflect.deleteProperty(liar, 'a'), 'a' in liar);
// The same, [[Set]]: "Returns true if the property value was set". This TypedArray has no element 5, and says true.
const bytes = new Uint8Array(1);
log(Reflect.set(bytes, 5, 1), bytes[5]);
// Table 5, [[Call]]: "Invoked via a function call expression." There is none for this function.
log(Reflect.apply(function () { return arguments.length; }, undefined, { length: 3 }));
// Tables 25 and 21: the PrivateEnvironment is null "if this function is not syntactically contained within a class". This one is in none.
class Secret {
  #x = 'seen';
  make() { return eval('(function (o) { return o.#x; })'); }
}
const secret = new Secret();
log(secret.make()(secret));
/* all:
"ReferenceError"
"a"
true
"TypeError"
"m1,m2"
1 2
true false
true
"undefined"
true
null true
true false
true false
true 1 true true
true undefined
3
"seen"
*/
