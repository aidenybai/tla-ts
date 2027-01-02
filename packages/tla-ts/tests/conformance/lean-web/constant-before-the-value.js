// mode: strict
// not yet: javascriptcore
// JavaScriptCore finds that a constant in a block cannot be assigned before it has the value. The standard finds it
// when it writes the value (§13.15.2).
{
  const a = 0;
  a += prim('value', 1);
}
/* v8, spidermonkey, test262:
"value" "default"
throws TypeError
javascriptcore:
throws TypeError
*/
