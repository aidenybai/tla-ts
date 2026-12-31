// not yet: v8, spidermonkey, javascriptcore
// The array that a tagged template gives to its function is made once for each place in the code (§13.2.8.4). The realm has
// it in its [[TemplateMap]] for ever, and nobody can get at it when that code is gone (§9.9.2).
var refs = [];
const take = (strings) => { refs.push(new WeakRef(strings)); };
const held = new Function('take', 'return () => take`held`')(take);
held();
new Function('take', 'take`gone`')(take);
// later
$262.gc();
// later
log(refs.map((ref) => ref.deref() !== undefined).join());
held();
log(refs.length, refs[0].deref() === refs[2].deref());
/* v8, spidermonkey, javascriptcore:
"true,false"
3 true
test262:
"true,true"
3 true
*/
