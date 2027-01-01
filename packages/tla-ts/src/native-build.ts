import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import typescript from "@typescript/typescript6";
import { isCompiledBinary } from "./compiled-binary";
import { TlaTypeScriptError } from "./errors";
import { fileSystem } from "./file-system";
import { declareFunctions } from "./function-declarations";
import { type GeneratedUnit, getUnitKey } from "./generated-code";

const PACKAGE_DIRECTORY = join(import.meta.dirname, "..");
const MINIMUM_BUN = [1, 5, 0];
const ENTRIES = [
  "cli",
  "parallel-worker",
  "successor-supervisor",
  "successor-worker",
  "typed-tier-worker",
  "sany/standard-data",
  "typescript/spec/host-intl-data",
];
const HOST_FILES = [
  "js-tla-library.json",
  "js-tla-process.json",
  "js-tla-realm.json",
  "js-tla-runtime.json",
  "js-tla-runtime.streams",
];
const HOST_LANGUAGE_DIRECTORY = "typescript";
const HOST_DIRECTORY = `${HOST_LANGUAGE_DIRECTORY}/spec`;
const LIBRARY_DIRECTORY = "typescript-lib";
const ORDER_DIRECTORY = "native-order";
const LANGUAGE_DIRECTORY = "contracts-language";
const LANGUAGE_FILES = ["language.ts", "operators.ts"];

export interface NativeBuildOptions {
  bun: string;
  buildId: string;
  outfile: string;
  units: ReadonlyMap<string, GeneratedUnit>;
  /** Whether the units are all that one model needs. */
  isModelCompiled: boolean;
  /** Whether the executable writes the order in which it runs its code, for a later build. */
  isOrderRecorded?: boolean;
}

export const readUnits = (path: string): Map<string, GeneratedUnit> => {
  const lines = fileSystem.readFileSync(path, "utf8").split("\n").filter(Boolean);
  const units = lines.map((line): GeneratedUnit => JSON.parse(line));
  return new Map(units.map((unit) => [getUnitKey(unit), unit]));
};

const uncommentTypes = (code: string) => code.replace(/\/\*((?:\??:| as) [^*]+)\*\//g, "$1");

const getUnitsModule = (options: NativeBuildOptions) => {
  const entries = [...options.units.values()].map(
    (unit) =>
      `  [${JSON.stringify(getUnitKey(unit))}, (${uncommentTypes(unit.parameters)}) => {\n${uncommentTypes(unit.source)}\n}],`,
  );
  return `import type { int32 } from "bun";
import type { Arena, Cursor, FastEmitContext, HELPERS, Plain, RecPool, WorkerEmitContext } from "./typed-tier-runtime";
export type GeneratedFactory = InstanceType<FunctionConstructor>;
export const compiledUnits: ReadonlyMap<string, GeneratedFactory> = new Map<string, GeneratedFactory>([
${entries.join("\n")}
]);
export const isModelCompiled: boolean = ${options.isModelCompiled};
`;
};

const declareStageFunctions = (source: string) => {
  for (const name of fileSystem.readdirSync(source, { recursive: true, encoding: "utf8" })) {
    const isScript = name.endsWith(".ts") && !name.endsWith(".d.ts");
    if (!isScript || name.startsWith(HOST_LANGUAGE_DIRECTORY)) continue;
    const path = join(source, name);
    const code = fileSystem.readFileSync(path, "utf8");
    const declared = declareFunctions(path, code);
    if (declared !== code) fileSystem.writeFileSync(path, declared);
  }
};

const writeStage = (directory: string, options: NativeBuildOptions) => {
  const source = join(directory, "src");
  const typescriptPath = typescript.sys.getExecutingFilePath();
  const typescriptDirectory = dirname(typescriptPath);
  fileSystem.cpSync(join(PACKAGE_DIRECTORY, "package.json"), join(directory, "package.json"));
  fileSystem.cpSync(join(PACKAGE_DIRECTORY, "src"), source, { recursive: true });
  declareStageFunctions(source);
  fileSystem.cpSync(join(PACKAGE_DIRECTORY, "ecmascript"), join(source, "ecmascript"), {
    recursive: true,
  });
  for (const name of HOST_FILES) {
    fileSystem.cpSync(join(PACKAGE_DIRECTORY, "dist", name), join(source, HOST_DIRECTORY, name));
  }
  fileSystem.cpSync(typescriptDirectory, join(source, LIBRARY_DIRECTORY), {
    recursive: true,
    filter: (path) => path === typescriptDirectory || /^lib\..*d\.ts$/.test(basename(path)),
  });
  for (const name of LANGUAGE_FILES) {
    fileSystem.cpSync(
      join(PACKAGE_DIRECTORY, "src/contracts", name),
      join(source, LANGUAGE_DIRECTORY, name),
    );
  }
  fileSystem.writeFileSync(
    join(source, "embedded-typescript.ts"),
    `import typescript from ${JSON.stringify(typescriptPath)};
typescript.sys.getExecutingFilePath = () =>
  \`\${import.meta.dirname}/${LIBRARY_DIRECTORY}/typescript.js\`;
export default typescript;
export type { Node, SourceFile, ThrowStatement } from ${JSON.stringify(typescriptPath)};
`,
  );
  fileSystem.writeFileSync(
    join(source, "tsconfig.json"),
    JSON.stringify({
      include: ["."],
      compilerOptions: {
        target: "ESNext",
        module: "Preserve",
        moduleResolution: "Bundler",
        esModuleInterop: true,
        resolveJsonModule: true,
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        noCheck: true,
        types: [],
        paths: { "@typescript/typescript6": ["./embedded-typescript.ts"] },
      },
    }),
  );
  fileSystem.writeFileSync(join(source, "compiled-units.ts"), getUnitsModule(options));
  return source;
};

export const requireNativeBuild = (bun: string): void => {
  if (isCompiledBinary()) {
    throw new TlaTypeScriptError("A native tla can't build another: use tla from the npm package");
  }
  const needed = `needs Bun ${MINIMUM_BUN.join(".")} or later`;
  const result = spawnSync(bun, ["--version"], { encoding: "utf8" });
  if (result.status !== 0) {
    throw new TlaTypeScriptError(
      `The native build ${needed}, and ${bun} doesn't run: install it with bun upgrade`,
    );
  }
  const version = result.stdout.trim();
  const parts = version.split(".").map((part) => Number.parseInt(part, 10));
  const different = MINIMUM_BUN.findIndex((minimum, index) => parts[index] !== minimum);
  if (different !== -1 && !(parts[different] > MINIMUM_BUN[different])) {
    throw new TlaTypeScriptError(`The native build ${needed}, not ${version}`);
  }
};

const getOrderFlag = (source: string, options: NativeBuildOptions) => {
  if (options.isOrderRecorded === true) return "--aot-record-order";
  const names = fileSystem.readdirSync(join(source, ORDER_DIRECTORY), { encoding: "utf8" });
  const paths = names.sort().map((name) => `./${ORDER_DIRECTORY}/${name}`);
  return `--aot-order=${paths.join(",")}`;
};

export const buildNative = (options: NativeBuildOptions): number => {
  requireNativeBuild(options.bun);
  const directory = fileSystem.realpathSync(fileSystem.mkdtempSync(join(tmpdir(), "tla-native-")));
  try {
    const assets = [
      "ecmascript",
      LIBRARY_DIRECTORY,
      LANGUAGE_DIRECTORY,
      ...HOST_FILES.map((name) => `${HOST_DIRECTORY}/${name}`),
    ];
    const source = writeStage(directory, options);
    const build = spawnSync(
      options.bun,
      [
        "build",
        "--compile",
        "--aot",
        "--minify",
        getOrderFlag(source, options),
        "--root=.",
        "--no-compile-autoload-dotenv",
        "--no-compile-autoload-bunfig",
        `--define=__TLA_TS_BUILD_ID__=${JSON.stringify(options.buildId)}`,
        "--define=process.env.NODE_ENV=process.env.NODE_ENV",
        ...assets.map((asset) => `--asset=${asset}`),
        `--outfile=${resolve(options.outfile)}`,
        ...ENTRIES.map((entry) => `./${entry}.ts`),
      ],
      { cwd: source, stdio: "inherit" },
    );
    return build.status ?? 1;
  } finally {
    fileSystem.rmSync(directory, { recursive: true, force: true });
  }
};
