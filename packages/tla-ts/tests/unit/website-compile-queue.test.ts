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
