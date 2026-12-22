import { availableParallelism } from "node:os";
import { getOption } from "./corpora";
import { createSuite, readSessions, removeSuite, runSession, writeSession } from "./react-sessions";

const filter = getOption("--filter") ?? "";
const mode = process.argv.includes("--development") ? "development" : "production";
const jobs = Number(getOption("--jobs") ?? Math.max(1, Math.floor(availableParallelism() / 3)));
const sessions = readSessions().filter((session) => session.id.startsWith(filter));
if (sessions.length === 0) {
  console.error(`No session starts with ${filter}`);
  process.exit(1);
}

const directory = createSuite();
const waiting = [...sessions];
const failures: string[] = [];
const runNext = async (): Promise<void> => {
  const session = waiting.shift();
  if (session === undefined) return;
  const path = writeSession(directory, session);
  const node = await runSession(path, "node", mode);
  const tlaTs = await runSession(path, "tla-ts", mode);
  const failure =
    node.digest !== session.digests[mode]
      ? "Node's trace isn't the recorded one"
      : tlaTs.digest === undefined
        ? (/"(tla-ts can't[^"]*)"/.exec(tlaTs.output)?.[1] ?? tlaTs.output.trim().slice(-300))
        : tlaTs.digest !== session.digests[mode]
          ? "tla-ts's trace differs"
          : undefined;
  if (failure !== undefined) failures.push(session.id);
  console.log(failure === undefined ? `pass  ${session.id}` : `fail  ${session.id}\n  ${failure}`);
  await runNext();
};
try {
  await Promise.all(Array.from({ length: jobs }, runNext));
} finally {
  removeSuite(directory);
}
console.log(`${sessions.length - failures.length} of ${sessions.length} ${mode} sessions pass`);
if (failures.length > 0) process.exitCode = 1;
