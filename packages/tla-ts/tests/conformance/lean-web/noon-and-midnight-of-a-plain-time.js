// not yet: v8, spidermonkey, javascriptcore
// With the hour cycle h11 the hours after noon and after midnight are 0 (`sec-formatdatetimepattern` of Temporal, step 16.6.6, which is ECMA-402's), and with h24
// midnight is 24, whatever is formatted. V8 writes them as with h12 and h23 for the objects of Temporal. The profile of test262 has no `Intl`.
const spaces = (text) => text.replace(/[\u202F\u00A0]/g, ' ');
const hours = (hourCycle) => {
  const formatter = new Intl.DateTimeFormat('en', { hour: 'numeric', hourCycle, timeZone: 'UTC' });
  const noon = Temporal.Instant.from('1970-01-01T12:00Z');
  return [new Temporal.PlainTime(12), noon, 43200000, new Temporal.PlainTime(0), 0].map((time) => spaces(formatter.format(time))).join(', ');
};
log(hours('h11'));
log(hours('h24'));
/* v8:
"12 PM, 12 PM, 0 PM, 12 AM, 0 AM"
"12, 12, 12, 00, 24"
spidermonkey, javascriptcore:
"0 PM, 0 PM, 0 PM, 0 AM, 0 AM"
"12, 12, 12, 24, 24"
test262:
throws ReferenceError
*/
