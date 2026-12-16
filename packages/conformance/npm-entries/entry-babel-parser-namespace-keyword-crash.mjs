import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const builds = process.argv.slice(2);
if (builds.length === 0) builds.push("../babel-parser-namespace-keyword-crash/module.js");

const options = { plugins: ["typescript"] };

const outcome = (parser, source) => {
  try {
    parser.parse(source, options);
    return "ok";
  } catch (error) {
    return error instanceof SyntaxError ? "syntax" : "crash";
  }
};

const detail = (parser, source) => {
  try {
    parser.parse(source, options);
    return "ok";
  } catch (error) {
    return error.constructor.name + ": " + error.message;
  }
};

const load = async (specifier) => {
  const mod = await import(specifier);
  if (mod.parse) return mod;
  return require(specifier);
};

for (const specifier of builds) {
  const parser = await load(specifier);
  const leaked = outcome(parser, "namespace if") === "crash";
  const fixed =
    outcome(parser, "namespace if") === "syntax" &&
    outcome(parser, "namespace true {}") === "syntax";
  const controls =
    outcome(parser, "let a = 1") === "ok" &&
    outcome(parser, "namespace a { }") === "ok" &&
    outcome(parser, "namespace a.b { }") === "ok" &&
    outcome(parser, "namespace a { b: c }") === "ok" &&
    outcome(parser, "export namespace a { }") === "syntax" &&
    outcome(parser, "type if") === "syntax" &&
    outcome(parser, "module if") === "syntax" &&
    outcome(parser, "class A { #x = 1 }") === "ok" &&
    outcome(parser, "const a = (x) => x") === "ok";

  console.log(specifier, "namespace if =", detail(parser, "namespace if"));
  console.log(specifier, "namespace true {} =", detail(parser, "namespace true {}"));
  console.log(specifier, JSON.stringify({ leaked: leaked, fixed: fixed, controls: controls }));
}
