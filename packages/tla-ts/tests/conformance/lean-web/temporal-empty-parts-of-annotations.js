// not yet: v8, javascriptcore
// The value of an annotation has parts of letters and digits with a `-` between them, and none is empty (AnnotationValue in sec-temporal-iso8601grammar
// of the proposal). V8 and JavaScriptCore take empty ones.
const has = (text) => { try { Temporal.PlainDate.from("2020-01-01" + text); return "+"; } catch (e) { return e.name === "RangeError" ? "-" : e.name; } };
log(["bar", "bar-baz", "-bar", "bar-", "bar--baz", "-", ""].map((value) => has("[foo=" + value + "]")).join(""));
/* v8:
"+++++--"
spidermonkey, test262:
"++-----"
javascriptcore:
"++++++-"
*/
