// `split` goes from character to character with the flags `u` and `v` (§22.2.6.14). V8 and JavaScriptCore have a faster way, which
// finds places inside of a surrogate pair, and take it when nobody can see what it skips. V8 also goes on by code units with `v`.
const units = (text) => Array.from({ length: text.length }, (_, i) => text.charCodeAt(i).toString(16)).join(' ');
const text = 'a\u{1F600}b\u{1F601}';
const parts = (regExp, limit) => text.split(regExp, limit).map(units).join('|');
const changed = (change) => { const regExp = /(?!.)/u; change(regExp); return regExp; };
class Other extends RegExp {}
log('as it is', parts(/(?!.)/u), parts(/(?!.)/v), parts(/(?!.)/gu), parts(/(?!.)/uy));
log('captures', JSON.stringify('\u{1F600}'.split(/(?!(.))()/u).map((part) => part?.length ?? 'none')));
for (const limit of [1, 2, 2 ** 31 - 1, 2 ** 31, 1.5, -1, '2']) log('limit', limit, parts(/(?!.)/u, limit));
for (const lastIndex of [2, 2 ** 31, -0, -1, '1']) log('lastIndex', lastIndex, parts(changed((regExp) => { regExp.lastIndex = lastIndex; })));
log('a property', parts(changed((regExp) => { regExp.own = 1; })));
log('not extensible', parts(changed(Object.preventExtensions)));
log('constant', parts(changed((regExp) => Object.defineProperty(regExp, 'lastIndex', { writable: false }))));
log('another prototype', parts(changed((regExp) => Object.setPrototypeOf(regExp, Object.create(RegExp.prototype)))));
log('another class', parts(new Other('(?!.)', 'u')), parts(new Other('(?!.)', 'v')));
// Where `exec` is asked.
class Seen extends RegExp {
  exec(string) { asked.push(this.lastIndex); return super.exec(string); }
}
let asked;
for (const flags of ['u', 'v']) { asked = []; text.split(new Seen('y', flags)); log('asked', flags, asked.join()); }
/* v8:
"as it is" "61 d83d|de00 62 d83d|de01" "61 d83d|de00 62 d83d|de01" "61 d83d|de00 62 d83d|de01" "61 d83d de00 62 d83d de01"
"captures" "[1,\"none\",0,1]"
"limit" 1 "61 d83d"
"limit" 2 "61 d83d|de00 62 d83d"
"limit" 2147483647 "61 d83d|de00 62 d83d|de01"
"limit" 2147483648 "61 d83d de00 62 d83d de01"
"limit" 1.5 "61 d83d de00 62 d83d de01"
"limit" -1 "61 d83d de00 62 d83d de01"
"limit" "2" "61 d83d de00 62 d83d de01"
"lastIndex" 2 "61 d83d|de00 62 d83d|de01"
"lastIndex" 2147483648 "61 d83d de00 62 d83d de01"
"lastIndex" -0 "61 d83d de00 62 d83d de01"
"lastIndex" -1 "61 d83d de00 62 d83d de01"
"lastIndex" "1" "61 d83d de00 62 d83d de01"
"a property" "61 d83d de00 62 d83d de01"
"not extensible" "61 d83d de00 62 d83d de01"
"constant" "61 d83d de00 62 d83d de01"
"another prototype" "61 d83d de00 62 d83d de01"
"another class" "61 d83d de00 62 d83d de01" "61 d83d|de00 62 d83d|de01"
"asked" "u" "0,1,3,4"
"asked" "v" "0,1,2,3,4,5"
spidermonkey, test262:
"as it is" "61 d83d de00 62 d83d de01" "61 d83d de00 62 d83d de01" "61 d83d de00 62 d83d de01" "61 d83d de00 62 d83d de01"
"captures" "[2]"
"limit" 1 "61 d83d de00 62 d83d de01"
"limit" 2 "61 d83d de00 62 d83d de01"
"limit" 2147483647 "61 d83d de00 62 d83d de01"
"limit" 2147483648 "61 d83d de00 62 d83d de01"
"limit" 1.5 "61 d83d de00 62 d83d de01"
"limit" -1 "61 d83d de00 62 d83d de01"
"limit" "2" "61 d83d de00 62 d83d de01"
"lastIndex" 2 "61 d83d de00 62 d83d de01"
"lastIndex" 2147483648 "61 d83d de00 62 d83d de01"
"lastIndex" -0 "61 d83d de00 62 d83d de01"
"lastIndex" -1 "61 d83d de00 62 d83d de01"
"lastIndex" "1" "61 d83d de00 62 d83d de01"
"a property" "61 d83d de00 62 d83d de01"
"not extensible" "61 d83d de00 62 d83d de01"
"constant" "61 d83d de00 62 d83d de01"
"another prototype" "61 d83d de00 62 d83d de01"
"another class" "61 d83d de00 62 d83d de01" "61 d83d de00 62 d83d de01"
"asked" "u" "0,1,3,4"
"asked" "v" "0,1,3,4"
javascriptcore:
"as it is" "61 d83d|de00 62 d83d|de01" "61 d83d|de00 62 d83d|de01" "61 d83d|de00 62 d83d|de01" "61 d83d de00 62 d83d de01"
"captures" "[1,\"none\",0,1]"
"limit" 1 "61 d83d"
"limit" 2 "61 d83d|de00 62 d83d"
"limit" 2147483647 "61 d83d|de00 62 d83d|de01"
"limit" 2147483648 "61 d83d|de00 62 d83d|de01"
"limit" 1.5 "61 d83d"
"limit" -1 "61 d83d|de00 62 d83d|de01"
"limit" "2" "61 d83d de00 62 d83d de01"
"lastIndex" 2 "61 d83d|de00 62 d83d|de01"
"lastIndex" 2147483648 "61 d83d|de00 62 d83d|de01"
"lastIndex" -0 "61 d83d|de00 62 d83d|de01"
"lastIndex" -1 "61 d83d|de00 62 d83d|de01"
"lastIndex" "1" "61 d83d|de00 62 d83d|de01"
"a property" "61 d83d de00 62 d83d de01"
"not extensible" "61 d83d de00 62 d83d de01"
"constant" "61 d83d|de00 62 d83d|de01"
"another prototype" "61 d83d de00 62 d83d de01"
"another class" "61 d83d de00 62 d83d de01" "61 d83d de00 62 d83d de01"
"asked" "u" "0,1,3,4"
"asked" "v" "0,1,3,4"
*/
