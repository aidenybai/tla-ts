// What the overview says of constructors and of TypedArrays is not so everywhere (docs/spec-issues/overview-of-objects.md).
const isTyped = (name) => name.endsWith("Array") && Object.getPrototypeOf(globalThis[name]) === Object.getPrototypeOf(Int8Array);
log(Object.getOwnPropertyNames(globalThis).filter(isTyped).length);
log(Object.hasOwn(Proxy, "prototype"), Object.hasOwn(function () {}.bind(), "prototype"));
log(Object.getPrototypeOf(Reflect.construct(Object, [], Array)) === Array.prototype);
function F() {}
F.prototype = 1;
log(Object.getPrototypeOf(new F()) === Object.prototype);
/* all:
12
false false
true
true
*/
