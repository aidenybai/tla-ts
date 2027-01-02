// mode: module
// parse
// not yet: javascriptcore
// Whether a host knows an attribute of an import is asked when the module is loaded (§16.2.1.10, §16.2.1.11), and it
// is a SyntaxError then. JavaScriptCore asks when it parses: it knows `type`, with the value `json`.
// also: import a from''with{a:''}
// also: import''with{a:''}
// also: import*as a from''with{a:''}
// also: import{}from''with{'':''}
// also: export*from''with{a:''}
// also: export{}from''with{a:''}
// also: import a from''with{type:''}
import a from '' with { a: '' };
/* v8, spidermonkey, test262:
is a program
javascriptcore:
is no program
*/
