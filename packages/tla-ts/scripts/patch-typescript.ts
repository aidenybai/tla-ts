import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { Rolldown } from "vite-plus/pack";
import { PatchError } from "./errors";

interface Patch {
  name: string;
  /** Why the patch exists, for whoever moves it to a new TypeScript. */
  reason: string;
  from: string;
  to: string;
}

const LOADER_START = 'var ts = {}; ((module) => {\n"use strict";\n';
const EXPORTS_START = "__export(typescript_exports, {\n";
const EXPORTS_END = "\n});\nmodule.exports = __toCommonJS(typescript_exports);\n";
const LOADER_END = "\n// Annotate the CommonJS export names for ESM import in node:\n";

const EXPORT_HELPER = `  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
`;

/** On a new TypeScript, a patch whose text moved stops the build and says what to keep. tests/unit/typescript-patch.test.ts compares the result with upstream. */
export const PATCHES: readonly Patch[] = [
  {
    name: "drop-symbol-documentation",
    reason:
      "tla never reads the tags of a symbol, and they keep the whole language service in the bundle",
    from: `  let tags = ts_JsDoc_exports.getJsDocTagsFromDeclarations(declarations, checker);
`,
    to: `  let tags = Debug.fail("tla ships TypeScript without the tags of a symbol");
`,
  },
  {
    name: "drop-symbol-comments",
    reason:
      "tla never reads the comments of a symbol, and they keep the whole language service in the bundle",
    from: `  let doc = ts_JsDoc_exports.getJsDocCommentsFromDeclarations(declarations, checker);
`,
    to: `  let doc = Debug.fail("tla ships TypeScript without the comments of a symbol");
`,
  },
  {
    name: "set-parents-without-queues",
    reason:
      "upstream allocates two queues and a list of children for each node whose parent it sets",
    from: `  forEachChildRecursively(rootNode, isJSDocNode(rootNode) ? bindParentToChildIgnoringJSDoc : bindParentToChild);
  return rootNode;
`,
    to: `  const isIgnoringJSDoc = isJSDocNode(rootNode);
  const pending = [rootNode];
  let parent2 = rootNode;
  const visit = (child) => {
    if (incremental && child.parent === parent2) return;
    child.parent = parent2;
    if (!isIgnoringJSDoc) bindJSDoc(child);
    if (child.kind >= 167 /* FirstNode */) pending.push(child);
  };
  while (pending.length !== 0) {
    parent2 = pending.pop();
    forEachChild(parent2, visit);
  }
  return rootNode;
`,
  },
  {
    name: "remember-kinds-with-jsdoc",
    reason: "whether a node can have JSDoc depends only on its kind",
    from: `function canHaveJSDoc(node) {
  switch (node.kind) {
`,
    to: `var jsDocKinds = new Uint8Array(512);
function canHaveJSDoc(node) {
  const known = jsDocKinds[node.kind];
  if (known !== 0) return known === 1;
  const canHave = canKindHaveJSDoc(node);
  jsDocKinds[node.kind] = canHave ? 1 : 2;
  return canHave;
}
function canKindHaveJSDoc(node) {
  switch (node.kind) {
`,
  },
  {
    name: "bind-modules-when-read",
    reason:
      "a checker binds every file, and a module that adds no globals can wait until something reads its symbols",
    from: `function createBinder() {
  var file;
`,
    to: `var pendingBindings = /* @__PURE__ */ new WeakMap();
function canBindLater(file) {
  return !file.locals && !!file.externalModuleIndicator && !file.isDeclarationFile && !file.redirectInfo && !isSourceFileJS(file) && file.moduleAugmentations.length === 0 && file.statements.length !== 0 && file.statements[0].parent === file;
}
function bindSourceFileLater(file, options) {
  if (!pendingBindings.has(file)) pendingBindings.set(file, options);
}
function bindPendingFile(file) {
  const options = pendingBindings.get(file);
  if (options === void 0) return;
  pendingBindings.delete(file);
  bindSourceFile(file, options);
}
function bindFileOfNode(node) {
  if (node === void 0 || node.id) return;
  const file = getSourceFileOfNode(node);
  if (file !== void 0 && !file.locals) bindPendingFile(file);
}
var getUnboundParseTreeNode = getParseTreeNode;
function createBinder() {
  var file;
`,
  },
  {
    name: "bind-the-file-of-a-read-symbol",
    reason:
      "a class accessor binds the file whoever reads its symbol, and an accessor on each file would slow every read of a file",
    from: `var SourceFileObject = class extends NodeObject {
  constructor(kind, pos, end) {
    super(kind, pos, end);
  }
`,
    to: `var SourceFileObject = class extends NodeObject {
  constructor(kind, pos, end) {
    super(kind, pos, end);
    this.boundSymbol = void 0;
  }
  get symbol() {
    if (this.locals === void 0) bindPendingFile(this);
    return this.boundSymbol;
  }
  set symbol(symbol) {
    this.boundSymbol = symbol;
  }
`,
  },
  {
    name: "bind-the-file-of-a-query",
    reason:
      "each public method of the checker gets its node from getParseTreeNode, and the id it gives the node here binds the file",
    from: `function createTypeChecker(host) {
`,
    to: `function createTypeChecker(host) {
  function getParseTreeNode(node, nodeTest) {
    if (node !== void 0 && node.id && !(node.flags & 16 /* Synthesized */)) return node;
    const found = getUnboundParseTreeNode(node, nodeTest);
    if (found !== void 0) getNodeId(found);
    return found;
  }
`,
  },
  {
    name: "bind-the-file-of-a-printed-type",
    reason: "typeToTypeNode takes a node without getParseTreeNode",
    from: `    function withContext2(enclosingDeclaration, flags, internalFlags, tracker, maximumLength, verbosityLevel, cb, out) {
`,
    to: `    function withContext2(enclosingDeclaration, flags, internalFlags, tracker, maximumLength, verbosityLevel, cb, out) {
      bindFileOfNode(enclosingDeclaration);
`,
  },
  {
    name: "bind-the-file-of-a-check",
    reason: "the check of a file reads what binding left on its nodes",
    from: `  function checkSourceFile(node, nodesToCheck) {
`,
    to: `  function checkSourceFile(node, nodesToCheck) {
    bindPendingFile(node);
`,
  },
  {
    name: "bind-the-file-of-an-identified-node",
    reason:
      "a node with an id is then always in a bound file, so a repeated query needs no search for its file",
    from: `function getNodeId(node) {
  if (!node.id) {
`,
    to: `function getNodeId(node) {
  if (!node.id) {
    bindFileOfNode(node);
`,
  },
  {
    name: "bind-the-files-of-an-emit",
    reason: "the emitter reads the locals of a file to choose unique names, without a query",
    from: `  function getEmitResolver(sourceFile, cancellationToken2, skipDiagnostics) {
`,
    to: `  function getEmitResolver(sourceFile, cancellationToken2, skipDiagnostics) {
    for (const file of sourceFile ? [sourceFile] : host.getSourceFiles()) bindPendingFile(file);
`,
  },
  {
    name: "leave-modules-unbound",
    reason: "the checker binds the files that can't wait",
    from: `    for (const file of host.getSourceFiles()) {
      bindSourceFile(file, compilerOptions);
    }
`,
    to: `    for (const file of host.getSourceFiles()) {
      if (canBindLater(file)) bindSourceFileLater(file, compilerOptions);
      else bindSourceFile(file, compilerOptions);
    }
`,
  },
  {
    name: "leave-unbound-modules-out-of-globals",
    reason: "reading the symbol of a waiting file would bind it, and it has no globals to merge",
    from: `      if (file.symbol && file.symbol.globalExports) {
`,
    to: `      if (!pendingBindings.has(file) && file.symbol && file.symbol.globalExports) {
`,
  },
];

const replaceOnce = (source: string, patch: Patch) => {
  const start = source.indexOf(patch.from);
  if (start === -1 || source.includes(patch.from, start + 1)) {
    throw new PatchError(
      `TypeScript's source has ${start === -1 ? "no" : "more than one"} place for the patch ${patch.name}. Read the new source and write the patch again: ${patch.reason}`,
    );
  }
  return source.slice(0, start) + patch.to + source.slice(start + patch.from.length);
};

/** The names of TypeScript that a source file reads, as ts.name, const { name } = ts or getTypeScriptFunction("name"). */
export const listTypeScriptNames = (source: string) => [
  ...Array.from(source.matchAll(/\bts\.([\w$]+)/g), (match) => match[1]),
  ...Array.from(source.matchAll(/^const \{([^}]*)\} = ts;$/gm), (match) =>
    match[1].split(",").map((name) => name.replace(/:.*/s, "").trim()),
  ).flat(),
  ...Array.from(
    source.matchAll(/(?:Reflect\.get\(ts,|getTypeScriptFunction\()\s*"([\w$]+)"/g),
    (match) => match[1],
  ),
];

/** Patches typescript.js and drops all that the given names don't reach. */
export const patchTypeScript = async (
  source: string,
  names: Iterable<string>,
  patches = PATCHES,
) => {
  const patched = [
    {
      name: "loader",
      reason: "Rolldown reads the source as a module",
      from: LOADER_START,
      to: "",
    },
    {
      name: "export-helper",
      reason: "a pure call must return the namespace it fills",
      from: EXPORT_HELPER,
      to: `${EXPORT_HELPER}  return target;\n`,
    },
    ...patches,
  ].reduce(replaceOnce, source);
  const tableStart = patched.indexOf(EXPORTS_START);
  const tableEnd = patched.indexOf(EXPORTS_END, tableStart);
  const end = patched.indexOf(LOADER_END, tableEnd);
  if (tableStart === -1 || tableEnd === -1 || end === -1) {
    throw new PatchError("TypeScript's source no longer lists its exports in one table");
  }
  const table = new Map(
    Array.from(
      patched.slice(tableStart, tableEnd).matchAll(/^ {2}([\w$]+): \(\) => ([\w$]+),?$/gm),
      (match) => [match[1], match[2]],
    ),
  );
  const kept = [...new Set(names)].filter((name) => table.has(name)).toSorted();
  const code = (patched.slice(0, tableStart) + patched.slice(tableEnd + EXPORTS_END.length, end))
    .replace(/^var ([\w$]+) = \{\};\n__export\(\1, \{/gm, "var $1 = /* @__PURE__ */ __export({}, {")
    .replace(
      /^var ([\w$]+);\n\(\(([\w$]+)\) => \{\n([\s\S]*?)^\}\)\(\1 \|\| \(\1 = \{\}\)\);$/gm,
      "var $1 = /* @__PURE__ */ (($2) => {\n$3  return $2;\n})({});",
    )
    .replace(
      /^_(?:TypingsInstallerAdapter|ScriptVersionCache|ProjectService|AutoImportProviderProject)\.\w+ = (?:[^\n]*;|\{\n[\s\S]*?^\};)$/gm,
      "",
    );
  const bundle = await Rolldown.rolldown({
    input: "typescript",
    platform: "node",
    plugins: [
      {
        name: "typescript-source",
        resolveId: (id) => ({ id, external: id !== "typescript" }),
        load: (id) =>
          id === "typescript"
            ? {
                code: `${code}\nexport default {\n${kept.map((name) => `  ${name}: ${table.get(name)}`).join(",\n")}\n};\n`,
                moduleType: "js",
              }
            : null,
      },
    ],
    treeshake: {
      manualPureFunctions: ["registerCodeFix", "registerRefactor"],
      propertyReadSideEffects: false,
    },
  });
  const generated = await bundle.generate({ format: "cjs", exports: "default" });
  return generated.output[0].code;
};

const COMMENTS_AND_INDENTS = /\/\*[\s\S]*?\*\/|^\s*\/\/(?!\/\s*<reference).*$|^\s+/gm;

/** Drops the comments, blank lines and indents of a lib.*.d.ts after its license. */
export const trimLibrary = (text: string) => {
  const licenseEnd = text.indexOf("*/") + 2;
  return `${text.slice(0, licenseEnd)}\n${text.slice(licenseEnd).replace(COMMENTS_AND_INDENTS, "").replace(/^\s+/gm, "")}`;
};

export const getTypeScriptPath = () =>
  createRequire(createRequire(import.meta.url).resolve("@typescript/typescript6")).resolve(
    "@typescript/old",
  );

/** Reads each lib.*.d.ts, trimmed, by its file name. */
export const readLibraries = () => {
  const directory = dirname(getTypeScriptPath());
  return new Map(
    readdirSync(directory)
      .filter((fileName) => /^lib\..*\.d\.ts$/.test(fileName))
      .toSorted()
      .map((fileName) => [fileName, trimLibrary(readFileSync(join(directory, fileName), "utf8"))]),
  );
};

/** Reads typescript.js, patched and cut down to what the source of tla uses. */
export const readPatchedTypeScript = () => {
  const directory = join(import.meta.dirname, "../src");
  return patchTypeScript(
    readFileSync(getTypeScriptPath(), "utf8"),
    readdirSync(directory, { recursive: true, encoding: "utf8" })
      .filter((path) => path.endsWith(".ts"))
      .flatMap((path) => listTypeScriptNames(readFileSync(join(directory, path), "utf8"))),
  );
};
