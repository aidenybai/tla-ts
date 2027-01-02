// mode: strict
// parse
// not yet: javascriptcore
// The initializer of a field and a static block cannot refer to `arguments`, also not in an object literal or an arrow
// function (§15.7.1). JavaScriptCore misses it in `{ arguments }`, and in an arrow function in a static block.
// also: class a{static{({arguments})}}
// also: class a{a={arguments}}
// also: class a{static{a=>arguments}}
class A {
  a = { arguments };
}
/* v8, spidermonkey, test262:
is no program
javascriptcore:
is a program
*/
