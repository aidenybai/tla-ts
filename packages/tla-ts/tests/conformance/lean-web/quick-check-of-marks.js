// A character that is its own normalization form can still move in a text (UAX #15 §9): marks with other combining classes are put in
// order. Table 9 of the annex says of such characters that they are starters, which most of them are not.
const isForm = (form, text) => text.normalize(form) === text;
for (const form of ['NFD', 'NFKD', 'NFC', 'NFKC']) {
  // A dot above, a dot below, and the two after a letter that composes with neither: in the wrong order, and in the right one.
  log(form, isForm(form, '\u0307'), isForm(form, '\u0323'), isForm(form, 'q\u0307\u0323'), isForm(form, 'q\u0323\u0307'));
}
/* all:
"NFD" true true false true
"NFKD" true true false true
"NFC" true true false true
"NFKC" true true false true
*/
