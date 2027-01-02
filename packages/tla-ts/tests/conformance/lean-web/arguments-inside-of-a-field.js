// mode: strict
// not yet: javascriptcore
// `arguments` is not allowed in the initializer of a field, but in a function there it is (§15.7.1). JavaScriptCore
// refuses it in the parameters of one.
class A { a = function (b = arguments) { return b.length; }; }
log(new A().a());
/* v8, spidermonkey, test262:
0
javascriptcore:
is no program
*/
