// mode: strict
// not yet: javascriptcore
// An assignment to a variable that has no value yet throws, and closes the iterator (§14.7.5.7). JavaScriptCore
// goes on.
{
  for (a of iter('values', 1, 2));
  let a;
}
/* v8, spidermonkey, test262:
"values" "iterator"
"values" "next" undefined
"values" "return" undefined
throws ReferenceError
javascriptcore:
"values" "iterator"
"values" "next" undefined
"values" "next" undefined
"values" "next" undefined
*/
