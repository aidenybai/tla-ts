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
import { getBucket, keyToTla, numberFromTla } from "./native-values";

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

const getIteration = (head: LoopHead, iterator: number) => {
  const objects = getFieldOf(head.state, FIELDS.objs);
  const slots = getFieldOf(getHeapRecord(objects, iterator), FIELDS.slots);
  const array = getObjectId(getField(slots, FIELDS.iterated));
  const length = array === undefined ? undefined : getPushedLength(getHeapRecord(objects, array));
  const next = numberFromTla(getFieldOf(slots, FIELDS.next));
  return { array, next, unread: length === undefined ? 0 : length - next };
};

const getElement = (record: Value, index: number) => {
  const key = String(index);
  const bucket = lookup(getFieldOf(record, FIELDS.props), getBucket(key));
  return bucket === undefined ? undefined : lookup(bucket, keyToTla(key));
};

class HeadComparison {
  readonly forward = new Map<number, number>();
  readonly backward = new Map<number, number>();
  readonly reached: number[] = [];
  readonly pending: Value[] = [];
  readonly objectCount: number;
  readonly environmentCount: number;
  readonly left: LoopHead;
  readonly right: LoopHead;
  readonly iterator: number | undefined;

  constructor(base: Value, left: LoopHead, right: LoopHead, iterator: number | undefined) {
    this.left = left;
    this.right = right;
    this.iterator = iterator;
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

  hasSameFields(left: Value, right: Value, skipped: string) {
    const fields = getFunction(left);
    const others = getFunction(right);
    return (
      fields.domain.length === others.domain.length &&
      fields.domain.every(
        (key, index) =>
          valuesEqual(key, others.domain[index]) &&
          (key === skipped || this.isSameValue(fields.range[index], others.range[index])),
      )
    );
  }

  isMovedIterator(left: Value, right: Value) {
    return (
      this.hasSameFields(left, right, FIELDS.slots.name) &&
      this.hasSameFields(
        getFieldOf(left, FIELDS.slots),
        getFieldOf(right, FIELDS.slots),
        FIELDS.next.name,
      )
    );
  }

  hasSameUnread(array: number, iterator: number) {
    const left = getIteration(this.left, iterator);
    const right = getIteration(this.right, iterator);
    if (right.array !== array) return false;
    const leftRecord = getHeapRecord(getFieldOf(this.left.state, FIELDS.objs), array);
    const rightRecord = getHeapRecord(getFieldOf(this.right.state, FIELDS.objs), array);
    for (let index = 0; index < Math.max(left.unread, right.unread); index++) {
      const element = getElement(leftRecord, left.next + index);
      const other = getElement(rightRecord, right.next + index);
      if (element === undefined || other === undefined || !this.isSameValue(element, other)) {
        return false;
      }
    }
    return true;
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
          if (isObject && id === this.iterator) {
            if (!this.isMovedIterator(left, right)) return undefined;
            continue;
          }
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
    if (this.iterator !== undefined && !this.hasSameUnread(grown, this.iterator)) return undefined;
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

const holdsArray = (head: LoopHead, variable: PushedArray, array: number) =>
  getObjectId(findVariable(head, variable)) === array;

const countReferences = (head: LoopHead, loop: Value, object: number, isRead: boolean): number => {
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
      if (getObjectId(inner) === object) references++;
      if (getField(inner, FIELDS.shared) === true) return false;
      for (let index = 0; index < inner.range.length; index++) pending.push(inner.range[index]);
    }
    return true;
  };
  const state = getFunction(head.state);
  for (let index = 0; index < state.domain.length; index++) {
    const field = state.domain[index];
    if (HEAP_FIELDS.has(field) || field === FIELDS.callers.name) continue;
    if (!visit(state.range[index])) return Infinity;
  }
  for (const field of [FIELDS.objs, FIELDS.envs]) {
    const heap = getFieldOf(head.state, field);
    const size = getHeapSize(heap);
    for (let id = 1; id <= size; id++) {
      if (field === FIELDS.objs && id === object && !isRead) continue;
      if (!visit(getHeapRecord(heap, id))) return Infinity;
    }
  }
  return references;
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
  readonly iterator: number | undefined;
  left: LoopHead | undefined = undefined;

  constructor(pushing: PushingLoop, base: Value, iterator: number | undefined) {
    this.pushing = pushing;
    this.base = base;
    this.iterator = iterator;
  }

  getTurns(least: number) {
    if (this.iterator === undefined || this.left === undefined) return least;
    const unread = getIteration(this.left, this.iterator).unread;
    return unread > 0 ? Math.ceil(least / unread) * unread : least;
  }

  checkHead(right: LoopHead, loop: Value) {
    const left = this.left;
    this.left = right;
    if (left === undefined) return;
    const iterated = this.pushing.iterated;
    const iterator = this.iterator;
    const array = new HeadComparison(this.base, left, right, iterator).findGrownArray(this.base);
    if (array === undefined || !isPlainPush(left, right, array)) return;
    const holders = this.pushing.arrays.filter((pushed) => holdsArray(right, pushed, array)).length;
    if (holders === 0) return;
    const isIterated = iterated !== undefined && holdsArray(right, iterated, array);
    const known = holders + (isIterated ? 1 : 0) + (iterator === undefined ? 0 : 1);
    if (countReferences(right, loop, array, iterator !== undefined) === known) {
      throw new TlaEndlessLoopError(this.pushing.place);
    }
  }
}

export const createPushWatch = (pushing: PushingLoop, head: LoopHead, loop: Value) => {
  const record = getField(loop, FIELDS.it);
  if (record === undefined) return new EndlessPushWatch(pushing, head.state, undefined);
  const iterator = getObjectId(getField(record, FIELDS.iterator));
  if (iterator === undefined) return undefined;
  const held = getHeapRecord(getFieldOf(head.state, FIELDS.objs), iterator);
  return getField(held, FIELDS.class) === "arrayIterator" &&
    getField(getFieldOf(held, FIELDS.slots), FIELDS.kind) === "value"
    ? new EndlessPushWatch(pushing, head.state, iterator)
    : undefined;
};
