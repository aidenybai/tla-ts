// mode: strict
// not yet: v8, spidermonkey
// They take an array inside of itself for an empty string. The standard has no such rule (§23.1.3.18), so the calls
// run into the limit on nested calls, as in JavaScriptCore.
Array.prototype.join = plainJoin;
const array = [1];
array[1] = array;
log(String(array));
/* v8, spidermonkey:
"1,"
javascriptcore, test262:
throws RangeError
*/
