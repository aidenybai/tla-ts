// mode: strict
// not yet: v8
// After a spread, V8 puts a property that is written twice where it is written last. The standard defines it where it
// is written first, and gives it another value later (§13.2.5.6).
log({ ...{}, a: 1, b: 2, a: 3 });
/* v8:
{ b: 2 a: 3 }
spidermonkey, javascriptcore, test262:
{ a: 3 b: 2 }
*/
