// parse
// Parameters and patterns, each in the default value of the one around it, 14 deep. All read it at once. Here it takes 7 s,
// and twice as long with each level more: what is inside of a cover is gone over for the node that covers and again for
// what is covered. 16 levels take 29 s and 800 MB, so 22 are more than a run may take (spec 001 FR10, spec 015 FR17).
(a = [b = (c = [d = (e = [f = (g = [h = (i = [j = (k = [l = (m = [n = 1] = 0) => 0] = 0) => 0] = 0) => 0] = 0) => 0] = 0) => 0] = 0) => 0] = 0) => 0
/* all:
is a program
*/
