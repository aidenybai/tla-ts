// not yet: v8, spidermonkey, javascriptcore
// A letter and a mark that are one letter of the table of collation elements are found with other marks between them (UTS #10 §7.2,
// S2.1.1). §3.5 says that the search ends at the first mark that is blocked by the one before it; the steps look at every mark, and so do
// all three engines. The profile of test262 has no `Intl`.
const letters = new Intl.Collator('ru', { sensitivity: 'base' });
for (const marks of ['', '\u0327', '\u0327\u0327', '\u0301', '\u034F']) {
  // U+0439 is U+0438 with a breve.
  log(marks.length, letters.compare(`\u0438${marks}\u0306`, '\u0439') === 0);
}
/* v8, spidermonkey, javascriptcore:
0 true
1 true
2 true
1 false
1 false
test262:
throws ReferenceError
*/
