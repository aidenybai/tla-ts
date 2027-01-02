import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { scheduler } from "node:timers/promises";
import { expect, it, onTestFinished } from "vite-plus/test";
import { divideFingerprints, joinRanges } from "../../src/fingerprint-gap";
import {
  createChunkExpander,
  FIRST_UNCACHED_MASK,
  type TypedChunk,
  type TypedWorkerProgram,
} from "../../src/typed-tier-runtime";
import { createTypedWorkers } from "../../src/typed-tier-workers";

const WORKER = pathToFileURL(join(import.meta.dirname, "../../dist/typed-tier-worker.js"));

const IDLE =
  "return { invariants: [], constraints: [], actionConstraints: [], composed: [0], decode: () => [], next: () => {} };";

const READ_TABLES = `const composed = [0];
return { invariants: [], constraints: [], actionConstraints: [], composed, decode: () => [], next: () => {},
  createWorkerNext: (context) => () => { composed[0] = context.coordHashes[0] + context.claims[0]; } };`;

const getProgram = (source = IDLE): TypedWorkerProgram => ({
  code: {
    source,
    inputs: {
      constants: [],
      constantSets: [],
      bitmaps: [],
      ranks: new Int32Array(0),
      rankOrder: new Int32Array(0),
      indexes: [],
      lookups: [],
      atoms: [],
      preimages: [],
      texts: [],
    },
  },
  rules: undefined,
  hasRecords: false,
  fingerprinter: undefined,
  isEncoded: true,
  isRepresented: false,
  isDeadlockChecked: false,
  live: undefined,
});

const createChunk = (mark: number): TypedChunk => ({
  kind: "chunk",
  first: 5,
  count: 1,
  depth: 1,
  isFingerprinted: false,
  slot: 0,
  bytes: new Uint8Array(new SharedArrayBuffer(4)).fill(mark),
});

it("drops the chunks of a search that started over", async () => {
  const workers = createTypedWorkers(1, WORKER);
  if (workers === undefined) throw new RangeError("The worker is not built");
  onTestFinished(workers.stop);
  const load = async () => {
    workers.load(getProgram());
    while (!workers.isReady()) await scheduler.wait(1);
  };
  await load();
  workers.send(0, createChunk(1));
  await load();
  expect(workers.getPending(0)).toBe(0);
  workers.send(0, createChunk(2));
  const result = workers.receive(5, () => false);
  expect(result.isFailed).toBe(false);
  expect(result.inputBytes[0]).toBe(2);
});

it("expands every chunk with the newest tables", async () => {
  const workers = createTypedWorkers(1, WORKER);
  if (workers === undefined) throw new RangeError("The worker is not built");
  onTestFinished(workers.stop);
  const load = async () => {
    workers.load(getProgram(READ_TABLES));
    while (!workers.isReady()) await scheduler.wait(1);
  };
  const createTable = (word: number) => new Int32Array(new SharedArrayBuffer(4)).fill(word);
  const readTables = (coordHashes: TypedChunk["coordHashes"], claims: TypedChunk["claims"]) => {
    workers.send(0, { ...createChunk(1), coordHashes, claims });
    const result = workers.receive(5, () => false);
    expect(result.isFailed).toBe(false);
    return result.records[2];
  };
  const hashes = createTable(1);
  const claims = createTable(10);
  await load();
  expect(readTables(hashes, claims)).toBe(11);
  expect(readTables(hashes, claims)).toBe(11);
  hashes[0] = 2;
  expect(readTables(hashes, claims)).toBe(12);
  expect(readTables(createTable(3), claims)).toBe(13);
  await load();
  expect(readTables(hashes, claims)).toBe(12);
  workers.stop();
  await load();
  expect(readTables(hashes, claims)).toBe(12);
});

it("searches the fingerprints on every thread, and alone once they have stopped", async () => {
  const workers = createTypedWorkers(2, WORKER);
  if (workers === undefined) throw new RangeError("The worker is not built");
  onTestFinished(workers.stop);
  workers.load(getProgram());
  while (!workers.isReady()) await scheduler.wait(1);
  const pages = [
    [7, 0, 1, 1 << 30],
    [9, 0, 40, -5],
    [50, 3, 51, 3],
  ].map((words) => {
    const page = new Int32Array(new SharedArrayBuffer(4 * words.length));
    page.set(words);
    return page;
  });
  const search = () => {
    const shared = divideFingerprints({ pages, size: 10 }, 5);
    const distance = joinRanges(workers.searchFingerprints(shared, false));
    return { distance, tries: shared.next[0] };
  };
  expect(search()).toEqual({ distance: 2n, tries: 8 });
  expect(search()).toEqual({ distance: 2n, tries: 8 });
  workers.stop();
  expect(search()).toEqual({ distance: 2n, tries: 6 });
});

const EMIT_NEXT = `const composed = [0]; let first = 1;
return { invariants: [], constraints: [], actionConstraints: [], composed, decode: () => [],
  hash: (state, _arena, hash) => { hash[0] = state[0]; hash[1] = 1; },
  encode: (state, arena) => { arena.start = arena.size; arena.words[arena.size >> 2] = state[0]; arena.size += 4; },
  next: (_state, emit) => { for (let word = first; word < first + 32; word++) emit([word], false); first += 32; } };`;

it.each([
  ["looks up every chunk's states while the table fits the CPU's cache", 1023, 32, 17],
  ["looks up every chunk's states while that finds many", FIRST_UNCACHED_MASK, 4, 17],
  ["looks up the states of one chunk in 16 once that finds few", FIRST_UNCACHED_MASK, 32, 2],
])("%s", (_name, mask, distance, lookups) => {
  const merged = new Int32Array(new SharedArrayBuffer(8 * (mask + 1)));
  for (let word = distance; word <= 1023; word += distance) {
    merged[2 * word] = word;
    merged[2 * word + 1] = 1;
  }
  const expander = createChunkExpander(getProgram(EMIT_NEXT), (_worker, compiled) => ({
    compiled,
    fingerprint: undefined,
  }));
  const sent = Array.from({ length: 17 }, () => {
    const chunk = { ...createChunk(1), coordHashes: merged, coordMask: mask };
    return expander.expand(chunk).records[3];
  });
  expect(new Set(sent)).toEqual(new Set(lookups === 17 ? [32 - 32 / distance] : [31, 32]));
  expect(sent.filter((count) => count < 32)).toHaveLength(lookups);
});

it("hands over the states that every chunk finds, from the first one on", () => {
  const expander = createChunkExpander(getProgram(EMIT_NEXT), undefined);
  const readStates = () => [...new Int32Array(expander.expand(createChunk(1)).bytes.buffer, 0, 32)];
  expect(readStates()).toEqual(Array.from({ length: 32 }, (_value, index) => index + 1));
  expect(readStates()).toEqual(Array.from({ length: 32 }, (_value, index) => index + 33));
});

const GROW_RECORDS = `const composed = [0]; let words = 0;
return { invariants: [], constraints: [], actionConstraints: [], composed, decode: () => [], next: () => {},
  createWorkerNext: (context) => () => {
    words += 1 << 16;
    while (context.records.data.length < words) context.growRecords(context.records);
    context.records.data[words - 1] = words;
    context.records.size = words;
  } };`;

it("doesn't write into the empty buffers of a chunk of initial states", async () => {
  const workers = createTypedWorkers(1, WORKER);
  if (workers === undefined) throw new RangeError("The worker is not built");
  onTestFinished(workers.stop);
  workers.load(getProgram(READ_TABLES));
  while (!workers.isReady()) await scheduler.wait(1);
  workers.send(0, { ...createChunk(1), isInitial: true });
  expect(workers.receive(5, () => false).records).toHaveLength(0);
  const table = new Int32Array(new SharedArrayBuffer(4)).fill(7);
  workers.send(0, { ...createChunk(2), coordHashes: table, claims: table });
  expect(workers.receive(5, () => false).records[2]).toBe(14);
});

it("hands over buffers that are about as large as the results and keeps earlier results", () => {
  const expander = createChunkExpander(getProgram(READ_TABLES), undefined);
  const expand = (value: number) => {
    const table = new Int32Array(new SharedArrayBuffer(4)).fill(value);
    return expander.expand({ ...createChunk(value), coordHashes: table, claims: table });
  };
  const first = expand(3);
  expect(first.records).toHaveLength(1 << 10);
  expect(first.bytes).toHaveLength(1 << 12);
  expect(expand(9).records[2]).toBe(18);
  expect(first.records[2]).toBe(6);
});

it("uses the buffers of a slot again, also those that the worker made larger", async () => {
  const workers = createTypedWorkers(1, WORKER);
  if (workers === undefined) throw new RangeError("The worker is not built");
  onTestFinished(workers.stop);
  workers.load(getProgram(GROW_RECORDS));
  while (!workers.isReady()) await scheduler.wait(1);
  const expand = (chunk: TypedChunk) => {
    workers.send(0, chunk);
    return workers.receive(5, () => false);
  };
  const first = expand(createChunk(1));
  expect(first.records[(1 << 16) - 1]).toBe(1 << 16);
  const next = {
    ...createChunk(2),
    recycledRecords: first.records,
    recycledBytes: first.bytes,
  };
  const second = expand(next);
  expect(second.records[(1 << 17) - 1]).toBe(1 << 17);
  expect(second.bytes).toBe(first.bytes);
  expect(second.inputBytes).toBe(next.bytes);
  const other = expand({ ...createChunk(3), slot: 1 });
  expect(other.records).not.toBe(second.records);
  expect(other.inputBytes[0]).toBe(3);
  const last = expand({ ...createChunk(4), recycledRecords: second.records });
  expect(last.records[(1 << 18) - 1]).toBe(1 << 18);
  expect(last.inputBytes[0]).toBe(4);
});
