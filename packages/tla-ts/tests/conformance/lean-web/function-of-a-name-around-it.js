// not yet: v8, spidermonkey
// A function in a block becomes a variable of the function around it as well, unless that variable would clash with
// a function of the same name in a block between them (§10.2.11). V8 and SpiderMonkey do it all the same.
function outer() {
  try {
    function f() { return 'first'; }
    { function f() { return 'second'; } }
  } catch (error) { }
  return f();
}
log(outer());
/* v8, spidermonkey:
"second"
javascriptcore, test262:
"first"
*/
