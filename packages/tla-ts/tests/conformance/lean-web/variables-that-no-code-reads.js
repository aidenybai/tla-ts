// not yet: v8, spidermonkey, javascriptcore
// What is live is said by what the rest of the program can do (§9.9.2). A function that has no code to read a variable
// around it can not keep its value; whether an engine sees that is its own business.
var held = {}, refs = {};
const make = (name) => {
  const object = {};
  refs[name] = new WeakRef(object);
  return object;
};
(function () {
  const nobody = make('of nobody'), another = make('of another function'), own = make('of this function');
  held.function = () => own;
  (() => another)();
})();
(function () {
  refs['this around a function'] = new WeakRef(this);
  held.plain = () => 1;
}).call({});
(function () {
  const inside = make('of an eval');
  held.evaluates = (text) => eval(text);
})();
// later
$262.gc();
// later
log(Object.keys(refs).filter((name) => refs[name].deref() !== undefined).join());
/* v8, spidermonkey, javascriptcore:
"of another function,of this function,of an eval"
test262:
"of nobody,of another function,of this function,this around a function,of an eval"
*/
