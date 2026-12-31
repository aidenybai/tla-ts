// not yet: v8
// What stands in brackets after a time has a key and a value, whose parts have a `-` between them (AnnotationKey, AnnotationValue in
// sec-temporal-iso8601grammar of the proposal). The key and each part can have one character. V8 refuses a key of one, a value of one, and a
// part of one after a `-`.
const has = (text) => {
  try { Temporal.PlainDate.from("2020-01-01" + text); return "+"; } catch (e) { return e.name === "RangeError" ? "-" : e.name; }
};
log(["[f=bar]", "[fo=bar]", "[u-ca=iso8601][f=bar]"].map(has).join(""));
log(["[foo=b]", "[foo=ba]", "[foo=a-b]", "[foo=a-bc]", "[foo=ab-c]", "[foo=a-bc-de]", "[foo=ab-c-de]"].map(has).join(""));
/* v8:
"-+-"
"-+-+-+-"
spidermonkey, javascriptcore, test262:
"+++"
"+++++++"
*/
