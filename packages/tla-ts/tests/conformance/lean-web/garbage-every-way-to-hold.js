// Every way to hold an object holds it as long as something leads there, and no longer (§9.9.3). `holders` has all of them.
var held = {}, refs = {};
for (const [name, hold] of Object.entries(holders)) {
  const object = {};
  refs[name] = new WeakRef(object);
  held[name] = hold(object);
}
const isThere = (name) => refs[name].deref() !== undefined;
// later
$262.gc();
// later
log(Object.keys(refs).length, Object.keys(refs).filter((name) => !isThere(name)).join());
held = null;
// later
$262.gc();
// later
log(Object.keys(refs).filter(isThere).join());
/* all:
41 ""
""
*/
