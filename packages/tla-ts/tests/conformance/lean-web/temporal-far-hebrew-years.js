// not yet: javascriptcore
// The Hebrew calendar is a rule of whole numbers for all years, and by that rule a year has 353 to 355 days or 383 to 385
// (sec-ecma402-calendar-types of the proposal "Intl era and monthCode"). Of the years from 3501 to 270000 JavaScriptCore has two that begin on
// another day: 88370 begins a day earlier, and 193151 two days, so that four years have other lengths.
const year = (year) => {
  const first = Temporal.PlainDate.from({ calendar: "hebrew", year, month: 1, day: 1 });
  return `${first.withCalendar("iso8601")} ${first.daysInYear}`;
};
log(year(88368), year(88369), year(88370), year(88371));
log(year(193149), year(193150), year(193151), year(193152));
/* v8, spidermonkey, test262:
"+084608-09-17 355" "+084609-09-07 383" "+084610-09-25 354" "+084611-09-14 355"
"+189390-11-27 385" "+189391-12-17 355" "+189392-12-06 354" "+189393-11-25 383"
javascriptcore:
"+084608-09-17 355" "+084609-09-07 382" "+084610-09-24 355" "+084611-09-14 355"
"+189390-11-27 385" "+189391-12-17 353" "+189392-12-04 356" "+189393-11-25 383"
*/
