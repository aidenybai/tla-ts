// What a WeakMap has for a key is there as long as the key is, and the map (§24.3). What is registered with a held value
// that leads to it never goes, and a symbol goes like an object (§26.2).
var seen = [], first = {}, refs = [], of = {}, maps = [new WeakMap(), new WeakMap()];
var registry = new FinalizationRegistry((held) => { seen.push(typeof held === 'string' ? held : typeof held); });
{
  let last = first;
  for (let i = 0; i < 40; i++) {
    const next = {};
    maps[i % 2].set(last, next);
    refs.push(new WeakRef(next));
    last = next;
  }
  const inItsValue = {}, symbol = Symbol(''), key = {};
  registry.register(inItsValue, { inItsValue });
  registry.register(symbol, 'a symbol');
  registry.register(registry, 'itself');
  maps[0].set(symbol, 1);
  maps[1].set(key, key);
  for (const [name, object] of Object.entries({ inItsValue, symbol, key })) of[name] = new WeakRef(object);
}
const look = () => {
  const names = Object.keys(of).filter((name) => of[name].deref() !== undefined);
  log(refs.filter((ref) => ref.deref() !== undefined).length, names.join(), seen.join());
};
// later
$262.gc();
// later
look();
first = null;
// later
$262.gc();
// later
look();
// Some symbols can not be held weakly, and no object can be held by its own registration.
for (const attempt of [
  () => new WeakRef(Symbol.for('')), () => registry.register(Symbol.for(''), 1), () => maps[0].set(Symbol.for(''), 1),
  () => registry.register({}, 1, Symbol.for('')), () => registry.register(registry, registry),
  () => new WeakRef(Symbol.iterator),
]) {
  try { attempt(); log('allowed'); } catch (error) { log(error.name); }
}
/* all:
40 "inItsValue" "a symbol"
0 "inItsValue" "a symbol"
"TypeError"
"TypeError"
"TypeError"
"TypeError"
"TypeError"
"allowed"
*/
