// not yet: javascriptcore
// `toString` of a duration rounds its time and balances what comes of that: 60 seconds become a minute, and 24 hours a day where the duration has days or
// more. With nine digits nothing is rounded, so the duration is written as it is (sec-temporal.duration.prototype.tostring of the proposal, before the
// largest unit is asked for). JavaScriptCore balances it there, too.
const text = (duration, fractionalSecondDigits) => duration.toString({ fractionalSecondDigits });
log(text(new Temporal.Duration(1, 0, 0, 0, 24), 9), text(new Temporal.Duration(0, 1, 0, 0, 48), 3), text(new Temporal.Duration(0, 0, 0, 0, 24), 9));
log(new Temporal.Duration(1, 0, 0, 0, 24).toString(), text(new Temporal.Duration(1, 0, 0, 0, 24), 8));
log(text(new Temporal.Duration(0, 0, 0, 0, 1, 60), 9), text(new Temporal.Duration(0, 0, 0, 0, 0, 1, 60), 9));
log(new Temporal.Duration(0, 0, 0, 0, 1, 60).toString({ smallestUnit: "nanosecond" }));
/* v8, spidermonkey, test262:
"P1YT24H0.000000000S" "P1M2DT0.000S" "PT24H0.000000000S"
"P1YT24H" "P1Y1DT0.00000000S"
"PT1H60M0.000000000S" "PT1M60.000000000S"
"PT1H60M0.000000000S"
javascriptcore:
"P1Y1DT0.000000000S" "P1M2DT0.000S" "PT24H0.000000000S"
"P1YT24H" "P1Y1DT0.00000000S"
"PT2H0.000000000S" "PT2M0.000000000S"
"PT2H0.000000000S"
*/
