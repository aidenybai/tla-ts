// not yet: v8
// V8 looks up what the initializer names before the variable it is for. The standard resolves the variable first
// (§14.3.2.1).
var x, y;
with (trace('object', {})) { var x = y; }
/* v8:
"object" "has" "y"
"object" "has" "x"
spidermonkey, javascriptcore, test262:
"object" "has" "x"
"object" "has" "y"
*/
