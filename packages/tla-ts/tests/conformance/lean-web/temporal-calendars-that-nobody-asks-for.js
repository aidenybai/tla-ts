// not yet: javascriptcore
// A time and an instant have no calendar, so whatever the annotation `u-ca` of their text says is passed over, and so is every one but the first of a
// date (sec-temporal-parsetemporaltimestring and sec-temporal-parsetemporalinstantstring of the proposal). JavaScriptCore refuses the text where a part of
// the value has fewer than three characters or more than eight, which no calendar's name has.
const kind = (run) => { try { run(); return "+"; } catch (e) { return e.name === "RangeError" ? "-" : e.name; } };
const values = ["iso8601", "abc", "ab", "abcdefgh", "abcdefghi", "abc-de", "nothing"];
log(values.map((value) => kind(() => Temporal.PlainTime.from("23:59[u-ca=" + value + "]"))).join(""));
log(values.map((value) => kind(() => Temporal.Instant.from("2020-01-01T23:59Z[u-ca=" + value + "]"))).join(""));
log(values.map((value) => kind(() => Temporal.PlainDate.from("2020-01-01[u-ca=iso8601][u-ca=" + value + "]"))).join(""));
/* v8, spidermonkey, test262:
"+++++++"
"+++++++"
"+++++++"
javascriptcore:
"++-+--+"
"++-+--+"
"++-+--+"
*/
