// The engines bring Unicode 17.0.0 themselves, and test262 asserts it: U+10940 is a letter since that version, and
// U+0558 since 18.0.0, the latest (DIFFERENCES.md, Unicode's version).
log(/\p{L}/u.test('\u{10940}'), /\p{L}/u.test('\u0558'), '\u{10940}'.normalize().length);
/* all:
true false 2
*/
