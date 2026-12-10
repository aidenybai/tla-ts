import { getErrorCode } from "../errors";
import { fileSystem } from "../file-system";

const STATE = 0;
const CHECKED_EXPORT = 1;
const LENGTH = 2;

const HOLDING = 1;
const RELEASED = 2;
const TAKEN = 3;

const RECORD_HEADER = 5;
const MAX_HELD_BYTES = 2 ** 28;

export interface HeldOutput {
  control: Int32Array;
  bytes: SharedArrayBuffer;
}

export const createHeldOutput = (): HeldOutput => {
  const control = new Int32Array(new SharedArrayBuffer(3 * Int32Array.BYTES_PER_ELEMENT));
  control[STATE] = HOLDING;
  control[CHECKED_EXPORT] = -1;
  return { control, bytes: new SharedArrayBuffer(0, { maxByteLength: MAX_HELD_BYTES }) };
};

const isHeldOutput = (value: unknown): value is HeldOutput =>
  typeof value === "object" &&
  value !== null &&
  Reflect.get(value, "control") instanceof Int32Array &&
  Reflect.get(value, "bytes") instanceof SharedArrayBuffer;

const getWorkerData = (key: string): unknown =>
  Reflect.get(Object(process.getBuiltinModule("node:worker_threads").workerData), key);

export const getHeldOutput = () => {
  const held = getWorkerData("heldOutput");
  return isHeldOutput(held) ? held : undefined;
};

export const getHeldExports = (): ReadonlyMap<number, string> => {
  const indexes = getWorkerData("heldExports");
  const heapMb =
    process.getBuiltinModule("node:worker_threads").resourceLimits.maxOldGenerationSizeMb;
  return new Map(
    (Array.isArray(indexes) ? indexes : []).flatMap((index): [number, string][] =>
      typeof index === "number"
        ? [[index, `its check ran out of Node's default heap of ${heapMb} MB`]]
        : [],
    ),
  );
};

export const writeAll = (descriptor: number, bytes: Uint8Array) => {
  let written = 0;
  while (written < bytes.length) {
    try {
      written += fileSystem.writeSync(descriptor, bytes, written);
    } catch (error) {
      if (getErrorCode(error) !== "EAGAIN") throw error;
    }
  }
};

const takeHeldOutput = (held: HeldOutput, next: number) => {
  if (Atomics.compareExchange(held.control, STATE, HOLDING, next) !== HOLDING) return false;
  Atomics.notify(held.control, STATE);
  return true;
};

const writeHeldOutput = (held: HeldOutput) => {
  const length = Atomics.load(held.control, LENGTH);
  const view = new Uint8Array(held.bytes);
  const header = new DataView(held.bytes);
  for (let offset = 0; offset < length;) {
    const end = offset + RECORD_HEADER + header.getUint32(offset + 1, true);
    writeAll(view[offset], view.subarray(offset + RECORD_HEADER, end));
    offset = end;
  }
};

export const releaseHeldOutput = (held: HeldOutput) => {
  if (takeHeldOutput(held, RELEASED)) writeHeldOutput(held);
};

export const streamWorkerOutput = () => {
  const held = getHeldOutput();
  if (held !== undefined) releaseHeldOutput(held);
};

export const flushHeldOutput = (held: HeldOutput) => {
  if (takeHeldOutput(held, TAKEN)) writeHeldOutput(held);
};

const dropHeldOutput = (held: HeldOutput) => {
  takeHeldOutput(held, TAKEN);
};

const isHolding = (held: HeldOutput) => Atomics.load(held.control, STATE) === HOLDING;

export const holdWrite = (held: HeldOutput, descriptor: number, bytes: Uint8Array) => {
  if (!isHolding(held)) return false;
  const length = held.control[LENGTH];
  const end = length + RECORD_HEADER + bytes.length;
  if (end > held.bytes.maxByteLength) {
    releaseHeldOutput(held);
    return false;
  }
  if (end > held.bytes.byteLength) {
    held.bytes.grow(Math.min(held.bytes.maxByteLength, Math.max(end, 2 * held.bytes.byteLength)));
  }
  const view = new Uint8Array(held.bytes);
  view[length] = descriptor;
  new DataView(held.bytes).setUint32(length + 1, bytes.length, true);
  view.set(bytes, length + RECORD_HEADER);
  Atomics.store(held.control, LENGTH, end);
  return true;
};

export const clearHeldOutput = (held: HeldOutput) => {
  if (!isHolding(held)) return false;
  Atomics.store(held.control, LENGTH, 0);
  return true;
};

export const markCheckedExport = (held: HeldOutput, index: number) => {
  Atomics.store(held.control, CHECKED_EXPORT, index);
};

const getCheckedExport = (held: HeldOutput) =>
  isHolding(held) ? Atomics.load(held.control, CHECKED_EXPORT) : -1;

export const releaseOutOfHeap = (held: HeldOutput, heldExports: readonly number[]) => {
  const checked = getCheckedExport(held);
  if (checked < 0) {
    flushHeldOutput(held);
    return undefined;
  }
  dropHeldOutput(held);
  return [...heldExports, checked];
};

export const waitForRelease = (held: HeldOutput) => {
  const waited = Atomics.waitAsync(held.control, STATE, HOLDING);
  return waited.async ? waited.value.then(() => undefined) : Promise.resolve();
};
