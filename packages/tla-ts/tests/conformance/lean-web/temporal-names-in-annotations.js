// not yet: v8
// In an annotation the key has small letters, digits, `-` and `_`, the value letters and digits with a `-` between its parts, and the name of a time
// zone parts of some more characters with a `/` between them (sec-temporal-iso8601grammar of the proposal). V8 passes over one character of any kind at
// the end of a key, of a value and of a name, and at the start of a value; one behind `u-ca` makes a key of it that says nothing. In the calendar that is
// asked for it refuses such a character. A `]` counts as one, too, where another annotation is in front.
const has = (text) => { try { return Temporal.PlainDate.from("2020-01-01" + text).calendarId[0]; } catch (e) { return e.name === "RangeError" ? "-" : e.name; } };
const some = ["", "1", " ", "/", "!", "[", "]", "\u00e9", "\n", "  ", " x"];
const row = (before, after) => some.map((more) => has(before + more + after)).join("");
log(row("[foo", "=bar]"), row("[", "foo=bar]"));
log(row("[foo=bar", "]"), row("[foo=", "bar]"));
log(row("[UTC", "]"), row("[", "UTC]"));
log(row("[UTC][foo", "=bar]"), row("[UTC][foo=", "bar]"), row("[UTC][foo=bar", "]"));
log(row("[u-ca=roc", "]"), row("[u-ca=", "roc]"), row("[u-ca", "=roc]"));
log(row("[u-ca=roc][u-ca=roc", "]"), row("[u-ca=roc][u-ca=", "roc]"), row("[u-ca=roc][u-ca", "=roc]"));
/* v8:
"iiiiii-ii--" "i----------"
"iiiiii-ii--" "iiiiiiiii-i"
"iiiiii-ii--" "i---i------"
"iiiiiiiii--" "iiiiiiiii-i" "iiiiii-ii--"
"r----------" "r----------" "riiiii-ii--"
"rrrrrr-rr--" "rrrrrrrrr-r" "rrrrrrrrr--"
spidermonkey, javascriptcore, test262:
"ii---------" "i----------"
"ii---------" "ii---------"
"ii---------" "i---i------"
"ii---------" "ii---------" "ii---------"
"r----------" "r----------" "ri---------"
"rr---------" "rr---------" "rr---------"
*/
