// The folding of U+01F0 is two characters, U+006A and U+030C. In the file with the values, NFKC_Casefold puts them together again, so
// the character does not change. By the words above the property there, which end with the folding, it would. The same for U+0390.
const changes = /^\p{Changes_When_NFKC_Casefolded}$/u;
log(changes.test('\u01F0'), changes.test('\u0390'));
// Three that change either way. Of the last one, two characters of three are put together again.
log(changes.test('A'), changes.test('\u00DF'), changes.test('\u1FF7'));
/* all:
false false
true true true
*/
