// mode: strict
// not yet: spidermonkey, javascriptcore
// The text of a bound function is the implementation's own (§20.2.3.5): `function () {`, in SpiderMonkey
// `function() {`, and in JavaScriptCore with its name.
log(String((function f() { }).bind()));
/* v8, test262:
"function () { [native code] }"
spidermonkey:
"function() {\n    [native code]\n}"
javascriptcore:
"function f() {\n    [native code]\n}"
*/
