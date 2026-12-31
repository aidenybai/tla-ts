// mode: strict
// not yet: v8
// When an iterator throws, the promise of V8's Array.fromAsync is rejected one job later than the standard says
// (§23.1.2.2).
const values = { [Symbol.iterator]: () => ({ next() { throw 'no'; } }) };
let jobs = 0;
const count = () => {
  jobs += 1;
  if (jobs < 9) Promise.resolve().then(count);
};
Array.fromAsync(values).catch(() => log('rejected after', jobs));
count();
/* v8:
"rejected after" 3
spidermonkey, javascriptcore, test262:
"rejected after" 2
*/
