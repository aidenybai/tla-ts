type Name = "first" | "second";

let step = 0;
let list: number[] = [];
let text = "";
let record: { count: number; label: string; inner?: { depth: number } } = { count: 0, label: "" };
const map = new Map<Name, number>();
const set = new Set<number>();

const wrap = (value: number) => ((value % 4) + 4) % 4;
const sum = (depth: number): number => (depth <= 0 ? 0 : 1 + sum(depth - 1));

class Counter {
  static made = 0;
  #value: number;
  constructor(value: number) {
    this.#value = value;
    Counter.made++;
  }
  get value() {
    return this.#value;
  }
  set value(next: number) {
    this.#value = next;
  }
  add(amount = 1) {
    this.#value += amount;
    return this;
  }
}

class Named extends Counter {
  readonly name: string;
  constructor(name: string, value: number) {
    super(value);
    this.name = name;
  }
  override add(amount?: number) {
    return super.add(amount);
  }
  toString() {
    return `${this.name}:${this.value}`;
  }
}

export const changeList = (item: 0 | 1) => {
  if (step !== 0) return;
  step = 1;
  list.push(item, 2, 1);
  list = list.map((value) => wrap(value + 1)).filter((value) => value !== 0);
  list.unshift(3);
  list.reverse();
  list = [...list, ...set, 1].slice(-3).concat([0]);
  list.sort((left, right) => left - right);
  if (list.some((value) => value > 2) && !list.every((value) => value > 0)) list.pop();
  list.splice(0, 1, list.shift() ?? 0);
  list[0] = Math.max(list[0] ?? 0, Math.min(list.length, 3), Math.abs(-1), Math.floor(1.5));
  const total = list.reduce((left, right) => left + right, 0);
  if (list.includes(total) || list.indexOf(2) === 0 || list.find((value) => value === 9)) list = [];
  if (list.findIndex((value) => value === 2) === 7 || Array.isArray(total)) list.length = 0;
  record.count = wrap(list.flatMap((value) => [value, value]).length + (list.at(-1) ?? 0));
};

export const changeCollections = (name: Name, value: 0 | 1 | 2) => {
  if (step !== 1) return;
  step = 2;
  map.set(name, value);
  map.set("first", (map.get("first") ?? 0) + 1);
  if (map.has("second")) map.delete("second");
  set.add(value);
  set.add(wrap(value + 3));
  if (set.has(5)) set.delete(5);
  for (const [key, held] of map) record.label = `${key}${held}`;
  for (const held of set) record.count = wrap(record.count + held);
  map.forEach((held) => {
    record.count = wrap(record.count + held);
  });
  list = [...set, ...map.values()].slice(0, 3);
  if (map.size + set.size > 9 || [...map.keys()].length > 9) set.clear();
  if ([...map.entries()].length === 0) map.clear();
};

export const changeText = () => {
  if (step !== 2) return;
  step = 3;
  text = ["b", "a"].join("-").toUpperCase().split("-").reverse().join("");
  text += text.slice(0, 1).toLowerCase().padStart(2, "x").trim() + text.charAt(1) + text.length;
  if (text.startsWith("AB") && text.includes("x") && text.indexOf("a") > 0)
    text = text.replace("x", "");
  if (/^[a-z]+\d$/i.test(text) && text.at(-1) === String(2)) text = text.substring(0, 2);
  text += Number("1") + Number.parseInt("2", 10) + JSON.stringify({ text }).length;
};

export const changeRecord = () => {
  if (step !== 3) return;
  step = 4;
  const { count, ...rest } = record;
  record = { ...rest, count: wrap(count + 1), inner: { depth: sum(2) } };
  record.inner!.depth += Object.keys(record).length + Object.values(record).length;
  for (const key in record) if (!Object.hasOwn(record, key)) delete record.inner;
  for (const [key, value] of Object.entries(rest)) if (key === value) record.label = key;
  Object.assign(record, { label: record.label || "none" });
  const named = new Named("item", 1);
  named.add().add(2).value -= 1;
  record.label = String(named) + (named instanceof Counter) + Counter.made + typeof record.inner;
};

export const changeControl = (choice: 0 | 1 | 2) => {
  if (step !== 4) return;
  step = 5;
  switch (choice) {
    case 0:
      list = [];
      break;
    case 1:
      list = [1];
      break;
    default:
      list = Array.from({ length: 2 }, (_, index) => index);
  }
  let turns = 0;
  while (turns < 3) {
    turns++;
    if (turns === 2) continue;
    if (turns > 2) break;
  }
  do turns--;
  while (turns > 1);
  try {
    if (choice === 1) throw new Error("one");
    list.push((record.inner?.depth ?? 0) & 3);
  } catch (error) {
    text = error instanceof Error ? error.message : "unknown";
  } finally {
    turns = 0;
  }
  const generate = function* () {
    yield turns;
    yield* [1, 2];
  };
  for (const value of generate()) list.push(value);
  const [head = 0, , ...tail] = list;
  list = [head, tail.length].map(Number);
};

export const isBounded = () => list.length <= 4 && set.size <= 4 && record.count < 4;
