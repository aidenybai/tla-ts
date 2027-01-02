// mode: strict
// not yet: v8, spidermonkey, javascriptcore
// The standard leaves the order open in which `for-in` asks a Proxy (§14.7.5.9). V8 and JavaScriptCore collect the
// keys of the whole prototype chain first, and ask for each property before they give its key. SpiderMonkey asks for
// all properties first, and then for the prototype.
for (const key in trace('object', { x: 1, y: 2 })) log(key);
/* v8, javascriptcore:
"object" "ownKeys" ""
"object" "getPrototypeOf" ""
"object" "getOwnPropertyDescriptor" "x"
"x"
"object" "getOwnPropertyDescriptor" "y"
"y"
spidermonkey:
"object" "ownKeys" ""
"object" "getOwnPropertyDescriptor" "x"
"object" "getOwnPropertyDescriptor" "y"
"object" "getPrototypeOf" ""
"x"
"y"
test262:
"object" "ownKeys" ""
"object" "getOwnPropertyDescriptor" "x"
"x"
"object" "getOwnPropertyDescriptor" "y"
"y"
"object" "getPrototypeOf" ""
*/
