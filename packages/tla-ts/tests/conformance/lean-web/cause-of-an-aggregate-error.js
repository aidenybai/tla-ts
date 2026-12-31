// mode: strict
// not yet: javascriptcore
// The error of Promise.any has no `cause` (§27.2.4.3.1). In JavaScriptCore it has one that is undefined.
Promise.any([]).catch((error) => log(Object.hasOwn(error, 'cause')));
/* v8, spidermonkey, test262:
false
javascriptcore:
true
*/
