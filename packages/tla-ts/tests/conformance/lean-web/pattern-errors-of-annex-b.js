// Early errors of patterns that Annex B's grammar has alternatives of its own for (§B.1.2).
const read = (source, flags) => {
  try { return new RegExp(source, flags).source; } catch (error) { return error.name; }
};
for (const source of ['(?ii:a)', '(?-:a)', '(?i-i:a)', '(?s-mm:a)', '(?i-m:a)', '(?i:a)', '(?-i:a)'])
  log(source, read(source, ''), read(source, 'u'));
// A backslash in front of `c` stands for itself in a class, but not with the flag `u` or `v`.
for (const source of ['[\\c]', '[\\c*]', '[\\cA]', '[\\c0]']) log(source, read(source, ''), read(source, 'u'), read(source, 'v'));
// With a digit after it, it is one character, which can be an end of a range (§B.1.2.3).
log(/[\c1-\c5]/.test('\x12'), read('[\\c5-\\c1]', ''));
/* all:
"(?ii:a)" "SyntaxError" "SyntaxError"
"(?-:a)" "SyntaxError" "SyntaxError"
"(?i-i:a)" "SyntaxError" "SyntaxError"
"(?s-mm:a)" "SyntaxError" "SyntaxError"
"(?i-m:a)" "(?i-m:a)" "(?i-m:a)"
"(?i:a)" "(?i:a)" "(?i:a)"
"(?-i:a)" "(?-i:a)" "(?-i:a)"
"[\\c]" "[\\c]" "SyntaxError" "SyntaxError"
"[\\c*]" "[\\c*]" "SyntaxError" "SyntaxError"
"[\\cA]" "[\\cA]" "[\\cA]" "[\\cA]"
"[\\c0]" "[\\c0]" "SyntaxError" "SyntaxError"
true "SyntaxError"
*/
