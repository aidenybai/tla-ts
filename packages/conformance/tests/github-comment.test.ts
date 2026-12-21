import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { fileSystem } from "../../tla-ts/src/file-system";

const STALE =
  "::error file=lib/stale.ts,line=3,title=tla-ts%3A stale::stale returns undefined, outside its return type string%0AArguments: <<<<>>>>";
const INITIALS =
  "::error file=format.ts,line=7,title=tla-ts%3A avatarInitials::avatarInitials throws: TypeError: Cannot read properties of undefined (reading 'toUpperCase')%0AArguments: <<\"\">>";
const BROKEN =
  "::error file=broken.ts,title=tla-ts::tla-ts stops with exit status 255. The job log has its output.";
const PICK =
  '::error file=bad.ts,line=4,title=tla-ts%3A pick::pick returns "", outside its return type "a" | "b"%0AArguments: <<"">>';

describe("the tla-ts action's comment", () => {
  const root = fileSystem.mkdtempSync(join(tmpdir(), "tla-ts-github-comment-"));
  afterAll(() => fileSystem.rmSync(root, { recursive: true, force: true }));

  const getComment = (base: string[], head: string[], headStatus: number) => {
    const directory = fileSystem.mkdtempSync(join(root, "run-"));
    fileSystem.writeFileSync(join(directory, "base.txt"), ["Starting...", ...base, ""].join("\n"));
    fileSystem.writeFileSync(join(directory, "head.txt"), ["Starting...", ...head, ""].join("\n"));
    return execFileSync(
      process.execPath,
      [
        join(import.meta.dirname, "../../../scripts/github-comment.ts"),
        join(directory, "base.txt"),
        join(directory, "head.txt"),
        String(headStatus),
      ],
      { encoding: "utf8" },
    );
  };

  it("sorts the head's failures into new and still failing, and lists what the head fixes", () => {
    expect(getComment([STALE, PICK], [INITIALS, PICK], 10)).toBe(
      `<!-- tla-ts -->

### tla-ts

2 checks fail on this pull request's head.

#### New failures

- \`avatarInitials\` at \`format.ts:7\`

  \`\`\`text
  avatarInitials throws: TypeError: Cannot read properties of undefined (reading 'toUpperCase')
  Arguments: <<"">>
  \`\`\`

#### Still failing

- \`pick\` at \`bad.ts:4\`

  \`\`\`text
  pick returns "", outside its return type "a" | "b"
  Arguments: <<"">>
  \`\`\`

#### Fixed

- \`stale\` at \`lib/stale.ts:3\`

  \`\`\`text
  stale returns undefined, outside its return type string
  Arguments: <<<<>>>>
  \`\`\`
`,
    );
  });

  it("says everything passes where the head passes", () => {
    expect(getComment([STALE], [], 0)).toBe(
      "<!-- tla-ts -->\n\n### tla-ts\n\nEverything passes on this pull request's head.\n\n#### Fixed\n\n- `stale` at `lib/stale.ts:3`\n\n  ```text\n  stale returns undefined, outside its return type string\n  Arguments: <<<<>>>>\n  ```\n",
    );
  });

  it("reports an incomplete check when the head fails without annotations", () => {
    expect(getComment([STALE], ["Error: Missing input TLA+ module."], 1)).toBe(
      "<!-- tla-ts -->\n\n### tla-ts\n\nThe check on this pull request's head stopped with exit status 1. See the job log for details.\n",
    );
  });

  it("lists nothing as fixed where a spec stops on the head", () => {
    expect(getComment([STALE], [BROKEN], 255)).toBe(
      "<!-- tla-ts -->\n\n### tla-ts\n\n1 check fails on this pull request's head.\n\n#### New failures\n\n- `broken.ts`\n\n  ```text\n  tla-ts stops with exit status 255. The job log has its output.\n  ```\n",
    );
  });
});
