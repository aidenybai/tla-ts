// A function in a block has no value, as in strict mode. By ES2026's text it evaluates to ~unused~ (§10.2.11, §16.1.7
// and §19.2.1.3), which is no value that a program can have (DIFFERENCES.md, function-in-a-block-value).
log(eval('1; { function f() { } }'), eval('{ function f() { } }'), eval('switch (1) { case 1: function g() { } }'));
/* all:
1 undefined undefined
*/
