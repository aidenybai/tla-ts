// not yet: spidermonkey
// A generator that is done can not go on, so its variables are not live (§9.9.2).
var ref, generator;
(() => {
  const object = {};
  ref = new WeakRef(object);
  generator = (function* (x) { yield 1; x; })(object);
  generator.next();
})();
// later
$262.gc();
// later
log(ref.deref() !== undefined);
generator.return();
// later
$262.gc();
// later
log(ref.deref() !== undefined);
/* v8, javascriptcore, test262:
true
true
spidermonkey:
true
false
*/
