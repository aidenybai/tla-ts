import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { getReleases } from "../../../website/src/lib/changelog";
import packageJson from "../../package.json";

const REPOSITORY = "https://github.com/aidenybai/tla-ts";
const getParagraph = (text: string) => [{ kind: "paragraph" as const, text: text.trim() }];

describe("the website reads the changelog", () => {
  it("takes the author and pull request of a change out of its text", () => {
    const changelog = `# Changelog

## 0.1.0

### Minor Changes

- [#12](${REPOSITORY}/pull/12) [\`d9e9a7c\`](${REPOSITORY}/commit/d9e9a7c) Thanks [@aidenybai](https://github.com/aidenybai)! - Add \`prove\` - see [#9](${REPOSITORY}/issues/9).

  It runs Z3.

### Patch Changes

- [\`0973501\`](${REPOSITORY}/commit/0973501) Thanks [@aidenybai](https://github.com/aidenybai)! - Start faster.

## 0.0.1

### Patch Changes

- init
`;
    expect(getReleases(changelog, (text) => (text.trim() ? getParagraph(text) : []))).toEqual([
      {
        version: "0.1.0",
        groups: [
          {
            title: "Minor Changes",
            changes: [
              {
                text: `Add \`prove\` - see [#9](${REPOSITORY}/issues/9).`,
                blocks: getParagraph("It runs Z3."),
                author: "aidenybai",
                pullRequest: { number: "12", href: `${REPOSITORY}/pull/12` },
              },
            ],
          },
          {
            title: "Patch Changes",
            changes: [{ text: "Start faster.", blocks: [], author: "aidenybai" }],
          },
        ],
      },
      {
        version: "0.0.1",
        groups: [{ title: "Patch Changes", changes: [{ text: "init", blocks: [] }] }],
      },
    ]);
  });

  it("reads every release of the root changelog, which the package links to", () => {
    const changelog = readFileSync(join(import.meta.dirname, "../../../../CHANGELOG.md"), "utf8");
    const releases = getReleases(changelog, () => []);
    const texts = releases.flatMap((release) =>
      release.groups.flatMap((group) => group.changes.map((change) => change.text)),
    );
    expect(readFileSync(join(import.meta.dirname, "../../CHANGELOG.md"), "utf8")).toBe(changelog);
    expect(releases[0].version).toBe(packageJson.version);
    expect(texts).toHaveLength(changelog.match(/^- /gm)?.length ?? 0);
    expect(texts.filter((text) => text === "" || text.includes("Thanks [@"))).toEqual([]);
  });
});
