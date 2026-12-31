// `with` and `filter` store as many elements as the array had when they began. One that is gone since then is undefined,
// which is NaN in an array of Numbers and no BigInt (§23.2.3.36, §23.2.3.10).
const attempt = (run) => { try { return Array.from(run(), String).join(); } catch (error) { return error.name; } };
for (const [type, one] of [[BigInt64Array, 1n], [Float64Array, 1]]) {
  let buffer, array, calls = 0;
  const make = () => { buffer = new ArrayBuffer(32, { maxByteLength: 32 }); array = new type(buffer).fill(one); };
  const shorter = (value) => ({ valueOf() { buffer.resize(16); return value; } });
  make();
  log(attempt(() => array.with(shorter(0), one)));
  make();
  log(attempt(() => array.with(0, shorter(one))), attempt(() => array.with(1, one)));
  make();
  log(attempt(() => array.filter(() => { calls++; buffer.resize(16); return true; })), calls);
  make();
  log(attempt(() => array.filter((value) => { buffer.resize(16); return value !== undefined; })));
}
/* v8, spidermonkey, test262:
"TypeError"
"TypeError" "1,1"
"TypeError" 4
"1,1"
"1,1,NaN,NaN"
"1,1,NaN,NaN" "1,1"
"1,1,NaN,NaN" 4
"1,1"
javascriptcore:
"TypeError"
"TypeError" "1,1"
"1,1,0,0" 4
"1,1"
"1,1,NaN,NaN"
"1,1,NaN,NaN" "1,1"
"1,1,NaN,NaN" 4
"1,1"
*/
