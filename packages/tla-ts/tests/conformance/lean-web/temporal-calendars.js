// Temporal leaves to an implementation which calendars it has besides that of ISO 8601 (sec-availablecalendars). All three engines have the
// same fifteen, and know two of them by an older name, too. So have we.
const has = (id) => {
  try { return Temporal.PlainDate.from({ year: 2020, month: 1, day: 1, calendar: id }).calendarId === id ? '+' : '='; } catch { return '-'; }
};
log(['iso8601', 'gregory', 'japanese', 'buddhist', 'roc', 'coptic', 'ethiopic', 'ethioaa', 'hebrew', 'indian', 'persian'].map(has).join(''));
log(['islamic-civil', 'islamic-tbla', 'islamic-umalqura', 'chinese', 'dangi', 'islamicc', 'ethiopic-amete-alem'].map(has).join(''));
log(['islamic', 'islamic-rgsa', 'gregorian', 'julian'].map(has).join(''));
/* all:
"+++++++++++"
"+++++=="
"----"
*/
