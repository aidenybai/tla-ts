import { createRequire } from "node:module";

const require = createRequire(new URL("../lib-repro/package.json", import.meta.url));
const { EqualityFilter, parseString } = require("@ldapjs/filter");

const original = "\u{1f600}";
const filter = new EqualityFilter({ attribute: "cn", value: original });
const text = filter.toString();
const parsed = parseString(text);

console.log("original      =>", original);
console.log("filter string =>", text);
console.log("filter bytes  =>", Buffer.from(text, "utf8").toString("hex"));
console.log("parsed value  =>", parsed.value);
console.log("parsed bytes  =>", Buffer.from(parsed.value, "utf8").toString("hex"));
console.log("round trips   =>", parsed.value === original);
