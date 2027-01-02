// not yet: spidermonkey
// When the resource of an iteration throws as it is disposed of, the loop ends, and its iterator is closed. SpiderMonkey does not close it.
const loop = (dispose, body) => {
  const seen = [];
  const values = {
    next: () => ({ value: { [Symbol.dispose]: dispose }, done: false }),
    return() { seen.push('closed'); return {}; },
    [Symbol.iterator]() { return this; },
  };
  try {
    for (using x of values) { seen.push('body'); body(); }
  } catch (error) { seen.push(error); }
  return seen.join();
};
log(loop(() => { throw 'disposed'; }, () => { }));
log(loop(() => { }, () => { throw 'body'; }));
log(loop(() => { throw 'disposed'; }, () => { throw 'body'; }).replace(/,[^,]*$/, ''));
/* v8, javascriptcore, test262:
"body,closed,disposed"
"body,closed,body"
"body,closed"
spidermonkey:
"body,disposed"
"body,closed,body"
"body,closed"
*/
