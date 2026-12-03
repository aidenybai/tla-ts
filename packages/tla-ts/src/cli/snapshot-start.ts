import { tmpdir } from "node:os";
import { join } from "node:path";
import { setFlagsFromString, startupSnapshot } from "node:v8";
import { fileSystem } from "../file-system";
import { setFingerprintPolynomial } from "../tlc/fingerprint";
import { runCli } from "./run";
import { getWrite, isProgramArgument } from "./shared";

const WARM_SPEC = String.raw`---- MODULE Warm ----
EXTENDS Naturals, Sequences, FiniteSets, TLC
CONSTANT N
VARIABLES pc, queue, seen
vars == <<pc, queue, seen>>
Procs == 1..N
TypeOK == /\ pc \in [Procs -> {"idle", "busy"}]
          /\ queue \in Seq(Procs)
          /\ seen \subseteq Procs
Init == /\ pc = [p \in Procs |-> "idle"]
        /\ queue = <<>>
        /\ seen = {}
Enter(p) == /\ pc[p] = "idle"
            /\ pc' = [pc EXCEPT ![p] = "busy"]
            /\ queue' = Append(queue, p)
            /\ seen' = seen \cup {p}
Leave == /\ queue /= <<>>
         /\ LET p == Head(queue) IN pc' = [pc EXCEPT ![p] = "idle"]
         /\ queue' = Tail(queue)
         /\ UNCHANGED seen
Next == (\E p \in Procs : Enter(p)) \/ Leave
Spec == Init /\ [][Next]_vars /\ WF_vars(Leave)
Inv == Cardinality(seen) <= N /\ \A i \in 1..Len(queue) : pc[queue[i]] = "busy"
Live == \A p \in Procs : pc[p] = "busy" ~> pc[p] = "idle"
====
`;

const WARM_CONFIG = `CONSTANT N = 2
SPECIFICATION Spec
INVARIANT TypeOK Inv
PROPERTY Live
`;

const argv = process.argv;
const cwd = process.cwd();
const warmDirectory = fileSystem.mkdtempSync(join(tmpdir(), "tla-snapshot-"));
fileSystem.writeFileSync(join(warmDirectory, "Warm.tla"), WARM_SPEC);
fileSystem.writeFileSync(join(warmDirectory, "Warm.cfg"), WARM_CONFIG);
process.chdir(warmDirectory);
process.argv = [argv[0], argv[1], `-Djava.io.tmpdir=${warmDirectory}`, "tlc2.TLC", "Warm.tla"];
void runCli().then(() => {
  setFingerprintPolynomial(0);
  process.chdir(cwd);
  process.argv = argv;
  process.exitCode = undefined;
  fileSystem.rmSync(warmDirectory, { recursive: true });
  Reflect.deleteProperty(Error, "stackTraceLimit");
  startupSnapshot.setDeserializeMainFunction(() => {
    const args = process.argv.slice(2);
    if (
      args[0] === "tlapm" ||
      args.some(isProgramArgument) ||
      args.some((argument, index) => args[index - 1] === "-workers" && argument !== "1")
    ) {
      // Node aborts a worker thread that loads node:v8 in a process started from a user-land snapshot.
      const plain = process
        .getBuiltinModule("node:child_process")
        .spawnSync(
          process.execPath,
          [
            ...process.execArgv.filter(
              (flag, index) =>
                flag !== "--snapshot-blob" && process.execArgv[index - 1] !== "--snapshot-blob",
            ),
            ...process.argv.slice(1),
          ],
          { stdio: "inherit" },
        );
      if (plain.error !== undefined) throw plain.error;
      if (plain.signal !== null) process.kill(process.pid, plain.signal);
      process.exitCode = plain.status ?? 1;
      return undefined;
    }
    process.stdout.write = getWrite(1);
    process.stderr.write = getWrite(2);
    setFlagsFromString("--no-sparkplug");
    return runCli();
  });
});
