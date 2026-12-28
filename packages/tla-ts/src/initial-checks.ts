import type { Arena, Cursor, Plain, TypedWorkerProgram } from "./typed-tier-runtime";
import type { TypedWorkers } from "./typed-tier-workers";

const FIRST_STATES = 2048;
const PART_STATES = 512;
const MAXIMUM_PENDING_PARTS = 3;
const MINIMUM_BYTES = 1 << 14;

interface InitialStates {
  keys: Arena;
  decode: (cursor: Cursor) => Plain[];
  /** Throws if an initial state breaks an invariant. */
  check: (state: Plain[]) => void;
}

interface Part {
  first: number;
  count: number;
  page: number;
  start: number;
  end: number;
}

/** Checks the invariants of a large number of initial states in other threads while this one finds them. */
export const createInitialChecks = (
  workers: TypedWorkers,
  program: TypedWorkerProgram,
  states: InitialStates,
) => {
  const keys = states.keys;
  const parts: Part[] = [];
  const spares: Uint8Array<SharedArrayBuffer>[] = [];
  let part: Part | undefined;
  let found = 0;
  let received = 0;
  let sent = 0;
  let isStarted = false;
  const checkPart = (checked: Part) => {
    const cursor = { data: keys.pages[checked.page], position: checked.start };
    for (let index = 0; index < checked.count; index++) states.check(states.decode(cursor));
  };
  const closePart = () => {
    if (part !== undefined) parts.push(part);
    part = undefined;
  };
  const finishPart = (bytes: Uint8Array<SharedArrayBuffer>, isFailed: boolean) => {
    spares.push(bytes);
    if (isFailed) checkPart(parts[received]);
    received++;
  };
  const getBytes = (length: number) => {
    const spare = spares.pop();
    if (spare !== undefined && spare.length >= length) return spare;
    let capacity = MINIMUM_BYTES;
    while (capacity < length) capacity *= 2;
    return new Uint8Array(new SharedArrayBuffer(capacity));
  };
  const sendParts = () => {
    for (let worker = 0; worker < workers.count; worker++) {
      while (sent < parts.length && workers.getPending(worker) < MAXIMUM_PENDING_PARTS) {
        const next = parts[sent++];
        const bytes = getBytes(next.end - next.start);
        bytes.set(keys.pages[next.page].subarray(next.start, next.end));
        workers.send(worker, {
          kind: "chunk",
          isInitial: true,
          first: next.first,
          count: next.count,
          depth: 0,
          isFingerprinted: false,
          bytes,
        });
      }
    }
  };
  const receiveParts = () => {
    while (received < sent) {
      const result = workers.take(parts[received].first);
      if (result === undefined) return;
      finishPart(result.inputBytes, result.isFailed);
    }
  };
  return {
    add: (): boolean => {
      const first = found++;
      if (!isStarted) {
        if (first === FIRST_STATES) workers.load(program);
        const isDue = first > FIRST_STATES && first % PART_STATES === 0;
        if (!isDue || !workers.isReady()) return false;
        isStarted = true;
      }
      const page = keys.pages.length - 1;
      if (part?.page !== page) closePart();
      part ??= { first, count: 0, page, start: keys.start, end: 0 };
      part.count++;
      part.end = keys.size;
      if (part.count === PART_STATES) {
        closePart();
        receiveParts();
        sendParts();
      }
      return true;
    },
    finish: () => {
      closePart();
      while (received < parts.length) {
        receiveParts();
        sendParts();
        const last = parts.length > sent ? parts.pop() : undefined;
        if (last !== undefined) {
          checkPart(last);
          continue;
        }
        if (received === parts.length) return;
        const result = workers.receive(parts[received].first, () => false);
        finishPart(result.inputBytes, result.isFailed);
      }
    },
    isLoaded: () => found > FIRST_STATES,
  };
};
