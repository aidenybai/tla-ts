import { spawnSync } from "node:child_process";
import { join, sep } from "node:path";
import { TlaConfigError } from "../../tla-ts/src/errors";
import { fileSystem } from "../../tla-ts/src/file-system";
import { prepareRuntime } from "../../tla-ts/src/typescript/spec/prepare";
import { FIXED_PACKAGES, FIXED_SLUGS } from "../../website/scripts/fixed-bugs";
import { WITHDRAWN_SLUGS } from "../../website/scripts/withdrawn-bugs";
import type { Compilation } from "../../website/src/lib/compilation";
import { getJsTlaCompilation } from "../../website/src/lib/js-tla";
import { getSearch } from "../../website/src/lib/search";
import type { BugModelData } from "../../website/src/lib/site-data";
import { NPM_FUZZ_STUDIES } from "../fuzz-studies";
import { NPM_STUDIES } from "../npm-studies";
import {
  fetchNpmRepository,
  getNpmDirectory,
  getNpmRepositories,
  NPM_CHECKER_ARGUMENTS,
  type NpmRepository,
} from "./npm-corpus";
import { buildStudy, checkOutStudy, createStudyDirectory, type StudySources } from "./npm-study";

process.env.TZ = "UTC";

interface ModelStudy extends StudySources {
  slug?: string;
  invariant: string;
}

interface Candidate {
  repository: string;
  commit: string;
  study: ModelStudy;
}

interface Block {
  name: string | undefined;
  offset: number;
  start: number;
  end: number;
}

const BUG_MODELS = join(import.meta.dirname, "../../website/bug-models");
const FEATURED_STUDIES = join(import.meta.dirname, "../featured-studies");
const MOST_STATES = 200;
const MODEL_NAMES = ["Init", "Next", "Spec"];
const MODULE_FRAME = /^(?:-{4}|={4}|EXTENDS\b|VARIABLES?\b)/;
const DEFINITION_NAME = /^(\w+)(?:\(.*\))? ==/;
const NODE = /^(-?\d+) \[label=/;
const EDGE = /^(-?\d+) -> (-?\d+) /;
const TOOLTIP = '",tooltip="';
const TRACE = "Error: The behavior up to this point is:\n";

const isOptionalString = (value: unknown) => value === undefined || typeof value === "string";

const isModelStudy = (value: unknown): value is ModelStudy =>
  typeof value === "object" &&
  value !== null &&
  "name" in value &&
  typeof value.name === "string" &&
  "project" in value &&
  typeof value.project === "string" &&
  "file" in value &&
  typeof value.file === "string" &&
  "model" in value &&
  typeof value.model === "string" &&
  "invariant" in value &&
  typeof value.invariant === "string" &&
  isOptionalString("slug" in value ? value.slug : undefined) &&
  isOptionalString("entry" in value ? value.entry : undefined) &&
  isOptionalString("record" in value ? value.record : undefined) &&
  (!("bundle" in value) || value.bundle === "node" || value.bundle === "browser") &&
  (!("dependencies" in value) ||
    (Array.isArray(value.dependencies) &&
      value.dependencies.every((dependency) => typeof dependency === "string"))) &&
  (!("compile" in value) ||
    (typeof value.compile === "object" &&
      value.compile !== null &&
      "entry" in value.compile &&
      typeof value.compile.entry === "string" &&
      "outDir" in value.compile &&
      typeof value.compile.outDir === "string"));

const isCandidate = (value: unknown): value is Candidate =>
  typeof value === "object" &&
  value !== null &&
  "repository" in value &&
  typeof value.repository === "string" &&
  /^https:\/\/github\.com\/[\w-]+\/[\w-][\w.-]*\.git$/.test(value.repository) &&
  "commit" in value &&
  typeof value.commit === "string" &&
  /^[a-f0-9]{40}$/.test(value.commit) &&
  "study" in value &&
  isModelStudy(value.study);

const getShownLines = (compilation: Compilation) => {
  const lines = compilation.tla.split("\n");
  const blocks: Block[] = [];
  let offset = 0;
  for (let index = 0; index < lines.length; index++) {
    const last = blocks.at(-1);
    if (last && /^\s/.test(lines[index])) last.end = index + 1;
    else
      blocks.push({
        name: DEFINITION_NAME.exec(lines[index])?.[1],
        offset,
        start: index,
        end: index + 1,
      });
    offset += lines[index].length + 1;
  }
  const marked = new Set(compilation.outputMarks.map((mark) => mark.start));
  const named = new Set([...MODEL_NAMES, ...compilation.sourceMarks.map((mark) => mark.name)]);
  const seeds = new Set(
    blocks.filter(
      (block) =>
        MODULE_FRAME.test(lines[block.start]) ||
        marked.has(block.offset) ||
        (block.name !== undefined && named.has(block.name)),
    ),
  );
  const words = new Set(
    [...seeds].flatMap(
      (block) =>
        lines
          .slice(block.start, block.end)
          .join("\n")
          .match(/[A-Za-z]\w*/g) ?? [],
    ),
  );
  const shown = blocks
    .filter((block) => seeds.has(block) || (block.name !== undefined && words.has(block.name)))
    .flatMap((block) => lines.slice(block.start, block.end));
  return {
    tla: shown.join("\n"),
    hiddenLines: lines.filter((line) => line.trim() !== "").length - shown.length,
  };
};

const getGraph = (dump: string) => {
  const lines = dump.split("\n").map((line) => {
    const cut = line.indexOf(TOOLTIP);
    return cut === -1 ? line : `${line.slice(0, cut + 1)}${line.slice(line.lastIndexOf('"') + 1)}`;
  });
  const ids = lines.flatMap((line) => NODE.exec(line)?.[1] ?? []);
  const kept = new Set(ids.slice(0, MOST_STATES));
  return {
    states: ids.length,
    graph: lines
      .filter((line) => {
        const edge = EDGE.exec(line);
        const node = NODE.exec(line);
        return edge ? kept.has(edge[1]) && kept.has(edge[2]) : !node || kept.has(node[1]);
      })
      .join("\n"),
  };
};

const getFailingState = (study: ModelStudy, output: string) => {
  const start = output.indexOf(TRACE);
  if (!output.includes(`Error: Invariant ${study.invariant} is violated.`) || start === -1)
    throw new TlaConfigError(`${study.name} did not violate ${study.invariant}\n${output}`);
  const states = output.slice(start + TRACE.length).split("\n\n");
  let count = 1;
  while (states[count]?.startsWith(`State ${count + 1}: `)) count++;
  return states[count - 1]
    .split("\n")
    .slice(1)
    .map((line) => line.replace(/^\/\\ /, ""))
    .join(", ");
};

const repositories = [
  ...getNpmRepositories(),
  ...getNpmRepositories(undefined, join(import.meta.dirname, "../npm-extra-repositories.json")),
];

const studies = [...NPM_STUDIES, ...NPM_FUZZ_STUDIES];

const getSlug = (study: ModelStudy) => study.slug ?? study.name;

const getCorpusModel = (study: ModelStudy) => {
  const repository = repositories.find((entry) => entry.packages.includes(study.name));
  if (!repository) throw new TlaConfigError(`Unknown npm package: ${study.name}`);
  return { study, repository };
};

const getCandidateModel = (path: string) => {
  const candidate: unknown = JSON.parse(fileSystem.readFileSync(path, "utf8"));
  if (!isCandidate(candidate)) throw new TlaConfigError(`Invalid candidate study: ${path}`);
  const repository: NpmRepository = {
    packages: [candidate.study.name],
    repository: candidate.repository,
    commit: candidate.commit,
    directory: getNpmDirectory(candidate.repository, candidate.commit),
  };
  return { study: candidate.study, repository };
};

const inputs = process.argv.slice(2);
const models =
  inputs.length === 0
    ? [
        ...studies
          .filter(
            (study) =>
              !WITHDRAWN_SLUGS.has(getSlug(study)) &&
              !FIXED_SLUGS.has(getSlug(study)) &&
              !FIXED_PACKAGES.has(study.name),
          )
          .map(getCorpusModel),
        ...fileSystem
          .readdirSync(FEATURED_STUDIES)
          .map((fileName) => getCandidateModel(join(FEATURED_STUDIES, fileName))),
      ]
    : inputs.map((input) => {
        if (input.endsWith(".json")) return getCandidateModel(input);
        const study = studies.find((entry) => getSlug(entry) === input);
        if (!study) throw new TlaConfigError(`Unknown study: ${input}`);
        return getCorpusModel(study);
      });

const runtime = prepareRuntime(join(import.meta.dirname, "../../tla-ts/ecmascript"));
fileSystem.mkdirSync(BUG_MODELS, { recursive: true });

for (const model of models) {
  const study = model.study;
  if (!fileSystem.existsSync(join(model.repository.directory, ".git")))
    await fetchNpmRepository(model.repository);
  const directory = createStudyDirectory();
  try {
    checkOutStudy(study, model.repository, directory);
    buildStudy(study, directory);
    const fileName = join(directory, "model.ts");
    const compiled = getShownLines(getJsTlaCompilation(study.model, fileName, runtime, undefined));
    const dump = join(directory, "states.dot");
    const run = spawnSync(
      process.execPath,
      [...NPM_CHECKER_ARGUMENTS, "-continue", "-dump", "dot,actionlabels", dump, "model.ts"],
      { cwd: directory, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
    );
    const failingState = getFailingState(study, run.stdout);
    const graph = getGraph(fileSystem.readFileSync(dump, "utf8"));
    if (
      !getSearch(graph.graph, failingState, () => undefined).checkedStates.some(
        (state) => state.isFailing,
      )
    )
      throw new TlaConfigError(`${study.name} has no state ${failingState} in its graph`);
    const data: BugModelData = {
      ...compiled,
      tla: compiled.tla.replaceAll(
        JSON.stringify(fileName.replaceAll(sep, "/")).slice(1, -1),
        "model.ts",
      ),
      ...graph,
      failingState,
    };
    fileSystem.writeFileSync(
      join(BUG_MODELS, `${getSlug(study)}.json`),
      `${JSON.stringify(data, undefined, 2)}\n`,
    );
    console.log(
      `${getSlug(study)}  ${compiled.tla.split("\n").length} lines shown, ${compiled.hiddenLines} hidden, ${graph.states} states`,
    );
  } finally {
    fileSystem.rmSync(directory, { recursive: true, force: true });
  }
}
