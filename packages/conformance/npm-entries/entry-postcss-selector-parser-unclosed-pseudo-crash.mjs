import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const builds = process.argv.slice(2);
if (builds.length === 0) builds.push("../postcss-selector-parser-unclosed-pseudo-crash/module.js");

const run = (parser, selector) => {
  try {
    return { ok: true, css: parser().processSync(selector), type: "none", message: "none" };
  } catch (error) {
    return { ok: false, css: undefined, type: error.constructor.name, message: error.message };
  }
};

const detail = (parser, selector) => {
  const result = run(parser, selector);
  if (result.ok) return "ok " + JSON.stringify(result.css);
  return result.type + ": " + result.message;
};

const load = async (specifier) => {
  const mod = await import(specifier);
  return mod.default ?? require(specifier);
};

for (const specifier of builds) {
  const parser = await load(specifier);
  const truncated = run(parser, ":not(");
  const closed = run(parser, ":not(a");
  const leaked = truncated.ok === false && truncated.type === "TypeError";
  const fixed = truncated.ok === false && truncated.message === "Expected a closing parenthesis.";
  const controls =
    run(parser, ".a > .b").css === ".a > .b" &&
    run(parser, ":is(.a, .b)").css === ":is(.a, .b)" &&
    run(parser, '[a="b" i]').css === '[a="b" i]' &&
    run(parser, ":nth-child(2n+1)").css === ":nth-child(2n+1)" &&
    run(parser, ":not(.a, .b)").css === ":not(.a, .b)" &&
    closed.ok === false &&
    closed.type === "Error" &&
    closed.message === "Expected a closing parenthesis.";

  console.log(specifier, ":not( =", detail(parser, ":not("));
  console.log(specifier, ":not(a =", detail(parser, ":not(a"));
  console.log(specifier, JSON.stringify({ leaked: leaked, fixed: fixed, controls: controls }));
}
