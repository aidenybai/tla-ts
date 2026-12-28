---
"tla": patch
---

`tla tlapm` now proves a program that compares an object of the state with an object which the state never holds, such as `Object.prototype` in `lodash-es`. Before, it refused the program or listed each value of the state.
