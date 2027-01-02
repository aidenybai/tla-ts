import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { basename, extname, join } from "node:path";
import { TlaTypeScriptError } from "../errors";
import { EXIT_STATUS } from "../exit-codes";
import { fileSystem } from "../file-system";
import { buildNative, readUnits, requireNativeBuild } from "../native-build";
import { COMPILE_COMMAND } from "./options";

declare const __TLA_TS_BUILD_ID__: string | undefined;

const BUILD_ID = typeof __TLA_TS_BUILD_ID__ === "string" ? __TLA_TS_BUILD_ID__ : "";
const OUT = "-out";
const SPEC_FILE = /\.(?:tla|[cm]?[jt]sx?)$/;

const record = (args: string[], directory: string) => {
  const path = join(directory, "units.jsonl");
  const check = spawnSync(process.execPath, [...process.execArgv, process.argv[1], ...args], {
    env: { ...process.env, TLA_TS_RECORD_UNITS: path },
    stdio: "inherit",
  });
  if (!fileSystem.existsSync(path)) {
    throw new TlaTypeScriptError(
      `The check generated no code to compile, and exited with ${check.status}`,
    );
  }
  return readUnits(path);
};

export const runCompile = (args: string[]) => {
  const parsed = COMPILE_COMMAND.parse(args);
  const outIndex = args.indexOf(OUT);
  const checkArgs = outIndex === -1 ? args : args.toSpliced(outIndex, 2);
  const spec =
    parsed.positionals.findLast((path) => SPEC_FILE.test(path)) ?? parsed.positionals.at(-1);
  if (spec === undefined || parsed.incomplete !== undefined) {
    throw new TlaTypeScriptError(`Usage: ${COMPILE_COMMAND.usage}`);
  }
  const bun =
    process.env.TLA_TS_BUN ?? (process.versions.bun === undefined ? "bun" : process.execPath);
  requireNativeBuild(bun);
  const outfile = parsed.get(OUT)?.[0] ?? `./tla-${basename(spec, extname(spec))}`;
  const directory = fileSystem.mkdtempSync(join(tmpdir(), "tla-compile-"));
  try {
    const units = record(checkArgs, directory);
    const status = buildNative({ bun, buildId: BUILD_ID, outfile, units, isModelCompiled: true });
    if (status !== 0) throw new TlaTypeScriptError(`bun build exited with ${status}`);
    console.log(`Wrote ${outfile}. Check with ${outfile} ${checkArgs.join(" ")}`);
    return EXIT_STATUS.success;
  } finally {
    fileSystem.rmSync(directory, { recursive: true, force: true });
  }
};
