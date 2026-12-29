import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MessageChannel, type MessagePort, receiveMessageOnPort } from "node:worker_threads";
import { afterAll, describe, expect, it } from "vite-plus/test";
import type { Expression } from "../../src/ast";
import type { CheckOptions } from "../../src/check";
import { compileTypeScriptFile } from "../../src/cli/typescript";
import { parseConfig } from "../../src/config";
import { TlaWithheldValueError } from "../../src/errors";
import type { Environment } from "../../src/evaluate";
import { createSeenFingerprints } from "../../src/fingerprints";
import { natives } from "../../src/js-tla-native";
import { check } from "../../src/parallel";
import type { CliSettings } from "../../src/search";
import { getSpecDescription } from "../../src/spec-description";
import { expandAhead, type StateExpansion } from "../../src/state-expansion";
import {
  CLAIM,
  claimState,
  getClaimWord,
  getControlLength,
  LIMIT,
  notify,
  PUBLISHED,
  RESULTS,
} from "../../src/successor-control";
import {
  addTableObjects,
  createObjectTable,
  getActionRange,
  isStateSplit,
  startSuccessorWorkers,
  type SuccessorLaunch,
  type WorkerResult,
  type WorkerUpdate,
} from "../../src/successor-workers";
import { getCheckerConfigStrings } from "../../src/tlc/tlc-operators";
import { createStateDecoder, createStateEncoder } from "../../src/transfer";
import { encodeWorkerModules } from "../../src/typescript/spec/worker-program";
import { encodeWorkerValues, getWorkerReach } from "../../src/typescript/spec/worker-values";
import {
  formatValue,
  getModelValueCount,
  getValueFlags,
  thawStringOrder,
  type Value,
} from "../../src/values";

const directory = mkdtempSync(join(tmpdir(), "tla-ts-split-"));
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const WORKER_COUNT = 4;
const WINDOW = 8;

type Order = "never" | "all before the search" | "half before the search" | "one after the search";

interface Counts {
  splits: number;
  kept: number;
  dropped: number;
}

interface Checked {
  config: string;
  shown: string[];
  counts: Counts;
  next: Expression | undefined;
  environment: Environment | undefined;
}

const expandRange = (
  checked: Checked,
  state: Value[],
  level: number,
  part: number,
  parts: number,
  isRepeatSkipped: boolean,
): StateExpansion | undefined => {
  const next = checked.next;
  const environment = checked.environment;
  if (next === undefined || environment === undefined) throw new Error("the check has started");
  const runtime = environment.runtime;
  const actions = getSpecDescription(
    parseConfig(checked.config),
    environment,
    new Map(),
    getCheckerConfigStrings(runtime.seed),
  ).actions;
  const range = getActionRange(part, parts, actions.length);
  const outer = {
    getLevel: runtime.getLevel,
    getCurrentState: runtime.getCurrentState,
    leftTask: runtime.leftTask,
    thrownBinding: runtime.thrownBinding,
  };
  const shownCount = checked.shown.length;
  environment.isExpandingAhead = true;
  try {
    const expansion = runtime.runWithoutNotes(() =>
      expandAhead(
        {
          next,
          scope: undefined,
          environment,
          actions: parts === 1 ? undefined : actions.slice(range.from, range.to),
        },
        state,
        level,
        createSeenFingerprints().slots,
        isRepeatSkipped,
      ),
    );
    return expansion.isKept && checked.shown.length === shownCount ? expansion : undefined;
  } catch (error) {
    if (error instanceof TlaWithheldValueError) return undefined;
    throw error;
  } finally {
    Object.assign(runtime, outer);
    environment.isExpandingAhead = false;
    checked.shown.length = shownCount;
    thawStringOrder();
  }
};

const createLaunch =
  (order: Order, leastSplitActions: number, checked: Checked) => (): SuccessorLaunch => ({
    start: (
      startup,
      seeds,
      states,
      levels,
      first,
      leastWaiting,
      reportedEvents,
      _here,
      count,
      time,
    ) => {
      const control = new Int32Array(new SharedArrayBuffer(4 * getControlLength(WORKER_COUNT)));
      for (let worker = 0; worker < WORKER_COUNT; worker++) control[getClaimWord(worker)] = -1;
      for (const word of [CLAIM, PUBLISHED, LIMIT]) control[word] = first;
      const channels = Array.from({ length: WORKER_COUNT }, () => new MessageChannel());
      const port = channels[0].port2;
      let table = createObjectTable(-1, seeds);
      let held: WorkerResult | undefined;
      let drainsLeft = 0;
      const send = (result: WorkerResult) => {
        port.postMessage(result);
        control[getClaimWord(0)] = -1;
        notify(control, RESULTS);
      };
      const expand = (update: WorkerUpdate, state: Value[], task: number): WorkerResult => {
        const offset = Math.floor((task - update.first) / update.parts);
        const part = update.parts - 1 - ((task - update.first) % update.parts);
        const expansion = expandRange(
          checked,
          state,
          update.levels[offset],
          part,
          update.parts,
          startup.isRepeatSkipped,
        );
        checked.counts[expansion === undefined ? "dropped" : "kept"]++;
        const encoded = expansion?.successors.states.map((successor) => {
          if (successor === undefined) return undefined;
          const encoder = createStateEncoder();
          if (!encoder.encode(successor, table)) throw new Error("the test sends its successors");
          return encoder.finish();
        });
        return {
          kind: "expanded",
          index: task,
          epoch: table.epoch,
          expansionTime: 1,
          successors: encoded?.map(
            (item, position) => item ?? encoded[expansion?.successors.repeats[position] ?? -1],
          ),
          hashes: expansion && Int32Array.from(expansion.successors.hashes),
          fingerprints: expansion && Int32Array.from(expansion.successors.fingerprints),
          actions: expansion?.actions ?? [],
          strings: expansion?.strings ?? [],
          marks: expansion?.marks ?? [],
          flags: update.flags,
          events: expansion?.events,
        };
      };
      const work = () => {
        if (held !== undefined && --drainsLeft === 0) {
          send(held);
          held = undefined;
        }
        for (
          let message = receiveMessageOnPort(port);
          message !== undefined;
          message = receiveMessageOnPort(port)
        ) {
          const update: WorkerUpdate = message.message;
          if (update.epoch !== table.epoch) table = createObjectTable(update.epoch, seeds);
          const copies = update.states.map((encoded) => {
            const objectLists: object[][] = [];
            const state = createStateDecoder(states[0].length)(encoded, table, objectLists)[0];
            addTableObjects(table, objectLists[0] ?? []);
            return state;
          });
          if (update.parts === 1) continue;
          checked.counts.splits++;
          const claimed =
            order === "never"
              ? 0
              : order === "one after the search"
                ? 1
                : order === "half before the search"
                  ? Math.ceil(update.parts / 2)
                  : update.parts;
          for (let task = update.first; task < update.first + claimed; task++) {
            control[getClaimWord(0)] = task;
            control[CLAIM] = task + 1;
            const result = expand(update, copies[0], task);
            if (order !== "one after the search") send(result);
            else {
              held = result;
              drainsLeft = update.parts - 1;
            }
          }
        }
      };
      return startSuccessorWorkers(
        {
          control,
          window: WINDOW,
          seen: createSeenFingerprints(),
          ports: channels.map((channel) => channel.port1),
          receive: createReceiver(control, (receiver) => {
            if (receiver === channels[0].port1) work();
          }),
          stop: () => {
            for (const channel of channels) channel.port1.close();
          },
          splitLimits: { leastActions: leastSplitActions, leastActionTime: 0 },
        },
        seeds,
        states,
        levels,
        first,
        leastWaiting,
        reportedEvents,
        undefined,
        count,
        time,
      );
    },
    stop: () => {},
  });

const MOST_RECEIVES = 100_000;

const createReceiver = (control: Int32Array, onReceive: (port: MessagePort) => void) => {
  let receives = 0;
  return (port: MessagePort) => {
    if (++receives > MOST_RECEIVES) throw new Error("the search waits for a result forever");
    onReceive(port);
    notify(control, RESULTS);
    return receiveMessageOnPort(port);
  };
};

type Options = CheckOptions & CliSettings & { config: string };

const run = async (order: Order, leastSplitActions: number, options: Options) => {
  const checked: Checked = {
    config: options.config,
    shown: [],
    counts: { splits: 0, kept: 0, dropped: 0 },
    next: undefined,
    environment: undefined,
  };
  const result = await check({
    ...options,
    onPrint: (text) => checked.shown.push(text),
    onTaskLeft: (binding, task, isInSearch) => {
      if (isInSearch && !checked.shown.includes(`${binding}: ${task}`)) {
        checked.shown.push(`${binding}: ${task}`);
      }
    },
    onThrow: (binding) =>
      checked.shown.some((text) => text.startsWith(`${binding} throws`))
        ? undefined
        : (text) => checked.shown.push(`${binding} throws ${formatValue(text)}`),
    onProgress: (progress) => {
      if (progress.kind === "warning") checked.shown.push(`warning ${progress.code}`);
    },
    workers: WORKER_COUNT,
    getWorkerProgram: encodeWorkerModules([]),
    successorWorkers: {
      launch: createLaunch(order, leastSplitActions, checked),
      encodeValues: (modules, environment, next) => {
        checked.environment = environment;
        checked.next = next;
        return encodeWorkerValues(modules, environment, getWorkerReach(environment, next));
      },
    },
  });
  return {
    counts: checked.counts,
    outcome: { shown: checked.shown, result, left: [getValueFlags(), getModelValueCount()] },
  };
};

const SPLIT_ORDERS: Order[] = [
  "never",
  "all before the search",
  "half before the search",
  "one after the search",
];

const expectSameSplit = async (options: Options) => {
  const expected = await run("never", Infinity, options);
  expect(expected.counts.splits).toBe(0);
  const counts: Counts[] = [];
  for (const order of SPLIT_ORDERS) {
    const split = await run(order, 2, options);
    expect({ order, outcome: split.outcome }).toEqual({ order, outcome: expected.outcome });
    expect(split.counts.splits).toBeGreaterThan(0);
    counts.push(split.counts);
  }
  return { ...expected.outcome, counts };
};

const toSpec = (
  step: string,
  invariant = "TRUE",
  extra = "",
  next = "\\E n \\in 1..16 : Step(n)",
) => ({
  source: `---- MODULE Spec ----
EXTENDS Integers, Sequences, TLC, TLCExt
VARIABLES at, seen
Init == at \\in {0, 100} /\\ seen = {}
${extra}
Step(n) == ${step}
Next == ${next}
Holds == ${invariant}
====`,
  config: "INIT Init\nNEXT Next\nINVARIANT Holds\nCHECK_DEADLOCK FALSE",
  maxSetSize: 1_000_001,
  preparedModules: [],
});

const ADD = "at < 3 /\\ at' = at + n /\\ seen' = seen";

const stopAt = (number: number, stop: string) =>
  `at < 3 /\\ (n = ${number} => ${stop}) /\\ at' = at + n /\\ seen' = seen`;

const ERROR = 'Assert(FALSE, "stopped")';

describe("the decision to split a state", () => {
  it.each([
    [15, 32, 0, false],
    [16, 31, 0, false],
    [16, 32, 0, true],
    [16, 32, WORKER_COUNT, true],
    [16, 32, WORKER_COUNT + 1, false],
  ])("%i calls that take %i ms, and %i waiting states", (actions, time, waiting, isSplit) => {
    const limits = { leastActions: 16, leastActionTime: 2 };
    expect(isStateSplit(actions, time, waiting, WORKER_COUNT, limits)).toBe(isSplit);
  });

  it("puts every action in one range, in order", () => {
    for (const actionCount of [2, 7, 8, 9, 100]) {
      const parts = Math.min(WINDOW, actionCount);
      const ranges = Array.from({ length: parts }, (_value, part) =>
        getActionRange(part, parts, actionCount),
      );
      expect(ranges[0].from).toBe(0);
      expect(ranges.at(-1)?.to).toBe(actionCount);
      for (const [part, range] of ranges.entries()) {
        expect(range.to).toBeGreaterThan(range.from);
        if (part > 0) expect(range.from).toBe(ranges[part - 1].to);
      }
    }
  });
});

describe("a state whose actions are split over the workers", () => {
  it("passes, with every range used", async () => {
    const split = await expectSameSplit(toSpec(ADD));
    expect(split.result.status).toBe("success");
    expect(split.counts.map((count) => count.kept > 0)).toEqual([false, true, true, true]);
    expect(split.counts.map((count) => count.dropped)).toEqual([0, 0, 0, 0]);
  });

  it.each([
    ["the first", 1],
    ["a middle", 8],
    ["the last", 16],
  ])("breaks an invariant in %s range", async (_title, value) => {
    const split = await expectSameSplit(toSpec(ADD, `at # ${value}`));
    expect(split.result.status).toBe("invariant-violation");
    expect(split.result.violation?.trace).toHaveLength(2);
  });

  it.each([
    ["the first", 1],
    ["a middle", 8],
    ["the last", 16],
  ])("throws an error in %s range", async (_title, number) => {
    const split = await expectSameSplit(toSpec(stopAt(number, ERROR)));
    expect(split.result.status).toBe("error");
    expect(split.result.failure?.message).toContain("stopped");
  });

  it("reports the violation of a front range, though a worker returned one of a back range first", async () => {
    const split = await expectSameSplit(toSpec(ADD, "at \\notin {3, 16}"));
    expect(JSON.stringify(split.result.violation?.trace.at(-1))).toContain("3");
    expect(split.counts[2].kept).toBe(WINDOW / 2);
  });

  it("throws the error of the first of two ranges", async () => {
    const step = `at < 3 /\\ (n = 7 => Assert(FALSE, "first")) /\\ (n = 15 => Assert(FALSE, "second")) /\\ at' = at + n /\\ seen' = seen`;
    const split = await expectSameSplit(toSpec(step));
    expect(split.result.failure?.message).toContain("first");
  });

  it("isn't split where Next prints", async () => {
    const options = toSpec("at < 3 /\\ PrintT(n) /\\ at' = at + n /\\ seen' = seen");
    const expected = await run("never", Infinity, options);
    const split = await run("all before the search", 2, options);
    expect(split.counts.splits).toBe(0);
    expect(split.outcome).toEqual(expected.outcome);
  });

  it("warns about a middle range once", async () => {
    const step = `at < 3 /\\ (n = 8 => [[a |-> 1] EXCEPT !.b = n].a = 1) /\\ at' = at + n /\\ seen' = seen`;
    const split = await expectSameSplit(toSpec(step));
    expect(split.shown.length).toBeGreaterThan(0);
    expect(split.counts[1].dropped).toBeGreaterThan(0);
  });

  it("overflows the stack in a middle range", async () => {
    const split = await expectSameSplit(
      toSpec(stopAt(8, "Deep(1) = 0"), "TRUE", "RECURSIVE Deep(_)\nDeep(d) == 1 + Deep(d + 1)"),
    );
    expect(split.result.status).toBe("error");
  });

  it("shows a trace through a split state, with the name of each action", async () => {
    const split = await expectSameSplit(
      toSpec(ADD, "at # 18", "Skip(n) == FALSE", "\\E n \\in 1..16 : Step(n) \\/ Skip(n)"),
    );
    const trace = split.result.violation?.trace ?? [];
    expect(trace).toHaveLength(3);
    expect(JSON.stringify(trace)).toContain("Step");
  });

  it("orders strings as the first range that compares them does", async () => {
    const step = `at < 3 /\\ at' = at + n /\\ seen' = {"n" \\o ToString(40 - n), "n" \\o ToString(41 - n)}`;
    const split = await expectSameSplit(
      toSpec(step, "at # 16 \\/ (PrintT(seen) /\\ FALSE)"),
    );
    expect(split.shown).toEqual(['{"n25", "n24"}']);
    expect(split.counts[1].dropped).toBeGreaterThan(0);
  });

  it("creates model values and streamed sets in the order of the actions", async () => {
    const step = `at < 3 /\\ at' = at + n /\\ seen' = {TLCModelValue(ToString(40 - n)), TLCModelValue(ToString(41 - n))}`;
    const split = await expectSameSplit(toSpec(step, "at # 16 \\/ (PrintT(seen) /\\ FALSE)"));
    expect(split.counts[1].dropped).toBeGreaterThan(0);
  });

  it("ranks the strings of each range before the search checks its next successor", async () => {
    const step = `at < 3 /\\ at' = at + n /\\ seen' = {"n" \\o ToString(40 - n)} /\\ n # 8`;
    const split = await expectSameSplit(
      toSpec(step, 'at # 16 \\/ (PrintT({"n" \\o ToString(k) : k \\in 24..39}) /\\ FALSE)'),
    );
    expect(split.shown[0].match(/n\d+/g)).toEqual(
      Array.from({ length: 16 }, (_value, index) => `n${39 - index}`),
    );
    expect(split.counts[1].kept).toBeGreaterThan(0);
  });

  it("notes that a range streamed a set", async () => {
    const split = await expectSameSplit(
      toSpec(stopAt(12, "(SUBSET {at}) \\cup (SUBSET {9}) # {}"), "at # 16"),
    );
    expect(split.counts[1].dropped).toBeGreaterThan(0);
  });

  it("finds a deadlock only when no range has a successor", async () => {
    const options = toSpec("at < 3 /\\ n = 9 /\\ at' = at + n /\\ seen' = seen");
    const split = await expectSameSplit({
      ...options,
      config: options.config.replace("CHECK_DEADLOCK FALSE", "CHECK_DEADLOCK TRUE"),
    });
    expect(split.result.status).toBe("deadlock");
  });

  it("isn't split with -continue", async () => {
    const options = { ...toSpec(ADD, "at # 8"), isContinued: true };
    const expected = await run("never", Infinity, options);
    const split = await run("all before the search", 2, options);
    expect(split.counts.splits).toBe(0);
    expect(split.outcome).toEqual(expected.outcome);
  });
});

describe("a split state that the search leaves early", () => {
  it("offers no more of its ranges, and never joins a late one to the next state", () => {
    const control = new Int32Array(new SharedArrayBuffer(4 * getControlLength(1)));
    control[getClaimWord(0)] = -1;
    const channel = new MessageChannel();
    const states: Value[][] = [[0]];
    const levels = [1];
    const workers = startSuccessorWorkers(
      {
        control,
        window: WINDOW,
        seen: createSeenFingerprints(),
        ports: [channel.port1],
        receive: createReceiver(control, () => {}),
        stop: () => {},
        splitLimits: { leastActions: 2, leastActionTime: 0 },
      },
      { objects: [], numbers: new Map() },
      states,
      levels,
      0,
      1,
      new Set(),
      undefined,
      16,
      0,
    );
    const sendResult = (index: number) => {
      const encoder = createStateEncoder();
      encoder.encode([99]);
      channel.port2.postMessage({
        kind: "expanded",
        index,
        epoch: 0,
        expansionTime: 1,
        successors: [encoder.finish()],
        hashes: undefined,
        fingerprints: undefined,
        actions: [undefined],
        strings: [],
        marks: [0],
        flags: getValueFlags(),
        events: undefined,
      } satisfies WorkerResult);
      control[getClaimWord(0)] = -1;
      notify(control, RESULTS);
    };
    const taken: Value[] = [];
    const visit = (index: number, stopValue: number, onRange: (from: number) => void) =>
      workers.visit(index, {
        isSeen: undefined,
        onSuccessor: (successor) => {
          taken.push(successor.state[0]);
          return successor.state[0] === stopValue;
        },
        onSeen: () => {},
        expand: (onSuccessor, range) => {
          if (range === undefined) throw new Error("the state is split");
          if (index === 0 && range.from > stopValue) throw new Error("the search left the state");
          onRange(range.from);
          onSuccessor({ state: [100 * index + range.from], action: undefined });
          return 1;
        },
      });
    const claimed: number[] = [];
    const claim = () => {
      const isOffered = control[CLAIM] < Math.min(control[PUBLISHED], control[LIMIT]);
      claimed.push(isOffered ? claimState(control, WINDOW, 0) : -1);
    };
    const counts = [
      visit(0, 2, (from) => {
        if (from === 0) claim();
      }),
    ];
    states.push([1]);
    levels.push(1);
    counts.push(
      visit(1, -1, (from) => {
        if (from === 0) sendResult(0);
        if (from === 2) claim();
        if (from === 4) sendResult(8);
      }),
    );
    channel.port1.close();
    expect({ claimed, counts, taken }).toEqual({
      claimed: [0, 8],
      counts: [2, 8],
      taken: [0, 2, 100, 102, 104, 106, 108, 110, 112, 99],
    });
  });
});

describe("a split state of a TypeScript model", () => {
  it.each([
    [
      "names each task left and each error once, in the order of the calls",
      `if (total === 1 && value % 5 === 0) setImmediate(() => {});
  if (total === 1 && value % 6 === 0) throw new Error("no " + value);`,
      "success",
      ["add: immediate", 'add throws "no 6"'],
      0,
    ],
    [
      "stops at an uncaught error in a middle range",
      `if (total === 1 && value === 5) JSON.parse("null").key = value;`,
      "error",
      [],
      1,
    ],
    [
      "stops at code that tla-ts can't run in a middle range",
      `if (total === 1 && value === 5) void fetch("http://localhost/" + value);`,
      "error",
      [],
      1,
    ],
  ])("%s", async (_title, body, status, shown, dropped) => {
    const file = join(directory, "calls.ts");
    writeFileSync(
      file,
      `let total = 0;
export const add = (value: ${[1, 2, 3, 4, 5, 6, 7, 8].join(" | ")}) => {
  ${body}
  total = Math.min(total + (value % 3), 2);
};
`,
    );
    const compiled = await compileTypeScriptFile(file);
    const split = await expectSameSplit({ ...compiled, natives });
    expect([split.result.status, split.shown]).toEqual([status, shown]);
    expect(split.counts[1].dropped).toBeGreaterThanOrEqual(dropped);
  });
});
