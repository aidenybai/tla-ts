// mode: strict
// not yet: v8
// V8 puts a data property before an accessor that is written before it, when there is a spread before both. The
// standard defines them as they are written (§13.2.5.6).
log({ ...{}, set a(value) {}, b: 1 });
/* v8:
{ b: 1 a: set }
spidermonkey, javascriptcore, test262:
{ a: set b: 1 }
*/
