import { spawnSync } from "node:child_process";
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import typescript from "@typescript/typescript6";
import { type GeneratedUnit, getUnitKey } from "../src/generated-code";
import { getBuildId } from "./build-id";

const PACKAGE_DIRECTORY = join(import.meta.dirname, "..");
const STAGE_DIRECTORY = join(PACKAGE_DIRECTORY, ".aot");
const ENTRIES = [
  "cli",
  "parallel-worker",
  "successor-supervisor",
  "successor-worker",
  "typed-tier-worker",
  "sany/standard-data",
  "typescript/spec/host-intl-data",
];
const HOST_FILES = ["js-tla-realm.json", "js-tla-runtime.json", "js-tla-runtime.streams"];
const HOST_DIRECTORY = "typescript/spec";
const LIBRARY_DIRECTORY = "typescript-lib";

const options = parseArgs({
  options: {
    outfile: { type: "string", default: join(PACKAGE_DIRECTORY, "dist-aot/tla") },
    units: { type: "string" },
  },
}).values;

const readUnits = (path: string) => {
  const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
  const units = lines.map((line): GeneratedUnit => JSON.parse(line));
  return new Map(units.map((unit) => [getUnitKey(unit), unit]));
};

const uncommentTypes = (code: string) => code.replace(/\/\*((?:\??:| as) [^*]+)\*\//g, "$1");

const getUnitsModule = (units: ReadonlyMap<string, GeneratedUnit>) => {
  const entries = [...units.values()].map(
    (unit) =>
      `  [${JSON.stringify(getUnitKey(unit))}, (${uncommentTypes(unit.parameters)}) => {\n${uncommentTypes(unit.source)}\n}],`,
  );
  return `import type { int32 } from "bun";
import type { Arena, Cursor, FastEmitContext, HELPERS, Plain, RecPool, WorkerEmitContext } from "./typed-tier-runtime";
export type GeneratedFactory = InstanceType<FunctionConstructor>;
export const compiledUnits: ReadonlyMap<string, GeneratedFactory> = new Map<string, GeneratedFactory>([
${entries.join("\n")}
]);
`;
};

const writeStage = () => {
  const typescriptPath = typescript.sys.getExecutingFilePath();
  const typescriptDirectory = dirname(typescriptPath);
  cpSync(join(PACKAGE_DIRECTORY, "src"), STAGE_DIRECTORY, { recursive: true });
  cpSync(join(PACKAGE_DIRECTORY, "ecmascript"), join(STAGE_DIRECTORY, "ecmascript"), {
    recursive: true,
  });
  for (const name of HOST_FILES) {
    cpSync(join(PACKAGE_DIRECTORY, "dist", name), join(STAGE_DIRECTORY, HOST_DIRECTORY, name));
  }
  cpSync(typescriptDirectory, join(STAGE_DIRECTORY, LIBRARY_DIRECTORY), {
    recursive: true,
    filter: (path) => path === typescriptDirectory || /^lib\..*d\.ts$/.test(basename(path)),
  });
  writeFileSync(
    join(STAGE_DIRECTORY, "embedded-typescript.ts"),
    `import typescript from ${JSON.stringify(typescriptPath)};
typescript.sys.getExecutingFilePath = () =>
  \`\${import.meta.dirname}/${LIBRARY_DIRECTORY}/typescript.js\`;
export default typescript;
export type { Node, SourceFile, ThrowStatement } from ${JSON.stringify(typescriptPath)};
`,
  );
  writeFileSync(
    join(STAGE_DIRECTORY, "tsconfig.json"),
    JSON.stringify({
      extends: "../tsconfig.json",
      include: ["."],
      compilerOptions: {
        noCheck: true,
        paths: { "@typescript/typescript6": ["./embedded-typescript.ts"] },
      },
    }),
  );
  if (options.units !== undefined) {
    writeFileSync(
      join(STAGE_DIRECTORY, "compiled-units.ts"),
      getUnitsModule(readUnits(options.units)),
    );
  }
};

const compile = () => {
  const assets = [
    "ecmascript",
    LIBRARY_DIRECTORY,
    ...HOST_FILES.map((name) => `${HOST_DIRECTORY}/${name}`),
  ];
  const build = spawnSync(
    process.execPath,
    [
      "build",
      "--compile",
      "--aot",
      "--minify",
      "--root=.",
      "--no-compile-autoload-dotenv",
      "--no-compile-autoload-bunfig",
      `--define=__TLA_TS_BUILD_ID__=${JSON.stringify(getBuildId())}`,
      ...assets.map((asset) => `--asset=${asset}`),
      `--outfile=${resolve(options.outfile)}`,
      ...ENTRIES.map((entry) => `./${entry}.ts`),
    ],
    { cwd: STAGE_DIRECTORY, stdio: "inherit" },
  );
  return build.status ?? 1;
};

if (Bun.semver.order(Bun.version, "1.5.1") < 0) {
  console.error(`The native build needs Bun 1.5.1 or its canary, not ${Bun.version}`);
  process.exit(1);
}
rmSync(STAGE_DIRECTORY, { recursive: true, force: true });
try {
  writeStage();
  process.exitCode = compile();
} finally {
  rmSync(STAGE_DIRECTORY, { recursive: true, force: true });
}
