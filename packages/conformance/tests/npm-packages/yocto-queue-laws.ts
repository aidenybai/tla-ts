import Queue from "yocto-queue";
import { TLA } from "tla";

type Length = 0 | 1 | 2 | 3 | 4 | 5;

const NUMBERS = [-7, 0, 1_000_000];
const LENGTHS: Length[] = [0, 1, 2, 3, 4, 5];

const listValues = (first: number, step: number, length: Length) =>
  Array.from({ length }, (_value, index) => first + index * step);

const openQueue = (values: readonly number[]) => {
  const queue = new Queue<number>();
  for (const value of values) queue.enqueue(value);
  return queue;
};

const isSame = (left: readonly number[], right: readonly number[]) =>
  left.length === right.length && left.every((value, index) => value === right[index]);

TLA.forall(NUMBERS, NUMBERS, LENGTHS, (first: number, step: number, length: Length) => {
  const values = listValues(first, step, length);
  const queue = openQueue(values);
  return (
    queue.size === length &&
    queue.peek() === values[0] &&
    isSame([...queue], values) &&
    queue.size === length
  );
});

TLA.forall(NUMBERS, NUMBERS, LENGTHS, (first: number, step: number, length: Length) => {
  const values = listValues(first, step, length);
  const queue = openQueue(values);
  const isEachNext = values.every(
    (value, index) => queue.dequeue() === value && queue.size === length - index - 1,
  );
  return (
    isEachNext && queue.dequeue() === undefined && queue.peek() === undefined && queue.size === 0
  );
});

TLA.forall(NUMBERS, NUMBERS, LENGTHS, (first: number, step: number, length: Length) => {
  const values = listValues(first, step, length);
  const queue = openQueue(values);
  return isSame([...queue.drain()], values) && queue.size === 0 && [...queue].length === 0;
});

TLA.forall(NUMBERS, NUMBERS, LENGTHS, (first: number, step: number, length: Length) => {
  const queue = openQueue(listValues(first, step, length));
  queue.clear();
  if (queue.size !== 0 || queue.peek() !== undefined) return false;
  queue.enqueue(step);
  return isSame([...queue], [step]);
});

TLA.forall(NUMBERS, NUMBERS, LENGTHS, (first: number, step: number, length: Length) => {
  const values = listValues(first, step, length);
  const queue = openQueue(values);
  queue.dequeue();
  queue.enqueue(step);
  return isSame([...queue], [...values.slice(1), step]);
});

TLA.forall(NUMBERS, NUMBERS, LENGTHS, (first: number, step: number, length: Length) => {
  const values = listValues(first, step, length);
  const queue = openQueue(values);
  for (const value of queue.drain()) {
    if (value !== first) return false;
    break;
  }
  return isSame([...queue], values.slice(1));
});
