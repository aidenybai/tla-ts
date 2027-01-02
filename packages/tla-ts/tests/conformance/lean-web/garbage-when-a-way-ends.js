// An object can go when the last way to it ends (§9.9.3): a property is deleted or gets another value, an element is taken
// out, a variable is overwritten, a proxy is revoked, or an async function is done.
var refs = {}, o = {}, array = [], set = new Set(), map = new Map(), variable, proxy, view, promise;
const look = () => log(Object.keys(refs).filter((name) => refs[name].deref() !== undefined).join());
{
  const make = (name) => {
    const object = {};
    refs[name] = new WeakRef(object);
    return object;
  };
  o.deleted = make('deleted');
  o.overwritten = make('overwritten');
  o.redefined = make('redefined');
  o.frozen = Object.freeze(make('frozen'));
  Object.setPrototypeOf(o, make('prototype'));
  array.push(make('shifted'), make('popped'));
  set.add(make('cleared'));
  map.set(1, make('removed'));
  variable = make('variable');
  proxy = Proxy.revocable({}, make('handler'));
  view = new Uint8Array(new ArrayBuffer(8));
  refs.buffer = new WeakRef(view.buffer);
  promise = (async (object) => { await 1; object; })(make('done'));
}
// later
$262.gc();
// later
look();
delete o.deleted;
o.overwritten = 1;
Object.defineProperty(o, 'redefined', { get() {} });
Object.setPrototypeOf(o, null);
array.shift();
array.pop();
set.clear();
map.delete(1);
variable = null;
proxy.revoke();
view = null;
// later
$262.gc();
// later
look();
/* all:
"deleted,overwritten,redefined,frozen,prototype,shifted,popped,cleared,removed,variable,handler,buffer"
"frozen"
*/
