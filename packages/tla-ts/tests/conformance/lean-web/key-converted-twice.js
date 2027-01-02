// mode: strict
// not yet: v8
// V8 converts the key a second time to write the property. The standard keeps the converted key in the Reference
// Record (§6.2.5.5, GetValue; §13.4.2.1).
({ x: 1 })[prim('key', 'x')]++;
/* v8:
"key" "string"
"key" "string"
spidermonkey, javascriptcore, test262:
"key" "string"
*/
