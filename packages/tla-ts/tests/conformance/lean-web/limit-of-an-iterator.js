// mode: strict
// After ES2026, a limit that is finite and no safe integer is a RangeError, and test262 asserts it.
log(Iterator.from([]).take(2 ** 60));
/* v8:
IteratorHelper{ }
spidermonkey, javascriptcore, test262:
throws RangeError
*/
