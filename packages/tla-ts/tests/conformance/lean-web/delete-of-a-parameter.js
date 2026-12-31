// not yet: javascriptcore
// A parameter cannot be deleted (§9.1.1.1.7). In JavaScriptCore it can, once `arguments` is kept somewhere.
(function (a) {
  const kept = arguments;
  log(delete a);
})(1);
/* v8, spidermonkey, test262:
false
javascriptcore:
true
*/
