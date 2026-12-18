import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import ts from "@typescript/typescript6";
import { TlaConfigError } from "../../tla-ts/src/errors";
import { fileSystem } from "../../tla-ts/src/file-system";
import { NPM_FUZZ_STUDIES } from "../fuzz-studies";
import { NPM_STUDIES } from "../npm-studies";
import { checkNpmFile, fetchNpmRepository, getNpmRepositories } from "./npm-corpus";

process.env.TZ = "UTC";

const repositories = [
  ...getNpmRepositories(),
  ...getNpmRepositories(undefined, join(import.meta.dirname, "../npm-extra-repositories.json")),
];

const studies = [...NPM_STUDIES, ...NPM_FUZZ_STUDIES];
const NPM_ENTRIES = join(import.meta.dirname, "../npm-entries");

for (const study of studies) {
  const repository = repositories.find((entry) => entry.packages.includes(study.name));
  if (!repository) throw new TlaConfigError(`Unknown npm package: ${study.name}`);
  if (!fileSystem.existsSync(join(repository.directory, ".git")))
    await fetchNpmRepository(repository);
  const directory = fileSystem.mkdtempSync(join(tmpdir(), "npm-study-"));
  try {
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
    fileSystem.writeFileSync(
      join(directory, "replay.ts"),
      `${study.model}\nawait ${study.action};\nconsole.log(JSON.stringify([${study.observation}, ${study.invariant}()]));\n`,
    );
    for (const isPatched of [false, true]) {
      if (isPatched) execFileSync("git", ["apply", "-"], { cwd: source, input: study.patch });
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
        if (program.emit().emitSkipped)
          throw new TlaConfigError(`Could not compile ${study.project}`);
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
      const replay = execFileSync(process.execPath, ["replay.ts"], {
        cwd: directory,
        encoding: "utf8",
      });
      const expected = JSON.stringify([isPatched ? study.expected : study.actual, isPatched]);
      if (replay.trim() !== expected)
        throw new TlaConfigError(
          `${study.name} returned ${replay.trim()} in Node. Expected ${expected}.`,
        );
      const result = await checkNpmFile(directory, "model.ts");
      const hasExpectedVerdict = isPatched
        ? result.kind === "pass" &&
          result.stdout.includes("Model checking completed. No error has been found.") &&
          result.stdout.includes(`, ${study.states} distinct states found,`)
        : result.kind === "failure" &&
          result.stdout.includes(`Error: Invariant ${study.invariant} is violated.`) &&
          result.stdout
            .replace(/ line \d+, col \d+ to line \d+, col \d+ of module ProgramCode>/, ">")
            .includes(study.trace);
      if (!hasExpectedVerdict)
        throw new TlaConfigError(`${study.name}\n${result.stdout}\n${result.stderr}`);
    }
    console.log(
      `${study.name} ${repository.commit}  ${study.action}  ${study.invariant} failed before and passed after the patch in Node and TLA-ts`,
    );
  } finally {
    fileSystem.rmSync(directory, { recursive: true, force: true });
  }
}
