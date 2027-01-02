// not yet: javascriptcore
// The rules of the Islamic calendars and of the Hebrew one hold for all years, and a Persian year has the days that are between its first one and that of
// the next (sec-ecma402-calendar-types of the proposal "Intl era and monthCode"). In JavaScriptCore each year before 0 of the first four is a leap year,
// though the next one begins where it does in the others, and most Hebrew years up to 0 begin a day later or earlier.
const year = (calendar, year) => {
  const x = Temporal.PlainDate.from({ calendar, year, month: 1, day: 1 });
  return x.withCalendar("iso8601").toString() + "/" + x.daysInYear;
};
log(["islamic-civil", "islamic-tbla", "islamic-umalqura"].map((id) => year(id, -100)).join(" "));
log(year("persian", -100), year("persian", -99), year("hebrew", 0), year("hebrew", -44));
/* v8, spidermonkey, test262:
"0524-07-21/354 0524-07-20/354 0524-07-21/354"
"0521-03-21/365" "0522-03-21/365" "-003761-08-20/384" "-003805-08-27/354"
javascriptcore:
"0524-07-21/355 0524-07-20/355 0524-07-21/355"
"0521-03-21/366" "0522-03-21/366" "-003761-08-21/384" "-003805-08-26/355"
*/
