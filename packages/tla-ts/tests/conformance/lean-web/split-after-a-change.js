// In V8 and JavaScriptCore `split` finds places inside of a surrogate pair (split-inside-a-pair.js), and in JavaScriptCore `replace`
// with `y` begins at the start (sticky-replace-from-the-start.js), as long as the RegExp and what it inherits are as they were
// made. What they look at is not the same. Each change is made in a realm of its own, and a line has those that change nothing.
const seen = (change, own = '') => $262.createRealm().global.eval(`(() => {
  const made = (regExp) => { ${own}; return regExp; };
  const is = (go) => { try { return go(); } catch { return false; } };
  ${change};
  const sticky = /b/y;
  sticky.lastIndex = 1;
  return [is(() => '\\u{1F600}'.split(made(/(?!.)/u)).length === 2), is(() => 'abc/b/y'.replace(made(sticky), '-') === 'abc/b/y')];
})()`);
const table = (title, changes) => {
  const found = changes.map(([name, ...change]) => [name, ...seen(...change)]);
  const [split, replace] = [1, 2].map((i) => found.filter((result) => result[i]).map(([name]) => name).join(' '));
  log(`${title}: split: ${split || 'none'}; replace: ${replace || 'none'}`);
};
const accessors = ['flags', 'hasIndices', 'global', 'ignoreCase', 'multiline', 'dotAll', 'unicode', 'unicodeSets', 'sticky', 'source'];
const methods = ['exec', 'compile', 'test', 'toString'];
const symbols = ['match', 'matchAll', 'replace', 'search', 'split'].map((name) => `Symbol.${name}`);
const own = 'Object.getOwnPropertyDescriptor(object, key)';
const define = (attributes) => `Object.defineProperty(object, key, ${attributes})`;
const each = (keys, change) => keys.map((key) => {
  const text = key.startsWith('Symbol') ? key : `'${key}'`;
  return [key, `const object = RegExp.prototype, key = ${text}, old = ${own}; ${change}`];
});
table('as they were', [['nothing', '']]);
table('another getter', each(accessors, define('{ get() { return old.get.call(this); } }')));
table('a setter', each(accessors, define('{ set() {} }')));
table('another value', each([...methods, ...symbols], define('{ value(...list) { return old.value.apply(this, list); } }')));
table('an accessor', each([...methods, ...symbols], define('{ get: () => old.value }')));
table('not writable', each([...methods, ...symbols], define('{ writable: false }')));
const all = [...accessors, ...methods, ...symbols];
table('enumerable', each(all, define('{ enumerable: true }')));
table('not configurable', each(all, define('{ configurable: false }')));
table('gone', each(all, 'delete object[key]'));
table('RegExp.prototype', [
  ['more', 'RegExp.prototype.more = 1'], ['symbol', 'RegExp.prototype[Symbol()] = 1'], ['element', 'RegExp.prototype[1] = 1'],
  ['constant-element', 'Object.defineProperty(RegExp.prototype, 1, { value: 1 })'],
  ['closed', 'Object.preventExtensions(RegExp.prototype)'], ['sealed', 'Object.seal(RegExp.prototype)'],
  ['frozen', 'Object.freeze(RegExp.prototype)'], ['inherits', 'Object.setPrototypeOf(RegExp.prototype, {})'],
]);
table('others', [
  ['RegExp', 'RegExp.more = 1; Object.setPrototypeOf(RegExp, {})'], ['Object.prototype', 'Object.prototype.exec = 1'],
  ['String.prototype', 'String.prototype.exec = 1; Object.freeze(String.prototype)'],
  ['String[split]', 'String.prototype[Symbol.split] = 1'], ['String[replace]', 'String.prototype[Symbol.replace] = 1'],
  ['Object[split]', 'Object.prototype[Symbol.split] = 1'], ['Object[replace]', 'Object.prototype[Symbol.replace] = 1'],
  ['String[match]', 'String.prototype[Symbol.match] = 1'], ['inherits', 'Object.setPrototypeOf(String.prototype, {})'],
]);
table('of its own', [
  ['more', '', 'regExp.more = 1'], ['symbol', '', 'regExp[Symbol()] = 1'], ['element', '', 'regExp[1] = 1'],
  ['closed', '', 'Object.preventExtensions(regExp)'], ['inherits', '', 'Object.setPrototypeOf(regExp, Object.create(RegExp.prototype))'],
  ['constant', '', 'Object.defineProperty(regExp, "lastIndex", { writable: false })'], ['text', '', 'regExp.lastIndex = "1"'],
  ['subclass', '', 'regExp = new (class extends RegExp {})(regExp); regExp.lastIndex = 1'],
  ['compiled', '', 'regExp.compile(regExp); regExp.lastIndex = 1'],
  ['called', '', 'regExp = RegExp(regExp.source, regExp.flags); regExp.lastIndex = 1'],
]);
table('RegExp', [['sealed', 'Object.seal(RegExp)'], ['frozen', 'Object.freeze(RegExp)']]);
// V8 remembers a change of these two for every realm, so they come last.
const species = (attributes) => `Object.defineProperty(RegExp, Symbol.species, ${attributes})`;
table('species', [
  ['value', species('{ value: RegExp }')], ['getter', species('{ get() { return this; } }')], ['setter', species('{ set() {} }')],
  ['enumerable', species('{ enumerable: true }')], ['constant', species('{ configurable: false }')], ['gone', 'delete RegExp[Symbol.species]'],
]);
table('constructor', [
  ['value', 'RegExp.prototype.constructor = undefined'], ['getter', define('{ get: () => RegExp }')],
  ['enumerable', define('{ enumerable: true }')], ['constant', define('{ writable: false }')], ['gone', 'delete object[key]'],
].map(([name, change]) => [name, `const object = RegExp.prototype, key = 'constructor'; ${change}`]));
/* v8:
"as they were: split: nothing; replace: none"
"another getter: split: none; replace: none"
"a setter: split: none; replace: none"
"another value: split: compile test toString Symbol.match Symbol.matchAll Symbol.replace Symbol.search Symbol.split; replace: none"
"an accessor: split: none; replace: none"
"not writable: split: none; replace: none"
"enumerable: split: none; replace: none"
"not configurable: split: none; replace: none"
"gone: split: none; replace: none"
"RegExp.prototype: split: element; replace: none"
"others: split: RegExp Object.prototype String.prototype String[split] String[replace] Object[split] Object[replace] String[match] inherits; replace: none"
"of its own: split: element compiled called; replace: none"
"RegExp: split: sealed frozen; replace: none"
"species: split: none; replace: none"
"constructor: split: none; replace: none"
spidermonkey, test262:
"as they were: split: none; replace: none"
"another getter: split: none; replace: none"
"a setter: split: none; replace: none"
"another value: split: none; replace: none"
"an accessor: split: none; replace: none"
"not writable: split: none; replace: none"
"enumerable: split: none; replace: none"
"not configurable: split: none; replace: none"
"gone: split: none; replace: none"
"RegExp.prototype: split: none; replace: none"
"others: split: none; replace: none"
"of its own: split: none; replace: none"
"RegExp: split: none; replace: none"
"species: split: none; replace: none"
"constructor: split: none; replace: none"
javascriptcore:
"as they were: split: nothing; replace: nothing"
"another getter: split: source; replace: source"
"a setter: split: source; replace: source"
"another value: split: compile test toString; replace: compile test toString"
"an accessor: split: compile test toString; replace: compile test toString"
"not writable: split: compile test toString; replace: compile test toString"
"enumerable: split: source compile test toString; replace: source compile test toString"
"not configurable: split: source compile test toString; replace: source compile test toString"
"gone: split: source compile test toString; replace: source compile test toString"
"RegExp.prototype: split: more symbol element constant-element closed inherits; replace: more symbol element constant-element closed inherits"
"others: split: RegExp Object.prototype String.prototype String[replace] Object[replace] String[match]; replace: RegExp Object.prototype String.prototype String[split] Object[split] String[match]"
"of its own: split: constant text compiled called; replace: constant compiled called"
"RegExp: split: none; replace: sealed frozen"
"species: split: none; replace: value getter setter enumerable constant gone"
"constructor: split: none; replace: value getter enumerable constant gone"
*/
