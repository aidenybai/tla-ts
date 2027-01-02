// not yet: v8, javascriptcore
// An iterator that is done has nothing more to give, so nobody can get at what it went over (§9.9.2), and at the target of a
// proxy that is revoked neither. Whether an engine keeps them is its own business.
var refs = {}, held = [];
{
  const make = (name) => {
    const object = {};
    refs[name] = new WeakRef(object);
    return object;
  };
  const inAHelper = make('of a helper');
  const proxy = Proxy.revocable(make('of a revoked proxy'), {});
  proxy.revoke();
  held.push(
    [make('of an array')].values(), new Map([[make('of a Map'), 1]]).keys(), new Set([make('of a Set')]).values(),
    [1].values().map(() => inAHelper), 'a'.matchAll(Object.assign(/a/g, { object: make('of matchAll') })),
  );
  for (const iterator of held) for (const value of iterator);
  held.push(proxy);
}
// later
$262.gc();
// later
log(Object.keys(refs).filter((name) => refs[name].deref() !== undefined).join());
/* v8:
"of a helper,of an array"
spidermonkey, test262:
""
javascriptcore:
"of a helper,of a revoked proxy,of an array,of a Map,of a Set"
*/
