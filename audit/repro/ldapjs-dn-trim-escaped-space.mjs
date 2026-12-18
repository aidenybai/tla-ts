import { createRequire } from "node:module";

const require = createRequire(new URL("../lib-repro/package.json", import.meta.url));
const { DN } = require("@ldapjs/dn");

const escapedLeading = DN.fromString("cn=\\20admin");
const plainLeading = DN.fromString("cn=admin");
const escapedTrailing = DN.fromString("cn=admin\\20");
const escapedNewline = DN.fromString("cn=\\0aadmin\\0a");

console.log("cn=\\20admin    =>", JSON.stringify(escapedLeading.rdnAt(0).getValue("cn")));
console.log("cn=admin      =>", JSON.stringify(plainLeading.rdnAt(0).getValue("cn")));
console.log("equals        =>", escapedLeading.equals(plainLeading));
console.log("cn=admin\\20   =>", JSON.stringify(escapedTrailing.rdnAt(0).getValue("cn")));
console.log("cn=\\0aadmin\\0a =>", JSON.stringify(escapedNewline.rdnAt(0).getValue("cn")));
