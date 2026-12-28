import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { scheduler } from "node:timers/promises";
import { expect, it, onTestFinished } from "vite-plus/test";
import type { TypedChunk, TypedWorkerProgram } from "../../src/typed-tier-runtime";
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
