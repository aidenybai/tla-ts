// mode: strict
// not yet: javascriptcore
// JavaScriptCore finds that a variable that a function uses has no value yet before it evaluates what to assign
// (§13.15.2).
{
  a = 1 + prim('value', 1);
  let a;
  () => a;
}
/* v8, spidermonkey, test262:
"value" "default"
throws ReferenceError
javascriptcore:
throws ReferenceError
*/
