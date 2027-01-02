// not yet: javascriptcore
// The code of an `eval` in a parameter can declare a function with the name of the function around it (§19.2.1.3).
// JavaScriptCore refuses it when that function is in a block.
{
  function f(a = eval('function f() { }')) { return 'called'; }
  log(f());
}
/* v8, spidermonkey, test262:
"called"
javascriptcore:
throws SyntaxError
*/
