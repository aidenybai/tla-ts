// not yet: v8
// `with` finds the place of a negative index from the length that the array had at the start, and an element that is gone when
// the value is converted is a RangeError (§23.2.3.36). V8 counts from the length after that.
for (const [index, size] of [[-2, 8], [-2, 16], [3, 8], [3, 2]]) {
  const buffer = new ArrayBuffer(16, { maxByteLength: 16 });
  const array = new Uint8Array(buffer);
  const value = { valueOf() { buffer.resize(size); return 1; } };
  try { log(array.with(index, value).join('')); } catch (error) { log(error.name); }
}
/* v8:
"0000001000000000"
"0000000000000010"
"0001000000000000"
"RangeError"
spidermonkey, javascriptcore, test262:
"RangeError"
"0000000000000010"
"0001000000000000"
"RangeError"
*/
