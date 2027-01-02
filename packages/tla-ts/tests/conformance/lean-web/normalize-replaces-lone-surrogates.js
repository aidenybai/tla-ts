// not yet: spidermonkey
// SpiderMonkey puts U+FFFD in the place of a surrogate that stands alone. Unicode's normalization, which §22.1.3.15
// asks for, leaves it as it is.
log('\uD800'.normalize(), 'a\uDC00'.normalize('NFKC'));
/* v8, javascriptcore, test262:
"\ud800" "a\udc00"
spidermonkey:
"�" "a�"
*/
