// mode: strict
// not yet: spidermonkey
// SpiderMonkey converts the key before it finds that nothing has no properties. The standard looks at the base first
// (§6.2.5.5, GetValue).
const nothing = undefined;
nothing[prim('key', 'x')]++;
/* v8, javascriptcore, test262:
throws TypeError
spidermonkey:
"key" "string"
throws TypeError
*/
