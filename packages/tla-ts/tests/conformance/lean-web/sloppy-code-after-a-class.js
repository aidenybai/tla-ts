// parse
// not yet: javascriptcore
// All parts of a class are strict mode code (§11.2.2), and what comes after it is what it was before. JavaScriptCore reads the next token as strict
// code: a number or an escape that only sloppy code can have, or a name.
// also: class A{}010
// also: class A{}08
// also: class A{}'\01'
// also: class A{}static
// also: class A{}implements
// also: a=class{}⏎08
class A { }
08;
/* v8, spidermonkey, test262:
is a program
javascriptcore:
is no program
*/
