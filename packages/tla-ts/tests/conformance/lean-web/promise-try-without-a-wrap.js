// mode: strict
// After ES2026, Promise.try gives a promise that the function gives as it is, which takes fewer jobs, and test262
// asserts it.
let jobs = 0;
const count = () => {
  jobs += 1;
  if (jobs < 9) Promise.resolve().then(count);
};
Promise.try(async () => { }).then(() => log('after', jobs));
count();
/* v8:
"after" 3
spidermonkey, javascriptcore, test262:
"after" 1
*/
