// parse
// not yet: spidermonkey, javascriptcore
// In a static block `await` is no name, also in the head of an arrow function (§15.7, §13.1.1). SpiderMonkey and JavaScriptCore take it after `...`.
// also: class C{static{(a,...await)=>1}}
// also: class C{static{(...aw\u0061it)=>1}}
class C { static { (...await) => 1; } }
/* v8, test262:
is no program
spidermonkey, javascriptcore:
is a program
*/
