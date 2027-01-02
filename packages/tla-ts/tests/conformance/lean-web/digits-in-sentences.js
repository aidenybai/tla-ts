// not yet: v8, spidermonkey, javascriptcore
// No sentence ends between a full stop and a digit (UAX #29, SB6). By table 4 of the annex the digits are those that Line_Break has as
// Numeric, and by the file with the values, which decides, every decimal digit is one. The profile of test262 has no `Intl`.
const sentences = (text) => [...new Intl.Segmenter('en', { granularity: 'sentence' }).segment(text)].length;
// A digit of ASCII; a fullwidth one, with the class ID; a Balinese one, with the class AS; and an ideograph, which is no digit.
log(sentences('a.0'), sentences('a.\uFF10'), sentences('a.\u1B50'), sentences('a.\u4E00'));
// The Arabic number sign is Format by the table, and Numeric by the file. A soft hyphen is Format in both.
log(sentences('a.\u0600\u4E00'), sentences('a.\u00AD\u4E00'));
/* v8, spidermonkey, javascriptcore:
1 1 1 2
1 2
test262:
throws ReferenceError
*/
