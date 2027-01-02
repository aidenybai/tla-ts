// mode: strict
// not yet: javascriptcore
// After how many jobs the promise of `finally` is settled follows from the standard's steps (§27.2.5.3).
// JavaScriptCore takes another number.
let jobs = 0;
const count = () => {
  jobs += 1;
  if (jobs < 9) Promise.resolve().then(count);
};
Promise.resolve().finally(() => { }).then(() => log('after', jobs));
count();
/* v8, spidermonkey, test262:
"after" 4
javascriptcore:
"after" 2
*/
