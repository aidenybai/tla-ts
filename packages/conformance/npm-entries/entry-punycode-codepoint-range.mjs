import { pathToFileURL } from "node:url";

const modulePath = process.argv[2] || "/tmp/reports/punycode-codepoint-range/module.js";
const punycode = (await import(pathToFileURL(modulePath).href)).default;

const throwsInvalidInput = (label) => {
  try {
    punycode.decode(label);
    return false;
  } catch (error) {
    return error.message === "Invalid input";
  }
};

const controls =
  punycode.decode("bcher-kva") === "b\u00fccher" &&
  punycode.encode("b\u00fccher") === "bcher-kva" &&
  punycode.toUnicode("xn--bcher-kva.com") === "b\u00fccher.com" &&
  throwsInvalidInput("zzzzzzzzz") === true;

const leaked = throwsInvalidInput("v392p") === false;

console.log(JSON.stringify({ leaked: leaked, fixed: !leaked, controls: controls }));
