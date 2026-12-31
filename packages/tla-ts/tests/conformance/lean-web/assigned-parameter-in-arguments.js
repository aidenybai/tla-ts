// not yet: v8, spidermonkey, javascriptcore
// The `arguments` that a function says it was called with have the value that a parameter has now, where the engine keeps the parameter in
// the frame of the call: no closure, no `arguments` and no `eval` of the function can reach it. Here they are those of the call.
function kept(a) { a = 5; return kept.arguments[0]; }
function shared(a) { const read = () => a; a = 5; return shared.arguments[0]; }
function both(a) { a = 5; return arguments[0] + both.arguments[0]; }
log(kept(1), shared(1), both(1));
/* v8, spidermonkey, javascriptcore:
5 1 6
test262:
1 1 6
*/
