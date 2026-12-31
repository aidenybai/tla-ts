// Redirects @typescript/typescript6 to TS_SHIM, for both require and import, in this process and its workers.
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
const shim = process.env.TS_SHIM;
const isBuildTool = process.argv.some((argument) => /\bpack\b|js-tla-runtime|build/.test(argument)) || process.argv[1]?.includes("/bin/bun");
if (shim && !isBuildTool) registerHooks({
  resolve(specifier, context, next) {
    const target = { url: pathToFileURL(shim).href, format: "commonjs", shortCircuit: true };
    if (context.parentURL?.includes("/lab/")) return next(specifier, context);
    if (specifier === "@typescript/typescript6") return target;
    const found = next(specifier, context);
    return /@typescript[+/]typescript6[@/]/.test(found.url) && /typescript\.js$|index\.c?js$/.test(found.url) ? target : found;
  },
});
