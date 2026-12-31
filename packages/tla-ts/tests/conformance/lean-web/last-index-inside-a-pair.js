// With the flags `u` and `v`, a match that begins at a `lastIndex` between the two halves of a surrogate pair has the whole
// character, and its index is that of the first half (§22.2.7.2, as the standard has it after ES2026). JavaScriptCore looks
// from the second half on, which is no character for it: a pattern of characters matches later, or with `y` not at all, and one
// that matches nothing does so at the second half.
const units = (text) => Array.from({ length: text.length }, (_, i) => text.charCodeAt(i).toString(16)).join(' ');
const text = '\u{1F600}\u{1F601}x';
for (const flags of ['gu', 'gv', 'yu', 'g', 'dgu']) {
  for (const pattern of ['.', '(?:)', '(?<=^)', '\\u{1F601}', '(.)x']) {
    const seen = [];
    for (const from of [0, 1, 2, 3, 6]) {
      const regExp = new RegExp(pattern, flags);
      regExp.lastIndex = from;
      const match = regExp.exec(text);
      const where = match && match.indices ? ` at ${match.indices.join(' ')}` : '';
      seen.push((match ? `${match.index}: ${match.map(units).join('/')}${where}` : 'none') + ` -> ${regExp.lastIndex}`);
    }
    log(flags, pattern, seen.join(', '));
  }
}
// The methods of a String that go on from there.
for (const flags of ['gu', 'yu']) {
  for (const pattern of ['.', '(?:)', '\\u{1F601}']) {
    const from = () => { const regExp = new RegExp(pattern, flags); regExp.lastIndex = 1; return regExp; };
    log(flags, pattern, units(text.replace(from(), '-')), from().test(text), text.search(from()),
      flags === 'gu' ? Array.from(text.matchAll(from()), (match) => match.index).join() : '');
  }
}
/* v8, spidermonkey, test262:
"gu" "." "0: d83d de00 -> 2, 0: d83d de00 -> 2, 2: d83d de01 -> 4, 2: d83d de01 -> 4, none -> 0"
"gu" "(?:)" "0:  -> 0, 0:  -> 0, 2:  -> 2, 2:  -> 2, none -> 0"
"gu" "(?<=^)" "0:  -> 0, 0:  -> 0, none -> 0, none -> 0, none -> 0"
"gu" "\\u{1F601}" "2: d83d de01 -> 4, 2: d83d de01 -> 4, 2: d83d de01 -> 4, 2: d83d de01 -> 4, none -> 0"
"gu" "(.)x" "2: d83d de01 78/d83d de01 -> 5, 2: d83d de01 78/d83d de01 -> 5, 2: d83d de01 78/d83d de01 -> 5, 2: d83d de01 78/d83d de01 -> 5, none -> 0"
"gv" "." "0: d83d de00 -> 2, 0: d83d de00 -> 2, 2: d83d de01 -> 4, 2: d83d de01 -> 4, none -> 0"
"gv" "(?:)" "0:  -> 0, 0:  -> 0, 2:  -> 2, 2:  -> 2, none -> 0"
"gv" "(?<=^)" "0:  -> 0, 0:  -> 0, none -> 0, none -> 0, none -> 0"
"gv" "\\u{1F601}" "2: d83d de01 -> 4, 2: d83d de01 -> 4, 2: d83d de01 -> 4, 2: d83d de01 -> 4, none -> 0"
"gv" "(.)x" "2: d83d de01 78/d83d de01 -> 5, 2: d83d de01 78/d83d de01 -> 5, 2: d83d de01 78/d83d de01 -> 5, 2: d83d de01 78/d83d de01 -> 5, none -> 0"
"yu" "." "0: d83d de00 -> 2, 0: d83d de00 -> 2, 2: d83d de01 -> 4, 2: d83d de01 -> 4, none -> 0"
"yu" "(?:)" "0:  -> 0, 0:  -> 0, 2:  -> 2, 2:  -> 2, none -> 0"
"yu" "(?<=^)" "0:  -> 0, 0:  -> 0, none -> 0, none -> 0, none -> 0"
"yu" "\\u{1F601}" "none -> 0, none -> 0, 2: d83d de01 -> 4, 2: d83d de01 -> 4, none -> 0"
"yu" "(.)x" "none -> 0, none -> 0, 2: d83d de01 78/d83d de01 -> 5, 2: d83d de01 78/d83d de01 -> 5, none -> 0"
"g" "." "0: d83d -> 1, 1: de00 -> 2, 2: d83d -> 3, 3: de01 -> 4, none -> 0"
"g" "(?:)" "0:  -> 0, 1:  -> 1, 2:  -> 2, 3:  -> 3, none -> 0"
"g" "(?<=^)" "0:  -> 0, none -> 0, none -> 0, none -> 0, none -> 0"
"g" "\\u{1F601}" "none -> 0, none -> 0, none -> 0, none -> 0, none -> 0"
"g" "(.)x" "3: de01 78/de01 -> 5, 3: de01 78/de01 -> 5, 3: de01 78/de01 -> 5, 3: de01 78/de01 -> 5, none -> 0"
"dgu" "." "0: d83d de00 at 0,2 -> 2, 0: d83d de00 at 0,2 -> 2, 2: d83d de01 at 2,4 -> 4, 2: d83d de01 at 2,4 -> 4, none -> 0"
"dgu" "(?:)" "0:  at 0,0 -> 0, 0:  at 0,0 -> 0, 2:  at 2,2 -> 2, 2:  at 2,2 -> 2, none -> 0"
"dgu" "(?<=^)" "0:  at 0,0 -> 0, 0:  at 0,0 -> 0, none -> 0, none -> 0, none -> 0"
"dgu" "\\u{1F601}" "2: d83d de01 at 2,4 -> 4, 2: d83d de01 at 2,4 -> 4, 2: d83d de01 at 2,4 -> 4, 2: d83d de01 at 2,4 -> 4, none -> 0"
"dgu" "(.)x" "2: d83d de01 78/d83d de01 at 2,5 2,4 -> 5, 2: d83d de01 78/d83d de01 at 2,5 2,4 -> 5, 2: d83d de01 78/d83d de01 at 2,5 2,4 -> 5, 2: d83d de01 78/d83d de01 at 2,5 2,4 -> 5, none -> 0"
"gu" "." "2d 2d 2d" true 0 "0,2,4"
"gu" "(?:)" "2d d83d de00 2d d83d de01 2d 78 2d" true 0 "0,2,4,5"
"gu" "\\u{1F601}" "d83d de00 2d 78" true 2 "2"
"yu" "." "2d d83d de01 78" true 0 ""
"yu" "(?:)" "2d d83d de00 d83d de01 78" true 0 ""
"yu" "\\u{1F601}" "d83d de00 d83d de01 78" false -1 ""
javascriptcore:
"gu" "." "0: d83d de00 -> 2, 2: d83d de01 -> 4, 2: d83d de01 -> 4, 4: 78 -> 5, none -> 0"
"gu" "(?:)" "0:  -> 0, 1:  -> 1, 2:  -> 2, 3:  -> 3, none -> 0"
"gu" "(?<=^)" "0:  -> 0, none -> 0, none -> 0, none -> 0, none -> 0"
"gu" "\\u{1F601}" "2: d83d de01 -> 4, 2: d83d de01 -> 4, 2: d83d de01 -> 4, none -> 0, none -> 0"
"gu" "(.)x" "2: d83d de01 78/d83d de01 -> 5, 2: d83d de01 78/d83d de01 -> 5, 2: d83d de01 78/d83d de01 -> 5, none -> 0, none -> 0"
"gv" "." "0: d83d de00 -> 2, 2: d83d de01 -> 4, 2: d83d de01 -> 4, 4: 78 -> 5, none -> 0"
"gv" "(?:)" "0:  -> 0, 1:  -> 1, 2:  -> 2, 3:  -> 3, none -> 0"
"gv" "(?<=^)" "0:  -> 0, none -> 0, none -> 0, none -> 0, none -> 0"
"gv" "\\u{1F601}" "2: d83d de01 -> 4, 2: d83d de01 -> 4, 2: d83d de01 -> 4, none -> 0, none -> 0"
"gv" "(.)x" "2: d83d de01 78/d83d de01 -> 5, 2: d83d de01 78/d83d de01 -> 5, 2: d83d de01 78/d83d de01 -> 5, none -> 0, none -> 0"
"yu" "." "0: d83d de00 -> 2, none -> 0, 2: d83d de01 -> 4, none -> 0, none -> 0"
"yu" "(?:)" "0:  -> 0, 1:  -> 1, 2:  -> 2, 3:  -> 3, none -> 0"
"yu" "(?<=^)" "0:  -> 0, none -> 0, none -> 0, none -> 0, none -> 0"
"yu" "\\u{1F601}" "none -> 0, none -> 0, 2: d83d de01 -> 4, none -> 0, none -> 0"
"yu" "(.)x" "none -> 0, none -> 0, 2: d83d de01 78/d83d de01 -> 5, none -> 0, none -> 0"
"g" "." "0: d83d -> 1, 1: de00 -> 2, 2: d83d -> 3, 3: de01 -> 4, none -> 0"
"g" "(?:)" "0:  -> 0, 1:  -> 1, 2:  -> 2, 3:  -> 3, none -> 0"
"g" "(?<=^)" "0:  -> 0, none -> 0, none -> 0, none -> 0, none -> 0"
"g" "\\u{1F601}" "none -> 0, none -> 0, none -> 0, none -> 0, none -> 0"
"g" "(.)x" "3: de01 78/de01 -> 5, 3: de01 78/de01 -> 5, 3: de01 78/de01 -> 5, 3: de01 78/de01 -> 5, none -> 0"
"dgu" "." "0: d83d de00 at 0,2 -> 2, 2: d83d de01 at 2,4 -> 4, 2: d83d de01 at 2,4 -> 4, 4: 78 at 4,5 -> 5, none -> 0"
"dgu" "(?:)" "0:  at 0,0 -> 0, 1:  at 1,1 -> 1, 2:  at 2,2 -> 2, 3:  at 3,3 -> 3, none -> 0"
"dgu" "(?<=^)" "0:  at 0,0 -> 0, none -> 0, none -> 0, none -> 0, none -> 0"
"dgu" "\\u{1F601}" "2: d83d de01 at 2,4 -> 4, 2: d83d de01 at 2,4 -> 4, 2: d83d de01 at 2,4 -> 4, none -> 0, none -> 0"
"dgu" "(.)x" "2: d83d de01 78/d83d de01 at 2,5 2,4 -> 5, 2: d83d de01 78/d83d de01 at 2,5 2,4 -> 5, 2: d83d de01 78/d83d de01 at 2,5 2,4 -> 5, none -> 0, none -> 0"
"gu" "." "2d 2d 2d" true 0 "2,4"
"gu" "(?:)" "2d d83d de00 2d d83d de01 2d 78 2d" true 0 "1,2,4,5"
"gu" "\\u{1F601}" "d83d de00 2d 78" true 2 "2"
"yu" "." "2d d83d de01 78" false 0 ""
"yu" "(?:)" "2d d83d de00 d83d de01 78" true 0 ""
"yu" "\\u{1F601}" "d83d de00 d83d de01 78" false -1 ""
*/
