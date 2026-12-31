// A script that throws leaves its promise jobs, and they run: nothing in the standard takes them back (§9.5). What the script threw is
// what it was then, whatever they do to it.
const error = new TypeError('first');
Promise.resolve().then(() => log('job 1')).then(() => {
  log('job 3');
  throw new RangeError('in a job');
});
Promise.resolve().then(() => {
  log('job 2');
  Object.setPrototypeOf(error, RangeError.prototype);
});
log('script');
throw error;
/* all:
"script"
"job 1"
"job 2"
"job 3"
throws TypeError
*/
