// Two importers in one folder ask for "./x". a.ts must get x.ts, and b.js must get x.js, as tla resolves them.
const ROOT = process.env.TS7_ROOT ?? `${process.env.TLA_PACKAGE}/node_modules/typescript`;
const { API } = await import(`${ROOT}/dist/api/sync/api.js`); const { createFileSystem } = await import(`${ROOT}/dist/api/fs.js`);
const texts = new Map([["/v/main.ts", 'import "./a"; import "./b.js";'], ["/v/a.ts", 'import { value } from "./x"; export const fromA = value;'], ["/v/b.js", 'import { value } from "./x"; export const fromB = value;'], ["/v/x.ts", "export const value: number = 1;"], ["/v/x.js", 'export const value = "text";']]);
const options = { module: 99, moduleResolution: 100, target: 99, allowJs: true, checkJs: true, strict: true, noLib: true, types: [], noEmit: true };
const want = { "/v/a.ts": "number", "/v/b.js": "string" };
const check = (label, api, extra, fileSystem) => {
  const program = api.createSnapshot({ ...(fileSystem === undefined ? {} : { fileSystem }), createPrograms: [{ rootFiles: ["/v/main.ts"], compilerOptions: options, options: extra }] }).operation.createdPrograms[0]; const checker = program.getProject().checker;
  const got = Object.keys(want).map((file) => { const source = program.getSourceFile(file); const name = source?.statements[1]?.declarationList.declarations[0].name; return [file, name === undefined ? "missing" : checker.typeToString(checker.getTypeAtLocation(name))]; });
  console.log(`${label.padEnd(58)} ${got.map(([file, type]) => `${file}:${type}`).join("  ")}  ${got.every(([file, type]) => (want[file] === "string" ? /string|"text"/ : /number/).test(type)) ? "RIGHT" : "WRONG"}`);
};
const target = (name, file) => (name === "./x" ? { resolvedFileName: file.endsWith(".js") ? "/v/x.js" : "/v/x.ts" } : { resolvedFileName: name === "./a" ? "/v/a.ts" : "/v/b.js" });
const api = new API({ cwd: "/" }); const files = createFileSystem(texts);
check("typescript/fs, TS's own resolver", api, undefined, files);
const seen = []; check("callback, answers by folder", api, { moduleResolver: api.createModuleResolver(options, { resolveModuleName: (name, directory, mode) => { seen.push([name, directory, mode]); return target(name, directory); } }) }, files);
console.log("  callback arguments:", JSON.stringify(seen)); api.close();
// Order trick: the readFile callback for a file runs before that file's imports resolve. It needs a resolver whose requests can be told apart.
for (const singleThreaded of [true, false]) { const order = []; let last; const fs = { readFile: (path) => { const text = texts.get(path); if (text !== undefined) { last = path; order.push(`read ${path}`); } return text; }, fileExists: (path) => texts.has(path), directoryExists: (path) => path === "/" || path === "/v", getAccessibleEntries: (path) => ({ files: path === "/v" ? [...texts.keys()].map((file) => file.slice(3)) : [], directories: path === "/" ? ["v"] : [] }), realpath: (path) => path, stat: () => undefined, writeFile: () => {}, removeFile: () => {} };
  const inner = new API({ cwd: "/", fs }); Object.assign(options, { singleThreaded }); check(`read order trick, singleThreaded: ${singleThreaded}`, inner, { moduleResolver: inner.createModuleResolver(options, { resolveModuleName: (name) => { order.push(`resolve ${name} for ${last}`); return target(name, last ?? ""); } }) }); console.log("  ", order.join("; ")); inner.close(); }
delete options.singleThreaded;
// Alias trick: each importer that disagrees with its folder gets its own folder in the virtual filesystem, and the client maps the names back.
{ const moved = new Map(texts); moved.delete("/v/b.js"); moved.set("/v/~b.js/b.js", texts.get("/v/b.js")); const inner = new API({ cwd: "/" });
  const entries = [["./a", "/v", "/v/a.ts"], ["./b.js", "/v", "/v/~b.js/b.js"], ["./x", "/v", "/v/x.ts"], ["./x", "/v/~b.js", "/v/x.js"]].map(([moduleName, containingDirectory, resolvedFileName]) => ({ moduleName, containingDirectory, resolutionMode: 99, result: { resolvedFileName } }));
  want["/v/~b.js/b.js"] = "string"; delete want["/v/b.js"]; check("static answers + own virtual folder per odd importer", inner, { moduleResolver: inner.createModuleResolver(options, { moduleResolutions: { fallback: "unresolved", entries } }) }, createFileSystem(moved)); inner.close(); }
process.exit(0);
