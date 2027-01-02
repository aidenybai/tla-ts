// not yet: v8
// All ten properties of a duration are read and converted (sec-temporal-totemporalpartialdurationrecord of the proposal) before anybody asks
// whether they fit (sec-temporal-createtemporalduration). V8 stops at the first one that has no place in 64 bits, but for microseconds and
// nanoseconds, so nobody sees the error of a later one.
const names = ["days", "hours", "microseconds", "milliseconds", "minutes", "months", "nanoseconds", "seconds", "weeks", "years"];
const read = (values) => {
  let count = 0;
  const from = {};
  for (const name of names) Object.defineProperty(from, name, { get() { count++; return values[name]; } });
  try { Temporal.Duration.from(from); return count; } catch (e) { return count + " " + e.name; }
};
log(read({ days: 1 }));
log(read({ days: 2 ** 63 - 1024 }));
log(read({ days: 2 ** 63 }));
log(read({ seconds: -(2 ** 63) - 2048 }));
log(read({ nanoseconds: 2 ** 127 }));
log(read({ days: 2 ** 63, years: Symbol() }));
/* v8:
10
"10 RangeError"
"1 RangeError"
"8 RangeError"
"10 RangeError"
"1 RangeError"
spidermonkey, javascriptcore, test262:
10
"10 RangeError"
"10 RangeError"
"10 RangeError"
"10 RangeError"
"10 TypeError"
*/
