// not yet: javascriptcore
// The proposal "Intl era and monthCode" asks for the years of the calendars of China and Korea as they were published, from 1900 to 2100 and to
// 2050, and leaves those before and behind to an implementation (sec-ecma402-calendar-types). JavaScriptCore has other months there, and more than ten
// thousand years away those of ISO 8601.
const date = (calendar, day) => {
  const x = Temporal.PlainDate.from(day).withCalendar(calendar);
  return x.year + "/" + x.monthCode + "/" + x.day + "/" + x.daysInMonth + "/" + x.daysInYear;
};
log(["0622-07-18", "1868-10-23", "2103-02-08", "3000-06-05"].map((day) => date("chinese", day)).join(" "));
log(["0622-07-18", "1868-10-23", "2103-02-08", "3000-06-05"].map((day) => date("dangi", day)).join(" "));
log(["-050000-06-05", "+100000-06-05"].map((day) => date("chinese", day)).join(" "), date("dangi", "+275760-06-05"));
/* v8, spidermonkey, test262:
"622/M06/2/29/355 1868/M09/8/30/384 2103/M01/2/30/354 3000/M05/11/29/384"
"622/M06/2/29/355 1868/M09/8/30/384 2103/M01/2/30/355 3000/M05/11/29/384"
"-50000/M04/22/30/354 100000/M05/8/30/384" "275760/M04/18/29/355"
javascriptcore:
"622/M06/2/30/354 1868/M09/8/29/383 2103/M01/2/29/355 3000/M05/11/29/383"
"622/M06/2/30/354 1868/M09/8/29/383 2103/M01/2/30/355 3000/M05/11/29/383"
"-50000/M06/5/30/366 100000/M06/5/30/366" "275760/M06/5/30/366"
*/
