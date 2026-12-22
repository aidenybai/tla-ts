import { afterAll, assert, beforeAll, describe, expect, it } from "vite-plus/test";
import {
  createSuite,
  readSessions,
  removeSuite,
  runSession,
  writeSession,
} from "../../scripts/react-sessions";

const SESSIONS = readSessions();

const getSession = (id: string) => {
  const session = SESSIONS.find((candidate) => candidate.id === id);
  assert(session !== undefined, `The suite has no session ${id}`);
  return session;
};

describe("React's conformance sessions", () => {
  let directory: string;
  beforeAll(() => {
    directory = createSuite();
  });
  afterAll(() => removeSuite(directory));

  it.each(["production", "development"] as const)(
    "run in Node to the recorded %s traces",
    async (mode) => {
      for (const session of SESSIONS) {
        const run = await runSession(writeSession(directory, session), "node", mode);
        expect(run.digest, session.id).toBe(session.digests[mode]);
      }
    },
  );

  it.each([
    ["strict-mode-00", "development"],
    ["suspense-02", "production"],
    ["update-queue-16", "production"],
    ["error-boundaries-03", "production"],
  ] as const)("run in JS.tla to the trace of %s in %s", async (id, mode) => {
    const session = getSession(id);
    const run = await runSession(writeSession(directory, session), "tla-ts", mode);
    expect(run.digest, run.output.slice(-500)).toBe(session.digests[mode]);
  });
});
