// not yet: javascriptcore
// How many months a duration is from a day on: the whole months of the calendar, and the part of the next one that is left
// (sec-temporal-nudgetocalendarunit of the proposal). JavaScriptCore gives another number where the months have other lengths than those of ISO 8601: some
// days more or less, the more the longer the duration is, and in the calendars whose last month has five or six days whole months.
const from = (calendar) => Temporal.PlainDate.from("2019-08-31").withCalendar(calendar);
const total = (calendar, duration, unit) => Temporal.Duration.from(duration).total({ unit, relativeTo: from(calendar) });
const calendars = ["gregory", "hebrew", "coptic", "islamic-civil", "chinese"];
log(calendars.map((calendar) => total(calendar, { months: 84 }, "months")).join(" "));
log(calendars.map((calendar) => total(calendar, { months: 97 }, "months")).join(" "));
log(calendars.map((calendar) => total(calendar, { days: 1100 }, "months")).join(" "));
log(calendars.map((calendar) => total(calendar, { years: 7 }, "years")).join(" "));
/* v8, spidermonkey, test262:
"84 84 84 84 84"
"97 97 97 97 97"
"36.13333333333333 37.275862068965516 39.4 37.266666666666666 37.233333333333334"
"7 7 7 7 7"
javascriptcore:
"84 84.03448275862068 93.5 84.03448275862068 83.96666666666667"
"97 97.03448275862068 96.16666666666667 96.96666666666667 96.96666666666667"
"36.13333333333333 37.275862068965516 39.13333333333333 37.266666666666666 37.233333333333334"
"7 7 7 7 7"
*/
