// mode: strict
// not yet: javascriptcore
// The key of a property is converted before its value is evaluated (§13.2.5.6). JavaScriptCore converts it after.
({ [prim('key', 'a')]: log('value') });
/* v8, spidermonkey, test262:
"key" "string"
"value"
javascriptcore:
"value"
"key" "string"
*/
