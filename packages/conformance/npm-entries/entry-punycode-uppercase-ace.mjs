import { pathToFileURL } from "node:url";

const modulePath = process.argv[2] || "/tmp/reports/punycode-uppercase-ace/module.js";
const punycode = (await import(pathToFileURL(modulePath).href)).default;

const controls =
  punycode.toUnicode("xn--bcher-kva.com") === "b\u00fccher.com" &&
  punycode.toUnicode("xn--BCHER-KVA.com") === "b\u00fccher.com" &&
  punycode.decode("BCHER-KVA") === "B\u00fcCHER" &&
  punycode.toASCII("b\u00fccher.com") === "xn--bcher-kva.com" &&
  punycode.toUnicode("example.com") === "example.com";

const leaked =
  punycode.toUnicode("XN--BCHER-KVA.com") !== "b\u00fccher.com" ||
  punycode.toUnicode("Xn--bcher-kva.com") !== "b\u00fccher.com";

console.log(JSON.stringify({ leaked: leaked, fixed: !leaked, controls: controls }));
