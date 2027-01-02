// mode: strict
log('abc'.split(''), 'a,b'.split(','), ''.split(''));
/* all:
array{ 0: "a" 1: "b" 2: "c" length-e-c: 3 } array{ 0: "a" 1: "b" length-e-c: 2 } array{ length-e-c: 0 }
*/
