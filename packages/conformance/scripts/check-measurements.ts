import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import ts from "@typescript/typescript6";
import { TlaConfigError } from "../../tla-ts/src/errors";
import { fileSystem } from "../../tla-ts/src/file-system";
import { INPUTS, MEASURED_STUDIES, type MeasuredStudy } from "../measurements/model";
import { verifyStudy } from "../measurements/proof";
import { fetchNpmRepository, getNpmRepositories } from "./npm-corpus";
import { getStudyRepository, getStudyRevision } from "./study-revision";

interface Workload {
  run: (size: number) => unknown;
  controls: () => unknown;
}

type LoadWorkload = (
  tallyWork: <Value>(value: Value, cost?: number) => Value,
  tallyItems: <Values extends ArrayLike<unknown>>(values: Values) => Values,
) => Workload;

const measure = async (directory: string, study: MeasuredStudy, id: string) => {
  if (study.name === "jstat")
    execFileSync("make", ["-B", "jstat.js"], { cwd: join(directory, "package") });
  const flags = ["build", "workload.ts", "--target=node", "--format=cjs"];
  if (study.name === "valtio") flags.push("--define", "import.meta.env={}");
  const source = execFileSync("bun", flags, {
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
  const readings: unknown[] = [];
  const results: unknown[] = [];
  for (const input of INPUTS[study.kind]) {
    count = 0;
    const output = await workload.run(input);
    if (study.kind === "performance") results.push(output);
    readings.push(study.kind === "performance" ? count : output);
  }
  results.push(await workload.controls());
  count = 0;
  if (study.kind === "performance") results.push(await workload.run(study.minimum));
  return { results, readings, minimumWork: count };
};

const runVersion = async (
  directory: string,
  study: MeasuredStudy,
  version: "original" | "proposed",
  matched: Set<number>,
) => {
  const clean = await measure(directory, study, version);
  if (study.kind === "correctness") return clean;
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
  const counted = await measure(directory, study, `${version}-counted`);
  for (const [path, source] of sources) fileSystem.writeFileSync(path, source);
  if (!isDeepStrictEqual(clean.results, counted.results))
    throw new TlaConfigError(`Instrumentation changed ${study.slug} on ${version}`);
  return counted;
};

const checkStudy = async (directory: string, study: MeasuredStudy) => {
  const matched = new Set<number>();
  fileSystem.writeFileSync(join(directory, "workload.ts"), `${study.example}\n${study.controls}\n`);
  const original = await runVersion(directory, study, "original", matched);
  const patch = { cwd: join(directory, "package"), input: study.patch };
  execFileSync("git", ["apply", "--whitespace=error", "-"], patch);
  const proposed = await runVersion(directory, study, "proposed", matched);
  execFileSync("git", ["apply", "--reverse", "-"], patch);
  if (study.kind === "performance" && matched.size !== study.probes.length)
    throw new TlaConfigError(`An operation counter did not match ${study.slug}`);
  if (!isDeepStrictEqual(original.results, proposed.results))
    throw new TlaConfigError(
      `The proposed patch changed a result that should match for ${study.slug}`,
    );
  if (study.kind === "performance" && original.minimumWork <= proposed.minimumWork)
    throw new TlaConfigError(
      `${study.slug} at n = ${study.minimum} measured ${original.minimumWork} and ${proposed.minimumWork} ${study.unit}. Expected less work at the start of the proof.`,
    );
  for (const [index, sample] of study.samples.entries()) {
    if (original.readings[index] !== sample[0] || proposed.readings[index] !== sample[1])
      throw new TlaConfigError(
        `${study.slug} at n = ${INPUTS[study.kind][index]} measured ${original.readings[index]} and ${proposed.readings[index]} ${study.unit}. Expected ${sample[0]} and ${sample[1]}.`,
      );
  }
  await verifyStudy(study);
};

const category = process.argv[2];
const args = process.argv.slice(3);
const revision = args.includes("--revision") ? getStudyRevision(args) : undefined;
const slugs = new Set(revision ? [revision.slug] : args);
const selected = MEASURED_STUDIES.filter(
  (study) => study.kind === category && (slugs.size === 0 || slugs.has(study.slug)),
);
if (selected.length === 0 || (slugs.size > 0 && selected.length !== slugs.size))
  throw new TlaConfigError(`Usage: check:${category} [study-slug ...]`);

const studies = revision ? selected.map((study) => ({ ...study, ...revision.changes })) : selected;
process.env.TZ = "UTC";
const repositories = [
  ...getNpmRepositories(),
  ...getNpmRepositories(undefined, join(import.meta.dirname, "../npm-extra-repositories.json")),
];
const dependencies = new Map([
  ["@reduxjs/toolkit", ["immer@11.2.14", "redux@5.0.1"]],
  ["@tanstack/table-core", ["@tanstack/store@0.11.2"]],
  ["color", ["color-convert@3.1.3", "color-string@2.1.3"]],
  ["color-convert", ["color-name@2.0.0"]],
  ["d3-array", ["internmap@2.0.3"]],
  ["d3-force", ["d3-dispatch@3.0.1", "d3-quadtree@3.0.2", "d3-timer@3.0.2"]],
  ["d3-geo", ["d3-array@3.2.5"]],
  [
    "d3-scale",
    [
      "d3-array@3.2.5",
      "d3-format@3.1.3",
      "d3-interpolate@3.0.2",
      "d3-time@3.1.1",
      "d3-time-format@4.1.1",
    ],
  ],
  ["d3-shape", ["d3-path@3.1.1"]],
  ["d3-time", ["d3-array@3.2.5"]],
  ["d3-time-format", ["d3-time@3.1.1"]],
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
  ["valtio", ["proxy-compare@3.0.1"]],
]);
const extraFiles = new Map([
  ["chroma-js", ["index.js"]],
  ["d3-force", ["test/collide-test.js"]],
  ["d3-geo", ["test/length-test.js"]],
  ["d3-time-format", ["locale/cs-CZ.json"]],
  ["dayjs", ["test/plugin/isBetween.test.js"]],
  ["jstat", ["Makefile", "test/distribution/kumaraswamy-test.js"]],
  ["mnemonist", ["*.js"]],
  ["semver", ["classes", "internal", "functions"]],
]);
for (const [name, group] of Map.groupBy(studies, (study) => study.name)) {
  const pin = getStudyRepository(repositories, name, revision);
  if (!fileSystem.existsSync(join(pin.directory, ".git"))) await fetchNpmRepository(pin);
  const directory = fileSystem.mkdtempSync(join(tmpdir(), "study-"));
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
    for (const file of extraFiles.get(name) ?? []) roots.add(file);
    if (name !== "tinycolor2") roots.add("package.json");
    execFileSync("git", ["archive", "--output", archive, pin.commit, ...roots], {
      cwd: pin.directory,
    });
    execFileSync("tar", ["-xf", archive], { cwd: source });
    if (name === "complex.js" || name === "fraction.js") {
      const constructor = name === "complex.js" ? "Complex" : "Fraction";
      fileSystem.appendFileSync(join(source, "src", name), `\nexport default ${constructor};\n`);
    }
    for (const study of group) {
      await checkStudy(directory, study);
      console.log(
        `${study.slug}  ${pin.commit}  ${study.file}:${study.line}  ${study.kind === "performance" ? "LessWork" : "Correct"} proved`,
      );
    }
  } finally {
    fileSystem.rmSync(directory, { recursive: true, force: true });
  }
}
