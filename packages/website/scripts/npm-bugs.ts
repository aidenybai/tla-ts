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

const studies = [...NPM_STUDIES, ...NPM_FUZZ_STUDIES].sort(
  (left, right) =>
    getDownloads(right.name) - getDownloads(left.name) ||
    (POPULARITY[right.name]?.stars ?? 0) - (POPULARITY[left.name]?.stars ?? 0) ||
    left.project.localeCompare(right.project),
);

const ADVISORY = /\b(?:CVE-\d{4}-\d+|GHSA(?:-\w{4}){3})\b/;

export const NPM_BUGS = new Map(
  studies.map((study) => {
    const pin = repositories.find((entry) => entry.name === study.name);
    if (!pin) throw new TlaConfigError(`Unknown npm package: ${study.name}`);
    const revision = `${pin.repository.slice(0, -4)}/blob/${pin.commit}`;
    const source = `${revision}/${study.file}#L${study.line}`;
    const entry = study.entry ?? study.file;
    const release = `https://www.npmjs.com/package/${study.name}/v/${study.version}`;
    return [
      study.slug ?? study.name,
      {
        project: study.project,
        file: study.file,
        isFixed:
          study.name.endsWith("-old") ||
          FIXED_PACKAGES.has(study.name) ||
          FIXED_SLUGS.has(study.slug ?? study.name) ||
          ADVISORY.test(study.summary + study.cause),
        title: study.title,
        summary: study.summary,
        downloads: POPULARITY[study.name]?.downloads ?? 0,
        stars: POPULARITY[study.name]?.stars ?? 0,
        body: `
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

TLA-ts reported this trace at [${pin.commit.slice(0, 7)}](${source}). The excerpt omits generated line numbers.

\`\`\`text
Error: Invariant ${study.invariant} is violated.

${study.trace}
\`\`\`

After the fix, the same model checks ${study.states === 1 ? "one distinct state" : `all ${study.states} distinct states`} and finds no violation.

## The fix

${study.cause}

\`\`\`diff
${study.patch}\`\`\`
`,
      },
    ];
  }),
);
