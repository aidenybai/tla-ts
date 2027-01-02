// not yet: javascriptcore
// A symbol that is the key of a property can be found with Reflect.ownKeys, so it is live (§9.9.2).
var object = {}, ref;
(() => { const key = Symbol(''); ref = new WeakRef(key); object[key] = 1; })();
// later
$262.gc();
// later
log(ref.deref() !== undefined, Object.getOwnPropertySymbols(object).length);
/* v8, spidermonkey, test262:
true 1
javascriptcore:
false 1
*/
