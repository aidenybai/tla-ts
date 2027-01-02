// not yet: spidermonkey, javascriptcore
// The global object is the host's (§9.3.1). In a browser its prototype cannot be changed, and the shells of
// SpiderMonkey and JavaScriptCore do as browsers. In Node, and here, it can.
Object.setPrototypeOf(globalThis, Object.prototype);
log(Reflect.setPrototypeOf(globalThis, { }));
/* v8, test262:
true
spidermonkey, javascriptcore:
false
*/
