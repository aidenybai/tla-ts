// What V8 and JavaScriptCore find between the two halves of a surrogate pair (§22.2.7.2): a place without a character on
// either side. They do not agree about back references there, and V8 also tries from the start of the pair.
const text = 'a\u{1F600}b';
for (const pattern of ['(?!.)', '(?<!.)', '(?!\\W)', '\\B', '(?!.)(x*)', '(?!.)[^]?', '(?!.)|\\ude00', '(?!.)(a)?\\1', '(?!.)()\\1',
  '(?!\\1(.))', '(?!.)(?!()\\1)', '(?<=\\1()).']) {
  const seen = [];
  for (const flags of ['gu', 'yv', 'giu']) {
    for (const from of [0, 2, 3]) {
      const regExp = new RegExp(pattern, flags);
      regExp.lastIndex = from;
      const match = regExp.exec(text);
      seen.push(match ? `${match.index}:${match.map((part) => part?.length ?? '-').join()}` : 'none');
    }
  }
  log(pattern, seen.join(' '));
}
// A back reference to the group that it stands in never has anything to match, and matches there in V8 too.
for (const pattern of ['(\\1)', '((\\1))', '(\\1\\1)', '(?=(\\1))', '(?<=(\\1))', '(?<n>\\k<n>)', '(?<n>\\1)', '(?:(?<n>x)|(?<n>\\k<n>))',
  '((?!\\1)|(?!))', '((\\2)\\1)', '((\\1)\\2)', '(()\\1\\2)', '()\\1', '\\1()', '(\\1)\\1', '(\\2)()', '(?<n>)\\k<n>', '(?<n>\\k<m>)(?<m>)',
  '(?:(x)|\\1)', '(\\1?)', '()\\1?', '()\\1*']) {
  const seen = [];
  for (const flags of ['gu', 'gv', 'giu']) {
    const match = new RegExp(`(?!.|$)${pattern}`, flags).exec(text);
    seen.push(match ? `${match.index}:${match.map((part) => part?.length ?? '-').join()}` : 'none');
  }
  log(pattern, seen.join(' '));
}
/* v8:
"(?!.)" "2:0 2:0 4:0 none 2:0 none 2:0 2:0 4:0"
"(?<!.)" "0:0 2:0 none 0:0 2:0 none 0:0 2:0 none"
"(?!\\W)" "0:0 2:0 3:0 0:0 2:0 3:0 0:0 2:0 3:0"
"\\B" "2:0 2:0 none none 2:0 none 2:0 2:0 none"
"(?!.)(x*)" "2:0,0 2:0,0 4:0,0 none 2:0,0 none 2:0,0 2:0,0 4:0,0"
"(?!.)[^]?" "2:0 2:0 4:0 none 2:0 none 2:0 2:0 4:0"
"(?!.)|\\ude00" "2:0 2:0 4:0 none 2:0 none 2:0 2:0 4:0"
"(?!.)(a)?\\1" "4:0,- 4:0,- 4:0,- none none none 4:0,- 4:0,- 4:0,-"
"(?!.)()\\1" "4:0,0 4:0,0 4:0,0 none none none 4:0,0 4:0,0 4:0,0"
"(?!\\1(.))" "2:0,- 2:0,- 4:0,- none 2:0,- none 2:0,- 2:0,- 4:0,-"
"(?!.)(?!()\\1)" "2:0,- 2:0,- none none 2:0,- none 2:0,- 2:0,- none"
"(?<=\\1())." "0:1,0 1:2,0 3:1,0 0:1,0 1:2,0 3:1,0 0:1,0 1:2,0 3:1,0"
"(\\1)" "2:0,0 2:0,0 2:0,0"
"((\\1))" "2:0,0,0 2:0,0,0 2:0,0,0"
"(\\1\\1)" "2:0,0 2:0,0 2:0,0"
"(?=(\\1))" "2:0,0 2:0,0 2:0,0"
"(?<=(\\1))" "2:0,0 2:0,0 2:0,0"
"(?<n>\\k<n>)" "2:0,0 2:0,0 2:0,0"
"(?<n>\\1)" "2:0,0 2:0,0 2:0,0"
"(?:(?<n>x)|(?<n>\\k<n>))" "2:0,-,0 2:0,-,0 2:0,-,0"
"((?!\\1)|(?!))" "none none none"
"((\\2)\\1)" "2:0,0,0 2:0,0,0 2:0,0,0"
"((\\1)\\2)" "none none none"
"(()\\1\\2)" "none none none"
"()\\1" "none none none"
"\\1()" "none none none"
"(\\1)\\1" "none none none"
"(\\2)()" "none none none"
"(?<n>)\\k<n>" "none none none"
"(?<n>\\k<m>)(?<m>)" "none none none"
"(?:(x)|\\1)" "none none none"
"(\\1?)" "2:0,0 2:0,0 2:0,0"
"()\\1?" "2:0,0 2:0,0 2:0,0"
"()\\1*" "2:0,0 2:0,0 2:0,0"
spidermonkey, test262:
"(?!.)" "4:0 4:0 4:0 none none none 4:0 4:0 4:0"
"(?<!.)" "0:0 none none 0:0 none none 0:0 none none"
"(?!\\W)" "0:0 3:0 3:0 0:0 none 3:0 0:0 3:0 3:0"
"\\B" "none none none none none none none none none"
"(?!.)(x*)" "4:0,0 4:0,0 4:0,0 none none none 4:0,0 4:0,0 4:0,0"
"(?!.)[^]?" "4:0 4:0 4:0 none none none 4:0 4:0 4:0"
"(?!.)|\\ude00" "4:0 4:0 4:0 none none none 4:0 4:0 4:0"
"(?!.)(a)?\\1" "4:0,- 4:0,- 4:0,- none none none 4:0,- 4:0,- 4:0,-"
"(?!.)()\\1" "4:0,0 4:0,0 4:0,0 none none none 4:0,0 4:0,0 4:0,0"
"(?!\\1(.))" "4:0,- 4:0,- 4:0,- none none none 4:0,- 4:0,- 4:0,-"
"(?!.)(?!()\\1)" "none none none none none none none none none"
"(?<=\\1())." "0:1,0 1:2,0 3:1,0 0:1,0 1:2,0 3:1,0 0:1,0 1:2,0 3:1,0"
"(\\1)" "none none none"
"((\\1))" "none none none"
"(\\1\\1)" "none none none"
"(?=(\\1))" "none none none"
"(?<=(\\1))" "none none none"
"(?<n>\\k<n>)" "none none none"
"(?<n>\\1)" "none none none"
"(?:(?<n>x)|(?<n>\\k<n>))" "none none none"
"((?!\\1)|(?!))" "none none none"
"((\\2)\\1)" "none none none"
"((\\1)\\2)" "none none none"
"(()\\1\\2)" "none none none"
"()\\1" "none none none"
"\\1()" "none none none"
"(\\1)\\1" "none none none"
"(\\2)()" "none none none"
"(?<n>)\\k<n>" "none none none"
"(?<n>\\k<m>)(?<m>)" "none none none"
"(?:(x)|\\1)" "none none none"
"(\\1?)" "none none none"
"()\\1?" "none none none"
"()\\1*" "none none none"
javascriptcore:
"(?!.)" "2:0 2:0 4:0 none 2:0 none 2:0 2:0 4:0"
"(?<!.)" "0:0 2:0 none 0:0 2:0 none 0:0 2:0 none"
"(?!\\W)" "0:0 2:0 3:0 0:0 2:0 3:0 0:0 2:0 3:0"
"\\B" "2:0 2:0 none none 2:0 none 2:0 2:0 none"
"(?!.)(x*)" "2:0,0 2:0,0 4:0,0 none 2:0,0 none 2:0,0 2:0,0 4:0,0"
"(?!.)[^]?" "2:0 2:0 4:0 none 2:0 none 2:0 2:0 4:0"
"(?!.)|\\ude00" "2:0 2:0 4:0 none 2:0 none 2:0 2:0 4:0"
"(?!.)(a)?\\1" "2:0,- 2:0,- 4:0,- none 2:0,- none 2:0,- 2:0,- 4:0,-"
"(?!.)()\\1" "2:0,0 2:0,0 4:0,0 none 2:0,0 none 2:0,0 2:0,0 4:0,0"
"(?!\\1(.))" "2:0,- 2:0,- 4:0,- none 2:0,- none 2:0,- 2:0,- 4:0,-"
"(?!.)(?!()\\1)" "none none none none none none none none none"
"(?<=\\1())." "0:1,0 3:1,0 3:1,0 0:1,0 none 3:1,0 0:1,0 3:1,0 3:1,0"
"(\\1)" "2:0,0 2:0,0 2:0,0"
"((\\1))" "2:0,0,0 2:0,0,0 2:0,0,0"
"(\\1\\1)" "2:0,0 2:0,0 2:0,0"
"(?=(\\1))" "2:0,0 2:0,0 2:0,0"
"(?<=(\\1))" "2:0,0 2:0,0 2:0,0"
"(?<n>\\k<n>)" "2:0,0 2:0,0 2:0,0"
"(?<n>\\1)" "2:0,0 2:0,0 2:0,0"
"(?:(?<n>x)|(?<n>\\k<n>))" "2:0,-,0 2:0,-,0 2:0,-,0"
"((?!\\1)|(?!))" "none none none"
"((\\2)\\1)" "2:0,0,0 2:0,0,0 2:0,0,0"
"((\\1)\\2)" "2:0,0,0 2:0,0,0 2:0,0,0"
"(()\\1\\2)" "2:0,0,0 2:0,0,0 2:0,0,0"
"()\\1" "2:0,0 2:0,0 2:0,0"
"\\1()" "2:0,0 2:0,0 2:0,0"
"(\\1)\\1" "2:0,0 2:0,0 2:0,0"
"(\\2)()" "2:0,0,0 2:0,0,0 2:0,0,0"
"(?<n>)\\k<n>" "2:0,0 2:0,0 2:0,0"
"(?<n>\\k<m>)(?<m>)" "2:0,0,0 2:0,0,0 2:0,0,0"
"(?:(x)|\\1)" "2:0,- 2:0,- 2:0,-"
"(\\1?)" "2:0,0 2:0,0 2:0,0"
"()\\1?" "2:0,0 2:0,0 2:0,0"
"()\\1*" "2:0,0 2:0,0 2:0,0"
*/
