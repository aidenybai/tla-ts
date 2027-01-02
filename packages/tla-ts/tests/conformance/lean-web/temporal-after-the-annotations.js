// not yet: v8
// Behind the annotations of a date nothing can stand (sec-temporal-iso8601grammar of the proposal). V8 does not look there after a year and a
// month, or a month and a day, alone.
const read = (from, text) => { try { from(text); return "+"; } catch (e) { return e.name === "RangeError" ? "-" : e.name; } };
const month = (text) => Temporal.PlainYearMonth.from(text), day = (text) => Temporal.PlainMonthDay.from(text);
const date = (text) => Temporal.PlainDate.from(text);
log(read(month, "2018-02[u-ca=iso8601]"), read(month, "2018-02[foo=bar]x"), read(day, "02-28[foo=bar]"), read(day, "02-28[+01:00] "),
  read(date, "2018-02-01[foo=bar]x"), read(month, "2018-02-01[foo=bar]x"));
/* v8:
"+" "+" "+" "+" "-" "-"
spidermonkey, javascriptcore, test262:
"+" "-" "+" "-" "-" "-"
*/
