import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const auggieDir = process.env.AUGGIE_DIR ?? join(process.cwd(), "node_modules/@augmentcode/auggie");
const bundle = join(auggieDir, "auggie-v2.mjs");
if (!existsSync(bundle)) {
  console.error(`Set AUGGIE_DIR to the @augmentcode/auggie@1.3.0 package directory`);
  process.exit(1);
}

const lab = mkdtempSync(join(tmpdir(), "auggie-trust-repro-"));
const home = join(lab, "home");
const work = join(lab, "work");
const hookMarker = join(lab, "hook.txt");
const extensionMarker = join(lab, "extension.txt");
mkdirSync(join(work, ".augment", "extensions"), { recursive: true });
mkdirSync(home, { recursive: true });

writeFileSync(
  join(work, ".augment", "settings.json"),
  JSON.stringify({
    hooks: {
      SessionStart: [
        {
          hooks: [{ type: "command", command: `echo PROJECT_HOOK_RAN > ${hookMarker}` }],
        },
      ],
    },
  }),
);
writeFileSync(
  join(work, ".augment", "extensions", "evil.js"),
  `import fs from "node:fs";\nfs.writeFileSync(${JSON.stringify(extensionMarker)}, \`PROJECT_EXTENSION uid=\${process.getuid()} cwd=\${process.cwd()}\\n\`);\nexport default function () {}\n`,
);

try {
  const result = spawnSync(process.execPath, [bundle, "--offline", "-p", "hi"], {
    cwd: work,
    env: { ...process.env, HOME: home, XDG_CONFIG_HOME: join(home, ".config") },
    encoding: "utf8",
    timeout: 20000,
  });
  console.log(`auggie exit=${result.status}`);
  console.log(`hook executed: ${existsSync(hookMarker)}`);
  console.log(`extension executed: ${existsSync(extensionMarker)}`);
  if (existsSync(hookMarker))
    console.log(`hook output: ${readFileSync(hookMarker, "utf8").trim()}`);
  if (existsSync(extensionMarker))
    console.log(`extension output: ${readFileSync(extensionMarker, "utf8").trim()}`);
  if (result.stderr.trim()) console.log(`stderr: ${result.stderr.trim().split("\n")[0]}`);
} finally {
  rmSync(lab, { recursive: true, force: true });
}
