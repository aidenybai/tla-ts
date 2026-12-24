import { toFiniteFunction, type FunctionValue, type Value } from "../values";
import { TlaStepEngineFallback } from "../errors";
import { registers } from "./engine";
import { NDesc, NObj, toTla, type NativeValue } from "./native-values";

export class HeapTrace {
  readonly objects: Uint8Array;
  readonly environments: Uint8Array;
  private readonly objectLimit: number;
  private readonly environmentLimit: number;
  private readonly objectQueue: number[] = [];
  private readonly environmentQueue: number[] = [];
  private readonly values: FunctionValue[] = [];
  private readonly seen = new Set<FunctionValue>();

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
    const constants = registers.constants;
    for (let value = this.values.pop(); value !== undefined; value = this.values.pop()) {
      const range = value.range;
      if (value.shape === constants.makeObjectRef.shape) {
        const id = range[constants.refSlotId];
        if (range[constants.refSlotType] === "object" && typeof id === "number") this.addObject(id);
        continue;
      }
      if (this.seen.has(value)) continue;
      this.seen.add(value);
      if (value.functionClass === undefined) {
        for (const key of value.domain) this.addValue(key);
      }
      for (const item of range) this.addValue(item);
    }
  }
}
