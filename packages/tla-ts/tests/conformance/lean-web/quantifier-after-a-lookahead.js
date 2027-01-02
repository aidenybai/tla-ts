// Annex B lets a quantifier follow a lookahead, without the flags `u` and `v` (§B.1.2.5).
log(/(?=a)*a/.exec('ba').index, /(?!a)?b/.exec('ab').index, /(?=(a))*b/.exec('ab')[1], /(?=(a)){2}a/.exec('a')[1]);
/* all:
1 1 undefined "a"
*/
