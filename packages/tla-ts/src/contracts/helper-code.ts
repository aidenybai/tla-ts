const STATE_CODE = `
function $tlaMark() { return process.getBuiltinModule("tla-ts:state", "mark"); }
function $tlaAt(mark, read) { return process.getBuiltinModule("tla-ts:state", "at", mark, read); }
function $tlaStop(text) { return process.getBuiltinModule("tla-ts:state", "fail", text); }`;

const QUANTIFIER_CODE = `
function $tlaEvery(sets, holds, args) {
  if (args.length === sets.length) return $tlaAt($tlaMark(), () => holds(...args));
  for (const value of sets[args.length]) if (!$tlaEvery(sets, holds, [...args, value])) return false;
  return true;
}
function $tlaForall(sets, holds) { return $tlaEvery(sets, (...args) => $tlaAssuming(() => holds(...args)), []); }
function $tlaExists(sets, holds) { return !$tlaEvery(sets, (...args) => $tlaTry(() => holds(...args), false) !== true, []); }`;

const ASSUMPTION_CODE = `
function $tlaAssume(holds) { if ((typeof holds === "function" ? holds() : holds) !== true) throw Symbol.for("tla-ts:unmet"); return true; }
function $tlaTry(run, unmet) {
  try { return run(); } catch (error) { if (error === Symbol.for("tla-ts:unmet")) return unmet; throw error; }
}
function $tlaAssuming(run) { return $tlaTry(run, true) === true; }
function $tlaMet(name, holds) { process.getBuiltinModule("tla-ts:state", "met", name); return holds; }
function $tlaIsOne(left, right) { return left === right; }
function $tlaEq(left, right) { return $tlaIsAlike(left, right, []); }`;

const PROOF_CODE = `
function $tlaAssume(holds, text) { return process.getBuiltinModule("tla-ts:state", "assume", typeof holds === "function" ? holds() : holds, text); }
function $tlaTry(run, unmet) { return process.getBuiltinModule("tla-ts:state", "try", run, unmet); }
function $tlaAssuming(run) { return $tlaTry(run, true) === true; }
function $tlaMet(name, holds) { process.getBuiltinModule("tla-ts:state", "met"); return holds; }
function $tlaLaw(run) { return process.getBuiltinModule("tla-ts:state", "law", run); }
function $tlaForallTyped(holds) { return $tlaAt($tlaMark(), () => process.getBuiltinModule("tla-ts:state", "forall", holds)); }
function $tlaIsOne(left, right) { return process.getBuiltinModule("tla-ts:state", "one", left, right); }
function $tlaEq(left, right) {
  const known = process.getBuiltinModule("tla-ts:state", "equal", left, right);
  return known === undefined ? $tlaIsAlike(left, right, []) : known;
}`;

const PROOF_CONTRACT_CODE = `
function $tlaAssumes(call, callback, spec, getCells, text) { return process.getBuiltinModule("tla-ts:state", "calls", callback, spec, $tlaHolds, getCells, text); }
function $tlaRead(from, read) { return process.getBuiltinModule("tla-ts:state", "read", from, read); }
function $tlaModifies(call, getCells) { return process.getBuiltinModule("tla-ts:state", "frame", call.before, call.after, getCells); }
function $tlaDefine(subject, spec, getCells, name, reader) { process.getBuiltinModule("tla-ts:state", "define", subject, spec, getCells, $tlaHolds, name, reader); }
function $tlaLoop(subject, spec) { process.getBuiltinModule("tla-ts:state", "loop", subject, spec, $tlaHolds); }
function $tlaContract(subject, self, args, spec) {
  const $before = $tlaMark();
  process.getBuiltinModule("tla-ts:state", "enter", subject, self, args, $before, spec, $tlaHolds);
  const $exit = $tlaRun(subject, self, args);
  process.getBuiltinModule("tla-ts:state", "leave");
  const $after = $tlaMark();
  return $tlaHolds({ subject, self, args, exit: $exit, before: $before, after: $after }, spec) === true;
}`;

const EQUALITY_CODE = `
const $tlaOrigin = Symbol("origin");
function $tlaPrivate(value) { return process.getBuiltinModule("tla-ts:state", "private", value); }
function $tlaKeys(value) {
  const isWhole = !Array.isArray(value) && !(value instanceof Error);
  return Reflect.ownKeys(value).filter((key) => Object.prototype.propertyIsEnumerable.call(value, key) || (isWhole && key !== $tlaOrigin && !(typeof value === "function" && ["length", "name", "prototype"].includes(key)) && Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), "value")));
}
function $tlaBytes(value) { return ArrayBuffer.isView(value) ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength) : new Uint8Array(value); }
function $tlaIsObject(value) { return typeof value === "object" && value !== null; }
function $tlaIsMatched(left, right, pairs) {
  const rest = [...right];
  return left.every((item) => {
    const index = rest.findIndex((other) => $tlaIsAlike(item, other, pairs));
    if (index !== -1) rest.splice(index, 1);
    return index !== -1;
  });
}
function $tlaIsAlike(left, right, seen) {
  if ($tlaIsOne(left, right) || (left !== left && right !== right)) return true;
  const isSnapshot = typeof left === "function" && typeof right === "function" && (left[$tlaOrigin] ?? left) === (right[$tlaOrigin] ?? right);
  if (!isSnapshot && (!$tlaIsObject(left) || !$tlaIsObject(right))) return false;
  if (isSnapshot && left.prototype !== right.prototype) return false;
  const prototype = Object.getPrototypeOf(left);
  const other = Object.getPrototypeOf(right);
  if (seen.some((pair) => $tlaIsOne(pair[0], left) && $tlaIsOne(pair[1], right))) return true;
  const pairs = [...seen, [left, right]];
  if (!$tlaIsOne(prototype, other) && (prototype === null || other === null || (prototype[$tlaOrigin] ?? prototype) !== (other[$tlaOrigin] ?? other) || !$tlaIsAlike(prototype, other, pairs))) return false;
  if (prototype !== Object.prototype && prototype !== Array.prototype && !$tlaIsSameContent(left, right, prototype, pairs)) return false;
  if (Array.isArray(left) && left.length !== right.length) return false;
  const keys = $tlaKeys(left);
  if (keys.length !== $tlaKeys(right).length || !keys.every((key) => Object.prototype.hasOwnProperty.call(right, key) && $tlaIsAlike(left[key], right[key], pairs))) return false;
  if (["[object URL]", "[object URLSearchParams]"].includes(Object.prototype.toString.call(left))) return String(left) === String(right);
  const fields = $tlaPrivate(left);
  const others = $tlaPrivate(right);
  return fields.length === others.length && fields.every((field, index) => $tlaIsAlike(field, others[index], pairs));
}
function $tlaIsSameContent(left, right, prototype, pairs) {
  if (left instanceof Date) return Object.is(left.getTime(), right.getTime());
  if (left instanceof Error && (left.name !== right.name || left.message !== right.message || Object.hasOwn(left, "cause") !== Object.hasOwn(right, "cause") || !$tlaIsAlike(left.cause, right.cause, pairs) || !$tlaIsAlike(left.errors, right.errors, pairs))) return false;
  if (left instanceof Set) return left.size === right.size && [...left].every((value) => $tlaIsObject(value) || right.has(value)) && $tlaIsMatched([...left].filter($tlaIsObject), [...right].filter($tlaIsObject), pairs);
  if (left instanceof Map) return left.size === right.size && [...left].every((entry) => $tlaIsObject(entry[0]) || (right.has(entry[0]) && $tlaIsAlike(entry[1], right.get(entry[0]), pairs))) && $tlaIsMatched([...left].filter((entry) => $tlaIsObject(entry[0])), [...right].filter((entry) => $tlaIsObject(entry[0])), pairs);
  const tag = Object.prototype.toString.call(left);
  if (tag === "[object RegExp]") return String(left) === String(right);
  if (["[object ArrayBuffer]", "[object SharedArrayBuffer]", "[object DataView]"].includes(tag)) return $tlaIsAlike($tlaBytes(left), $tlaBytes(right), pairs);
  if (/^\\[object (Weak(Map|Set|Ref)|Promise|(Async)?Generator|.*Iterator( Helper)?)\\]$/.test(tag)) process.getBuiltinModule("tla-ts:state", "refuse", "TLA.eq of a value that JavaScript can't read, " + tag);
  return !["[object Number]", "[object Boolean]", "[object BigInt]", "[object Symbol]"].includes(tag) || $tlaIsAlike(prototype.valueOf.call(left), prototype.valueOf.call(right), pairs);
}
function $tlaDomain(value) {
  if (value instanceof Map) return [...value.keys()];
  return Array.isArray(value) ? [...value.keys()] : Object.keys(value);
}`;

const CONTRACT_CODE = `
function $tlaRun(subject, self, args) {
  try { return { ok: true, value: Reflect.apply(subject, self, args) }; } catch (error) { return { ok: false, error }; }
}
function $tlaHolds(call, spec) {
  return spec({
    this: call.self,
    args: call.args,
    exit: call.exit,
    locals: call.locals,
    pre: (read) => $tlaRead(call.before, read),
    post: (read) => $tlaRead(call.after, read),
  }, call);
}
function $tlaUnchanged(call, read) {
  return $tlaEq($tlaRead(call.before, read), $tlaRead(call.after, read));
}`;

const CHECK_CONTRACT_CODE = `
function $tlaIsPrototypeChanged(prototype, other, seen) {
  if (prototype === undefined) return false;
  const change = process.getBuiltinModule("tla-ts:state", "changed", other, prototype);
  if (change.length > 2) return change.slice(2).some((part) => $tlaIsChanged(part, other, seen));
  const [isChanged, parent] = typeof change === "object" ? change : [change];
  return isChanged || $tlaKeys(prototype).some((key) => key !== "constructor" && $tlaIsChanged(prototype[key], other, seen)) || $tlaIsPrototypeChanged(parent, other, seen);
}
function $tlaIsChanged(value, other, seen) {
  if ((typeof value !== "object" && typeof value !== "function") || value === null || seen.includes(value)) return false;
  seen.push(value);
  const change = process.getBuiltinModule("tla-ts:state", "changed", other, value);
  if (change === true || change[0] === true) return true;
  if (typeof change === "object") {
    if (change.length > 2) return change.slice(2).some((part) => $tlaIsChanged(part, other, seen));
    if ($tlaIsPrototypeChanged(change[1], other, seen)) return true;
  }
  if (value instanceof Map) return [...value].some((entry) => $tlaIsChanged(entry[0], other, seen) || $tlaIsChanged(entry[1], other, seen));
  if (value instanceof Set) return [...value].some((item) => $tlaIsChanged(item, other, seen));
  if (ArrayBuffer.isView(value) && $tlaIsChanged(value.buffer, other, seen)) return true;
  return $tlaKeys(value).some((key) => $tlaIsChanged(value[key], other, seen)) || $tlaPrivate(value).some((field) => $tlaIsChanged(field, other, seen));
}
function $tlaViewConstructor(prototype) {
  const parent = Object.getPrototypeOf(prototype);
  return Object.getPrototypeOf(parent) === Object.prototype ? prototype.constructor : $tlaViewConstructor(parent);
}
function $tlaCreate(value, other, copies) {
  if (typeof value === "function") return process.getBuiltinModule("tla-ts:state", "clone", value);
  if (Array.isArray(value)) return [];
  if (value instanceof Map) return new Map();
  if (value instanceof Set) return new Set();
  if (value instanceof Date) return new Date(value.getTime());
  if (value instanceof RegExp) return new RegExp(value.source, value.flags);
  if (value instanceof ArrayBuffer) return value.slice(0);
  if (value instanceof DataView) return new DataView($tlaCopy(value.buffer, other, copies), value.byteOffset, value.byteLength);
  if (ArrayBuffer.isView(value)) return new ($tlaViewConstructor(Object.getPrototypeOf(value)))($tlaCopy(value.buffer, other, copies), value.byteOffset, value.length);
  return Object.create(Object.getPrototypeOf(value));
}
function $tlaCopyPrototype(prototype, other, copies) {
  if (!$tlaIsPrototypeChanged(prototype, other, [])) return prototype;
  const isProxy = process.getBuiltinModule("tla-ts:state", "changed", other, prototype).length > 2;
  if (!isProxy && Object.hasOwn(prototype, "constructor")) process.getBuiltinModule("tla-ts:state", "refuse", "pre, post or TLA.unchanged of an instance of a class whose prototype the call changed");
  return $tlaCopy(prototype, other, copies);
}
function $tlaCopy(value, other, copies) {
  if (!$tlaIsChanged(value, other, [])) return value;
  const known = copies.get(value);
  if (known !== undefined) return known;
  const change = process.getBuiltinModule("tla-ts:state", "changed", other, value);
  if (change.length > 2) {
    const proxy = new Proxy($tlaCopy(change[2], other, copies), $tlaCopy(change[3], other, copies));
    copies.set(value, proxy);
    return proxy;
  }
  const copy = $tlaCreate(value, other, copies);
  const prototype = typeof change === "object" ? $tlaCopyPrototype(change[1], other, copies) : Object.getPrototypeOf(value);
  if (Object.getPrototypeOf(copy) !== prototype) Object.setPrototypeOf(copy, prototype);
  copies.set(value, copy);
  Object.defineProperty(copy, $tlaOrigin, { value: value[$tlaOrigin] ?? value });
  if (value instanceof Map) for (const entry of value) copy.set($tlaCopy(entry[0], other, copies), $tlaCopy(entry[1], other, copies));
  else if (value instanceof Set) for (const item of value) copy.add($tlaCopy(item, other, copies));
  for (const key of $tlaKeys(value)) {
    const part = $tlaCopy(value[key], other, copies);
    if (Object.hasOwn(copy, key)) copy[key] = part;
    else Object.defineProperty(copy, key, { value: part, writable: true, enumerable: Object.prototype.propertyIsEnumerable.call(value, key), configurable: true });
  }
  process.getBuiltinModule("tla-ts:state", "conceal", copy, value, $tlaPrivate(value).map((field) => $tlaCopy(field, other, copies)));
  return copy;
}
function $tlaIsSame(left, right) {
  if (typeof left !== typeof right || !(typeof left === "function" || ($tlaIsObject(left) && $tlaIsObject(right)))) return left === right;
  return (left[$tlaOrigin] ?? left) === (right[$tlaOrigin] ?? right);
}
function $tlaRead(from, read) {
  const $now = $tlaMark();
  return $tlaAt(from, () => $tlaCopy(read(), $now, new Map()));
}
function $tlaContract(subject, self, args, spec) {
  const $before = $tlaMark();
  const $exit = $tlaRun(subject, self, args);
  const $after = $tlaMark();
  return $tlaAssuming(() => $tlaHolds({ subject, self, args, exit: $exit, before: $before, after: $after }, spec));
}
function $tlaMonitor(name, subject, spec) {
  return function (...args) {
    const $before = $tlaMark();
    const $exit = $tlaRun(subject, this, args);
    const $after = $tlaMark();
    const $call = { subject, self: this, args, exit: $exit, before: $before, after: $after };
    if (!$tlaAt($tlaMark(), () => $tlaAssuming(() => $tlaHolds($call, spec)))) $tlaStop("The contract " + name + " doesn't hold for a call");
    if ($exit.ok) return $exit.value;
    throw $exit.error;
  };
}
function $tlaModifies(call, getCells, names) {
  return process.getBuiltinModule("tla-ts:state", "frame", call.before, call.after, $tlaAt(call.before, getCells), names);
}`;

const LOGGING_CODE = `
function $tlaNote(text) {}
function $tlaIsCovered(call, contract) {
  try { return $tlaTry(() => { $tlaHolds(call, contract); return true; }, false); } catch { return true; }
}
function $tlaTurn(name, start, self, locals, spec, contract) {
  const $now = $tlaMark();
  const $call = { self, args: start[1], exit: undefined, before: start[0], after: $now, locals };
  const isKept = $tlaAt($tlaMark(), () => $tlaAssuming(() => $tlaHolds($call, spec)) || (contract !== undefined && !$tlaIsCovered($call, contract)));
  if (!isKept) $tlaStop("The loop invariant of " + name + " doesn't hold");
}
function $tlaAssumes(call, callback, spec) {
  const calls = $tlaAt(call.before, () => {
    const $log = [];
    const $original = process.getBuiltinModule("tla-ts:state", "replace", callback, function (...args) {
      const $before = $tlaMark();
      const $exit = $tlaRun($original, this, args);
      $log.push({ subject: callback, self: this, args, exit: $exit, before: $before, after: $tlaMark() });
      if ($exit.ok) return $exit.value;
      throw $exit.error;
    });
    $tlaRun(call.subject, call.self, call.args);
    return $log;
  });
  if (spec !== undefined) for (const logged of calls) $tlaAssume($tlaHolds(logged, spec));
  return calls.map((logged) => ({ this: logged.self, args: logged.args, exit: logged.exit }));
}`;

export {
  ASSUMPTION_CODE,
  CHECK_CONTRACT_CODE,
  CONTRACT_CODE,
  EQUALITY_CODE,
  LOGGING_CODE,
  PROOF_CODE,
  PROOF_CONTRACT_CODE,
  QUANTIFIER_CODE,
  STATE_CODE,
};
