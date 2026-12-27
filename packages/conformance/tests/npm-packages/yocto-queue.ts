import Queue from "yocto-queue";

type Item = 1 | 2 | 3;

const queue = new Queue<Item>();
let expected: Item[] = [];
let isTaken = true;

export const enqueue = (item: Item) => {
  if (expected.length === 3) return;
  queue.enqueue(item);
  expected = [...expected, item];
};

export const dequeue = () => {
  isTaken = queue.dequeue() === expected[0];
  expected = expected.slice(1);
};

export const clear = () => {
  queue.clear();
  expected = [];
};

export const drain = () => {
  isTaken = [...queue.drain()].join() === expected.join();
  expected = [];
};

export const isOrderKept = () => [...queue].join() === expected.join();

export const isSizeKept = () => queue.size === expected.length;

export const isPeekFirst = () => queue.peek() === expected[0];

export const isTakenInOrder = () => isTaken;
