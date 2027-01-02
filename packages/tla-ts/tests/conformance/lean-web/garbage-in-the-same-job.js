// A WeakRef that is made, or that gives its target, keeps that to the end of the job (§9.9.3, §26.1.4).
var ref;
(() => { ref = new WeakRef({}); })();
$262.gc();
const isThere = () => log(ref.deref() !== undefined);
isThere();
Promise.resolve().then(() => { $262.gc(); isThere(); }).then(() => { $262.gc(); isThere(); });
// later
$262.gc();
isThere();
/* all:
true
true
true
false
*/
