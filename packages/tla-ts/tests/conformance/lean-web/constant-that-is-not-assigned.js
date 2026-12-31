// not yet: spidermonkey
// A logical assignment that has nothing to do leaves a constant alone (§13.15.2). SpiderMonkey throws in a function
// that has an `eval`.
const a = 1;
(function () {
  a ??= 2;
  eval('');
})();
/* v8, javascriptcore, test262:
spidermonkey:
throws TypeError
*/
