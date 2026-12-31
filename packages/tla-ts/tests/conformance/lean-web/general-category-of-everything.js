// not yet: javascriptcore
// `Any`, `ASCII` and `Assigned` are binary properties, and no values of General_Category (§22.2.1.1).
// JavaScriptCore takes them for both.
const read = (source) => { try { return new RegExp(source, 'u').test('a'); } catch (error) { return error.name; } };
for (const name of ['Any', 'ASCII', 'Assigned', 'Ll'])
  log(name, read(`\\p{${name}}`), read(`\\p{gc=${name}}`), read(`\\p{General_Category=${name}}`), read(`\\p{sc=${name}}`));
/* v8, spidermonkey, test262:
"Any" true "SyntaxError" "SyntaxError" "SyntaxError"
"ASCII" true "SyntaxError" "SyntaxError" "SyntaxError"
"Assigned" true "SyntaxError" "SyntaxError" "SyntaxError"
"Ll" true true true "SyntaxError"
javascriptcore:
"Any" true true true "SyntaxError"
"ASCII" true true true "SyntaxError"
"Assigned" true true true "SyntaxError"
"Ll" true true true "SyntaxError"
*/
