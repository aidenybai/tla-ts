import { pathToFileURL } from "node:url";

const modulePath = process.argv[2] || "/tmp/reports/punycode-mailbox-truncation/module.js";
const punycode = (await import(pathToFileURL(modulePath).href)).default;

const controls =
  punycode.toASCII("user@b\u00fccher.com") === "user@xn--bcher-kva.com" &&
  punycode.toASCII("b\u00fccher.com") === "xn--bcher-kva.com" &&
  punycode.toUnicode("xn--bcher-kva.com") === "b\u00fccher.com" &&
  punycode.decode(punycode.encode('"a@b"')) === '"a@b"';

const leaked =
  punycode.toASCII('"a@b"@b\u00fccher.com') !== '"a@b"@xn--bcher-kva.com' ||
  punycode.toUnicode('"a@b"@xn--bcher-kva.com') !== '"a@b"@b\u00fccher.com';

console.log(JSON.stringify({ leaked: leaked, fixed: !leaked, controls: controls }));
