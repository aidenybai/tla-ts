// Next.js decodes a Server Action's multipart reply with decodeReplyFromBusboy,
// the streaming entry point. The same parts, delivered one per chunk, decode to a
// different value than the buffered entry point for the same body.
//
//   LAB=/tmp/opencode/nextlab node --conditions=react-server audit/repro/flight-order.mjs
import { createRequire } from "node:module";
import path from "node:path";

const lab = process.env.LAB ?? "/tmp/opencode/nextlab";
const require = createRequire(path.join(lab, "package.json"));
const RSC = require("next/dist/compiled/react-server-dom-webpack/server.node");
const busboy = require("next/dist/compiled/busboy");

const parts = [
  ["0", '["$K1"]'],
  ["_1_a", "b"],
];
const form = (name, value) =>
  `--B\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`;
const show = (reply) =>
  JSON.stringify(reply.map((arg) => (arg instanceof FormData ? [...arg.entries()] : arg)));

const buffered = new FormData();
for (const [name, value] of parts) buffered.append(name, value);
console.log("decodeReply(FormData)          ", show(await RSC.decodeReply(buffered, {})));

const stream = async (order) => {
  const decoder = busboy({
    headers: { "content-type": "multipart/form-data; boundary=B" },
    defParamCharset: "utf8",
  });
  const done = RSC.decodeReplyFromBusboy(decoder, {}, {});
  // a waiting consumer is what makes the root chunk resolve before later parts arrive
  done.then(() => {});
  for (const [name, value] of order) {
    decoder.write(Buffer.from(form(name, value)));
    await new Promise((resolve) => setImmediate(resolve));
  }
  decoder.end(Buffer.from("--B--\r\n"));
  return show(await done);
};

console.log("decodeReplyFromBusboy, client order", await stream(parts));
console.log("decodeReplyFromBusboy, same parts, reversed", await stream([...parts].reverse()));
