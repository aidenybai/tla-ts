type Name = "a" | "b";

let step = 0;
let count = 0;
let other = 1;
let list: number[] = [];
let record = { size: 0, text: "" };
const map = new Map<Name, number>();
const set = new Set<number>();

const wrap = (value: number) => ((value % 4) + 4) % 4;
const sum = (depth: number): number => (depth <= 0 ? other : 1 + sum(depth - 2));

export const changeList = (item: 0 | 1) => {
  if (step !== 0) return;
  step = 1;
  if (list.length < 3) list.push(wrap(list.reduce((total, value) => total + value * 2, item)));
  else list = [];
  list.push(2, 1);
  list = list.map((value) => wrap(value + count)).slice(-2);
  list = list.filter((value) => value !== 3).concat([0]);
  list.unshift(3);
  list.reverse();
  list.sort((left, right) => left - right);
  if (list.some((value, index) => value === index)) count = wrap(count + 1);
  if (list.every((value) => value !== list.length)) other = wrap(-list.length);
  if (list.includes(2) || list.indexOf(1) >= 0) count = wrap(list[0] ?? 0);
  if ((list.find((value) => value > 1) ?? 0) > 2) list.pop();
  if (list.findIndex((value) => value === 2) === 1) list.shift();
  list.splice(0, 1);
  list = [...list, 1].slice(0, 2);
  list[0] = Math.max(list[0] ?? 0, Math.min(count, 3), Math.abs(-1), Math.floor(1.5), 0);
  record = { ...record, size: wrap(list.length + (list.at(-1) ?? 0)) };
};

export const changeCollections = (name: Name, value: 0 | 1 | 2) => {
  if (step !== 1) return;
  step = 2;
  map.set(name, wrap(value));
  map.set("a", wrap((map.get("a") ?? 0) + 1));
  if (map.has("b") && map.size > 1) map.delete("b");
  if (set.size < 3) set.add(wrap(value + 3));
  else set.clear();
  set.add(value);
  if (set.has(map.get(name) ?? 0)) set.delete(3);
  for (const held of set) count = wrap(count + held);
  for (const [key, held] of map) if (held > 2) record.text = key;
  map.forEach((held) => {
    count = wrap(count + held);
  });
  set.forEach((held) => {
    count = wrap(count + held);
  });
  for (const held of list) other = wrap(other + held);
  for (let index = 0; index < list.length; index++)
    other = wrap(other + index * (list[index] ?? 0));
  list = [...set, ...map.values()].slice(0, 2);
  if ([...map.keys()].length > 5) map.clear();
};

export const changeText = (name: Name) => {
  if (step !== 2) return;
  step = 3;
  record.text = record.text.length < 2 ? record.text + name : "";
  record.text = `${record.text}${count}`;
  if (record.text.startsWith("a") || record.text.includes("b"))
    record.text = record.text.slice(0, 1);
  record.size = wrap(record.text.length + sum(3));
  if (record.text === "a" && typeof count === "number") record = { size: 0, text: "" };
};

export const changeControl = (choice: 0 | 1 | 2) => {
  if (step !== 3) return;
  step = 4;
  try {
    if (choice === 1) throw new Error("one");
    count = wrap(count + 1);
  } catch {
    other = 0;
  }
  switch (wrap(choice)) {
    case 0:
      count = 0;
      break;
    case 1:
      other = wrap(map.get("a") ?? 0);
      break;
    default:
      record.size = wrap(count);
  }
  let turns = 0;
  while (turns < 2) turns++;
  other = Math.trunc(turns / 2) === 1 && !(count > 2) ? wrap(other - 1) : other;
};

export const isBounded = () => list.length <= 4 && set.size <= 4 && record.text.length <= 3;
