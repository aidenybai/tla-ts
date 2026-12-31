// not yet: v8, spidermonkey, javascriptcore
// Properties of the built-in objects that no edition has, or that an engine has not (`Math.sumPrecise`). The two of Temporal, which all three
// engines have, are here, too. An `f` is a function, an `a` an accessor, and an `o` any other value.
const sort = (object, name) => {
  const property = Object.getOwnPropertyDescriptor(object, name);
  return property === undefined ? '-' : 'value' in property ? (typeof property.value === 'function' ? 'f' : 'o') : 'a';
};
const sorts = (object, names) => names.map((name) => sort(object, name)).join('');
const numbered = ['$1', '$2', '$3', '$4', '$5', '$6', '$7', '$8', '$9'];
log(sorts(RegExp, numbered), sorts(RegExp, ['$_', 'input', '$&', 'lastMatch', '$+', 'lastParen', '$`', 'leftContext']));
log(sorts(RegExp, ["$'", 'rightContext', '$*', 'multiline']), sorts(Math, ['sumPrecise', 'toSource']));
log(sorts(Error, ['captureStackTrace', 'stackTraceLimit', 'prepareStackTrace']), sorts(Error.prototype, ['stack']));
log([Object, Function, Array, String, Number, Boolean, Date, RegExp, Error].map((f) => sort(f.prototype, 'toSource')).join(''));
log(sort(JSON, 'toSource'), sort(Reflect, 'parse'), sorts(Promise, ['allKeyed', 'allSettledKeyed']), sort(Atomics, 'wake'));
log(sort(FinalizationRegistry.prototype, 'cleanupSome'), sort(Date.prototype, 'toTemporalInstant'));
log(sorts(globalThis, ['InternalError', 'Temporal', 'Intl', 'WebAssembly']), sort(DataView, 'BYTES_PER_ELEMENT'));
log(sort(Object.getPrototypeOf(Iterator.from({ next() {} })), Symbol.toStringTag));
/* v8:
"aaaaaaaaa" "aaaaaaaa"
"aa--" "--"
"fo-" "-"
"---------"
"-" "-" "--" "-"
"-" "f"
"-ooo" "-"
"-"
spidermonkey:
"aaaaaaaaa" "aaaaaaaa"
"aa--" "ff"
"fo-" "a"
"fffffffff"
"f" "f" "ff" "f"
"f" "f"
"fooo" "-"
"-"
javascriptcore:
"aaaaaaaaa" "aaaaaaaa"
"aaaa" "f-"
"fo-" "-"
"---------"
"-" "-" "--" "-"
"-" "f"
"-ooo" "o"
"o"
test262:
"---------" "--------"
"----" "f-"
"---" "-"
"---------"
"-" "-" "--" "-"
"-" "f"
"-o--" "-"
"-"
*/
