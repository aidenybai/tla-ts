// not yet: javascriptcore
// The difference of a point in time from itself is nothing, whatever it is rounded to (sec-temporal-differencetemporalzoneddatetime of the proposal).
// JavaScriptCore looks for the end of a day, a week, a month or a year first, and refuses the last day of all since there is no end of it. In a time zone
// behind UTC it refuses a day that begins with the first point in time.
const last = 8640000000000000, day = 86400000;
const shown = (run) => { try { return run().toString(); } catch (e) { return e.name; } };
const at = (ms, timeZone) => Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(timeZone);
const until = (one, two, smallestUnit, timeZone = "UTC") => shown(() => at(one, timeZone).until(at(two, timeZone), { largestUnit: "year", smallestUnit }));
log(until(last, last, "hour"), until(last - 1, last - 1, "day"), until(last - 2 * day, last - 2 * day, "day"));
log(until(last - 2 * day, last - 2 * day, "month"), until(last - 40 * day, last - 40 * day, "month"), until(-last, -last, "day"));
const first = day - last;
log(until(first + 9 * day, first, "day"), until(first + 9 * day, first, "day", "+05:00"), until(first + 9 * day, first, "day", "-05:00"));
/* v8, spidermonkey, test262:
"PT0S" "PT0S" "PT0S"
"PT0S" "PT0S" "PT0S"
"-P9D" "-P9D" "-P9D"
javascriptcore:
"RangeError" "RangeError" "PT0S"
"RangeError" "PT0S" "PT0S"
"-P9D" "-P9D" "RangeError"
*/
