// parse
// not yet: spidermonkey
// After `extends` comes an expression, which can be a regular expression literal (§15.7, §12). SpiderMonkey refuses it, but for one in parentheses.
// The program throws a TypeError if it gets that far.
// also: class a extends /a/.b{}
// also: class a extends/=a/{}
// also: (class extends/a/{})
class A extends /a/ {}
/* v8, javascriptcore, test262:
is a program
spidermonkey:
is no program
*/
