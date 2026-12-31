// JavaScriptCore keeps its own ways of `split` and `replace` (split-after-a-change.js) only while `String.prototype` has the most of its
// methods, whatever these are now. V8 does not look at them.
const without = (key) => $262.createRealm().global.eval(`(() => {
  const { replace, split } = String.prototype;
  delete String.prototype['${key}'];
  const sticky = /b/y;
  sticky.lastIndex = 1;
  return [split.call('\\u{1F600}', /(?!.)/u).length, replace.call('abc', sticky, '-')].join();
})()`);
const groups = new Map();
// SpiderMonkey has one that no standard has.
const others = ['length', 'toSource'];
for (const key of Object.getOwnPropertyNames(String.prototype).filter((key) => !others.includes(key)).sort()) {
  const seen = without(key);
  groups.set(seen, [...groups.get(seen) ?? [], key]);
}
for (const [seen, keys] of [...groups].sort()) log(seen, keys.join(' '));
/* v8:
"2,a-c" "anchor at big blink bold charAt charCodeAt codePointAt concat constructor endsWith fixed fontcolor fontsize includes indexOf isWellFormed italics lastIndexOf link localeCompare match matchAll normalize padEnd padStart repeat replace replaceAll search slice small split startsWith strike sub substr substring sup toLocaleLowerCase toLocaleUpperCase toLowerCase toString toUpperCase toWellFormed trim trimEnd trimLeft trimRight trimStart valueOf"
spidermonkey, test262:
"1,a-c" "anchor at big blink bold charAt charCodeAt codePointAt concat constructor endsWith fixed fontcolor fontsize includes indexOf isWellFormed italics lastIndexOf link localeCompare match matchAll normalize padEnd padStart repeat replace replaceAll search slice small split startsWith strike sub substr substring sup toLocaleLowerCase toLocaleUpperCase toLowerCase toString toUpperCase toWellFormed trim trimEnd trimLeft trimRight trimStart valueOf"
javascriptcore:
"1,a-c" "anchor at big blink bold charAt charCodeAt codePointAt concat endsWith fixed fontcolor fontsize includes indexOf isWellFormed italics lastIndexOf link localeCompare match matchAll normalize padEnd padStart repeat replace replaceAll search slice small split startsWith strike sub substr sup toLocaleLowerCase toLocaleUpperCase toLowerCase toString toUpperCase toWellFormed trim valueOf"
"2,abc" "constructor substring trimEnd trimLeft trimRight trimStart"
*/
