import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { createTlaMono, GEIST_MONO_URL, TLA_MONO_URL } from "./tla-mono/font";

const options = parseArgs({ options: { base: { type: "string" } } }).values;
const font = await createTlaMono(readFileSync(options.base ?? GEIST_MONO_URL));
writeFileSync(TLA_MONO_URL, font);
console.log(`Wrote ${font.length} bytes to public/font/tla-mono.woff2`);
