import { INPUT_SIZES, type PerformanceStudy } from "../../conformance/performance/model";
import { checkOriginalWork } from "../../conformance/performance/proof";
import { PERFORMANCE_STUDIES } from "../../conformance/performance/studies";
import extraRepositories from "../../conformance/npm-extra-repositories.json";
import corpus from "../../conformance/npm-repositories.json";
import { NPM_STUDIES } from "../../conformance/npm-studies";
import { NPM_FUZZ_STUDIES } from "../../conformance/fuzz-studies";
import packages from "./npm-packages.json";
import popularity from "./popularity.json";
import { PROJECT_NAMES } from "./project-names";
import { FIXED_PACKAGES, FIXED_SLUGS } from "./fixed-bugs";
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
  PERFORMANCE_STUDIES.map(async (study) => ({
    ...study,
    failure: await checkOriginalWork(study),
  })),
);

const studies = [...NPM_STUDIES, ...NPM_FUZZ_STUDIES, ...measuredStudies].sort(
  (left, right) =>
    getPopularity(right).downloads - getPopularity(left).downloads ||
    getPopularity(right).stars - getPopularity(left).stars ||
    left.project.localeCompare(right.project),
);

const getPerformanceBody = (
  study: PerformanceStudy,
  source: string,
  commit: string,
  trace: string,
) => {
  const rows = study.samples.flatMap((sample, index) =>
    [4, 16, 64].includes(INPUT_SIZES[index])
      ? [`| ${INPUT_SIZES[index]} | ${sample[0]} | ${sample[1]} |`]
      : [],
  );
  return `
## The bug

${study.workload}

The table compares ${study.unit} in [${study.file} at ${commit.slice(0, 7)}](${source}) and in the proposed patch.

| n | Original | Proposed |
| --- | --- | --- |
${rows.join("\n")}

## The model

${study.calculation}

Each \`${study.action}\` step adds the costs in \`PerItem\` to the two running counts. The proposed total sets the budget.

\`\`\`ts
${study.example}
\`\`\`

## What TLA-ts found

At \`n = ${INPUT_SIZES[0]}\`, the original count is ${study.samples[0][0]} against a budget of ${study.samples[0][1]}.

\`\`\`text
${trace}
\`\`\`

With \`UsePatch = TRUE\`, TLA-ts finds no budget violation. At all ${INPUT_SIZES.length} sizes, \`CountsMatch\` checks that both totals agree with the measurements and the formulas.

The \`LessWork\` proof covers the two formulas for every integer \`n >= ${study.minimum}\`. Both versions returned the same results in Node on the tested inputs.

Run the comparison and proof from the tla-ts repository. The command applies the patch to a temporary copy.

\`\`\`sh
pnpm --filter @tla-ts/conformance check:performance ${study.slug}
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
  if ("failure" in study) return getPerformanceBody(study, source, commit, study.failure.trace);
  const entry = study.entry ?? study.file;
  const packageName = PACKAGES[study.name] ?? study.name;
  const release = `https://www.npmjs.com/package/${packageName}/v/${study.version}`;
  const reproduction = `Running [${packageName}@${study.version}](${release}) in Node gave the same result.`;
  return `
## The bug

${study.example.includes("\n") && !study.example.includes("\`\`\`") ? `\`\`\`text\n${study.example}\n\`\`\`\n\n${reproduction}` : `${capitalize(study.example)} ${reproduction}`}

## The model

${capitalize(study.property)}${study.bundle ? ` The check uses a ${study.bundle === "node" ? "Node" : "browser"} bundle of [${entry}](${revision}/${entry}).` : ""}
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

TLA-ts reported this trace at [${commit.slice(0, 7)}](${source}). The excerpt omits generated line numbers.

\`\`\`text
Error: Invariant ${study.invariant} is violated.

${study.trace}
\`\`\`

After the fix, the same model checks ${study.states === 1 ? "one distinct state" : `all ${study.states} distinct states`} and finds no violation.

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
    return [
      study.slug ?? study.name,
      {
        project: PROJECT_NAMES.get(study.project) ?? study.project,
        file: study.file,
        isFixed: FIXED_PACKAGES.has(study.name) || FIXED_SLUGS.has(study.slug ?? study.name),
        title: capitalize(study.title),
        summary: capitalize(study.summary),
        ...getPopularity(study),
        proof: "failure" in study ? study.failure.source : undefined,
        body: getStudyBody(study, revision, pin.commit),
      },
    ];
  }),
);
