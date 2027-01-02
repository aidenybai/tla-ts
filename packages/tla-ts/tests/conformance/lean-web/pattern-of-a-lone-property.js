// `\p{Alphabetic}` has one name, like `\p{Lu}`, which is a value of General_Category (§22.2.2.9).
log(/\p{Alphabetic}/u.test('a'), /\p{Lu}/u.test('a'), /\p{Lu}/u.test('A'));
// With the flags `v` and `i`, `\p{Lu}` is what `\p{gc=Lu}` is.
log(/\P{Lu}/iv.test('a'), /\P{gc=Lu}/iv.test('a'), /[^\p{Lu}]/iv.test('a'), /\p{Lu}/iv.test('a'));
/* all:
true false true
false false false true
*/
