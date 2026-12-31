// not yet: v8
// A day that is missing is a TypeError, also when the era and the year contradict each other, which is a RangeError: what is missing is asked for
// first (sup-temporal-nonisoresolvefields of the proposal "Intl era and monthCode"). V8 looks at the years first for a month and a day.
const kind = (from) => { try { return String(from()); } catch (e) { return e.name; } };
const fields = { calendar: "gregory", year: 2000, era: "ce", eraYear: 1999, month: 5 };
log(kind(() => Temporal.PlainMonthDay.from(fields)), kind(() => Temporal.PlainMonthDay.from({ ...fields, day: 1 })));
log(kind(() => Temporal.PlainDate.from(fields)), kind(() => Temporal.PlainDate.from({ ...fields, day: 1 })));
/* v8:
"RangeError" "RangeError"
"TypeError" "RangeError"
spidermonkey, javascriptcore, test262:
"TypeError" "RangeError"
"TypeError" "RangeError"
*/
