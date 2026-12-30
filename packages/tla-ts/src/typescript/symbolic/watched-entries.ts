import type { JsValue } from "./values";

export class WatchedEntries extends Map<JsValue, JsValue> {
  readonly #open: (key?: JsValue) => void;

  constructor(entries: ReadonlyMap<JsValue, JsValue>, open: (key?: JsValue) => void) {
    super();
    this.#open = open;
    for (const [key, value] of entries) super.set(key, value);
  }

  override get(key: JsValue) {
    this.#open(key);
    return super.get(key);
  }

  override has(key: JsValue) {
    this.#open(key);
    return super.has(key);
  }

  override set(key: JsValue, value: JsValue) {
    this.#open(key);
    return super.set(key, value);
  }

  override delete(key: JsValue) {
    this.#open(key);
    return super.delete(key);
  }

  override [Symbol.iterator]() {
    this.#open();
    return super[Symbol.iterator]();
  }

  copy() {
    return new Map(super[Symbol.iterator]());
  }
}

export const copyEntries = (entries: Map<JsValue, JsValue>) =>
  entries instanceof WatchedEntries ? entries.copy() : new Map(entries);
