// not yet: javascriptcore
// A class can have a private name twice only "once for a getter and once for a setter and in no other entries", both static
// or both not (§15.7.1). JavaScriptCore takes a third entry when it is an accessor again. These are all classes with up to
// three elements of one name; `S` is a static setter, `s` one that is not.
const elements = {
  f: '#a;', m: '#a() {}', g: 'get #a() {}', s: 'set #a(v) {}',
  F: 'static #a;', M: 'static #a() {}', G: 'static get #a() {}', S: 'static set #a(v) {}'
};
const taken = [];
let refused = 0;
function look(names) {
  try {
    (0, eval)('(class { ' + names.map((x) => elements[x]).join(' ') + ' })');
    taken.push(names.join(''));
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    refused++;
  }
  if (names.length < 3) for (const x in elements) look([...names, x]);
}
for (const x in elements) look([x]);
print(taken.join(' '));
print(refused);
/* v8, spidermonkey, test262:
f m g gs s sg F M G GS S SG
572
javascriptcore:
f m g gs gsg gss s sg sgg sgs F M G GS GSG GSS S SG SGG SGS
564
*/
