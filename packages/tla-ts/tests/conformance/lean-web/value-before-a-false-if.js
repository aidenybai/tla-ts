// mode: strict
// not yet: spidermonkey
// The value of an `if` without a branch to take is undefined, and SpiderMonkey keeps the one before it when the
// branch is a `break` (§14.6.2).
log(eval('l: { 1; if (0) break l; }'));
/* v8, javascriptcore, test262:
undefined
spidermonkey:
1
*/
