import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { createStepEngineHarness } from "./step-engine-harness";
import { runCli } from "./typescript-cli-harness";

const harness = createStepEngineHarness();
const checkModel = (source: string) =>
  harness.checkModel(
    `import { TLA } from "tla";\n${source}`,
    "differential",
    undefined,
    undefined,
    {
      config: "CHECK_DEADLOCK FALSE",
    },
  );

const UNDECIDED = "can't tell which way a comparison of times the host's clock gives goes";

const getSession = (now: string, check: string, start = now) => `interface Session {
  startedAt: number;
  requests: number;
}
let session: Session | undefined = undefined;
export const login = () => {
  session ??= { startedAt: ${now}, requests: 0 };
};
export const refresh = () => {
  if (session === undefined || session.requests === 2) return;
  session = { startedAt: ${start}, requests: session.requests + 1 };
};
${check}((before: { session: Session | undefined }) =>
  before.session === undefined || session === undefined || HOLDS);
`;

const NOW = "performance.now()";
const REPLACED = `(performance.now(), ${NOW})`;

describe("compares a time with the one before the step", () => {
  it.each([
    ["Date.now()", "before.session.startedAt === session.startedAt"],
    ["Date.now()", "before.session.startedAt <= session.startedAt"],
    [NOW, "before.session.startedAt === session.startedAt"],
    [NOW, "before.session.startedAt < session.startedAt"],
  ])("and stops where a new read of %s may decide %s", async (now, holds) => {
    const result = await checkModel(getSession(now, "TLA.always").replace("HOLDS", holds));
    expect(result.message).toContain(UNDECIDED);
  });

  it.each([NOW, REPLACED])("and finds that a later %s isn't lower", async (now) => {
    const result = await checkModel(
      getSession(NOW, "TLA.always", now).replace(
        "HOLDS",
        "before.session.startedAt <= session.startedAt && session.startedAt - before.session.startedAt >= 0",
      ),
    );
    expect(result.message).toBeUndefined();
    expect(result.distinct).toBe(4);
  });

  it("and reports a later time that the check wants to be lower", async () => {
    const result = await checkModel(
      getSession(NOW, "TLA.always").replace(
        "HOLDS",
        "before.session.startedAt > session.startedAt",
      ),
    );
    expect(result.status).toBe("liveness-violation");
    expect(result.trace).toHaveLength(3);
  });

  it("and finds a kept time equal", async () => {
    const result = await checkModel(
      getSession("Date.now()", "TLA.always", "session.startedAt").replace(
        "HOLDS",
        "before.session.startedAt === session.startedAt",
      ),
    );
    expect(result.message).toBeUndefined();
    expect(result.distinct).toBe(4);
  });

  it("and stops in a TLA.constraint too", async () => {
    const result = await checkModel(
      getSession("Date.now()", "TLA.constraint").replace(
        "HOLDS",
        "before.session.startedAt === session.startedAt",
      ),
    );
    expect(result.message).toContain(UNDECIDED);
  });

  it("where the step replaces nothing else", async () => {
    const getLast = (holds: string) => `let last: number | undefined = undefined;
export const read = () => {
  last = performance.now();
};
TLA.always((before: { last: number | undefined }) =>
  before.last === undefined || last === undefined || ${holds});
`;
    const kept = await checkModel(getLast("before.last <= last"));
    expect(kept.message).toBeUndefined();
    expect(kept.distinct).toBe(3);
    const lower = await checkModel(getLast("before.last > last"));
    expect(lower.status).toBe("liveness-violation");
  });

  it("where the step swaps two times", async () => {
    const getPair = (holds: string) => `interface Pair {
  left: number;
  right: number;
}
let pair: Pair | undefined = undefined;
export const start = () => {
  pair ??= { left: performance.now(), right: performance.now() };
};
export const swap = () => {
  if (pair !== undefined) pair = { left: pair.right, right: pair.left };
};
TLA.always((before: { pair: Pair | undefined }) =>
  before.pair === undefined || pair === undefined || ${holds});
`;
    const swapped = await checkModel(
      getPair("(before.pair.left === pair.right && before.pair.right === pair.left)"),
    );
    expect(swapped.message).toBeUndefined();
    expect(swapped.distinct).toBe(3);
    const kept = await checkModel(getPair("before.pair.left === pair.left"));
    expect(kept.message).toContain(UNDECIDED);
  });
});

describe("counts a fair step that only replaces a time", () => {
  const getPoll = (otherwise: string) => `let seen: number | undefined = undefined;
let isLate = false;
export const start = () => {
  seen ??= performance.now();
};
export const poll = () => {
  if (seen === undefined || isLate) return;
  const now = performance.now();
  if (now - seen > 100) isLate = true;
  else ${otherwise};
};
TLA.fair(start);
TLA.FAIR(poll);
export const isEventuallyLate = TLA.eventually(() => isLate);
`;

  it.each(["fair", "strongFair"])("under TLA.%s", async (fairness) => {
    const replaced = await checkModel(getPoll("seen = now").replace("FAIR", fairness));
    expect(replaced.status).toBe("liveness-violation");
    const kept = await checkModel(getPoll("return").replace("FAIR", fairness));
    expect(kept.status).toBe("success");
    expect(kept.distinct).toBe(3);
  });

  it("but ends a throttle whose fair action no property needs", async () => {
    const result = await checkModel(`let last = 0;
let runs = 0;
export const call = () => {
  const now = performance.now();
  if (now - last < 100) return;
  last = now;
  runs = (runs + 1) % 3;
};
TLA.fair(call);
export const isInRange = () => runs < 3;
`);
    expect(result.status).toBe("success");
    expect(result.distinct).toBe(4);
  });
});

describe("still ends", () => {
  it("a cache with a check of the state before", async () => {
    const result = await checkModel(`const items = new Map<string, number>();
let hits = 0;
export const set = (key: "a" | "b") => {
  items.set(key, Date.now() + 1000);
};
export const get = (key: "a" | "b") => {
  const until = items.get(key);
  if (until === undefined) return;
  if (Date.now() >= until) items.delete(key);
  else hits = (hits + 1) % 4;
};
TLA.always((before: { hits: number }) => before.hits <= hits || hits === 0);
`);
    expect(result.status).toBe("success");
    expect(result.distinct).toBe(76);
  });

  it("a timeout with fair actions and a liveness property", async () => {
    const result = await checkModel(`let seenAt: number | undefined = undefined;
export const see = () => {
  seenAt = Date.now();
};
export const forget = () => {
  if (seenAt !== undefined && Date.now() - seenAt > 1000) seenAt = undefined;
};
TLA.fair(see);
TLA.fair(forget);
export const isSeen = TLA.eventually(() => seenAt !== undefined);
`);
    expect(result.status).toBe("success");
    expect(result.distinct).toBe(3);
  });
});

describe("compares a time with the one before the step in a run of", () => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-compared-times-"));
  afterAll(() => rmSync(directory, { recursive: true, force: true }));

  const run = (holds: string, options: string) => {
    const source = getSession(NOW, "TLA.always").replace("HOLDS", holds);
    writeFileSync(join(directory, "session.ts"), `import { TLA } from "tla";\n${source}`);
    return runCli(directory, [...options.split(" "), "-noGenerateSpecTE", "session.ts"]);
  };
  const LOWER = "before.session.startedAt > session.startedAt";

  it("a file that exports the check of another", () => {
    run(LOWER, "-workers 1");
    writeFileSync(join(directory, "main.ts"), 'export * from "./session.ts";\n');
    const lower = runCli(directory, ["-workers", "1", "-noGenerateSpecTE", "main.ts"]);
    expect(lower.status).toBe(13);
    expect(lower.stdout).toMatch(/Action property \w+ is violated\./);
  });

  describe.each(["-workers 4", "-simulate num=20 -depth 5", "-dfid 4"])("%s", (options) => {
    it("where the check holds", () => {
      expect(run("before.session.startedAt <= session.startedAt", options).status).toBe(0);
    });

    it("where the check can't be decided", () => {
      const undecided = run("before.session.startedAt === session.startedAt", options);
      expect(undecided.status).toBeGreaterThan(0);
      expect(undecided.stdout).toMatch(/Evaluating action property \w+ failed\./);
    });

    it("where the check fails", () => {
      const lower = run(LOWER, options);
      expect(lower.status).toBe(13);
      expect(lower.stdout).toMatch(/Action property \w+ is violated\./);
    });
  });

  it("-workers 1, whose trace names two reads", () => {
    const trace = run(LOWER, "-workers 1").stdout;
    expect(trace).toContain("startedAt: performance.now() read 1, requests: 0");
    expect(trace).toContain("startedAt: performance.now() read 2, requests: 1");
  });
});
