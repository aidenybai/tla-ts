// `Atomics.wait` tells a timeout from a notification, and nobody waits there afterwards, so the same agent can wait again
// (§25.4.3.14).
const array = new Int32Array(new SharedArrayBuffer(16));
log(Atomics.wait(array, 0, 0, 10), Atomics.wait(array, 0, 0, 10), Atomics.wait(array, 1, 0, 0));
log(Atomics.wait(array, 0, 0, -1), Atomics.wait(array, 0, 0, '2'), Atomics.wait(array, 0, 0, null));
log(Atomics.notify(array, 0), Atomics.notify(array, 1), Atomics.wait(array, 0, 1, 10));
log(Atomics.wait(new BigInt64Array(new SharedArrayBuffer(16)), 1, 0n, 1));
/* all:
"timed-out" "timed-out" "timed-out"
"timed-out" "timed-out" "timed-out"
0 0 "not-equal"
"timed-out"
*/
