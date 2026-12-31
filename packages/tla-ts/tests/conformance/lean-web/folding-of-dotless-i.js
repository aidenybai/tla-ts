// Case folding is what the flag `i` compares by when `u` is there. The Unicode Standard says that a text and its upper, lower or title
// case are folded to the same (chapter 3, §3.13.3), and of U+0131, an i without a dot, that is not so: its upper case is an I.
const matches = (a, b) => new RegExp(`^${a}$`, 'iu').test(b);
for (const letter of ['\u0131', 'i', '\u03C2', '\u017F', '\u1E9E', '\u01C5']) {
  log(letter, matches(letter, letter.toUpperCase()), matches(letter, letter.toLowerCase()));
}
/* all:
"ı" false true
"i" true true
"ς" true true
"ſ" true true
"ẞ" true true
"ǅ" true true
*/
