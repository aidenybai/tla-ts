// not yet: javascriptcore
// The months between two days are the whole months of the calendar and the days that are left (sec-temporal-nonisodateuntil of the proposal "Intl era and
// monthCode"). Between some days of the Hebrew calendar that are 222 to 234 months apart, JavaScriptCore counts one month too many and refuses what is left.
const from = Temporal.PlainDate.from("1903-03-14[u-ca=hebrew]"), to = Temporal.PlainDate.from("1922-03-14[u-ca=hebrew]");
const caught = (run) => { try { return run().toString(); } catch (e) { return e.name; } };
const months = (one, two, options) => caught(() => one.until(two, { largestUnit: "month", ...options }));
log(months(from, to), months(to, from), months(from, to, { smallestUnit: "month" }), caught(() => from.since(to, { largestUnit: "month" })));
log(caught(() => from.until(to, { largestUnit: "year" })), caught(() => new Temporal.Duration(0, 0, 0, 6850).round({ largestUnit: "month", relativeTo: from })));
log(months(from, from.add({ days: 6500 })), months(from, from.add({ days: 7000 })), months(from.withCalendar("coptic"), to.withCalendar("coptic")));
/* v8, spidermonkey, test262:
"P234M29D" "-P234M28D" "P234M" "-P234M29D"
"P18Y11M29D" "P231M28D"
"P220M3D" "P237M" "P247M"
javascriptcore:
"RangeError" "-P234M28D" "P235M" "RangeError"
"P18Y11M29D" "RangeError"
"P220M3D" "P237M" "P247M"
*/
