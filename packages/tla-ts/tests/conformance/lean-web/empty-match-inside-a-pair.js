// With the flag `u` or `v` a String is a list of characters, and a match begins at one of them (§22.2.7.2). V8 and
// JavaScriptCore also try between the two halves of a surrogate pair, where a pattern that matches nothing can match.
const units = (text) => Array.from({ length: text.length }, (_, i) => text.charCodeAt(i).toString(16)).join(' ');
const text = '\u{1F600}x';
for (const pattern of [/(?<!^)/gu, /(?!^)/gu, /(?=x)/gu, /(?!^)./gu, /\B/gu]) {
  log(pattern.exec(text)?.index, units(text.replace(pattern, '-')));
}
/* v8, javascriptcore:
1 "d83d 2d de00 2d 78 2d"
1 "d83d 2d de00 2d 78 2d"
2 "d83d de00 2d 78"
2 "d83d de00 2d"
0 "2d d83d de00 78"
spidermonkey, test262:
2 "d83d de00 2d 78 2d"
2 "d83d de00 2d 78 2d"
2 "d83d de00 2d 78"
2 "d83d de00 2d"
0 "2d d83d de00 78"
*/
