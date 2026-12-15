import { INPUT_SIZES, type PerformanceStudy } from "../../conformance/performance/model";
import { checkOriginalWork } from "../../conformance/performance/proof";
import { PERFORMANCE_STUDIES } from "../../conformance/performance/studies";
import extraRepositories from "../../conformance/npm-extra-repositories.json";
import corpus from "../../conformance/npm-repositories.json";
import { NPM_STUDIES } from "../../conformance/npm-studies";
import { NPM_FUZZ_STUDIES } from "../../conformance/fuzz-studies";
import popularity from "./popularity.json";
import { FIXED_PACKAGES, FIXED_SLUGS } from "./fixed-bugs";
import { TlaConfigError } from "../../tla-ts/src/errors";

const repositories = [...corpus, ...extraRepositories];

const POPULARITY: Record<string, { downloads: number; stars: number }> = popularity;

const getDownloads = (name: string) => POPULARITY[name]?.downloads ?? 0;

const measuredStudies = await Promise.all(
  PERFORMANCE_STUDIES.map(async (study) => ({
    ...study,
    failure: await checkOriginalWork(study),
  })),
);

const studies = [...NPM_STUDIES, ...NPM_FUZZ_STUDIES, ...measuredStudies].sort(
  (left, right) =>
    getDownloads(right.name) - getDownloads(left.name) ||
    (POPULARITY[right.name]?.stars ?? 0) - (POPULARITY[left.name]?.stars ?? 0) ||
    left.project.localeCompare(right.project),
);

const ADVISORY = /\b(?:CVE-\d{4}-\d+|GHSA(?:-\w{4}){3})\b/;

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

const getStudyBody = (study: (typeof studies)[number], revision: string, commit: string) => {
  const source = `${revision}/${study.file}#L${study.line}`;
  if ("failure" in study) return getPerformanceBody(study, source, commit, study.failure.trace);
  const entry = study.entry ?? study.file;
  const release = `https://www.npmjs.com/package/${study.name}/v/${study.version}`;
  return `
## The bug

${study.example} Running [${study.name}@${study.version}](${release}) in Node gave the same result.

## The model

${study.property}${study.bundle ? ` The check uses a ${study.bundle === "node" ? "Node" : "browser"} bundle of [${entry}](${revision}/${entry}).` : ""}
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

${study.cause}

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
        project: study.project,
        file: study.file,
        isFixed:
          study.name.endsWith("-old") ||
          FIXED_PACKAGES.has(study.name) ||
          FIXED_SLUGS.has(study.slug ?? study.name) ||
          ("cause" in study && ADVISORY.test(study.summary + study.cause)),
        title: study.title,
        summary: study.summary,
        downloads: POPULARITY[study.name]?.downloads ?? 0,
        stars: POPULARITY[study.name]?.stars ?? 0,
        proof: "failure" in study ? study.failure.source : undefined,
        body: getStudyBody(study, revision, pin.commit),
      },
    ];
  }),
);
