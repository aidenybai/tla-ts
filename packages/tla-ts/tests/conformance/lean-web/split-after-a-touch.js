// not yet: v8, javascriptcore
// What split-after-a-change.js shows depends in V8 and JavaScriptCore also on what was done before, although every object is
// again as it was: somebody has written the same value, or has taken something away and put it back, or has made an object that
// inherits from the RegExp. V8 also looks at how it keeps the elements of an object, which depends on their indices.
const seen = (change, own = '') => $262.createRealm().global.eval(`(() => {
  const made = (regExp) => { ${own}; return regExp; };
  const again = (object, key) => {
    const old = Object.getOwnPropertyDescriptor(object, key);
    delete object[key];
    Object.defineProperty(object, key, old);
  };
  ${change};
  const sticky = /b/y;
  sticky.lastIndex = 1;
  return ['\\u{1F600}'.split(made(/(?!.)/u)).length, 'abc'.replace(made(sticky), '-')].join();
})()`);
log('nothing', seen(''));
log('the same value', ...['exec', 'test'].map((key) => seen(`RegExp.prototype.${key} = RegExp.prototype.${key}`)));
log('the same attributes', ...['exec', 'flags'].map((key) =>
  seen(`Object.defineProperty(RegExp.prototype, '${key}', { enumerable: false })`)));
log('a method again', ...['Symbol.split', 'Symbol.match', '"exec"'].map((key) => seen(`again(RegExp.prototype, ${key})`)));
log('a getter again', ...['"flags"', '"sticky"', '"source"'].map((key) => seen(`again(RegExp.prototype, ${key})`)));
log('more, and gone', seen('RegExp.prototype.more = 1; delete RegExp.prototype.more'));
log('of a String, and gone', ...['split', 'replace'].map((name) =>
  seen(`String.prototype[Symbol.${name}] = 1; delete String.prototype[Symbol.${name}]`)));
log('inherits, and as before', seen('Object.setPrototypeOf(RegExp.prototype, {}); Object.setPrototypeOf(RegExp.prototype, Object.prototype)'));
log('its own, and gone', seen('', 'regExp.more = 1; delete regExp.more'));
log('its own prototype, and as before', seen('', 'Object.setPrototypeOf(regExp, null); Object.setPrototypeOf(regExp, RegExp.prototype)'));
log('inherited from', seen('', 'Object.create(regExp)'));
log('a far element', seen('RegExp.prototype[5000] = 1'), seen('', 'regExp[5000] = 1'));
// V8 remembers this for every realm.
log('the same constructor', seen('RegExp.prototype.constructor = RegExp.prototype.constructor'), seen(''));
/* v8:
"nothing" "2,a-c"
"the same value" "1,a-c" "2,a-c"
"the same attributes" "2,a-c" "2,a-c"
"a method again" "1,a-c" "1,a-c" "1,a-c"
"a getter again" "1,a-c" "1,a-c" "1,a-c"
"more, and gone" "1,a-c"
"of a String, and gone" "2,a-c" "2,a-c"
"inherits, and as before" "1,a-c"
"its own, and gone" "1,a-c"
"its own prototype, and as before" "2,a-c"
"inherited from" "1,a-c"
"a far element" "1,a-c" "1,a-c"
"the same constructor" "1,a-c" "1,a-c"
spidermonkey, test262:
"nothing" "1,a-c"
"the same value" "1,a-c" "1,a-c"
"the same attributes" "1,a-c" "1,a-c"
"a method again" "1,a-c" "1,a-c" "1,a-c"
"a getter again" "1,a-c" "1,a-c" "1,a-c"
"more, and gone" "1,a-c"
"of a String, and gone" "1,a-c" "1,a-c"
"inherits, and as before" "1,a-c"
"its own, and gone" "1,a-c"
"its own prototype, and as before" "1,a-c"
"inherited from" "1,a-c"
"a far element" "1,a-c" "1,a-c"
"the same constructor" "1,a-c" "1,a-c"
javascriptcore:
"nothing" "2,abc"
"the same value" "1,a-c" "2,abc"
"the same attributes" "1,a-c" "1,a-c"
"a method again" "1,a-c" "1,a-c" "1,a-c"
"a getter again" "1,a-c" "1,a-c" "2,abc"
"more, and gone" "2,abc"
"of a String, and gone" "1,abc" "2,a-c"
"inherits, and as before" "2,abc"
"its own, and gone" "1,a-c"
"its own prototype, and as before" "1,a-c"
"inherited from" "1,a-c"
"a far element" "2,abc" "1,a-c"
"the same constructor" "1,abc" "2,abc"
*/
