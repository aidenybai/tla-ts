import type { MessagePort } from "node:worker_threads";
import { type FingerprintParts, type PlacedRange, searchParts } from "./fingerprint-gap";
import type {
  RecPoolData,
  TypedChunk,
  TypedChunkResult,
  TypedWorkerProgram,
} from "./typed-tier-runtime";
import type { FasterRule } from "./rule-engine";
import { CHECK_STACK_MB, getWorkerThreads } from "./worker";

export interface TypedWorkerData {
  port: MessagePort;
  control: Int32Array;
  position: number;
}

interface TypedProgramMessage {
  kind: "program";
  program: TypedWorkerProgram;
  generation: number;
}

interface TypedRecordsMessage {
  kind: "records";
  pools: RecPoolData[];
  fasterRules: FasterRule[];
}

interface TypedFingerprintsMessage {
  kind: "fingerprints";
  shared: FingerprintParts;
}

export interface TypedRangesMessage {
  kind: "ranges";
  ranges: PlacedRange[];
}

export interface TypedRulesMessage {
  kind: "rules";
  fasterRules: FasterRule[];
}

/** The shared buffers of a slot, which a message leaves out when the other thread has them. */
export interface ChunkBuffers {
  input?: Uint8Array<SharedArrayBuffer>;
  records?: Int32Array<SharedArrayBuffer>;
  output?: Uint8Array<SharedArrayBuffer>;
}

export interface TypedChunkMessage
  extends Omit<TypedChunk, "bytes" | "recycledRecords" | "recycledBytes">, ChunkBuffers {
  /** Whether the worker may write its results into the buffers of the slot. */
  isRecycling: boolean;
}

export interface TypedResultMessage
  extends Omit<TypedChunkResult, "records" | "bytes" | "inputBytes">, ChunkBuffers {}

export type TypedWorkerMessage =
  | TypedProgramMessage
  | TypedRecordsMessage
  | TypedFingerprintsMessage
  | TypedChunkMessage;

const NO_BYTES = new Uint8Array(new SharedArrayBuffer(0));
const NO_WORDS = new Int32Array(new SharedArrayBuffer(0));

const noteBuffers = (known: ChunkBuffers[], slot: number, buffers: ChunkBuffers): ChunkBuffers => {
  const old = known[slot];
  const noted: ChunkBuffers = {
    input: buffers.input ?? old?.input,
    records: buffers.records ?? old?.records,
    output: buffers.output ?? old?.output,
  };
  known[slot] = noted;
  return noted;
};

const takeUnsent = (known: ChunkBuffers[], slot: number, buffers: ChunkBuffers): ChunkBuffers => {
  const old = known[slot];
  noteBuffers(known, slot, buffers);
  return {
    input: buffers.input === old?.input ? undefined : buffers.input,
    records: buffers.records === old?.records ? undefined : buffers.records,
    output: buffers.output === old?.output ? undefined : buffers.output,
  };
};

const createChunkMessage = (known: ChunkBuffers[], chunk: TypedChunk): TypedChunkMessage => ({
  kind: chunk.kind,
  isInitial: chunk.isInitial,
  first: chunk.first,
  count: chunk.count,
  depth: chunk.depth,
  isFingerprinted: chunk.isFingerprinted,
  slot: chunk.slot,
  coordHashes: chunk.coordHashes,
  coordMask: chunk.coordMask,
  claims: chunk.claims,
  hashedValues: chunk.hashedValues,
  isRecycling: chunk.recycledRecords !== undefined,
  ...takeUnsent(known, chunk.slot, {
    input: chunk.bytes,
    records: chunk.recycledRecords,
    output: chunk.recycledBytes,
  }),
});

/** Gives the chunk of a message, with the buffers that earlier messages of its slot brought. */
export const readChunk = (known: ChunkBuffers[], message: TypedChunkMessage): TypedChunk => {
  const buffers = noteBuffers(known, message.slot, message);
  return {
    ...message,
    bytes: buffers.input ?? NO_BYTES,
    recycledRecords: message.isRecycling ? buffers.records : undefined,
    recycledBytes: message.isRecycling ? buffers.output : undefined,
  };
};

/** Gives the message for a result, without the buffers that the main thread has. */
export const createResultMessage = (
  known: ChunkBuffers[],
  result: TypedChunkResult,
): TypedResultMessage => ({
  first: result.first,
  count: result.count,
  isFailed: result.isFailed,
  isRecordMissing: result.isRecordMissing,
  isFingerprinted: result.isFingerprinted,
  slot: result.slot,
  hashedValues: result.hashedValues,
  escapes: result.escapes,
  ...takeUnsent(known, result.slot, {
    input: result.inputBytes,
    records: result.records,
    output: result.bytes,
  }),
});

const readResult = (known: ChunkBuffers[], message: TypedResultMessage): TypedChunkResult => {
  const buffers = noteBuffers(known, message.slot, message);
  return {
    ...message,
    records: buffers.records ?? NO_WORDS,
    bytes: buffers.output ?? NO_BYTES,
    inputBytes: buffers.input ?? NO_BYTES,
  };
};

export interface TypedWorkers {
  count: number;
  /** Replaces the threads that still expand states of a search that started over. */
  load: (program: TypedWorkerProgram) => void;
  loadRecords: (pools: RecPoolData[], fasterRules: FasterRule[]) => void;
  /** Returns the faster rules that the threads made since the last call. */
  takeFasterRules: () => FasterRule[];
  isReady: () => boolean;
  send: (worker: number, chunk: TypedChunk) => void;
  getPending: (worker: number) => number;
  /** Holds a result that the main thread made until it is received. */
  keep: (result: TypedChunkResult) => void;
  /** Returns the result of a chunk if it's there. */
  take: (first: number) => TypedChunkResult | undefined;
  /** Waits for a chunk, unless onWait did other work in the meantime. */
  receive: (first: number, onWait: () => boolean) => TypedChunkResult;
  /** Searches the parts of the fingerprints after the last chunk, with the main thread if it's free. */
  searchFingerprints: (shared: FingerprintParts, isMainFree: boolean) => PlacedRange[];
  stop: () => void;
}

export const createTypedWorkers = (
  count: number,
  url = new URL("./typed-tier-worker.js", import.meta.url),
): TypedWorkers | undefined => {
  const threads = getWorkerThreads();
  const fileSystem: typeof import("node:fs") | undefined =
    globalThis.process?.getBuiltinModule?.("node:fs");
  if (threads === undefined || fileSystem?.existsSync(url) !== true) return undefined;
  const createControl = () => new Int32Array(new SharedArrayBuffer(4 * (count + 1)));
  let control = createControl();
  const results = new Map<number, TypedChunkResult>();
  const pending = new Int32Array(count);
  const workers: { worker: import("node:worker_threads").Worker; port: MessagePort }[] = [];
  // HACK: Bun counts a shared buffer as new memory each time a thread gets it, and collects garbage at the wrong times.
  const sentBuffers: ChunkBuffers[][] = [];
  const sentTables: Pick<TypedChunk, "coordHashes" | "claims">[] = [];
  const found: PlacedRange[][] = [];
  const fasterRules: FasterRule[] = [];
  let generation = 0;
  let received = 0;
  const drain = () => {
    if (Atomics.load(control, 0) === received) return;
    for (let position = 0; position < workers.length; position++) {
      let packet = threads.receiveMessageOnPort(workers[position].port);
      while (packet) {
        const result: TypedResultMessage | TypedRangesMessage | TypedRulesMessage = packet.message;
        if ("ranges" in result) found.push(result.ranges);
        else if ("fasterRules" in result) fasterRules.push(...result.fasterRules);
        else {
          results.set(result.first, readResult(sentBuffers[position], result));
          pending[position]--;
        }
        received++;
        packet = threads.receiveMessageOnPort(workers[position].port);
      }
    }
  };
  const stop = () => {
    for (const worker of workers) void worker.worker.terminate();
    workers.length = 0;
    results.clear();
    found.length = 0;
    fasterRules.length = 0;
    pending.fill(0);
    received = 0;
    control = createControl();
  };
  const take = (first: number) => {
    drain();
    const result = results.get(first);
    results.delete(first);
    return result;
  };
  return {
    count,
    load: (program) => {
      if (results.size > 0 || pending.some((chunks) => chunks > 0)) stop();
      for (let position = workers.length; position < count; position++) {
        const channel = new threads.MessageChannel();
        const worker = new threads.Worker(url, {
          workerData: { port: channel.port2, control, position } satisfies TypedWorkerData,
          transferList: [channel.port2],
          resourceLimits: { stackSizeMb: CHECK_STACK_MB },
        });
        worker.unref();
        channel.port1.unref();
        workers.push({ worker, port: channel.port1 });
      }
      generation++;
      sentTables.length = 0;
      sentBuffers.length = 0;
      for (const worker of workers) {
        sentBuffers.push([]);
        worker.worker.postMessage({
          kind: "program",
          program,
          generation,
        } satisfies TypedProgramMessage);
      }
    },
    loadRecords: (pools, sentRules) => {
      const message: TypedRecordsMessage = { kind: "records", pools, fasterRules: sentRules };
      for (const worker of workers) worker.worker.postMessage(message);
    },
    takeFasterRules: () => fasterRules.splice(0),
    isReady: () => {
      for (let position = 1; position <= count; position++) {
        if (Atomics.load(control, position) !== generation) return false;
      }
      return true;
    },
    send: (worker, chunk) => {
      pending[worker]++;
      const sent = sentTables[worker];
      sentTables[worker] = { coordHashes: chunk.coordHashes, claims: chunk.claims };
      // Transferring a buffer detaches it, which deoptimizes every function V8 compiled to read typed arrays.
      workers[worker].worker.postMessage({
        ...createChunkMessage(sentBuffers[worker], chunk),
        coordHashes: chunk.coordHashes === sent?.coordHashes ? undefined : chunk.coordHashes,
        claims: chunk.claims === sent?.claims ? undefined : chunk.claims,
      } satisfies TypedChunkMessage);
    },
    getPending: (worker) => {
      drain();
      return pending[worker];
    },
    keep: (result) => {
      results.set(result.first, result);
    },
    take,
    receive: (first, onWait) => {
      for (;;) {
        const seen = Atomics.load(control, 0);
        const result = take(first);
        if (result) return result;
        if (!onWait()) Atomics.wait(control, 0, seen);
      }
    },
    searchFingerprints: (shared, isMainFree) => {
      const message: TypedFingerprintsMessage = { kind: "fingerprints", shared };
      for (const worker of workers) worker.worker.postMessage(message);
      const ranges = isMainFree ? searchParts(shared) : [];
      for (;;) {
        const seen = Atomics.load(control, 0);
        drain();
        if (found.length === workers.length) {
          return ranges.concat(...found.splice(0), searchParts(shared));
        }
        Atomics.wait(control, 0, seen);
      }
    },
    stop,
  };
};
