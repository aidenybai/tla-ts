// The initializer of a field is in a function of its own, so `await` and `yield` mean nothing special there, whatever
// is around the class (§15.7).
const read = (source) => {
  try { return typeof (0, eval)(source); } catch (error) { return error.name; }
};
log(read('(async () => class { x = await 1; })'), read('(function* () { return class { x = yield 1; }; })'));
log(read('var await = 3; (async () => class { x = await; })'), read('(class { x = await; })'));
/* all:
"SyntaxError" "SyntaxError"
"function" "function"
*/
