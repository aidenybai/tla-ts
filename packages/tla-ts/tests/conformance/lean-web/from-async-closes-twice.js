// mode: strict
// not yet: v8
// When a value of an iterator rejects, V8's Array.fromAsync closes the iterator twice. In the standard it is closed
// once, where the value is waited for (§27.1.5.4).
const values = {
  [Symbol.iterator]: () => ({
    next: () => ({ done: false, value: Promise.reject('no') }),
    return() {
      log('closed');
      return {};
    },
  }),
};
Array.fromAsync(values).catch((error) => log('rejected', error));
/* v8:
"closed"
"closed"
"rejected" "no"
spidermonkey, javascriptcore, test262:
"closed"
"rejected" "no"
*/
