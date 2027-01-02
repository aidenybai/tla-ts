import type {
  Arena,
  Cursor,
  Plain,
  TypedChunk,
  TypedChunkResult,
  TypedWorkerProgram,
} from "./typed-tier-runtime";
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
  /** Whether the search has run for long enough to start other threads. */
  isLong: () => boolean;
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
  const spares: Pick<TypedChunk, "slot" | "bytes">[] = [];
  let slots = 0;
  let part: Part | undefined;
  let found = 0;
  let received = 0;
  let sent = 0;
  let isLoaded = false;
  let isStarted = false;
  const checkPart = (checked: Part) => {
    const cursor = { data: keys.pages[checked.page], position: checked.start };
    for (let index = 0; index < checked.count; index++) states.check(states.decode(cursor));
  };
  const closePart = () => {
    if (part !== undefined) parts.push(part);
    part = undefined;
  };
  const finishPart = (result: TypedChunkResult) => {
    spares.push({ slot: result.slot, bytes: result.inputBytes });
    if (result.isFailed) checkPart(parts[received]);
    received++;
  };
  const getBuffer = (length: number) => {
    const spare = spares.pop();
    if (spare !== undefined && spare.bytes.length >= length) return spare;
    let capacity = MINIMUM_BYTES;
    while (capacity < length) capacity *= 2;
    return {
      slot: spare?.slot ?? slots++,
      bytes: new Uint8Array(new SharedArrayBuffer(capacity)),
    };
  };
  const sendParts = () => {
    for (let worker = 0; worker < workers.count; worker++) {
      while (sent < parts.length && workers.getPending(worker) < MAXIMUM_PENDING_PARTS) {
        const next = parts[sent++];
        const buffer = getBuffer(next.end - next.start);
        buffer.bytes.set(keys.pages[next.page].subarray(next.start, next.end));
        workers.send(worker, {
          kind: "chunk",
          isInitial: true,
          first: next.first,
          count: next.count,
          depth: 0,
          isFingerprinted: false,
          slot: buffer.slot,
          bytes: buffer.bytes,
        });
      }
    }
  };
  const receiveParts = () => {
    while (received < sent) {
      const result = workers.take(parts[received].first);
      if (result === undefined) return;
      finishPart(result);
    }
  };
  return {
    add: (): boolean => {
      const first = found++;
      if (!isStarted) {
        if (first < FIRST_STATES || first % PART_STATES !== 0) return false;
        if (!isLoaded) {
          isLoaded = states.isLong();
          if (isLoaded) workers.load(program);
          return false;
        }
        if (!workers.isReady()) return false;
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
        finishPart(result);
      }
    },
    isLoaded: () => isLoaded,
  };
};
