// not yet: v8, spidermonkey, javascriptcore
// The text says nothing about the order of the properties of a built-in object. Here it is that in which the text defines them.
const names = (object) => Object.getOwnPropertyNames(object).join(' ');
log(names(Temporal));
log(names(Temporal.PlainTime.prototype));
log(names(Temporal.Now));
/* v8:
"Now PlainDate PlainTime PlainDateTime ZonedDateTime Duration Instant PlainYearMonth PlainMonthDay"
"constructor hour minute second millisecond microsecond nanosecond add subtract with until since round equals toLocaleString toString toJSON valueOf"
"instant timeZoneId plainDateTimeISO zonedDateTimeISO plainDateISO plainTimeISO"
spidermonkey:
"Duration Instant PlainDate PlainDateTime PlainMonthDay PlainTime PlainYearMonth ZonedDateTime Now"
"add subtract with until since round equals toString toLocaleString toJSON valueOf hour minute second millisecond microsecond nanosecond constructor"
"timeZoneId instant plainDateTimeISO zonedDateTimeISO plainDateISO plainTimeISO"
javascriptcore:
"Duration Instant Now PlainDate PlainDateTime PlainTime PlainMonthDay PlainYearMonth ZonedDateTime"
"add subtract with until since round equals toString toJSON toLocaleString valueOf hour minute second millisecond microsecond nanosecond constructor"
"instant timeZoneId plainDateISO plainDateTimeISO plainTimeISO zonedDateTimeISO"
test262:
"Instant PlainDateTime PlainDate PlainTime PlainYearMonth PlainMonthDay Duration ZonedDateTime Now"
"constructor hour minute second millisecond microsecond nanosecond add subtract with until since round equals toString toLocaleString toJSON valueOf"
"timeZoneId instant plainDateTimeISO zonedDateTimeISO plainDateISO plainTimeISO"
*/
