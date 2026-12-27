import Queue from "yocto-queue";

let line = { first: 0, second: 0 };

const openQueue = () => {
  const queue = new Queue<number>();
  queue.enqueue(line.first);
  queue.enqueue(line.second);
  return queue;
};

export const add = (size: 1 | 2 | 3) => {
  const queue = openQueue();
  const first = queue.dequeue() ?? 0;
  queue.enqueue(first + line.second < 5 ? first + size : first);
  line = { first: queue.dequeue() ?? 0, second: queue.dequeue() ?? 0 };
};

export const isLineKept = () => line.first >= 0 && line.second >= 0;

export const isInOrder = () => {
  const queue = openQueue();
  const values = [...queue];
  return (
    queue.size === 2 &&
    queue.peek() === line.first &&
    values[0] === line.first &&
    values[1] === line.second &&
    queue.dequeue() === line.first &&
    queue.dequeue() === line.second &&
    queue.dequeue() === undefined
  );
};

export const isDrained = () => {
  const queue = openQueue();
  let total = 0;
  for (const value of queue.drain()) total += value;
  return total === line.first + line.second && queue.size === 0;
};

export const isCleared = () => {
  const queue = openQueue();
  queue.clear();
  queue.enqueue(line.second);
  return queue.size === 1 && queue.peek() === line.second;
};
