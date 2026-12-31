// not yet: v8
// With the flags `v` and `i`, a character of a class matches every character that folds to the same one: `ſ` (U+017F)
// folds to `s`, and the Kelvin sign to `k` (§22.2.2.9). V8 misses it for the property ASCII and for `\q{}`.
const matches = (source, flags) =>
  ['\u017F', '\u212A', 's', 'S', 'k'].map((text) => (new RegExp(`^${source}$`, flags).test(text) ? 1 : 0)).join('');
for (const source of ['\\p{ASCII}', '[^\\p{ASCII}]', '[\\p{ASCII}&&[r-t]]', '[\\p{ASCII}--[r-t]]', '[\\q{s}]', '[\\q{S|K}]',
  '[s]', '\\p{AHex}', '\\w'])
  log(source, matches(source, 'iv'));
log(matches('\\p{ASCII}', 'iu'), matches('\\p{ASCII}', 'v'));
/* v8:
"\\p{ASCII}" "00111"
"[^\\p{ASCII}]" "11000"
"[\\p{ASCII}&&[r-t]]" "00110"
"[\\p{ASCII}--[r-t]]" "00001"
"[\\q{s}]" "00100"
"[\\q{S|K}]" "00101"
"[s]" "10110"
"\\p{AHex}" "00000"
"\\w" "11111"
"11111" "00111"
spidermonkey, javascriptcore, test262:
"\\p{ASCII}" "11111"
"[^\\p{ASCII}]" "00000"
"[\\p{ASCII}&&[r-t]]" "10110"
"[\\p{ASCII}--[r-t]]" "01001"
"[\\q{s}]" "10110"
"[\\q{S|K}]" "11111"
"[s]" "10110"
"\\p{AHex}" "00000"
"\\w" "11111"
"11111" "00111"
*/
