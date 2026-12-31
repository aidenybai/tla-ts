// not yet: v8, spidermonkey, javascriptcore
// Options that are neither an object nor undefined are a TypeError where no step makes an object of them (ECMA-402 §9.2.8): for DurationFormat, ListFormat
// and Segmenter, and not for NumberFormat. The profile of test262 has no `Intl`.
const attempt = (kind) => {
  try {
    return typeof new Intl[kind]('en', 7);
  } catch (error) {
    return error.name;
  }
};
log(attempt('DurationFormat'), attempt('ListFormat'), attempt('Segmenter'), attempt('NumberFormat'));
/* v8, javascriptcore:
"TypeError" "TypeError" "TypeError" "object"
spidermonkey:
"object" "TypeError" "TypeError" "object"
test262:
"ReferenceError" "ReferenceError" "ReferenceError" "ReferenceError"
*/
