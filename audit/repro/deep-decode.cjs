// decodeReply, both the bundled copy in the lab and the canary copy:
//
//   NODE_PATH=/tmp/opencode/nextlab/node_modules node --conditions=react-server \
//     audit/repro/deep-decode.cjs <react-server-dom-webpack-server.node.production.js> <depth>
const decoder = require(process.argv[2]);
const depth = Number(process.argv[3]);
const label = process.argv[2].includes("canary") ? "canary" : "next-16.5.2";

let payload = "null";
for (let level = 0; level < depth; level += 1) payload = `{"a":${payload}}`;
const body = new FormData();
body.append("0", `[${payload}]`);

(async () => {
  try {
    await decoder.decodeReply(body, {});
    console.log(`${label} depth ${depth}: ok`);
  } catch (error) {
    console.log(
      `${label} depth ${depth}: ${error.constructor.name} ${String(error.message).slice(0, 40)}`,
    );
  }
})();
