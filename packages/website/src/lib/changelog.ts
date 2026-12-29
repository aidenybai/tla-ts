import type { ContentBlock } from "./site-data";

interface PullRequest {
  number: string;
  href: string;
}

export interface Change {
  text: string;
  blocks: ContentBlock[];
  author?: string;
  pullRequest?: PullRequest;
}

interface ChangeGroup {
  title: string;
  changes: Change[];
}

export interface Release {
  version: string;
  groups: ChangeGroup[];
}

const CHANGE =
  /^(?:\[#(?<number>\d+)\]\((?<href>[^)]+)\) )?(?:\[`[0-9a-f]+`\]\([^)]+\) )?(?:Thanks \[@(?<author>[^\]]+)\]\([^)]+\)! )?(?:- )?(?<text>.*)/;

const getParts = (markdown: string, mark: string) =>
  markdown
    .split(`\n${mark} `)
    .slice(1)
    .map((part) => {
      const lines = part.split("\n");
      return { head: lines[0], body: `\n${lines.slice(1).join("\n")}` };
    });

export const getReleases = (
  changelog: string,
  getBlocks: (markdown: string) => ContentBlock[],
): Release[] =>
  getParts(changelog, "##").map((release) => ({
    version: release.head,
    groups: getParts(release.body, "###").map((group) => ({
      title: group.head,
      changes: getParts(group.body, "-").map((change) => {
        const groups = CHANGE.exec(change.head)?.groups ?? {};
        return {
          text: groups.text,
          blocks: getBlocks(change.body.replaceAll("\n  ", "\n")),
          author: groups.author,
          pullRequest: groups.number ? { number: groups.number, href: groups.href } : undefined,
        };
      }),
    })),
  }));
