// mode: strict
// not yet: javascriptcore
// `bind` asks for the prototype of the function first (§20.2.3.2, §10.4.1.3). JavaScriptCore asks last.
trace('function', function (a, b) { }).bind();
/* v8, spidermonkey, test262:
"function" "get" "bind"
"function" "getPrototypeOf" ""
"function" "getOwnPropertyDescriptor" "length"
"function" "get" "length"
"function" "get" "name"
javascriptcore:
"function" "get" "bind"
"function" "getOwnPropertyDescriptor" "length"
"function" "get" "length"
"function" "get" "name"
"function" "getPrototypeOf" ""
*/
