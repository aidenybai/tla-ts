// not yet: v8
// The species constructor of an array of BigInts has to give one of BigInts (§23.2.4.3, TypedArraySpeciesCreate). V8 does not
// look at that in `subarray`.
const attempt = (run) => { try { return run().constructor.name; } catch (error) { return error.name; } };
for (const [type, species] of [[BigInt64Array, Int8Array], [Uint8Array, BigInt64Array], [Int8Array, Uint8Array]]) {
  const array = new type(8);
  array.constructor = { [Symbol.species]: species };
  log(attempt(() => array.subarray(0)), attempt(() => array.slice(0)), attempt(() => array.map((value) => value)));
}
/* v8:
"Int8Array" "TypeError" "TypeError"
"RangeError" "TypeError" "TypeError"
"Uint8Array" "Uint8Array" "Uint8Array"
spidermonkey, javascriptcore, test262:
"TypeError" "TypeError" "TypeError"
"RangeError" "TypeError" "TypeError"
"Uint8Array" "Uint8Array" "Uint8Array"
*/
