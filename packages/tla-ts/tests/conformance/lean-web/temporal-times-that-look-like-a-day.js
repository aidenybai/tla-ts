// not yet: v8
// A time without separators can stand without its `T` where nobody could take it for a date: the early errors of |AnnotatedTime| refuse a time with its
// offset that is a month and a day as a whole, or a year and a month. V8 only looks at how it begins, so it refuses more: six digits that begin with a
// month and a day, and a time whose offset begins like a month. And it takes 00 for a day.
const time = (text) => { try { return Temporal.PlainTime.from(text).toString(); } catch (e) { return e.name; } };
log(["061557", "123157", "091740", "061557.5", "0615", "202012"].map(time).join(" "));
log(["123456", "200229", "235959", "T061557", "T0615"].map(time).join(" "));
log(["0100", "010000", "2023-0601", "2023-06:01", "202306-01", "2023-06", "2023+0601", "1301"].map(time).join(" "));
/* v8:
"RangeError RangeError RangeError RangeError RangeError RangeError"
"12:34:56 20:02:29 23:59:59 06:15:57 06:15:00"
"RangeError RangeError RangeError RangeError RangeError RangeError 20:23:00 13:01:00"
spidermonkey, javascriptcore, test262:
"06:15:57 12:31:57 09:17:40 06:15:57.5 RangeError RangeError"
"12:34:56 20:02:29 23:59:59 06:15:57 06:15:00"
"01:00:00 01:00:00 20:23:00 20:23:00 20:23:06 RangeError 20:23:00 13:01:00"
*/
