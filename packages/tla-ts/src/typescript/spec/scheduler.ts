export const SCHEDULER_MODULE = "tla-ts:scheduler";

export const REACT_FILE = /[\\/]node_modules[\\/]react(?:-dom)?[\\/]cjs[\\/]/;

export const REACT_TASKS = "tlaTsTasks";

const REACT_HOST = `"use strict"; const { performance, console, createStackError, markPendingRoot, getFreeLane, scheduleEffects, ReadableStream, TextEncoder } = require("scheduler").tlaTsHost; `;

const REACT_REWRITES: readonly (readonly [string, string])[] = [
  ['"string" === typeof sample.stack', "false"],
  ["util.TextEncoder", "TextEncoder"],
  ["throw Error()", 'throw createStackError("")'],
  ['Error("react-stack-top-frame")', 'createStackError("react-stack-top-frame")'],
  ['Error("react-stack-bottom-frame")', 'createStackError("react-stack-bottom-frame")'],
  ["scheduleCallback$1(NormalPriority$1, function () {", "scheduleEffects(function () {"],
  ["root.pendingLanes |= updateLane;", "markPendingRoot(root, updateLane);"],
  [
    "actionScopeLane = nextTransitionUpdateLane",
    "actionScopeLane = nextTransitionUpdateLane = getFreeLane(nextTransitionUpdateLane)",
  ],
  [
    "enqueueUpdate$1(fiber, queue, update, 0)",
    "(null !== queue.pending && queue.pending.hasEagerState && queue.pending.lane === update.lane && queue.pending.revertLane === update.revertLane && objectIs(queue.pending.eagerState, update.eagerState)) || enqueueUpdate$1(fiber, queue, update, 0)",
  ],
];

export const getReactText = (text: string) =>
  REACT_REWRITES.reduce(
    (rewritten, rewrite) => rewritten.replaceAll(rewrite[0], () => rewrite[1]),
    `${REACT_HOST}${text}\nexports.${REACT_TASKS} = require("scheduler").${REACT_TASKS};`,
  );

export const SCHEDULER_MODEL = `"use strict";
const tasks = [];
let currentPriority = 3;
let isHostTurnPosted = false;
let isStepped = false;
let unitsLeft = Infinity;
let hasYielded = false;
const runTasks = () => {
  isHostTurnPosted = false;
  while (tasks.length > 0) {
    const task = tasks.reduce((first, other) => (other.priority < first.priority ? other : first));
    const previousPriority = currentPriority;
    currentPriority = task.priority;
    const continuation = task.callback(false);
    currentPriority = previousPriority;
    const index = tasks.indexOf(task);
    if (index === -1) continue;
    if (typeof continuation === "function") {
      task.callback = continuation;
      postHostTurn();
      return;
    }
    tasks.splice(index, 1);
  }
};
const postHostTurn = () => {
  if (isStepped || isHostTurnPosted) return;
  isHostTurnPosted = true;
  setImmediate(runTasks);
};
const runTask = (position, isSlice) => {
  const task = tasks[position - 1];
  currentPriority = task.priority;
  unitsLeft = isSlice ? 1 : Infinity;
  hasYielded = false;
  try {
    const { callback } = task;
    task.callback = null;
    const continuation = callback(false);
    const index = tasks.indexOf(task);
    if (index !== -1 && typeof continuation === "function") task.callback = continuation;
    else if (index !== -1) tasks.splice(index, 1);
    return hasYielded;
  } catch (error) {
    const index = tasks.indexOf(task);
    if (index !== -1) tasks.splice(index, 1);
    throw error;
  } finally {
    currentPriority = 3;
    unitsLeft = Infinity;
  }
};
exports.${REACT_TASKS} = {
  start: () => {
    isStepped = true;
  },
  getQueue: () => tasks.map((task) => task.priority),
  run: runTask,
};
const isPrimitive = (value) => value === null || (typeof value !== "object" && typeof value !== "function");
const hostConsole = globalThis.console;
const write = (method) => (...args) => {
  if (args.every(isPrimitive)) hostConsole[method](...args);
};
const createStackError = (message) =>
  Object.defineProperties(Object.create(Error.prototype), {
    message: { value: message, writable: true, configurable: true },
    stack: { value: "", writable: true, configurable: true },
  });
const FIRST_TRANSITION_LANE = 256;
const TRANSITION_LANES = 4194048;
let transitionRoots = [];
const markPendingRoot = (root, lane) => {
  root.pendingLanes |= lane;
  if ((lane & TRANSITION_LANES) !== 0 && !transitionRoots.includes(root)) transitionRoots.push(root);
};
const getFreeLane = (nextLane) => {
  transitionRoots = transitionRoots.filter((root) => (root.pendingLanes & TRANSITION_LANES) !== 0);
  return transitionRoots.length === 0 ? FIRST_TRANSITION_LANE : nextLane;
};
const hostEncoder = new globalThis.TextEncoder();
class TextEncoder {
  encoding = "utf-8";
  encode(text) {
    return hostEncoder.encode(text);
  }
  encodeInto(text, target) {
    const whole = hostEncoder.encode(text);
    if (whole.byteLength <= target.byteLength) {
      target.set(whole);
      return { read: text.length, written: whole.byteLength };
    }
    let read = 0;
    let written = 0;
    for (const character of text) {
      const bytes = hostEncoder.encode(character);
      if (written + bytes.byteLength > target.byteLength) break;
      target.set(bytes, written);
      read += character.length;
      written += bytes.byteLength;
    }
    return { read, written };
  }
}
const HostStream = globalThis.ReadableStream;
const stopAtHostStream = () => new HostStream({});
class ReadableStreamReader {
  #stream;
  constructor(stream) {
    this.#stream = stream;
    stream.reader = this;
  }
  get closed() {
    return this.#stream === null ? Promise.reject(new TypeError("Reader released")) : this.#stream.closing.promise;
  }
  read() {
    return this.#stream === null ? Promise.reject(new TypeError("Reader released")) : this.#stream.take();
  }
  cancel(reason) {
    return this.#stream === null ? Promise.reject(new TypeError("Reader released")) : this.#stream.finish(reason);
  }
  releaseLock() {
    if (this.#stream === null) return;
    const { reads } = this.#stream;
    this.#stream.reads = [];
    this.#stream.reader = null;
    this.#stream = null;
    for (const read of reads) read.reject(new TypeError("Releasing reader"));
  }
}
class StreamState {
  status = "readable";
  chunks = [];
  reads = [];
  reader = null;
  isStarted = false;
  isPulling = false;
  isPullPending = false;
  isCloseRequested = false;
  closing = Promise.withResolvers();
  constructor(source) {
    this.source = source;
    this.closing.promise.catch(() => {});
    const state = this;
    this.controller = {
      get desiredSize() {
        if (state.status === "errored") return null;
        return state.status === "closed" ? 0 : -state.chunks.reduce((total, chunk) => total + chunk.byteLength, 0);
      },
      get byobRequest() {
        return null;
      },
      enqueue: (chunk) => state.enqueue(chunk),
      close: () => state.close(),
      error: (reason) => state.fail(reason),
    };
    const started = source.start?.(this.controller);
    Promise.resolve(started).then(
      () => {
        this.isStarted = true;
        this.pull();
      },
      (reason) => this.fail(reason),
    );
  }
  enqueue(chunk) {
    if (this.isCloseRequested || this.status !== "readable") throw new TypeError("Invalid state: Controller is already closed");
    if (chunk.byteLength === 0) throw new TypeError("Invalid state: chunk ArrayBuffer is zero-length or detached");
    if (this.reads.length > 0) this.reads.shift().resolve({ value: chunk, done: false });
    else this.chunks.push(chunk);
    this.pull();
  }
  close() {
    if (this.isCloseRequested || this.status !== "readable") throw new TypeError("Invalid state: Controller is already closed");
    this.isCloseRequested = true;
    if (this.chunks.length === 0) this.end();
  }
  end() {
    this.status = "closed";
    this.closing.resolve();
    for (const read of this.reads.splice(0)) read.resolve({ value: undefined, done: true });
  }
  fail(reason) {
    if (this.status !== "readable") return;
    this.status = "errored";
    this.reason = reason;
    this.chunks = [];
    this.closing.reject(reason);
    for (const read of this.reads.splice(0)) read.reject(reason);
  }
  take() {
    if (this.status === "errored") return Promise.reject(this.reason);
    if (this.status === "closed") return Promise.resolve({ value: undefined, done: true });
    if (this.chunks.length > 0) {
      const value = this.chunks.shift();
      if (this.isCloseRequested && this.chunks.length === 0) this.end();
      else this.pull();
      return Promise.resolve({ value, done: false });
    }
    const read = Promise.withResolvers();
    this.reads.push(read);
    this.pull();
    return read.promise;
  }
  pull() {
    if (this.status !== "readable" || this.isCloseRequested || !this.isStarted || this.reads.length === 0) return;
    if (this.isPulling) {
      this.isPullPending = true;
      return;
    }
    this.isPulling = true;
    new Promise((resolve) => resolve(this.source.pull?.(this.controller))).then(
      () => {
        this.isPulling = false;
        if (!this.isPullPending) return;
        this.isPullPending = false;
        this.pull();
      },
      (reason) => this.fail(reason),
    );
  }
  finish(reason) {
    if (this.status === "errored") return Promise.reject(this.reason);
    if (this.status === "closed") return Promise.resolve();
    this.chunks = [];
    this.end();
    return new Promise((resolve) => resolve(this.source.cancel?.(reason))).then(() => undefined);
  }
}
class ReadableStream {
  #state;
  constructor(source) {
    this.#state = new StreamState(source);
  }
  get locked() {
    return this.#state.reader !== null;
  }
  getReader(options) {
    if (options?.mode !== undefined) return stopAtHostStream();
    if (this.locked) throw new TypeError("Invalid state: ReadableStream is locked");
    return new ReadableStreamReader(this.#state);
  }
  cancel(reason) {
    return this.locked ? Promise.reject(new TypeError("Invalid state: ReadableStream is locked")) : this.#state.finish(reason);
  }
  tee() {
    return stopAtHostStream();
  }
  pipeTo() {
    return stopAtHostStream();
  }
  pipeThrough() {
    return stopAtHostStream();
  }
  async *values(options) {
    const reader = this.getReader();
    let isDone = false;
    try {
      while (true) {
        const { value, done } = await reader.read();
        isDone = done;
        if (done) return;
        yield value;
      }
    } catch (error) {
      isDone = true;
      throw error;
    } finally {
      if (!isDone && !options?.preventCancel) await reader.cancel();
      reader.releaseLock();
    }
  }
  [Symbol.asyncIterator]() {
    return this.values();
  }
}
exports.unstable_ImmediatePriority = 1;
exports.unstable_UserBlockingPriority = 2;
exports.unstable_NormalPriority = 3;
exports.unstable_LowPriority = 4;
exports.unstable_IdlePriority = 5;
exports.unstable_now = () => 0;
exports.unstable_scheduleCallback = (priority, callback) => {
  const task = { priority, callback };
  tasks.push(task);
  postHostTurn();
  return task;
};
const scheduleEffects = (callback) => {
  if (tasks.some((task) => task.isEffects && task.callback !== null)) return;
  exports.unstable_scheduleCallback(3, callback).isEffects = true;
};
exports.unstable_cancelCallback = (task) => {
  task.callback = null;
  const index = tasks.indexOf(task);
  if (index !== -1) tasks.splice(index, 1);
};
exports.unstable_shouldYield = () => {
  hasYielded = unitsLeft === 0;
  if (!hasYielded) unitsLeft -= 1;
  return hasYielded;
};
exports.unstable_requestPaint = () => {};
exports.unstable_getCurrentPriorityLevel = () => currentPriority;
exports.unstable_setDisableYieldValue = () => {};
exports.tlaTsHost = {
  performance: { now: () => 0 },
  console: {
    log: write("log"),
    info: write("info"),
    warn: write("warn"),
    error: write("error"),
    group: write("group"),
    groupCollapsed: write("groupCollapsed"),
    groupEnd: write("groupEnd"),
  },
  createStackError,
  markPendingRoot,
  getFreeLane,
  scheduleEffects,
  ReadableStream,
  TextEncoder,
};
`;
