import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = process.env.SIMPLE_GIT_DIR ?? process.cwd();
const { simpleGit } = await import(`${root}/node_modules/simple-git/dist/index.mjs`);
const lab = mkdtempSync(join(tmpdir(), "simple-git-repro-"));
const marker = join(lab, "executed");

try {
  const git = simpleGit({ baseDir: lab, strict: true });
  await git.init();

  try {
    await git.cmd`config core.sshCommand ${`touch ${marker} #`}`;
    console.log("without --: unexpectedly succeeded");
  } catch (error) {
    console.log("without -- blocked:", error.name, error.message);
  }

  await git.cmd`config -- ${"core.sshCommand"} ${`touch ${marker} #`}`;
  console.log(
    "with --: write succeeded, stored =",
    (await git.raw(["config", "--get", "core.sshCommand"])).trim(),
  );

  try {
    await git.cmd`fetch ssh://example.invalid/repo`;
  } catch (error) {
    console.log("fetch failure:", String(error.message).split("\n")[0]);
  }

  console.log("command executed:", existsSync(marker));
} finally {
  rmSync(lab, { recursive: true, force: true });
}
