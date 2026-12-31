// not yet: javascriptcore
// The years of China's calendar from 1900 to 2100, and of Korea's to 2050, are those that were published (sec-ecma402-calendar-types of the
// proposal "Intl era and monthCode"). In JavaScriptCore the tenth month of China's year 2018 begins on 7 November, and not on the 8th, and the
// second one of Korea's year 2017 on 27 February, and not on the 26th.
const date = (calendar, day) => { const x = Temporal.PlainDate.from(day).withCalendar(calendar); return x.monthCode + "-" + x.day; };
log(date("chinese", "2018-11-07"), date("chinese", "2012-08-17"), date("chinese", "2027-02-06"));
log(date("dangi", "2017-02-26"), date("dangi", "2017-02-27"));
/* v8, spidermonkey, test262:
"M09-30" "M07-1" "M01-1"
"M02-1" "M02-2"
javascriptcore:
"M10-1" "M06-30" "M12-30"
"M01-30" "M02-1"
*/
