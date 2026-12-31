// not yet: spidermonkey
// In a time zone behind UTC the first point in time is on the day before the first one that points in time have in UTC. A date with a time zone and an
// offset that has to fit is refused on that day (sec-temporal-interpretisodatetimeoffset of the proposal, where it asks for the range of days), and so is
// what comes of `with` and of rounding. SpiderMonkey takes it.
const shown = (run) => { try { return run().toString(); } catch (e) { return e.name; } };
const first = Temporal.Instant.fromEpochMilliseconds(-8640000000000000).toZonedDateTimeISO("-05:00");
const from = (text, offset) => shown(() => Temporal.ZonedDateTime.from(text, { offset }));
log(first.toString(), shown(() => first.round("minute")), shown(() => first.with({ minute: 0 })), shown(() => first.with({ minute: 0 }, { offset: "use" })));
log(from("-271821-04-19T19:00-05:00[-05:00]", "reject"), from("-271821-04-19T19:00-05:00[-05:00]", "prefer"));
log(from("-271821-04-19T19:00-05:00[-05:00]", "use"), from("-271821-04-19T19:00-05:00[-05:00]", "ignore"), from("-271821-04-19T19:00[-05:00]", "reject"));
/* v8, javascriptcore, test262:
"-271821-04-19T19:00:00-05:00[-05:00]" "RangeError" "RangeError" "-271821-04-19T19:00:00-05:00[-05:00]"
"RangeError" "RangeError"
"-271821-04-19T19:00:00-05:00[-05:00]" "-271821-04-19T19:00:00-05:00[-05:00]" "-271821-04-19T19:00:00-05:00[-05:00]"
spidermonkey:
"-271821-04-19T19:00:00-05:00[-05:00]" "-271821-04-19T19:00:00-05:00[-05:00]" "-271821-04-19T19:00:00-05:00[-05:00]" "-271821-04-19T19:00:00-05:00[-05:00]"
"-271821-04-19T19:00:00-05:00[-05:00]" "-271821-04-19T19:00:00-05:00[-05:00]"
"-271821-04-19T19:00:00-05:00[-05:00]" "-271821-04-19T19:00:00-05:00[-05:00]" "-271821-04-19T19:00:00-05:00[-05:00]"
*/
