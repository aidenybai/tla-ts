// not yet: v8, spidermonkey, javascriptcore
// No engine asks a second time whether the object has the name before it reads it. The standard does (§9.1.1.2.6,
// GetBindingValue of an Object Environment Record), and so does test262.
with (trace('object', { x: 1 })) { x; }
/* v8, spidermonkey, javascriptcore:
"object" "has" "x"
"object" "get" Symbol(Symbol.unscopables)
"object" "get" "x"
test262:
"object" "has" "x"
"object" "get" Symbol(Symbol.unscopables)
"object" "has" "x"
"object" "get" "x"
*/
