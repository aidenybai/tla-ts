// The value that Atomics.add stores is converted after its index was checked, and the conversion can make the buffer
// shorter. The element is then partly or wholly behind the end (§25.4.3.4 RevalidateAtomicAccess).
const names = [];
for (const size of [14, 12, 4, 0]) {
  const buffer = new ArrayBuffer(16, { maxByteLength: 16 });
  const array = new Int32Array(buffer);
  const value = { valueOf() { buffer.resize(size); return 1; } };
  try { Atomics.add(array, 3, value); names.push('nothing'); } catch (error) { names.push(error.name); }
}
log(names.join());
// An array of a fixed length is out of bounds then.
const buffer = new ArrayBuffer(16, { maxByteLength: 16 });
const fixed = new Int32Array(buffer, 0, 4);
try { Atomics.add(fixed, 3, { valueOf() { buffer.resize(14); return 1; } }); } catch (error) { log(error.name); }
/* v8, javascriptcore:
"TypeError,TypeError,TypeError,TypeError"
"TypeError"
spidermonkey, test262:
"RangeError,RangeError,RangeError,RangeError"
"TypeError"
*/
