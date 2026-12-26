import type { PushedArray, PushingLoop } from "../evaluate";
import { TlaEndlessLoopError } from "../errors";
import {
  getPageRecord,
  isCanonicalPage,
  isSetValue,
  PAGE_BITS,
  PAGE_SIZE,
  stringToUnits,
  TextUnits,
  toFiniteFunction,
  toFiniteSet,
  type Value,
  valuesEqual,
} from "../values";
import {
  FIELDS,
  getField,
  getFieldOf,
  getFunction,
  getList,
  getNumber,
  getString,
  isFunctionValue,
  lookup,
} from "./heap";
import { getPushedLength } from "./native-heap";
import { keyToTla } from "./native-values";

const ENVIRONMENT_FIELDS = new Set<Value>(["env", "lex", "outer", "var"]);
const HEAP_FIELDS = new Set<Value>(["envs", "envsHeld", "objs", "written"]);
const COMPARED_CLASSES = new Set<unknown>(["array", "function", "ordinary"]);
const COMPARED_KINDS = new Set<unknown>(["catch", "declarative", "function"]);
const NAMED_BUCKET = -1;

export interface LoopHead {
  state: Value;
  context: Value;
}

const getHeapSize = (heap: Value) => getNumber(getFieldOf(heap, FIELDS.size));

const getHeapRecord = (heap: Value, id: number) => {
  const page = getList(getFieldOf(heap, FIELDS.pages))[(id - 1) >> PAGE_BITS];
  const slot = (id - 1) & (PAGE_SIZE - 1);
  return isCanonicalPage(page) ? getPageRecord(page, slot) : getList(page)[slot];
};

const getBuilt = (value: Value | undefined) =>
  typeof value === "object" && value.kind === "LazyFunction" ? toFiniteFunction(value) : value;

const getObjectId = (value: Value | undefined) =>
  isFunctionValue(value) && getField(value, FIELDS.type) === "object"
    ? getNumber(getField(value, FIELDS.id))
    : undefined;

class HeadComparison {
  readonly forward = new Map<number, number>();
  readonly backward = new Map<number, number>();
  readonly reached: number[] = [];
  readonly pending: Value[] = [];
  readonly objectCount: number;
  readonly environmentCount: number;
  readonly left: LoopHead;
  readonly right: LoopHead;

  constructor(base: Value, left: LoopHead, right: LoopHead) {
    this.left = left;
    this.right = right;
    this.objectCount = getHeapSize(getFieldOf(base, FIELDS.objs));
    this.environmentCount = getHeapSize(getFieldOf(base, FIELDS.envs));
  }

  pairIds(leftId: number, rightId: number) {
    if (this.isFixed(leftId) || this.isFixed(rightId)) return leftId === rightId;
    if (!this.forward.has(leftId) && !this.backward.has(rightId)) {
      this.forward.set(leftId, rightId);
      this.backward.set(rightId, leftId);
      this.reached.push(leftId);
      return true;
    }
    return this.forward.get(leftId) === rightId;
  }

  isFixed(id: number) {
    return id > 0 ? id <= this.objectCount : -id <= this.environmentCount;
  }

  isSameValue(left: Value, right: Value) {
    const pending = this.pending;
    pending.length = 0;
    pending.push(left, right);
    while (pending.length > 0) {
      const rightPart = getBuilt(pending.pop());
      const leftPart = getBuilt(pending.pop());
      if (leftPart === undefined || rightPart === undefined) return false;
      if (
        !isFunctionValue(leftPart) ||
        !isFunctionValue(rightPart) ||
        leftPart instanceof TextUnits
      ) {
        if (!valuesEqual(leftPart, rightPart)) return false;
        if (isSetValue(leftPart)) {
          const elements = toFiniteSet(leftPart).elements;
          const others = toFiniteSet(rightPart).elements;
          for (let index = 0; index < elements.length; index++) {
            pending.push(elements[index], others[index]);
          }
        }
        continue;
      }
      const leftId = getObjectId(leftPart);
      const rightId = getObjectId(rightPart);
      if (leftId !== undefined || rightId !== undefined) {
        if (leftId === undefined || rightId === undefined || !this.pairIds(leftId, rightId))
          return false;
        continue;
      }
      const length = leftPart.domain.length;
      if (length !== rightPart.domain.length) return false;
      for (let index = 0; index < length; index++) {
        const key = leftPart.domain[index];
        if (!valuesEqual(key, rightPart.domain[index])) return false;
        const inner = leftPart.range[index];
        const other = rightPart.range[index];
        if (!ENVIRONMENT_FIELDS.has(key) || typeof inner !== "number") {
          pending.push(inner, other);
        } else if (typeof other !== "number" || !this.pairIds(-inner, -other)) return false;
      }
    }
    return true;
  }

  isSameState(base: Value) {
    const state = getFunction(this.left.state);
    for (let index = 0; index < state.domain.length; index++) {
      const field = state.domain[index];
      if (HEAP_FIELDS.has(field)) continue;
      const left = state.range[index];
      const right = lookup(this.right.state, field);
      if (right === undefined) return false;
      if (left === right && left === lookup(base, field)) continue;
      if (!this.isSameValue(left, right)) return false;
    }
    return true;
  }

  isSameRecord(left: Value, right: Value, isObject: boolean) {
    const field = isObject ? FIELDS.class : FIELDS.kind;
    const compared = isObject ? COMPARED_CLASSES : COMPARED_KINDS;
    return compared.has(getField(left, field)) && this.isSameValue(left, right);
  }

  findGrownArray(base: Value) {
    if (!this.isSameState(base) || !this.isSameValue(this.left.context, this.right.context)) {
      return undefined;
    }
    let grown: number | undefined;
    for (const field of [FIELDS.objs, FIELDS.envs]) {
      const isObject = field === FIELDS.objs;
      const heaps = [base, this.left.state, this.right.state].map((state) =>
        getFieldOf(state, field),
      );
      const pages = heaps.map((heap) => getList(getFieldOf(heap, FIELDS.pages)));
      const count = isObject ? this.objectCount : this.environmentCount;
      for (let page = 0; page << PAGE_BITS < count; page++) {
        if (pages[0][page] === pages[1][page] && pages[1][page] === pages[2][page]) continue;
        const last = Math.min(count, (page + 1) << PAGE_BITS);
        for (let id = (page << PAGE_BITS) + 1; id <= last; id++) {
          const [before, left, right] = heaps.map((heap) => getHeapRecord(heap, id));
          if (before === left && left === right) continue;
          const leftLength = getPushedLength(left);
          const rightLength = getPushedLength(right);
          if (
            isObject &&
            leftLength !== undefined &&
            rightLength !== undefined &&
            leftLength !== rightLength
          ) {
            if (grown !== undefined || leftLength > rightLength) return undefined;
            grown = id;
          } else if (!this.isSameRecord(left, right, isObject)) return undefined;
        }
      }
    }
    if (grown === undefined) return undefined;
    while (this.reached.length > 0) {
      const leftId = this.reached.pop() ?? 0;
      const rightId = this.forward.get(leftId) ?? 0;
      const field = leftId > 0 ? FIELDS.objs : FIELDS.envs;
      const left = getHeapRecord(getFieldOf(this.left.state, field), Math.abs(leftId));
      const right = getHeapRecord(getFieldOf(this.right.state, field), Math.abs(rightId));
      if (!this.isSameRecord(left, right, leftId > 0)) return undefined;
    }
    return grown;
  }
}

const findVariable = (head: LoopHead, array: PushedArray): Value | undefined => {
  if (array.slot !== undefined) return lookup(getFieldOf(head.state, FIELDS.frame), array.slot);
  const environments = getFieldOf(head.state, FIELDS.envs);
  const name = stringToUnits(array.name);
  for (let id = getField(head.context, FIELDS.lex); typeof id === "number" && id > 0;) {
    const environment = getHeapRecord(environments, id);
    if (!COMPARED_KINDS.has(getField(environment, FIELDS.kind))) return undefined;
    const binding = lookup(getFieldOf(environment, FIELDS.b), name);
    if (binding !== undefined) return getField(binding, FIELDS.value);
    id = getField(environment, FIELDS.outer);
  }
  return undefined;
};

const isHeldOnlyByVariable = (head: LoopHead, loop: Value, array: number) => {
  const pending: Value[] = [head.context, loop];
  let references = 0;
  const visit = (value: Value) => {
    pending.push(value);
    while (pending.length > 0) {
      const inner = getBuilt(pending.pop());
      if (typeof inner !== "object" || inner.kind === "ModelValue" || inner instanceof TextUnits) {
        continue;
      }
      if (inner.kind !== "Function") {
        if (!isSetValue(inner)) return false;
        for (const element of toFiniteSet(inner).elements) pending.push(element);
        continue;
      }
      if (getObjectId(inner) === array && ++references > 1) return false;
      if (getField(inner, FIELDS.shared) === true) return false;
      for (let index = 0; index < inner.range.length; index++) pending.push(inner.range[index]);
    }
    return true;
  };
  const state = getFunction(head.state);
  for (let index = 0; index < state.domain.length; index++) {
    if (!HEAP_FIELDS.has(state.domain[index]) && !visit(state.range[index])) return false;
  }
  for (const field of [FIELDS.objs, FIELDS.envs]) {
    const heap = getFieldOf(head.state, field);
    const size = getHeapSize(heap);
    for (let id = 1; id <= size; id++) {
      if (field === FIELDS.objs && id === array) continue;
      if (!visit(getHeapRecord(heap, id))) return false;
    }
  }
  return references === 1;
};

const isPlainPush = (left: LoopHead, right: LoopHead, array: number) => {
  const objects = getFieldOf(right.state, FIELDS.objs);
  const realm = getFieldOf(right.state, FIELDS.realm);
  let holder = getHeapRecord(objects, array);
  for (const name of ["ArrayPrototype", "ObjectPrototype"]) {
    const id = lookup(realm, name);
    if (typeof id !== "number" || getObjectId(getField(holder, FIELDS.proto)) !== id) return false;
    holder = getHeapRecord(objects, id);
    if (
      holder !== getHeapRecord(getFieldOf(left.state, FIELDS.objs), id) ||
      getField(holder, FIELDS.class) === "proxy" ||
      !getFunction(getFieldOf(holder, FIELDS.props)).domain.every((key) => key === NAMED_BUCKET)
    ) {
      return false;
    }
    if (name === "ObjectPrototype") continue;
    const named = lookup(getFieldOf(holder, FIELDS.props), NAMED_BUCKET);
    if (named === undefined) return false;
    const push = getObjectId(getField(lookup(named, keyToTla("push")), FIELDS.value));
    if (push === undefined) return false;
    const called = getHeapRecord(objects, push);
    if (getField(called, FIELDS.class) !== "builtin") return false;
    const builtin = getList(getFieldOf(getField(called, FIELDS.slots), FIELDS.id)).map(getString);
    if (builtin.join(" ") !== "Array push") return false;
  }
  return true;
};

export class EndlessPushWatch {
  readonly pushing: PushingLoop;
  readonly base: Value;
  left: LoopHead | undefined = undefined;

  constructor(pushing: PushingLoop, base: Value) {
    this.pushing = pushing;
    this.base = base;
  }

  checkHead(right: LoopHead, loop: Value) {
    const left = this.left;
    this.left = right;
    if (left === undefined) return;
    const array = new HeadComparison(this.base, left, right).findGrownArray(this.base);
    if (
      array !== undefined &&
      this.pushing.arrays.some((pushed) => getObjectId(findVariable(right, pushed)) === array) &&
      isPlainPush(left, right, array) &&
      isHeldOnlyByVariable(right, loop, array)
    ) {
      throw new TlaEndlessLoopError(this.pushing.place);
    }
  }
}
