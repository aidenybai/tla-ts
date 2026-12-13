import repositories from "../../conformance/npm-repositories.json";
import { NPM_STUDIES } from "../../conformance/npm-studies";
import { TlaConfigError } from "../../tla-ts/src/errors";

export const NPM_BUGS = new Map(
  NPM_STUDIES.map((study) => {
    const pin = repositories.find((entry) => entry.name === study.name);
    if (!pin) throw new TlaConfigError(`Unknown npm package: ${study.name}`);
    const source = `${pin.repository.slice(0, -4)}/blob/${pin.commit}/${study.file}#L${study.line}`;
    return [
      study.name,
      {
        project: study.project,
        title: study.title,
        summary: study.summary,
        body: `
## The bug

${study.example}

## The model

${study.property}${study.isBundled ? ` The check uses a browser bundle of [${study.file}](${source}).` : ""}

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
