/// <reference types="vite-plus/client" />
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  type CompileRequest,
  type CompileResponse,
  createJsTlaWorker,
  type JsTlaRequest,
  type JsTlaResponse,
} from "../../../website/src/lib/js-tla-worker";
import type { RunResult } from "../../../website/src/lib/run-check";

class FakeWorker {
  static started: FakeWorker[] = [];
  onmessage: ((event: { data: JsTlaResponse }) => void) | undefined;
  onerror: ((event: { message: string }) => void) | undefined;
  posted: JsTlaRequest[] = [];
  isTerminated = false;
  constructor() {
    FakeWorker.started.push(this);
  }
  postMessage(request: JsTlaRequest) {
    this.posted.push(request);
  }
  terminate() {
    this.isTerminated = true;
  }
}

Object.assign(globalThis, {
  sessionStorage: { setItem: () => {}, removeItem: () => {} },
  Worker: FakeWorker,
});

const RESULT: RunResult = { status: "passed", title: "Ran", activeLine: undefined, notes: [] };

const getProgram = (source: string, fileName = "likes.ts"): CompileRequest => ({
  source,
  fileName,
});

const open = () => {
  const playground = createJsTlaWorker();
  const answers: CompileResponse[] = [];
  playground.listenToCompiles((response) => answers.push(response));
  return { playground, answers };
};

const getPosted = () =>
  FakeWorker.started.map((worker) =>
    worker.posted.map((request) =>
      "compile" in request
        ? `compile ${request.compile.source}`
        : `run ${request.typescript.source}`,
    ),
  );

const send = (data: JsTlaResponse) => FakeWorker.started.at(-1)?.onmessage?.({ data });

const answer = (request: CompileRequest) =>
  send({
    compiled: {
      ...request,
      kind: "compiled",
      compilation: { source: request.source, tla: "", sourceMarks: [], outputMarks: [] },
      tlaTokens: {},
    },
  });

describe("compile the program that the playground's editor shows", () => {
  beforeEach(() => {
    FakeWorker.started = [];
  });

  it("compiles the newest of the texts typed during a compile", () => {
    const opened = open();
    for (const source of ["a", "ab", "abc", "abcd"]) opened.playground.compile(getProgram(source));
    expect(getPosted()).toEqual([["compile a"]]);
    answer(getProgram("a"));
    expect(getPosted()).toEqual([["compile a", "compile abcd"]]);
    answer(getProgram("abcd"));
    expect(opened.answers.map((response) => response.source)).toEqual(["a", "abcd"]);
    expect(getPosted()).toEqual([["compile a", "compile abcd"]]);
  });

  it("compiles at once each text typed after the last compile", () => {
    const opened = open();
    for (const source of ["a", "ab"]) {
      opened.playground.compile(getProgram(source));
      expect(getPosted()[0].at(-1)).toBe(`compile ${source}`);
      answer(getProgram(source));
    }
    expect(getPosted()).toEqual([["compile a", "compile ab"]]);
  });

  it("compiles the file opened during a compile of another", () => {
    const opened = open();
    opened.playground.compile(getProgram("a"));
    opened.playground.compile(getProgram("ab"));
    opened.playground.compile(getProgram("maze", "maze.ts"));
    answer(getProgram("a"));
    answer(getProgram("maze", "maze.ts"));
    expect(getPosted()).toEqual([["compile a", "compile maze"]]);
    expect(opened.answers.at(-1)?.fileName).toBe("maze.ts");
  });

  it("runs the text that it is given, after the compile in progress", () => {
    const opened = open();
    opened.playground.compile(getProgram("a"));
    opened.playground.compile(getProgram("ab"));
    answer(getProgram("a"));
    const results: RunResult[] = [];
    opened.playground.run(
      { typescript: getProgram("ab") },
      (result) => results.push(result),
      undefined,
      () => {},
    );
    answer(getProgram("ab"));
    send(RESULT);
    expect(getPosted()).toEqual([["compile a", "compile ab", "run ab"]]);
    expect(results).toEqual([RESULT]);
  });

  it.each([
    ["crashes", () => FakeWorker.started.at(-1)?.onerror?.({ message: "out of memory" })],
    ["doesn't load", () => send({ unloaded: "The checker didn’t load" })],
  ])("compiles the newest text on a retry after the worker %s", (_name, stop) => {
    const opened = open();
    opened.playground.compile(getProgram("a"));
    opened.playground.compile(getProgram("ab"));
    stop();
    expect(opened.answers).toEqual([
      expect.objectContaining({ kind: "unloaded", source: "ab", fileName: "likes.ts" }),
    ]);
    expect(FakeWorker.started[0].isTerminated).toBe(true);
    opened.playground.compile(getProgram("ab"));
    expect(getPosted()).toEqual([["compile a"], ["compile ab"]]);
    answer(getProgram("ab"));
    expect(opened.answers.at(-1)?.kind).toBe("compiled");
  });

  it("compiles the newest text after a compile that failed without an answer", () => {
    const opened = open();
    opened.playground.compile(getProgram("a"));
    opened.playground.compile(getProgram("ab"));
    send({ failed: "The checker failed" });
    expect(getPosted()).toEqual([["compile a", "compile ab"]]);
    send({ failed: "The checker failed" });
    expect(getPosted()).toEqual([["compile a", "compile ab"]]);
    opened.playground.compile(getProgram("abc"));
    expect(getPosted()).toEqual([["compile a", "compile ab", "compile abc"]]);
  });

  it("doesn't compile again after a run that fails without an answer", () => {
    const opened = open();
    opened.playground.compile(getProgram("a"));
    answer(getProgram("a"));
    opened.playground.run(
      { typescript: getProgram("a") },
      () => {},
      undefined,
      () => {},
    );
    send({ failed: "The checker failed" });
    expect(getPosted()).toEqual([["compile a", "run a"]]);
  });

  it("compiles on a new worker the text typed after Stop", () => {
    const opened = open();
    opened.playground.compile(getProgram("a"));
    answer(getProgram("a"));
    opened.playground.run(
      { typescript: getProgram("a") },
      () => {},
      undefined,
      () => {},
    );
    opened.playground.stopRun();
    expect(getPosted()).toEqual([["compile a", "run a"]]);
    opened.playground.compile(getProgram("ab"));
    expect(getPosted()).toEqual([["compile a", "run a"], ["compile ab"]]);
  });

  it("compiles the text of a run before the run", () => {
    const opened = open();
    opened.playground.compile(getProgram("a"));
    answer(getProgram("a"));
    for (const source of ["ab", "a"]) opened.playground.compile(getProgram(source));
    opened.playground.run(
      { typescript: getProgram("a") },
      () => {},
      undefined,
      () => {},
    );
    expect(getPosted()).toEqual([["compile a", "compile ab", "compile a", "run a"]]);
    answer(getProgram("ab"));
    answer(getProgram("a"));
    send(RESULT);
    expect(getPosted()).toEqual([["compile a", "compile ab", "compile a", "run a"]]);
  });

  it("compiles the newest text before it checks a run that has a recorded result", async () => {
    const opened = open();
    for (const source of ["a", "ab"]) opened.playground.compile(getProgram(source));
    const statuses: string[] = [];
    opened.playground.run(
      { typescript: getProgram("ab") },
      (_result, status) => statuses.push(status),
      async () => RESULT,
      () => {},
    );
    send({ isLoaded: true });
    await vi.waitFor(() => expect(getPosted()).toEqual([["compile a", "compile ab", "run ab"]]));
    send(RESULT);
    expect(statuses).toEqual(["recorded", "confirmed"]);
  });

  it("compiles only the newest text after an edit ends a run and the compile before it", () => {
    const opened = open();
    opened.playground.compile(getProgram("ab"));
    opened.playground.run(
      { typescript: getProgram("a") },
      () => {},
      undefined,
      () => {},
    );
    opened.playground.stopRun();
    expect(FakeWorker.started[0].isTerminated).toBe(true);
    opened.playground.compile(getProgram("abc"));
    expect(getPosted()).toEqual([["compile ab", "run a"], ["compile abc"]]);
  });
});

describe("share one worker between the checks of a page", () => {
  beforeEach(() => {
    FakeWorker.started = [];
  });

  const startRun = (playground: ReturnType<typeof createJsTlaWorker>, name: string) => {
    const events: string[] = [];
    const stop = playground.run(
      { typescript: getProgram(name) },
      () => events.push("result"),
      undefined,
      () => events.push("stopped"),
    );
    return { events, stop };
  };

  it("tells a check that a second one ended it", () => {
    const opened = open();
    const first = startRun(opened.playground, "a");
    const second = startRun(opened.playground, "b");
    expect(first.events).toEqual(["stopped"]);
    expect(FakeWorker.started[0].isTerminated).toBe(true);
    send(RESULT);
    expect(first.events).toEqual(["stopped"]);
    expect(second.events).toEqual(["result"]);
    expect(getPosted()).toEqual([["run a"], ["run b"]]);
  });

  it("tells a check whose recorded result still loads that a second one ended it", async () => {
    const opened = open();
    const recorded = Promise.withResolvers<RunResult>();
    const events: string[] = [];
    opened.playground.run(
      { typescript: getProgram("a") },
      () => events.push("result"),
      () => recorded.promise,
      () => events.push("stopped"),
    );
    startRun(opened.playground, "b");
    recorded.resolve(RESULT);
    await recorded.promise;
    expect(events).toEqual(["stopped"]);
    expect(getPosted()).toEqual([["run b"]]);
  });

  it("keeps a second check when the first one's owner stops late", () => {
    const opened = open();
    const first = startRun(opened.playground, "a");
    const second = startRun(opened.playground, "b");
    first.stop();
    send(RESULT);
    expect(second.events).toEqual(["result"]);
  });
});

describe("check the newest maze of a burst of clicks", () => {
  beforeEach(() => {
    FakeWorker.started = [];
  });

  const getResult = (title: string): RunResult => ({ ...RESULT, title });

  const openMaze = () => {
    const page = open();
    const shown: string[] = [];
    const build = (source: string) =>
      page.playground.checkNewest(
        getProgram(source, "maze.ts"),
        (result) => shown.push(`${source}: ${result.title}`),
        () => shown.push(`${source} stopped`),
      );
    return { playground: page.playground, shown, build };
  };

  const load = async () => {
    send({ isLoaded: true });
    await Promise.resolve();
  };

  const openLoaded = async () => {
    const maze = openMaze();
    maze.playground.start();
    await load();
    return maze;
  };

  const rebuild = async (maze: ReturnType<typeof openMaze>, sources: string[]) => {
    let drop = () => {};
    for (const source of sources) {
      drop();
      drop = maze.build(source);
      await Promise.resolve();
    }
    return drop;
  };

  it("checks only the newest of the mazes built while the checker loads", async () => {
    const maze = openMaze();
    await rebuild(maze, ["a", "b", "c"]);
    expect(getPosted()).toEqual([[]]);
    await load();
    expect(getPosted()).toEqual([["run c", "compile c"]]);
    send(getResult("Ran c"));
    expect(maze.shown).toEqual(["c: Ran c"]);
  });

  it("keeps the worker and drops the verdict of a maze that changed", async () => {
    const maze = await openLoaded();
    await rebuild(maze, ["a", "b", "c"]);
    expect(getPosted()).toEqual([["run a", "compile a"]]);
    answer(getProgram("a", "maze.ts"));
    send(getResult("Ran a"));
    await Promise.resolve();
    expect(maze.shown).toEqual([]);
    expect(getPosted()).toEqual([["run a", "compile a", "run c", "compile c"]]);
    send(getResult("Ran c"));
    expect(maze.shown).toEqual(["c: Ran c"]);
    expect(FakeWorker.started[0].isTerminated).toBe(false);
  });

  it("compiles the newest maze after the compile of an outdated one", async () => {
    const maze = await openLoaded();
    await rebuild(maze, ["a", "b"]);
    send(getResult("Ran a"));
    await Promise.resolve();
    expect(getPosted()).toEqual([["run a", "compile a", "run b"]]);
    answer(getProgram("a", "maze.ts"));
    expect(getPosted()).toEqual([["run a", "compile a", "run b", "compile b"]]);
  });

  it("shows nothing for a maze that is gone, and checks the next one at once", async () => {
    const maze = await openLoaded();
    const drop = await rebuild(maze, ["a"]);
    drop();
    send(getResult("Ran a"));
    expect(maze.shown).toEqual([]);
    expect(maze.playground.isChecking()).toBe(false);
    await rebuild(maze, ["b"]);
    expect(getPosted()[0]).toContain("run b");
    send(getResult("Ran b"));
    expect(maze.shown).toEqual(["b: Ran b"]);
  });

  it.each([
    ["loads", () => send({ unloaded: "The checker didn’t load" })],
    ["starts", () => FakeWorker.started.at(-1)?.onerror?.({ message: "" })],
  ])("tells the newest click that no checker %s, and loads it on the next", async (_name, stop) => {
    const maze = openMaze();
    await rebuild(maze, ["a", "b"]);
    stop();
    expect(maze.shown).toEqual([expect.stringMatching(/^b: The checker didn’t load/)]);
    await rebuild(maze, ["c"]);
    await load();
    expect(getPosted()).toEqual([[], ["run c", "compile c"]]);
  });

  describe.each([
    ["crashes", () => FakeWorker.started.at(-1)?.onerror?.({ message: "out of memory" })],
    ["fails without an answer", () => send({ failed: "The checker failed" })],
  ])("a check %s", (_name, stop) => {
    it("answers the newest click", async () => {
      const maze = await openLoaded();
      await rebuild(maze, ["a"]);
      stop();
      expect(maze.shown).toHaveLength(1);
      expect(maze.playground.isChecking()).toBe(false);
    });

    it("checks the newest maze on a new worker when an outdated check was the cause", async () => {
      const maze = await openLoaded();
      await rebuild(maze, ["a", "b"]);
      stop();
      expect(FakeWorker.started[0].isTerminated).toBe(true);
      await load();
      expect(getPosted()).toEqual([
        ["run a", "compile a"],
        ["run b", "compile b"],
      ]);
      send(getResult("Ran b"));
      expect(maze.shown).toEqual(["b: Ran b"]);
    });

    it("starts no worker when the maze is gone", async () => {
      const maze = await openLoaded();
      const drop = await rebuild(maze, ["a"]);
      drop();
      stop();
      expect(FakeWorker.started.map((worker) => worker.isTerminated)).toEqual([true]);
      expect(maze.shown).toEqual([]);
    });
  });

  it.each([
    ["in progress", async () => {}],
    ["that is outdated", async (drop: () => void) => drop()],
  ])("terminates the worker when a live check follows a maze check %s", async (_name, prepare) => {
    const maze = await openLoaded();
    await prepare(await rebuild(maze, ["a"]));
    maze.playground.run(
      { typescript: getProgram("live") },
      (result) => maze.shown.push(`live: ${result.title}`),
      undefined,
      () => {},
    );
    send(RESULT);
    expect(getPosted()).toEqual([["run a", "compile a"], ["run live"]]);
    expect(maze.shown.at(-1)).toBe("live: Ran");
  });

  it("terminates a live check, which may never end, for a new maze", async () => {
    const maze = await openLoaded();
    maze.playground.run(
      { typescript: getProgram("live") },
      () => {},
      undefined,
      () => maze.shown.push("live stopped"),
    );
    await rebuild(maze, ["a"]);
    expect(maze.shown).toEqual(["live stopped"]);
    expect(FakeWorker.started[0].isTerminated).toBe(true);
    await load();
    expect(getPosted()).toEqual([["run live"], ["run a", "compile a"]]);
  });
});
