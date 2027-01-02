import { STUDY_REVISIONS } from "../../conformance/study-revisions";
import { INPUTS, MEASURED_STUDIES } from "../../conformance/measurements/model";
import { checkOriginal } from "../../conformance/measurements/proof";
import extraRepositories from "../../conformance/npm-extra-repositories.json";
import corpus from "../../conformance/npm-repositories.json";
import { NPM_STUDIES } from "../../conformance/npm-studies";
import { NPM_FUZZ_STUDIES } from "../../conformance/fuzz-studies";
import { getInlineParts } from "../src/lib/inline-parts";
import packages from "./npm-packages.json";
import popularity from "./popularity.json";
import { PROJECT_NAMES } from "./project-names";
import { WITHDRAWN_SLUGS } from "./withdrawn-bugs";
import { BUG_CATEGORIES } from "./bug-categories";
import { ARCHIVED_SLUGS, FIXED_PACKAGES, FIXED_SLUGS } from "./fixed-bugs";
import { TlaConfigError } from "../../tla-ts/src/errors";

const repositories = [...corpus, ...extraRepositories];

interface Popularity {
  downloads: number;
  stars: number;
}

export const POPULARITY: Record<string, Popularity | undefined> = popularity;

const getPopularity = (study: { name: string; project: string }) =>
  POPULARITY[study.name] ?? POPULARITY[study.project] ?? { downloads: 0, stars: 0 };

const measuredStudies = await Promise.all(
  MEASURED_STUDIES.map(async (study) => ({
    ...study,
    failure: await checkOriginal(study),
  })),
);

const studies = [...NPM_STUDIES, ...NPM_FUZZ_STUDIES, ...measuredStudies].sort(
  (left, right) =>
    getPopularity(right).downloads - getPopularity(left).downloads ||
    getPopularity(right).stars - getPopularity(left).stars ||
    left.project.localeCompare(right.project),
);

const getMeasuredBody = (
  study: (typeof measuredStudies)[number],
  source: string,
  commit: string,
) => {
  const inputs = INPUTS[study.kind];
  const rows = study.samples.flatMap((sample, index) =>
    study.kind === "correctness" || [4, 16, 64].includes(inputs[index])
      ? [`| ${inputs[index]} | ${sample[0]} | ${sample[1]} |`]
      : [],
  );
  const first = study.failure.first;
  const pair = study.samples[inputs.indexOf(first)];
  const step =
    study.kind === "performance"
      ? `Each \`${study.action}\` step adds the costs in \`PerItem\` to the two running counts. The proposed total sets the budget.`
      : `The \`${study.action}\` step selects an input and compares its recorded result with \`Expected(n)\`. The two sequences hold the results from Node before and after the proposed patch.`;
  const failure =
    study.kind === "performance"
      ? `At \`n = ${first}\`, the original count is ${pair[0]} against a budget of ${pair[1]}.`
      : `The first counterexample uses \`n = ${first}\`. The original result is ${pair[0]}. The model expects ${pair[1]}.`;
  const proof =
    study.kind === "performance"
      ? `With \`UsePatch = TRUE\`, TLA-ts finds no budget violation. At all ${inputs.length} sizes, \`CountsMatch\` checks that both totals agree with the measurements and the formulas.

The \`LessWork\` proof covers the two formulas for every integer \`n >= ${study.minimum}\`. Both versions returned the same results in Node on the tested inputs.`
      : `With \`UsePatch = TRUE\`, all ${inputs.length + 1} states pass \`ResultMatches\`. TLA-ts proves \`Correct\` for the proposed results at every input from 1 through ${inputs.length}.`;
  return `
## The bug

${study.workload}

The table compares ${study.unit} before and after the proposed change to [${study.file} at ${commit.slice(0, 7)}](${source}).

| n | Original | Proposed |
| --- | --- | --- |
${rows.join("\n")}

## The model

${study.calculation}

${step}

\`\`\`ts
${study.example}
\`\`\`

## What TLA-ts found

${failure}

\`\`\`text
${study.failure.trace}
\`\`\`

${proof}

Run the comparison and proof from the [TLA-ts repository](https://github.com/aidenybai/tla-ts). The command applies the patch to a temporary copy.

\`\`\`sh
bun run --cwd packages/conformance check:${study.kind} ${study.slug}
\`\`\`

## The fix

${study.fix}

\`\`\`diff
${study.patch}\`\`\`
`;
};

const PACKAGES: Record<string, string | undefined> = packages;

const capitalize = (text: string) => {
  const word = /^[a-z]+(?=[ ,])/.exec(text)?.[0];
  return word === undefined || text.includes(`\`${word}\``) || text.includes(`${word}(`)
    ? text
    : `${word[0].toUpperCase()}${text.slice(1)}`;
};

const getStudyBody = (study: (typeof studies)[number], revision: string, commit: string) => {
  const source = `${revision}/${study.file}#L${study.line}`;
  if ("failure" in study) return getMeasuredBody(study, source, commit);
  const entry = study.entry ?? study.file;
  const bundle = study.compile
    ? `\`${entry}\`, compiled from [${study.file}](${source})`
    : `[${entry}](${revision}/${entry})`;
  const packageName = PACKAGES[study.name] ?? study.name;
  const release = `https://www.npmjs.com/package/${packageName}/v/${study.version}`;
  const isTextExample =
    study.example.includes("\n") &&
    !study.example.includes("```") &&
    !getInlineParts(study.example).some((part) => part.href);
  const releaseLink = `See [${packageName}@${study.version}](${release}) on npm.`;
  return `
## The bug

${isTextExample ? `\`\`\`text\n${study.example}\n\`\`\`\n\n${releaseLink}` : `${capitalize(study.example)} ${releaseLink}`}

## The model

${capitalize(study.property)}${study.bundle ? ` The check uses a ${study.bundle === "node" ? "Node" : "browser"} bundle of ${bundle}.` : ""}
${
  study.record
    ? `
\`\`\`ts
${study.record}
\`\`\`

The runner saves the JSON as \`outputs\` in \`outputs.ts\`. TLA-ts checks \`${study.invariant}\` against those values.
`
    : ""
}

\`\`\`ts
${study.model}
\`\`\`

## What TLA-ts found

TLA-ts found this violation in [${study.file} at ${commit.slice(0, 7)}](${source}). The trace omits generated line numbers.

\`\`\`text
Error: Invariant ${study.invariant} is violated.

${study.trace}
\`\`\`

With the proposed patch, TLA-ts checked ${study.states === 1 ? "one distinct state" : `all ${study.states} distinct states`} and found no violation.

## The fix

${capitalize(study.cause)}

\`\`\`diff
${study.patch}\`\`\`
`;
};

export const NPM_BUGS = new Map(
  studies.map((study) => {
    const pin = repositories.find((entry) => entry.name === study.name);
    if (!pin) throw new TlaConfigError(`Unknown npm package: ${study.name}`);
    const revision = `${pin.repository.slice(0, -4)}/blob/${pin.commit}`;
    const slug = study.slug ?? study.name;
    const newer = STUDY_REVISIONS.get(slug);
    const short = newer?.commit.slice(0, 7);
    const patch = newer && {
      path: `/patches/${slug}-${short}.patch`,
      source: newer.changes.patch ?? study.patch,
    };
    const body = getStudyBody(study, revision, pin.commit);
    const command = "failure" in study ? study.kind : "npm-studies";
    return [
      slug,
      {
        project: PROJECT_NAMES.get(study.project) ?? study.project,
        file: study.file,
        finder: study.finder ?? "aidenybai",
        isFixed: FIXED_PACKAGES.has(study.name) || FIXED_SLUGS.has(study.slug ?? study.name),
        title: capitalize(study.title),
        summary: capitalize(study.summary),
        ...getPopularity(study),
        category: "failure" in study ? study.kind : undefined,
        proof: "failure" in study ? study.failure.source : undefined,
        patch,
        body: patch
          ? `${body}
## Replay on newer source

[Get the ${study.project} patch for ${short}](${patch.path}). To check that revision before and after the patch, run these commands from the [TLA-ts repository root](https://github.com/aidenybai/tla-ts#development) with Node 26 and Bun.

\`\`\`sh
bun install --frozen-lockfile
bun run --cwd packages/tla-ts build
bun run --cwd packages/conformance check:${command} --revision ${slug}
\`\`\`
`
          : body,
      },
    ];
  }),
);

export const ARCHIVED_NPM_BUGS = new Map(
  [...NPM_BUGS].filter((entry) => ARCHIVED_SLUGS.has(entry[0]) && !WITHDRAWN_SLUGS.has(entry[0])),
);

export const OPEN_NPM_BUGS = Map.groupBy(
  [...NPM_BUGS].filter((entry) => !entry[1].isFixed && !WITHDRAWN_SLUGS.has(entry[0])),
  (entry) =>
    entry[1].proof || BUG_CATEGORIES.has(entry[0])
      ? entry[0]
      : `${entry[1].project}:${entry[1].file}`,
);
