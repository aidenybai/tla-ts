import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import ts from "@typescript/typescript6";
import { TlaConfigError } from "../../tla-ts/src/errors";
import { fileSystem } from "../../tla-ts/src/file-system";
import type { NpmStudy } from "../npm-studies";
import type { NpmRepository } from "./npm-corpus";

const NPM_ENTRIES = join(import.meta.dirname, "../npm-entries");

export interface StudySources extends Pick<
  NpmStudy,
  "name" | "project" | "file" | "entry" | "dependencies" | "compile" | "bundle" | "record" | "model"
> {}

export const createStudyDirectory = () => fileSystem.mkdtempSync(join(tmpdir(), "npm-study-"));

export const checkOutStudy = (
  study: StudySources,
  repository: NpmRepository,
  directory: string,
) => {
  fileSystem.writeFileSync(join(directory, "package.json"), '{"private":true,"type":"module"}\n');
  const source = join(directory, "package");
  execFileSync("git", ["clone", "--quiet", "--no-checkout", repository.directory, source]);
  execFileSync("git", ["restore", "--source", repository.commit, "--worktree", "--", "."], {
    cwd: source,
  });
  if (study.dependencies)
    execFileSync("pnpm", ["add", "--ignore-scripts", ...study.dependencies], { cwd: directory });
  fileSystem.writeFileSync(join(directory, "model.ts"), study.model);
  for (const fileName of fileSystem.readdirSync(NPM_ENTRIES))
    if (!fileSystem.existsSync(join(source, fileName)))
      fileSystem.copyFileSync(join(NPM_ENTRIES, fileName), join(source, fileName));
};

export const buildStudy = (study: StudySources, directory: string) => {
  const source = join(directory, "package");
  if (study.name === "fast-deep-equal")
    execFileSync(process.execPath, ["build.js"], { cwd: source });
  if (study.name === "tr46")
    for (const script of ["generate-mapping-table.mjs", "generate-regexes.mjs"])
      execFileSync(process.execPath, [join("scripts", script)], { cwd: source });
  if (study.name === "jstat") execFileSync("make", ["jstat.js"], { cwd: source });
  if (study.name === "polished")
    execFileSync(
      process.execPath,
      [
        join(directory, "node_modules/@babel/cli/bin/babel.js"),
        "src",
        "--out-dir",
        "lib",
        "--ignore",
        "**/test/**",
      ],
      {
        cwd: source,
        env: { ...process.env, BABEL_ENV: "cjs", BROWSERSLIST_CONFIG: ".browserlistrc" },
      },
    );
  if (study.compile) {
    const entry = join(source, study.compile.entry);
    const program = ts.createProgram([entry], {
      target: ts.ScriptTarget.ES2018,
      module: ts.ModuleKind.CommonJS,
      moduleResolution: ts.ModuleResolutionKind.Node10,
      noCheck: true,
      types: [],
      resolveJsonModule: true,
      esModuleInterop: false,
      rootDir: dirname(entry),
      outDir: join(source, study.compile.outDir),
    });
    if (program.emit().emitSkipped) throw new TlaConfigError(`Could not compile ${study.project}`);
  }
  if (study.bundle) {
    const output = join(directory, "module.js");
    execFileSync("bun", [
      "build",
      join(source, study.entry ?? study.file),
      `--target=${study.bundle}`,
      ...(study.bundle === "browser"
        ? ["--define=process:undefined", "--define=performance:undefined"]
        : []),
      ...(study.name === "mobx" ? ["--define=__DEV__:false"] : []),
      "--format=esm",
      "--outfile",
      output,
    ]);
    if (study.name === "immutable") {
      const result = ts.transpileModule(fileSystem.readFileSync(output, "utf8"), {
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES5 },
      });
      fileSystem.writeFileSync(output, result.outputText);
    }
  }
  if (study.record) {
    fileSystem.writeFileSync(join(directory, "record.ts"), study.record);
    const outputs = execFileSync(process.execPath, ["record.ts"], {
      cwd: directory,
      encoding: "utf8",
    });
    fileSystem.writeFileSync(
      join(directory, "outputs.ts"),
      `export const outputs = ${outputs.trim()};\n`,
    );
  }
};
