export const CLAIM = 0;
export const PUBLISHED = 1;
export const LIMIT = 2;
export const SIGNAL = 3;
export const RESULTS = 4;
export const STOPPED = 5;
export const STARTED = 6;
const FIRST_WORKER = 7;

const WINDOW_PER_WORKER = 16;

export const getWindow = (count: number) => WINDOW_PER_WORKER * count;

export const getControlLength = (count: number) => FIRST_WORKER + 2 * count + getWindow(count);
export const getStatusWord = (worker: number) => FIRST_WORKER + 2 * worker;
export const getClaimWord = (worker: number) => FIRST_WORKER + 2 * worker + 1;

export const WORKER_READY = 1;
export const WORKER_GONE = 2;

export const notify = (control: Int32Array, word: number) => {
  Atomics.add(control, word, 1);
  Atomics.notify(control, word);
};

const getSearchWord = (control: Int32Array, window: number, index: number) =>
  control.length - window + (index % window);

export const markExpandedBySearch = (control: Int32Array, window: number, index: number) => {
  Atomics.store(control, getSearchWord(control, window, index), index + 1);
};

export const releaseTasks = (control: Int32Array, end: number) => {
  let claimed = Atomics.load(control, CLAIM);
  while (claimed < end) claimed = Atomics.compareExchange(control, CLAIM, claimed, end);
};

const isExpandedBySearch = (control: Int32Array, window: number, index: number) =>
  Atomics.load(control, getSearchWord(control, window, index)) === index + 1;

export const claimState = (control: Int32Array, window: number, worker: number) => {
  const claimWord = getClaimWord(worker);
  for (;;) {
    if (Atomics.load(control, STOPPED) === 1) return -1;
    const signal = Atomics.load(control, SIGNAL);
    const index = Atomics.load(control, CLAIM);
    if (index >= Math.min(Atomics.load(control, PUBLISHED), Atomics.load(control, LIMIT))) {
      Atomics.wait(control, SIGNAL, signal);
      continue;
    }
    Atomics.store(control, claimWord, index);
    const isClaimed = Atomics.compareExchange(control, CLAIM, index, index + 1) === index;
    if (isClaimed && !isExpandedBySearch(control, window, index)) return index;
    Atomics.store(control, claimWord, -1);
  }
};
