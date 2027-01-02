// not yet: v8, spidermonkey, javascriptcore
// When the loop of a `for-in` changes the prototype of the object, or takes a property away, what it gives from then on is
// open (§14.7.5.9). The semantics asks each object when it gets there, as the standard's example does.
const keys = (object, change) => {
  const seen = [];
  for (const key in object) {
    seen.push(key);
    if (seen.length === 1) change();
  }
  return seen.join();
};
const other = { other: 1 };
const make = () => ({ __proto__: { inherited: 1 }, own: 1, last: 1 });
{ const o = make(); log('another one', keys(o, () => Object.setPrototypeOf(o, other))); }
{ const o = make(); log('none', keys(o, () => Object.setPrototypeOf(o, null))); }
{ const o = { __proto__: null, own: 1, last: 1 }; log('one for none', keys(o, () => Object.setPrototypeOf(o, other))); }
{ const o = make(); log('that of the prototype', keys(o, () => Object.setPrototypeOf(Object.getPrototypeOf(o), other))); }
{ const o = make(); log('a key less', keys(o, () => { delete Object.getPrototypeOf(o).inherited; })); }
{ const o = make(); log('a key more', keys(o, () => { Object.getPrototypeOf(o).late = 1; })); }
{ const o = make(); log('an own key more', keys(o, () => { o.late = 1; })); }
{ const o = make(); log('an own key less', keys(o, () => { delete o.last; })); }
/* v8, javascriptcore:
"another one" "own,last"
"none" "own,last"
"one for none" "own,last"
"that of the prototype" "own,last,inherited"
"a key less" "own,last"
"a key more" "own,last,inherited"
"an own key more" "own,last,inherited"
"an own key less" "own,inherited"
spidermonkey:
"another one" "own,last,inherited"
"none" "own,last,inherited"
"one for none" "own,last"
"that of the prototype" "own,last,inherited"
"a key less" "own,last,inherited"
"a key more" "own,last,inherited"
"an own key more" "own,last,inherited"
"an own key less" "own,inherited"
test262:
"another one" "own,last,other"
"none" "own,last"
"one for none" "own,last,other"
"that of the prototype" "own,last,inherited,other"
"a key less" "own,last"
"a key more" "own,last,inherited,late"
"an own key more" "own,last,inherited"
"an own key less" "own,inherited"
*/
