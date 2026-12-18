import { createRequire } from "node:module";

const require = createRequire(new URL("../lib-repro/package.json", import.meta.url));
const cheerio = require("cheerio");

for (const attributes of [4000, 8000, 16000]) {
  const html = `<div ${Array.from({ length: attributes }, (_, index) => `a${index}="${index}"`).join(" ")}></div>`;
  const started = performance.now();
  const $ = cheerio.load(html);
  const parsed = $("div").attr("a0") === "0";
  console.log(
    `attributes=${attributes}: ${(performance.now() - started).toFixed(1)} ms, parsed=${parsed}`,
  );
}
