// not yet: v8, javascriptcore
// The value of a script is that of the last of its statements that has one (§14.2.2), so that of one before it can not be
// used. Whether an engine keeps it until then is its own business.
var held = {}, ref;
{
  const object = {};
  ref = new WeakRef(object);
  held.object = object;
}
const take = () => {
  const { object } = held;
  delete held.object;
  return object;
};
// later
take();
$262.gc();
// later
log(ref.deref() !== undefined);
/* v8, javascriptcore:
false
spidermonkey, test262:
true
*/
