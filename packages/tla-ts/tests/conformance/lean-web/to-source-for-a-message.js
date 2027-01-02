// mode: strict
// not yet: spidermonkey
// To write the message of its error, SpiderMonkey asks a value for `toSource`.
const { a: [b] = { get toSource() { log('asked'); } } } = {};
/* v8, javascriptcore, test262:
throws TypeError
spidermonkey:
"asked"
throws TypeError
*/
