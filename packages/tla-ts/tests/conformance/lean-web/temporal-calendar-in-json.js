// not yet: javascriptcore
// `toJSON` writes the calendar as `toString` does (sec-temporal.plaindatetime.prototype.tojson of the proposal, with ~auto~). JavaScriptCore leaves it
// out for a date with a time, and for no other object.
const texts = ["2020-01-02", "2020-01-02T03:04", "2020-01-02T03:04[UTC]"].map((text) => text + "[u-ca=hebrew]");
const types = [Temporal.PlainDate, Temporal.PlainDateTime, Temporal.ZonedDateTime];
types.forEach((type, i) => log(JSON.stringify(type.from(texts[i])), type.from(texts[i]).toString()));
log(JSON.stringify([Temporal.PlainYearMonth, Temporal.PlainMonthDay].map((type) => type.from(texts[0]))));
/* v8, spidermonkey, test262:
"\"2020-01-02[u-ca=hebrew]\"" "2020-01-02[u-ca=hebrew]"
"\"2020-01-02T03:04:00[u-ca=hebrew]\"" "2020-01-02T03:04:00[u-ca=hebrew]"
"\"2020-01-02T03:04:00+00:00[UTC][u-ca=hebrew]\"" "2020-01-02T03:04:00+00:00[UTC][u-ca=hebrew]"
"[\"2019-12-29[u-ca=hebrew]\",\"1972-12-10[u-ca=hebrew]\"]"
javascriptcore:
"\"2020-01-02[u-ca=hebrew]\"" "2020-01-02[u-ca=hebrew]"
"\"2020-01-02T03:04:00\"" "2020-01-02T03:04:00[u-ca=hebrew]"
"\"2020-01-02T03:04:00+00:00[UTC][u-ca=hebrew]\"" "2020-01-02T03:04:00+00:00[UTC][u-ca=hebrew]"
"[\"2019-12-29[u-ca=hebrew]\",\"1972-12-10[u-ca=hebrew]\"]"
*/
