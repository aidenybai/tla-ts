// not yet: javascriptcore
// Two durations are compared from a date on: the years, months and weeks of each are added to that date, and its days are only counted
// (sec-temporal-datedurationdays of the proposal). JavaScriptCore adds the days as well, and refuses those that end behind the last day that there is.
const compare = (one, two) => {
  try { return Temporal.Duration.compare(one, two, { relativeTo: "+275760-08-01" }); } catch (e) { return e.name; }
};
log(compare("P1M12D", "P1D"), compare("P1M13D", "P1D"), compare("P44D", "P1M"), compare("P60D", "P1W"));
log(compare("P60D", "P1D"), compare("P1M60D", "P1M60D"), compare("P2M", "P1D"));
/* v8, spidermonkey, test262:
1 1 1 1
1 0 "RangeError"
javascriptcore:
1 "RangeError" "RangeError" "RangeError"
1 0 "RangeError"
*/
