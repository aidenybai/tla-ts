import { createRequire } from "node:module";

const require = createRequire(new URL("../lib-repro/package.json", import.meta.url));
const sax = require("sax");

for (const [name, xml, options] of [
  ["duplicate attribute", '<r a="1" a="2"/>', {}],
  ["duplicate namespace declaration", '<r xmlns:p="u" xmlns:p="v"/>', { xmlns: true }],
]) {
  const parser = sax.parser(true, options);
  const errors = [];
  let element;
  parser.onerror = (error) => errors.push(error.message.split("\n")[0]);
  parser.onopentag = (openTag) => {
    element = openTag;
  };
  parser.write(xml).close();
  console.log(name);
  console.log("  xml     =>", xml);
  console.log("  errors  =>", JSON.stringify(errors));
  console.log("  opentag =>", JSON.stringify(element));
}
