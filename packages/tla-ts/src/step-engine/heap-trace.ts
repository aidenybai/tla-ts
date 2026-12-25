import { toFiniteFunction, type FunctionValue, type Value } from "../values";
import { TlaStepEngineFallback } from "../errors";
import { FIELDS, getField, getList, isFunctionValue } from "./heap";
import { NDesc, NObj, toTla, type NativeValue } from "./native-values";

const PLAIN_TYPES = new Set<Value | undefined>(["string", "number", "bigint"]);
const PLAIN_FIELDS = new Set<Value>([
  "body",
  "id",
  "initialName",
  "params",
  "randomState",
  "realm",
  "sourceText",
]);

const hasPlainFields = (value: FunctionValue) =>
  getField(value, FIELDS.thisMode) !== undefined ||
  getField(value, FIELDS.randomState) !== undefined ||
  getField(value, FIELDS.initialName) !== undefined;

interface ForsakenRealm {
  page: number;
  realm: FunctionValue;
  cell: number;
  intrinsics: number[];
}

export class HeapTrace {
  readonly objects: Uint8Array;
  readonly environments: Uint8Array;
  private readonly objectLimit: number;
  private readonly environmentLimit: number;
  private readonly objectQueue: number[] = [];
  private readonly environmentQueue: number[] = [];
  private readonly values: FunctionValue[] = [];
  private readonly seen = new Set<FunctionValue>();
  private readonly seenWithoutIds = new Set<FunctionValue>();
  private forsaken: ForsakenRealm[] = [];
  private hasIds = true;
  private readonly pages = new Set<Value | undefined>();

  constructor(
    objectSize: number,
    environmentSize: number,
    objectLimit: number,
    environmentLimit: number,
  ) {
    this.objects = new Uint8Array(objectSize + 1);
    this.environments = new Uint8Array(environmentSize + 1);
    this.objectLimit = objectLimit;
    this.environmentLimit = environmentLimit;
  }

  addObject(id: number) {
    if (id <= this.objectLimit || id >= this.objects.length || this.objects[id] === 1) return;
    this.objects[id] = 1;
    this.objectQueue.push(id);
  }

  addEnvironment(id: number) {
    if (id <= this.environmentLimit || id >= this.environments.length) return;
    if (this.environments[id] === 1) return;
    this.environments[id] = 1;
    this.environmentQueue.push(id);
  }

  addValue(value: Value) {
    if (typeof value === "number") {
      if (!this.hasIds) return;
      this.addObject(value);
      this.addEnvironment(value);
      return;
    }
    if (typeof value !== "object") return;
    switch (value.kind) {
      case "Function":
        if (value.range.length > 0) this.values.push(value);
        return;
      case "LazyFunction":
        this.addValue(value.enumerated ?? toFiniteFunction(value));
        return;
      case "Set":
      case "MixedSet":
        for (const element of value.elements) this.addValue(element);
        return;
      case "ModelValue":
      case "Interval":
      case "InfiniteSet":
        return;
      default:
        throw new TlaStepEngineFallback("a heap that holds a lazy set");
    }
  }

  addWithoutIds(value: Value) {
    this.traceValues();
    this.hasIds = false;
    this.addValue(value);
    this.traceValues();
    this.hasIds = true;
  }

  addRealms(realms: Value) {
    const list = getList(realms);
    for (let index = 0; index < list.length; index++) {
      const realm = list[index];
      const cell = isFunctionValue(realm) ? getField(realm, FIELDS.cell) : undefined;
      const intrinsics = isFunctionValue(realm) ? getField(realm, FIELDS.intrinsics) : undefined;
      if (typeof cell !== "number" || !isFunctionValue(realm) || !isFunctionValue(intrinsics)) {
        this.addValue(realm);
        continue;
      }
      const ids = intrinsics.range.filter((id) => typeof id === "number");
      this.forsaken.push({
        page: index + 1,
        realm,
        cell,
        intrinsics: ids.filter((id) => id !== cell),
      });
    }
  }

  reviveRealms() {
    const isLive = (id: number) => id <= this.objectLimit || this.objects[id] === 1;
    const revived = this.forsaken.filter(
      (entry) => this.pages.has(entry.page) || entry.intrinsics.some(isLive),
    );
    this.forsaken = this.forsaken.filter((entry) => !revived.includes(entry));
    for (const entry of revived) this.addValue(entry.realm);
    return revived.length > 0;
  }

  keepCells() {
    for (const entry of this.forsaken) this.objects[entry.cell] = 1;
  }

  addNative(value: NativeValue) {
    if (typeof value !== "object" || value === null) return;
    if (value instanceof NObj) this.addObject(value.id);
    else if (value instanceof NDesc) {
      this.addNative(value.value);
      this.addNative(value.get);
      this.addNative(value.set);
    } else this.addValue(toTla(value));
  }

  takeObject() {
    this.traceValues();
    return this.objectQueue.pop();
  }

  takeEnvironment() {
    this.traceValues();
    return this.environmentQueue.pop();
  }

  private traceValues() {
    const seen = this.hasIds ? this.seen : this.seenWithoutIds;
    for (let value = this.values.pop(); value !== undefined; value = this.values.pop()) {
      const range = value.range;
      const type = getField(value, FIELDS.type);
      if (type === "object") {
        const id = getField(value, FIELDS.id);
        if (typeof id === "number") this.addObject(id);
        if (range.length === 2) continue;
      }
      const isSnapshot = getField(value, FIELDS.objs) !== undefined;
      if (isSnapshot || seen.has(value)) continue;
      seen.add(value);
      if (PLAIN_TYPES.has(type)) continue;
      this.pages.add(getField(value, FIELDS.page));
      this.pages.add(getField(value, FIELDS.client));
      if (hasPlainFields(value)) {
        for (let index = 0; index < range.length; index++) {
          if (!PLAIN_FIELDS.has(value.domain[index])) this.addValue(range[index]);
        }
        continue;
      }
      if (value.functionClass === undefined) {
        for (const key of value.domain) this.addValue(key);
      }
      for (const item of range) this.addValue(item);
    }
  }
}
