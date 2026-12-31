// not yet: v8, spidermonkey, javascriptcore
// An option `era` alone does not say that a program chose the fields of a date (`sec-getdatetimeformat` of Temporal, ECMA-402 §11.1.2), so the year, the
// month and the day are there with it. The profile of test262 has no `Intl`.
const spaces = (text) => text.replace(/[\u202F\u00A0]/g, ' ');
const formatter = new Intl.DateTimeFormat('en', { era: 'short', timeZone: 'UTC' });
log(spaces(formatter.format(new Temporal.PlainDate(2020, 1, 2))));
log(spaces(formatter.format(new Date(0))));
/* v8:
"AD"
"1/1/1970 AD"
spidermonkey, javascriptcore:
"1/2/2020 AD"
"1/1/1970 AD"
test262:
throws ReferenceError
*/
