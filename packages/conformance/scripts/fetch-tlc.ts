import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  DETERMINISTIC_ARGUMENTS,
  TLC_ARCHIVE,
  TLC_ARGUMENTS,
  TLC_JAR,
  TLC_JAVA_OPTIONS,
  TLC_RUN_OPTIONS,
} from "./hosts";

const REVISION = "40a7882d69f4d99c29b431d53345417a17812625";

const TRAINING_SPEC = `---- MODULE Training ----
EXTENDS Integers, Sequences, FiniteSets, Bags, TLC
VARIABLE x
ASSUME PrintT(<<SetToBag({1}), [a |-> 1], {1, 2} \\X {3}, SUBSET {1}, "a" \\o "b">>)
Init == x = 0
Next == x' = (x + 1) % 4
Spec == Init /\\ [][Next]_x /\\ WF_x(Next)
TypeOK == x \\in 0..3
Done == <>(x = 3)
====
`;

const getJarRevision = () =>
  spawnSync("unzip", ["-p", TLC_JAR, "META-INF/MANIFEST.MF"], {
    encoding: "utf8",
  }).stdout?.match(/^X-Git-Revision: (\w+)/m)?.[1];

const runStep = (command: string, args: string[], directory: string) => {
  const result = spawnSync(command, args, {
    cwd: directory,
    stdio: ["ignore", "ignore", "inherit"],
  });
  if (result.status === 0) return;
  console.error(`\`${command} ${args.join(" ")}\` failed in ${directory}`);
  process.exit(1);
};

const buildJar = () => {
  const checkout = mkdtempSync(join(tmpdir(), "tlaplus-"));
  const project = join(checkout, "tlatools/org.lamport.tlatools");
  runStep("git", ["init", "--quiet"], checkout);
  runStep(
    "git",
    ["fetch", "--quiet", "--depth", "1", "https://github.com/tlaplus/tlaplus.git", REVISION],
    checkout,
  );
  runStep("git", ["checkout", "--quiet", "FETCH_HEAD"], checkout);
  runStep(
    "ant",
    [
      "-quiet",
      "-f",
      "customBuild.xml",
      "compile",
      "compile-test",
      "dist",
      `-Dgit.revision=${REVISION}`,
      `-Dgit.shortRevision=${REVISION.slice(0, 7)}`,
    ],
    project,
  );
  mkdirSync(dirname(TLC_JAR), { recursive: true });
  copyFileSync(join(project, "dist/tla2tools.jar"), TLC_JAR);
  rmSync(checkout, { recursive: true, force: true });
  console.log(`Wrote ${TLC_JAR}, built from tlaplus ${REVISION.slice(0, 7)}`);
};

if (!existsSync(TLC_JAR) || getJarRevision() !== REVISION) buildJar();

const training = mkdtempSync(join(tmpdir(), "tlc-training-"));
writeFileSync(join(training, "Training.tla"), TRAINING_SPEC);
writeFileSync(
  join(training, "Training.cfg"),
  "SPECIFICATION Spec\nINVARIANT TypeOK\nPROPERTY Done\n",
);
rmSync(TLC_ARCHIVE, { force: true });
runStep(
  "java",
  [
    ...TLC_JAVA_OPTIONS,
    `-XX:ArchiveClassesAtExit=${TLC_ARCHIVE}`,
    `-Djava.io.tmpdir=${training}`,
    "-cp",
    TLC_JAR,
    "tlc2.TLC",
    "-tool",
    ...DETERMINISTIC_ARGUMENTS,
    "-metadir",
    join(training, ".meta"),
    "Training",
  ],
  training,
);
rmSync(training, { recursive: true, force: true });
writeFileSync(
  TLC_ARGUMENTS,
  `${TLC_RUN_OPTIONS.map((option) => JSON.stringify(option)).join("\n")}\n`,
);
