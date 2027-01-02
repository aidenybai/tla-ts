// With the flag `y`, a match has to begin at `lastIndex`, also in `replace` (§22.2.7.2). With `y` and without `g`, `replace` of
// JavaScriptCore begins at the start of the String and leaves `lastIndex` alone, as long as nobody has changed the RegExp.
const at = (regExp, lastIndex) => { regExp.lastIndex = lastIndex; return regExp; };
for (const [pattern, flags] of [['b', 'y'], ['a', 'y'], ['(?:)', 'uy'], ['b', 'gy'], ['b', 'g'], ['(B)?', 'iy']]) {
  const seen = [];
  for (const lastIndex of [0, 1, 4, -1, 1.5]) {
    const regExp = at(new RegExp(pattern, flags), lastIndex);
    seen.push(`${'abc'.replace(regExp, '-')} ${regExp.lastIndex}`);
  }
  log(pattern, flags, seen.join(', '));
}
const seen = (regExp, replace) => { const text = replace(regExp); return `${text} ${regExp.lastIndex}`; };
log('a function', seen(at(/b/y, 1), (regExp) => 'abc'.replace(regExp, (match, index) => `<${match}${index}>`)));
log('a String', seen(at(/b/y, '1'), (regExp) => 'abc'.replace(regExp, '-')));
log('called directly', seen(at(/b/y, 1), (regExp) => RegExp.prototype[Symbol.replace].call(regExp, 'abc', '-')));
log('a property', seen(Object.assign(at(/b/y, 1), { own: 1 }), (regExp) => 'abc'.replace(regExp, '-')));
log('other methods', seen(at(/b/y, 1), (regExp) => regExp.test('abc')), seen(at(/b/y, 1), (regExp) => 'abc'.match(regExp)),
  seen(at(/b/y, 1), (regExp) => 'abc'.search(regExp)), seen(at(/b/y, 1), (regExp) => 'abc'.split(regExp).join()));
const constant = Object.defineProperty(at(/a/y, 1), 'lastIndex', { writable: false });
try { log('constant', 'abc'.replace(constant, '-')); } catch (error) { log('constant', error.name); }
/* v8, spidermonkey, test262:
"b" "y" "abc 0, a-c 2, abc 0, abc 0, a-c 2"
"a" "y" "-bc 1, abc 0, abc 0, -bc 1, abc 0"
"(?:)" "uy" "-abc 0, a-bc 1, abc 0, -abc 0, a-bc 1"
"b" "gy" "abc 0, abc 0, abc 0, abc 0, abc 0"
"b" "g" "a-c 0, a-c 0, a-c 0, a-c 0, a-c 0"
"(B)?" "iy" "-abc 0, a-c 2, abc 0, -abc 0, a-c 2"
"a function" "a<b1>c 2"
"a String" "a-c 2"
"called directly" "a-c 2"
"a property" "a-c 2"
"other methods" "true 2" "b 2" "-1 1" "a,c 1"
"constant" "TypeError"
javascriptcore:
"b" "y" "abc 0, abc 1, abc 4, abc -1, abc 1.5"
"a" "y" "-bc 0, -bc 1, -bc 4, -bc -1, -bc 1.5"
"(?:)" "uy" "-abc 0, -abc 1, -abc 4, -abc -1, -abc 1.5"
"b" "gy" "abc 0, abc 0, abc 0, abc 0, abc 0"
"b" "g" "a-c 0, a-c 0, a-c 0, a-c 0, a-c 0"
"(B)?" "iy" "-abc 0, -abc 1, -abc 4, -abc -1, -abc 1.5"
"a function" "abc 1"
"a String" "a-c 2"
"called directly" "a-c 2"
"a property" "a-c 2"
"other methods" "true 2" "b 2" "-1 1" "a,c 1"
"constant" "-bc"
*/
