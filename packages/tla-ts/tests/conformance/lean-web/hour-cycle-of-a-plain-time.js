// not yet: v8, spidermonkey, javascriptcore
// The hour cycle that a program asks for is that of a plain time, too, when it asks for no hour (`sec-getdatetimeformat` of Temporal). The profile of
// test262 has no `Intl`.
const spaces = (text) => text.replace(/[\u202F\u00A0]/g, ' ');
const time = new Temporal.PlainTime(13);
log(spaces(new Intl.DateTimeFormat('en', { hourCycle: 'h23' }).format(time)));
log(spaces(time.toLocaleString('en', { hourCycle: 'h23' })));
log(time.toLocaleString('en', { hour: 'numeric', hourCycle: 'h23' }));
/* v8:
"1:00:00 PM"
"1:00:00 PM"
"13"
spidermonkey:
"13:00:00"
"13:00:00"
"13"
javascriptcore:
"1:00:00 PM"
"13:00:00"
"13"
test262:
throws ReferenceError
*/
