// mode: strict
// not yet: javascriptcore
// In the initializer of a field, JavaScriptCore reads what `delete` should delete after `?.` (§13.5.1.2).
class A { a = delete trace('object', {})?.['b']; }
new A();
/* v8, spidermonkey, test262:
"object" "deleteProperty" "b"
javascriptcore:
"object" "get" "b"
*/
