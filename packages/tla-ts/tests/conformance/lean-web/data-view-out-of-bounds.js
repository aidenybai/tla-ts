// After ES2026, a DataView whose buffer is detached, or too short for it, has the length 0 and starts at 0.
const read = (view) => ['byteLength', 'byteOffset'].map((name) => {
  try { return view[name]; } catch (error) { return error.name; }
}).join();
const detached = new ArrayBuffer(8);
const first = new DataView(detached, 2, 4);
detached.transfer();
log(read(first));
const short = new ArrayBuffer(8, { maxByteLength: 8 });
const second = new DataView(short, 4, 4);
const third = new DataView(short, 4);
short.resize(2);
log(read(second), read(third));
/* v8, spidermonkey, javascriptcore:
"TypeError,TypeError"
"TypeError,TypeError" "TypeError,TypeError"
test262:
"0,0"
"0,0" "0,0"
*/
