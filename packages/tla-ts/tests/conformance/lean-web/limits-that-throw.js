// not yet: spidermonkey
// Engines report many of their limits as an error that a program can catch (spec 011 FR8): a String that would be too long, and a BigInt.
// It comes from the operation that would make it, so what was converted before has happened, and generators and promises go on.
const far = 1n << 70n, long = 2 ** 53 - 1, seen = [];
const say = (name, f) => { try { log(name, typeof f()); } catch (e) { log(name, e.name, e.constructor === RangeError); } };
say('repeat', () => 'x'.repeat(long));
say('padStart', () => 'x'.padStart(long));
say('padEnd with nothing', () => 'x'.padEnd(long, ''));
say('shift', () => 1n << far);
say('shift of 0', () => 0n << far);
say('shift to the right by a negative number', () => 1n >> -far);
say('power', () => 3n ** far);
say('power of 1', () => 1n ** far);
say('asUintN', () => BigInt.asUintN(long, -1n));
say('order', () => 'x'.padStart({ valueOf() { seen.push('length'); return long; } }, { toString() { seen.push('filler'); return 'y'; } }));
log(seen.join());
function* steps() { try { yield 1n << far; } catch (e) { yield e.name; } yield 'goes on'; }
log([...steps()].join());
(async () => { try { await (1n << far); } catch (e) { log('async', e.name); } return 'x'.repeat(long); })().catch((e) => log('rejected', e.name));
const down = () => down();
say('calls', down);
say('a call after that', () => 'fine');
/* v8, javascriptcore, test262:
"repeat" "RangeError" true
"padStart" "RangeError" true
"padEnd with nothing" "string"
"shift" "RangeError" true
"shift of 0" "bigint"
"shift to the right by a negative number" "RangeError" true
"power" "RangeError" true
"power of 1" "bigint"
"asUintN" "RangeError" true
"order" "RangeError" true
"length,filler"
"RangeError,goes on"
"async" "RangeError"
"calls" "RangeError" true
"a call after that" "string"
"rejected" "RangeError"
spidermonkey:
"repeat" "RangeError" true
"padStart" "RangeError" true
"padEnd with nothing" "string"
"shift" "RangeError" true
"shift of 0" "bigint"
"shift to the right by a negative number" "RangeError" true
"power" "RangeError" true
"power of 1" "bigint"
"asUintN" "RangeError" true
"order" "RangeError" true
"length,filler"
"RangeError,goes on"
"async" "RangeError"
"calls" "InternalError" false
"a call after that" "string"
"rejected" "RangeError"
*/
