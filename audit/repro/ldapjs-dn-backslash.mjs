import { createRequire } from "node:module";

const require = createRequire(new URL("../lib-repro/package.json", import.meta.url));
const { DN } = require("@ldapjs/dn");

const makeDn = (value) => new DN({ rdns: [{ cn: value }] });
const withComma = makeDn("a,b");
const withLiteralBackslash = makeDn("a\\2cb");

console.log('value "a,b"           =>', JSON.stringify(withComma.toString()));
console.log('value "a\\\\2cb"        =>', JSON.stringify(withLiteralBackslash.toString()));
console.log("same serialization    =>", withComma.toString() === withLiteralBackslash.toString());
console.log(
  'reparse "cn=a\\\\2cb"   =>',
  JSON.stringify(DN.fromString("cn=a\\2cb").rdnAt(0).getValue("cn")),
);
console.log(
  'reparse "cn=a\\\\5c2cb" =>',
  JSON.stringify(DN.fromString("cn=a\\5c2cb").rdnAt(0).getValue("cn")),
);
