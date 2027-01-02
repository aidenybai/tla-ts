import { freeArray } from "./free-array";
import { getNextSlot } from "./state-slots";

const PAGE_BYTES = 1 << 16;
const MAXIMUM_PAGES = 1 << 16;
const SLOT_BYTES = 8;
const PAGE_WORDS = PAGE_BYTES / 4;
const PAGE_SLOTS = PAGE_BYTES / SLOT_BYTES;
const LEAST_RESERVED_WORDS = 1 << 20;

/** Shared memory for a table that can grow where it is, or undefined if the process can't reserve it. */
export const reserveSlots = (count: number): WebAssembly.Memory | undefined => {
  const pages = (count * SLOT_BYTES) / PAGE_BYTES;
  if (typeof WebAssembly === "undefined" || pages > MAXIMUM_PAGES) return undefined;
  try {
    return new WebAssembly.Memory({ initial: pages, maximum: MAXIMUM_PAGES, shared: true });
  } catch {
    // HACK: a process that can reserve no memory copies its tables instead
    return undefined;
  }
};

const growMemory = (memory: WebAssembly.Memory, length: number) => {
  try {
    memory.grow(Math.ceil((4 * length - memory.buffer.byteLength) / PAGE_BYTES));
    return true;
  } catch {
    // HACK: a process that can reserve no memory copies its arrays instead
    return false;
  }
};

/** An array of zeros that grows where it is once it is large, if the process can reserve memory for it. */
export const createWordGrower = () => {
  let memory: WebAssembly.Memory | undefined;
  return (length: number): Int32Array => {
    if (length < LEAST_RESERVED_WORDS) return new Int32Array(length);
    if (memory === undefined) memory = reserveSlots(Math.ceil(length / PAGE_WORDS) * PAGE_SLOTS);
    else if (!growMemory(memory, length)) return new Int32Array(length);
    return getSharedSlots(memory) ?? new Int32Array(length);
  };
};

/** The table in the memory, as large as the memory is now. */
export const getSharedSlots = (
  memory: WebAssembly.Memory | undefined,
): Int32Array<SharedArrayBuffer> | undefined => {
  const buffer: unknown = memory?.buffer;
  return buffer instanceof SharedArrayBuffer ? new Int32Array(buffer) : undefined;
};

/** Moves the hashes of the first half of a table to where the whole table has them. */
export const spreadSlots = (slots: Int32Array, mask: number) => {
  const wrap = (mask << 1) | 1;
  const placed = new Int32Array((mask + 1) >>> 5);
  const half = (mask + 1) | 0;
  for (let position = 0; position < half; position = (position + 2) | 0) {
    let low = slots[position] | 0;
    let high = slots[position + 1] | 0;
    if ((low | high) === 0) continue;
    if (((placed[position >>> 6] >>> ((position >>> 1) & 31)) & 1) !== 0) continue;
    slots[position] = 0;
    slots[position + 1] = 0;
    while ((low | high) !== 0) {
      let base = (low & mask) << 1;
      for (
        let step = 2;
        ((placed[base >>> 6] >>> ((base >>> 1) & 31)) & 1) !== 0;
        step = (step + 2) | 0
      ) {
        base = getNextSlot(base, step, wrap);
      }
      placed[base >>> 6] |= 1 << ((base >>> 1) & 31);
      const nextLow = slots[base] | 0;
      const nextHigh = slots[base + 1] | 0;
      slots[base] = low;
      slots[base + 1] = high;
      low = nextLow;
      high = nextHigh;
    }
  }
  freeArray(placed);
};

/** Doubles the memory of a table and gives the table in it, or undefined if the memory can't grow. */
export const growSlots = (
  memory: WebAssembly.Memory,
  mask: number,
): Int32Array<SharedArrayBuffer> | undefined => {
  try {
    memory.grow(((mask + 1) * SLOT_BYTES) / PAGE_BYTES);
  } catch {
    // HACK: a process that can reserve no memory copies its tables instead
    return undefined;
  }
  const slots = getSharedSlots(memory);
  if (slots === undefined) return undefined;
  spreadSlots(slots, mask * 2 + 1);
  return slots;
};
