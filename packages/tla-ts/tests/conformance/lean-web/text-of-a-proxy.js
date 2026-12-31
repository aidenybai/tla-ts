// mode: strict
// not yet: javascriptcore
// The text of a function that is a Proxy is the implementation's own (§20.2.3.5). JavaScriptCore gives it a name.
log(Function.prototype.toString.call(new Proxy(function () { }, {})));
/* v8, test262:
"function () { [native code] }"
spidermonkey:
"function () {\n    [native code]\n}"
javascriptcore:
"function ProxyObject() {\n    [native code]\n}"
*/
