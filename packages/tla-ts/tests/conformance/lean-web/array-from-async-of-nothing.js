// mode: strict
Array.fromAsync(0).then((value) => log('fulfilled', value), (error) => log('rejected', error));
/* all:
"fulfilled" array{ length-e-c: 0 }
*/
