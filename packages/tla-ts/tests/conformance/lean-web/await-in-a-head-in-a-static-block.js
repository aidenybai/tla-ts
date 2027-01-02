// parse
// not yet: javascriptcore
// In a static block `await` is no name, also in the head of an arrow function (§15.7, §13.1.1). JavaScriptCore takes it there with an escape, and
// `{ await }` without one.
// also: class C{static{([aw\u0061it])=>1}}
// also: class C{static{({a:aw\u0061it})=>1}}
// also: class C{static{(a=aw\u0061it)=>1}}
// also: class C{static{(a=aw\u0061it=>1)=>1}}
// also: class C{static{(a=class aw\u0061it{})=>1}}
// also: class C{static{(a={await})=>1}}
class C { static { (aw\u0061it) => 1; } }
/* v8, spidermonkey, test262:
is no program
javascriptcore:
is a program
*/
