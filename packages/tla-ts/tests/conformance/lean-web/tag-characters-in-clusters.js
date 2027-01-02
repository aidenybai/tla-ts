// not yet: v8, spidermonkey, javascriptcore
// A tag character after a letter (UAX #29 §3.1). By table 2 of the annex it is Control, and there is a break before it (GB5). By the
// file with the values, which decides, it is Extend, and there is none (GB9). The profile of test262 has no `Intl`.
const clusters = (text) => [...new Intl.Segmenter('en').segment(text)].length;
log(clusters('a\u{E0020}'), clusters('a\u{E007F}'));
// A character that is Control in both, and one that is Extend in both.
log(clusters('a\u{E0001}'), clusters('a\u0301'));
/* v8, spidermonkey, javascriptcore:
1 1
2 1
test262:
throws ReferenceError
*/
