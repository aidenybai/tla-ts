// not yet: v8, spidermonkey, javascriptcore
// The calendar "islamic" does not say which of the Hijri calendars it is, and a formatter takes "islamic-tbla" for it (`sec-createdatetimeformat` of the
// proposal "Intl era and monthCode"). A formatter can have calendars that the table of the proposal does not list. The profile of test262 has no `Intl`.
const calendar = (name) => new Intl.DateTimeFormat('en', { calendar: name }).resolvedOptions().calendar;
log(calendar('islamic'), new Intl.DateTimeFormat('ar-SA-u-ca-islamic').resolvedOptions().calendar);
log(calendar('islamic-rgsa'), calendar('islamic-civil'), calendar('islamic-umalqura'));
log(Intl.supportedValuesOf('calendar').filter((name) => name.startsWith('islamic')).join(' '));
/* v8:
"islamic" "islamic"
"islamic-rgsa" "islamic-civil" "islamic-umalqura"
"islamic islamic-civil islamic-rgsa islamic-tbla islamic-umalqura"
spidermonkey, javascriptcore:
"islamic-tbla" "islamic-tbla"
"gregory" "islamic-civil" "islamic-umalqura"
"islamic-civil islamic-tbla islamic-umalqura"
test262:
throws ReferenceError
*/
