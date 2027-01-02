// The only element of an array is neither read nor written by `sort`, as the standard has it after ES2026. With two
// elements, each is.
const watched = (elements) => {
  const seen = [];
  const array = new Proxy(elements, {
    get(target, key) { seen.push(`get ${String(key)}`); return target[key]; },
    has(target, key) { seen.push(`has ${String(key)}`); return key in target; },
    set(target, key, value) { seen.push(`set ${String(key)}`); target[key] = value; return true; },
  });
  Array.prototype.sort.call(array);
  return seen.join();
};
log(watched([3]));
log(watched([3, 1]));
log(Object.freeze([1]).sort().length);
/* all:
"get length"
"get length,has 0,get 0,has 1,get 1,set 0,set 1"
1
*/
