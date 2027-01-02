import { ATOM_BASE, mixHash, type Plain } from "./typed-tier-runtime";

const SLOTS = 1024;
const MAXIMUM_KEYS = SLOTS / 2;

const FIRST_SEED = 0x811c9dc5;
const SECOND_SEED = 0x9747b28c;
const FIRST_ATOM_MARK = 0x5bd1e995;
const SECOND_ATOM_MARK = 0x3c6ef372;
const FIRST_ARRAY_MARK = 0x2545f491;
const SECOND_ARRAY_MARK = 0x6c8e9cf5;

const mixFirst = (hash: number, word: number) => {
  const mixed = Math.imul(hash ^ word, 0x9e3779b1);
  return (mixed ^ (mixed >>> 15)) | 0;
};

const mixSecond = (hash: number, word: number) => {
  const mixed = Math.imul(hash ^ word, 0x85ebca77);
  return (mixed ^ (mixed >>> 13)) | 0;
};

/** Finds the key of a successor that a state already had, from what the step changes in the variables. */
export class SuccessorKeys {
  private readonly words: Int32Array;
  private readonly parents: Int32Array;
  private readonly variables: Int32Array;
  private state: Plain[] | undefined;
  private parent: number;
  private count: number;
  private place: number;
  private first: number;
  private second: number;

  constructor(variables: Int32Array) {
    this.variables = variables;
    this.words = new Int32Array(SLOTS * 4);
    this.parents = new Int32Array(SLOTS);
    this.state = undefined;
    this.parent = 0;
    this.count = 0;
    this.place = 0;
    this.first = 0;
    this.second = 0;
  }

  start(state: Plain[] | undefined) {
    this.state = state;
    this.count = 0;
    this.parent = (this.parent + 1) | 0;
    if (this.parent !== 0) return;
    this.parents.fill(0);
    this.parent = 1;
  }

  private addItems(items: Plain[], from: number, end: number) {
    let first = this.first | 0;
    let second = this.second | 0;
    for (let index = from; index < end; index++) {
      const item = items[index];
      if (typeof item === "number") {
        const isAtom = item >= ATOM_BASE;
        const word = item | 0;
        first = mixFirst(first, isAtom ? word ^ FIRST_ATOM_MARK : word);
        second = mixSecond(second, isAtom ? word ^ SECOND_ATOM_MARK : word);
      } else if (typeof item === "boolean") {
        first = mixFirst(first, item ? 1 : 0);
        second = mixSecond(second, item ? 1 : 0);
      } else {
        const length = item.length | 0;
        this.first = mixFirst(first, length ^ FIRST_ARRAY_MARK);
        this.second = mixSecond(second, length ^ SECOND_ARRAY_MARK);
        this.addItems(item, 0, length);
        first = this.first | 0;
        second = this.second | 0;
      }
    }
    this.first = first;
    this.second = second;
  }

  private addWord(word: number) {
    this.first = mixFirst(this.first, word);
    this.second = mixSecond(this.second, word);
  }

  private addChange(state: Plain[], parent: Plain[], variable: number) {
    const value = state[variable];
    const other = parent[variable];
    this.addWord(variable);
    if (!Array.isArray(value) || !Array.isArray(other)) {
      this.addItems(state, variable, variable + 1);
      return;
    }
    const shared = Math.min(value.length, other.length) | 0;
    let from = 0;
    while (from < shared && value[from] === other[from]) from = (from + 1) | 0;
    let left = (shared - from) | 0;
    let end = value.length | 0;
    let last = other.length | 0;
    while (left > 0 && value[end - 1] === other[last - 1]) {
      end = (end - 1) | 0;
      last = (last - 1) | 0;
      left = (left - 1) | 0;
    }
    this.addWord(from);
    this.addWord(end);
    this.addWord(value.length);
    this.addItems(value, from, end);
  }

  find(state: Plain[], hash: Int32Array) {
    const parentState = this.state;
    if (parentState === undefined) return false;
    this.first = FIRST_SEED | 0;
    this.second = SECOND_SEED | 0;
    const variables = this.variables;
    for (let index = 0; index < variables.length; index++) {
      const variable = variables[index] | 0;
      if (state[variable] !== parentState[variable]) this.addChange(state, parentState, variable);
    }
    const words = this.words;
    const parents = this.parents;
    const parent = this.parent | 0;
    const first = this.first | 0;
    const second = this.second | 0;
    let slot = mixHash(first) & (SLOTS - 1);
    while (parents[slot] === parent) {
      const base = slot << 2;
      if (words[base] === first && words[base + 1] === second) {
        hash[0] = words[base + 2];
        hash[1] = words[base + 3];
        return true;
      }
      slot = (slot + 1) & (SLOTS - 1);
    }
    this.place = slot;
    return false;
  }

  add(hash: Int32Array) {
    if (this.state === undefined || this.count >= MAXIMUM_KEYS) return;
    this.count = (this.count + 1) | 0;
    const slot = this.place | 0;
    const base = slot << 2;
    const words = this.words;
    this.parents[slot] = this.parent;
    words[base] = this.first;
    words[base + 1] = this.second;
    words[base + 2] = hash[0];
    words[base + 3] = hash[1];
  }
}
