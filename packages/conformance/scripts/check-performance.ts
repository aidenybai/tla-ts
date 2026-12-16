import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import ts from "@typescript/typescript6";
import { TlaConfigError } from "../../tla-ts/src/errors";
import { fileSystem } from "../../tla-ts/src/file-system";
import { INPUT_SIZES, type PerformanceStudy } from "../performance/model";
import { verifyWorkModel } from "../performance/proof";
import { PERFORMANCE_STUDIES } from "../performance/studies";
import { fetchNpmRepository, getNpmRepositories } from "./npm-corpus";

interface Workload {
  run: (size: number) => unknown;
  controls?: () => unknown;
}

type LoadWorkload = (
  tallyWork: <Value>(value: Value, cost?: number) => Value,
  tallyItems: <Values extends ArrayLike<unknown>>(values: Values) => Values,
) => Workload;

const measureWork = async (directory: string, study: PerformanceStudy, id: string) => {
  if (study.name === "jstat")
    execFileSync("make", ["jstat.js"], { cwd: join(directory, "package") });
  const source = execFileSync("bun", ["build", "workload.ts", "--target=node", "--format=cjs"], {
    cwd: directory,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  const bundle =
    study.name === "immutable"
      ? ts.transpileModule(source, {
          compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES5 },
        }).outputText
      : source;
  const script = join(directory, `${study.slug}-${id}.cjs`);
  fileSystem.writeFileSync(
    script,
    `module.exports = (tallyWork, tallyItems) => {
    const module = { exports: {} };
    ${bundle}
    return module.exports;
  };\n`,
  );
  const loadWorkload: LoadWorkload = createRequire(import.meta.url)(script);
  let count = 0;
  const workload = loadWorkload(
    (value, cost = 1) => {
      count += cost;
      return value;
    },
    (values) => {
      count += values.length;
      return values;
    },
  );
  const counts: number[] = [];
  const results: unknown[] = [];
  for (const size of INPUT_SIZES) {
    count = 0;
    results.push(await workload.run(size));
    counts.push(count);
  }
  results.push(await workload.controls?.());
  return { results, counts };
};

const runVersion = async (
  directory: string,
  study: PerformanceStudy,
  version: "original" | "proposed",
  matched: Set<number>,
) => {
  const clean = await measureWork(directory, study, version);
  const sources = new Map<string, string>();
  for (const [index, probe] of study.probes.entries()) {
    const path =
      probe[2] === "workload.ts"
        ? join(directory, probe[2])
        : join(directory, "package", probe[2] ?? study.file);
    const source = fileSystem.readFileSync(path, "utf8");
    if (!source.includes(probe[0])) continue;
    matched.add(index);
    if (!sources.has(path)) sources.set(path, source);
    fileSystem.writeFileSync(
      path,
      source.replaceAll(probe[0], () => probe[1]),
    );
  }
  const counted = await measureWork(directory, study, `${version}-counted`);
  for (const [path, source] of sources) fileSystem.writeFileSync(path, source);
  if (!isDeepStrictEqual(clean.results, counted.results))
    throw new TlaConfigError(`Instrumentation changed ${study.slug} on ${version}`);
  return counted;
};

const checkStudy = async (directory: string, study: PerformanceStudy) => {
  const matched = new Set<number>();
  fileSystem.writeFileSync(
    join(directory, "workload.ts"),
    `${study.example}\n${study.controls ?? ""}\n`,
  );
  const original = await runVersion(directory, study, "original", matched);
  const patch = { cwd: join(directory, "package"), input: study.patch };
  execFileSync("git", ["apply", "-"], patch);
  const proposed = await runVersion(directory, study, "proposed", matched);
  execFileSync("git", ["apply", "--reverse", "-"], patch);
  if (matched.size !== study.probes.length)
    throw new TlaConfigError(`An operation counter did not match ${study.slug}`);
  if (!isDeepStrictEqual(original.results, proposed.results))
    throw new TlaConfigError(`The proposed patch changed the result of ${study.slug}`);
  for (const [index, sample] of study.samples.entries()) {
    if (original.counts[index] !== sample[0] || proposed.counts[index] !== sample[1])
      throw new TlaConfigError(
        `${study.slug} at size ${INPUT_SIZES[index]} measured ${original.counts[index]} and ${proposed.counts[index]} ${study.unit}. Expected ${sample[0]} and ${sample[1]}.`,
      );
  }
  await verifyWorkModel(study);
};

const slugs = new Set(process.argv.slice(2));
const studies = PERFORMANCE_STUDIES.filter((study) => slugs.size === 0 || slugs.has(study.slug));
if (slugs.size > 0 && studies.length !== slugs.size)
  throw new TlaConfigError("Usage: check:performance [study-slug ...]");

process.env.TZ = "UTC";
const repositories = [
  ...getNpmRepositories(),
  ...getNpmRepositories(undefined, join(import.meta.dirname, "../npm-extra-repositories.json")),
];
const dependencies = new Map([
  ["@reduxjs/toolkit", ["immer@11.2.14", "redux@5.0.1"]],
  ["d3-array", ["internmap@2.0.3"]],
  [
    "mathjs",
    [
      "complex.js@2.4.2",
      "decimal.js@10.6.0",
      "escape-latex@1.2.0",
      "fraction.js@5.2.1",
      "javascript-natural-sort@0.7.1",
      "seedrandom@3.0.5",
      "tiny-emitter@2.1.0",
      "typed-function@4.2.1",
    ],
  ],
  ["ml-matrix", ["ml-array-rescale@2.0.0", "is-any-array@3.0.0"]],
  ["mnemonist", ["obliterator@2.0.5"]],
  ["rxjs", ["tslib@2.9.1"]],
]);
for (const [name, group] of Map.groupBy(studies, (study) => study.name)) {
  const pin = repositories.find((repository) => repository.packages.includes(name));
  if (!pin) throw new TlaConfigError(`Unknown npm package: ${name}`);
  if (!fileSystem.existsSync(join(pin.directory, ".git"))) await fetchNpmRepository(pin);
  const directory = fileSystem.mkdtempSync(join(tmpdir(), "performance-"));
  try {
    const packages = dependencies.get(name);
    if (packages) {
      fileSystem.writeFileSync(
        join(directory, "package.json"),
        '{"private":true,"type":"module"}\n',
      );
      execFileSync("pnpm", ["add", "--ignore-scripts", ...packages], { cwd: directory });
    }
    const source = join(directory, "package");
    const archive = join(directory, "package.tar");
    fileSystem.mkdirSync(source);
    const roots = new Set(group.map((study) => study.file.split("/")[0]));
    if (name === "jstat") roots.add("Makefile");
    if (name === "chroma-js") roots.add("index.js");
    if (name === "mnemonist") {
      roots.add("bit-vector.js");
      roots.add("utils");
    }
    if (name === "semver") {
      roots.add("classes");
      roots.add("internal");
      roots.add("functions");
    }
    execFileSync("git", ["archive", "--output", archive, pin.commit, "package.json", ...roots], {
      cwd: pin.directory,
    });
    execFileSync("tar", ["-xf", archive], { cwd: source });
    for (const study of group) {
      await checkStudy(directory, study);
      console.log(`${study.slug}  ${pin.commit}  ${study.file}:${study.line}  LessWork proved`);
    }
  } finally {
    fileSystem.rmSync(directory, { recursive: true, force: true });
  }
}
