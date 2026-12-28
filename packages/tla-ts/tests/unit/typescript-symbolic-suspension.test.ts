import { describe, expect, it } from "vite-plus/test";
import { compileSymbolicProofSpec } from "../../src/typescript/symbolic/proof";

const PROGRAMS: [string, string][] = [
  [
    "order of then, await and microtask",
    `let t = "";
const n = (x) => { t += x; };
Promise.resolve().then(() => n("a")).then(() => n("b")).then(() => n("c"));
(async () => { n("1");
await null; n("2");
await (async () => 1)(); n("3"); })();
queueMicrotask(() => n("q"));
await null;
await null;
await null;
await null;
await null;
return t;`,
  ],
  [
    "returning a promise takes three ticks",
    `let t = "";
const n = (x) => { t += x; };
const a = (async () => Promise.resolve(1))().then(() => n("A"));
const b = Promise.resolve().then(() => n("1")).then(() => n("2")).then(() => n("3")).then(() => n("4")).then(() => n("5"));
await a;
await b;
return t;`,
  ],
  [
    "return await and return in try",
    `const f = async () => { try { return await Promise.reject(new TypeError("x")); } catch (e) { return "caught " + e.name; } };
const g = async () => { try { return Promise.reject(new TypeError("x")); } catch { return "no"; } };
let r = await f();
try { await g(); } catch (e) { r += " outside " + e.name; } return r;`,
  ],
  [
    "finally overrides and order",
    `let t = "";
const f = async (k) => { try { t += "t";
await null; if (k === 1) throw new Error("a"); if (k === 2) return "r"; t += "u"; } catch (e) { t += "c";
await null;
return "c"; } finally { t += "f";
await null; t += "g"; if (k === 3) return "o"; } return "e"; };
t += await f(0); t += await f(1); t += await f(2); t += await f(3);
return t;`,
  ],
  [
    "loops with await, continue, break, labels",
    `let t = ""; outer: for (let i = 0; i < 4; i++) { for (const j of [0, 1, 2]) { if (j === 1 && i === 1) continue outer; if (i === 3) break outer; t += (await Promise.resolve(i * 10 + j)) + ","; } } let k = 0;
while ((await k) < 3) { k++; if (k === 2) continue; t += k; } do { t += "d"; k--; } while (await (k > 1));
return t;`,
  ],
  [
    "closures in a loop with await",
    `const fs = [];
for (let i = 0; i < 3; i++) { await null; fs.push(() => i); i += 0; } return fs.map((f) => f()).join();`,
  ],
  [
    "switch with await",
    `let t = "";
for (const x of [1, 2, 3, 4]) { switch (await x) { case 1: t += "one"; break; case 2: t += "two"; case 3: { await null; t += "three"; break; } default: t += "d"; } } return t;`,
  ],
  [
    "compound assignment reads first",
    `let x = 1;
const f = async () => { x += await (async () => { x = 10;
return 5; })(); };
await f();
const o = { v: 1 };
const g = async () => { o.v += await (async () => { o.v = 7;
return 2; })(); };
await g();
return x + "," + o.v;`,
  ],
  [
    "logical assignment with await",
    `let a, b = 1, c = 0; a ??= await "A"; b &&= await "B"; c ||= await "C";
let d = 5; d ??= await "no";
return [a, b, c, d].join();`,
  ],
  [
    "operand order across await",
    `let t = "";
const n = (x) => { t += x;
return x; };
const o = { m(...a) { return this.k + a.join(""); }, k: "K" };
const r = o[n("m")](n("1"), await n("2"), ...(await [n("3"), n("4")]), n("5"));
return t + r;`,
  ],
  [
    "object, array and template literals with await",
    `const base = { a: 1 };
const p = (async () => { return { ...base, b: await (async () => { base.a = 9;
return 2; })(), [await "c"]: 3, d() { return 4; }, e: () => 5 }; })();
const v = await p;
return JSON.stringify(v) + v.d() + v.e.name + \`\${v.a}-\${await v.b}-\${v.c}\` + [await 1, ...(await [2, 3]), 4].join("");`,
  ],
  [
    "optional chains with await",
    `const u = undefined;
const o = { f: (x) => x + 1, g: undefined };
let t = 0;
const c = async () => { t++;
return 1; };
const r = [u?.f(await c()), o?.f(await c()), o.g?.(await c()), (await o)?.f?.(3), (await u)?.x.y.z];
return JSON.stringify(r) + t;`,
  ],
  [
    "destructuring with await",
    `const { a, b = 3, ...r } = await { a: 1, c: 4 };
let x, y; [x, y = 2] = await [5]; ({ x: y } = await { x: 8 });
return [a, b, JSON.stringify(r), x, y].join();`,
  ],
  [
    "conditional, comma, typeof, void, unary, new",
    `class K { constructor(v) { this.v = v; } } const r = [(await true) ? await "y" : "n", (0, await 2), typeof (await 1n), void (await 1), !(await 0), -(await 3), new K(await 4).v, new (await K)(5).v];
return r.map(String).join();`,
  ],
  [
    "this and arguments in async functions",
    `const o = { v: 3, async f(a) { await null;
const g = async () => { await null;
return this.v + arguments.length + a; };
return g(); } };
async function h() { await null;
return arguments.length; } return (await o.f(1, 2)) + "," + (await h(1, 2, 3));`,
  ],
  [
    "async methods of classes, super and private",
    `class A { async m() { return "A"; } } class B extends A { #p = 4;
async m() { await null;
return (await super.m()) + this.#p; } static async s() { return this.name; } async w() { this.#p += await 2;
return this.#p; } } const b = new B();
return (await b.m()) + (await B.s()) + (await b.w());`,
  ],
  [
    "parameter errors reject",
    `const f = async ({ a }) => a;
const g = async (x = (() => { throw new RangeError("p"); })()) => x;
let t = "";
try { const p = f(null); t += "made";
await p; } catch (e) { t += e.name; } try { await g(); } catch (e) { t += e.name; } return t;`,
  ],
  [
    "thenables",
    `let t = "";
const th = { then(r) { t += "T"; r("v"); r("w"); } }; t += await th;
const bad = { get then() { throw new RangeError("g"); } };
try { await bad; } catch (e) { t += e.name; } const late = { then(r, j) { j(new SyntaxError("s")); throw new Error("ignored"); } };
try { await late; } catch (e) { t += e.name; } return t;`,
  ],
  [
    "thenable job order",
    `let t = "";
const n = (x) => { t += x; };
const th = { then(r) { n("t"); r(1); } };
const p = Promise.resolve(th).then(() => n("p"));
Promise.resolve().then(() => n("1")).then(() => n("2")).then(() => n("3"));
await p;
await null;
return t;`,
  ],
  [
    "self resolution",
    `let r;
const p = new Promise((f) => { r = f; }); r(p);
try { await p;
return "no"; } catch (e) { return e.name; }`,
  ],
  [
    "executor throws after resolve",
    `const p = new Promise((r) => { r(1); throw new Error("x"); });
const q = new Promise(() => { throw new RangeError("x"); });
let t = String(await p);
try { await q; } catch (e) { t += e.name; } return t;`,
  ],
  [
    "then pass through",
    `const v = await Promise.resolve(1).then(null, () => 2).then(undefined).then((x) => x + 1);
const w = await Promise.reject(3).then((x) => 0).catch((x) => x * 2);
return v + "," + w;`,
  ],
  [
    "finally passes values and errors",
    `let t = "";
const v = await Promise.resolve(1).finally((...a) => { t += a.length;
return 9; }); t += v;
try { await Promise.reject(new TypeError("x")).finally(() => 1); } catch (e) { t += e.name; } try { await Promise.resolve(1).finally(() => { throw new RangeError("y"); }); } catch (e) { t += e.name; } return t;`,
  ],
  [
    "finally order",
    `let t = "";
const n = (x) => { t += x; };
const p = Promise.resolve().finally(() => n("f")).then(() => n("F"));
Promise.resolve().then(() => n("1")).then(() => n("2")).then(() => n("3")).then(() => n("4")).then(() => n("5")).then(() => n("6"));
await p;
await null;
await null;
await null;
return t;`,
  ],
  [
    "Promise.all",
    `const r = await Promise.all([1, Promise.resolve(2), { then(f) { f(3); } }, (async () => 4)()]);
const e = await Promise.all([]);
let t = JSON.stringify(r) + e.length;
try { await Promise.all([1, Promise.reject(new TypeError("a")), Promise.reject(new RangeError("b"))]); } catch (x) { t += x.name; } return t;`,
  ],
  [
    "Promise.allSettled, race and any",
    `const s = await Promise.allSettled([1, Promise.reject("no"), Promise.resolve("ok")]);
const r = await Promise.race([new Promise(() => {}), Promise.resolve("w"), "z"]);
const a = await Promise.any([Promise.reject(1), Promise.resolve(2)]);
return JSON.stringify(s) + r + a;`,
  ],
  ["Promise.all with a bad iterable", `try { await Promise.all(5); } catch (e) { return e.name; }`],
  [
    "Promise.all order",
    `let t = "";
const n = (x) => { t += x; };
Promise.all([1, 2]).then(() => n("A"));
Promise.resolve().then(() => n("1")).then(() => n("2")).then(() => n("3")).then(() => n("4"));
await null;
await null;
await null;
await null;
await null;
return t;`,
  ],
  [
    "withResolvers and callbacks",
    `const { promise, resolve, reject } = Promise.withResolvers(); resolve("a"); reject("b");
return (await promise) + (promise instanceof Promise) + Object.prototype.toString.call(promise) + typeof resolve + resolve.length;`,
  ],
  [
    "Promise.resolve identity",
    `const p = Promise.resolve(1);
const q = Promise.resolve(p);
const a = (async () => p)();
return [p === q, a === p, p.constructor === Promise, Object.keys(p).length, String(p), JSON.stringify({ p })].join();`,
  ],
  [
    "handled later in the same drain",
    `const p = Promise.reject(new Error("x"));
await null;
await null;
try { await p; } catch (e) { return "ok" + e.message; }`,
  ],
  [
    "generator basics",
    `function* g(n) { let got = yield n; got = yield got + 1;
try { yield got * 2; } finally { yield "f"; } return "r"; } const i = g(1);
return JSON.stringify([i.next("ignored"), i.next(5), i.next(7), i.return("R"), i.next(), i.next()]) + i[Symbol.toStringTag] + (i[Symbol.iterator]() === i) + (i instanceof g);`,
  ],
  [
    "generator return and throw before start",
    `function* g() { yield 1; } const a = g();
const b = g();
let t = JSON.stringify([a.return(4), a.next()]);
try { b.throw(new TypeError("x")); } catch (e) { t += e.name; } return t + JSON.stringify(b.next());`,
  ],
  [
    "generator throw inside",
    `function* g() { try { yield 1; } catch (e) { yield "c" + e; } return 3; } const i = g(); i.next();
return JSON.stringify([i.throw("E"), i.next(), i.next()]);`,
  ],
  [
    "generator errors end it",
    `function* g() { yield 1; throw new RangeError("x"); } const i = g(); i.next();
let t = "";
try { i.next(); } catch (e) { t = e.name; } return t + JSON.stringify(i.next());`,
  ],
  [
    "yield star",
    `function* a() { const x = yield 1;
try { yield x; } finally { yield "af"; } return "ar"; } function* b() { const r = yield* a(); yield r; yield* [8, 9]; yield* "hi"; } const i = b();
return JSON.stringify([i.next(), i.next("X"), i.next(), i.next(), i.next(), i.next(), i.next(), i.next(), i.next()]) + JSON.stringify([...b()]);`,
  ],
  [
    "yield star return and throw",
    `function* a() { try { yield 1; yield 2; } catch (e) { yield "c" + e; } finally { yield "f"; } } function* b() { try { yield* a(); } finally { yield "bf"; } } const i = b();
const j = b(); i.next(); j.next();
return JSON.stringify([i.return("R"), i.next(), i.next(), i.next(), j.throw("T"), j.next(), j.next(), j.next()]);`,
  ],
  [
    "yield star without throw",
    `const it = { [Symbol.iterator]() { return { next: () => ({ done: false, value: 1 }), return() { t += "closed";
return {}; } }; } };
let t = "";
function* g() { yield* it; } const i = g(); i.next();
try { i.throw(new Error("z")); } catch (e) { t += e.name; } return t;`,
  ],
  [
    "spread, destructuring and for of close generators",
    `let t = "";
function* g() { try { yield 1; yield 2; yield 3; } finally { t += "x"; } } const [a] = g();
for (const v of g()) { t += v; if (v === 2) break; } t += [...g()].join("") + Math.max(...g()) + Array.from(g()).length + new Set(g()).size;
return t + a;`,
  ],
  [
    "generator already running",
    `let i;
function* g() { try { i.next(); } catch (e) { yield e.name; } } i = g();
return i.next().value;`,
  ],
  [
    "generator methods, this and arguments",
    `const o = { k: 2, *m(a) { yield this.k + a; yield arguments.length; }, *[Symbol.iterator]() { yield* this.m(1, 2, 3); } };
class T { *#h() { yield 1; } *r() { yield* this.#h(); } static *s() { yield this.name; } } return [...o].join() + [...new T().r()].join() + [...T.s()].join();`,
  ],
  [
    "generator default prototype",
    `function* g() {} g.prototype = null;
const i = g();
return [Object.getPrototypeOf(i) === Object.getPrototypeOf(function* () {}).prototype, typeof i.next, g().next().done].join();`,
  ],
  [
    "generator parameters run at the call",
    `let t = "";
function* g(a = (t += "p")) { t += "b"; yield a; } const i = g(); t += "c"; i.next();
return t;`,
  ],
  [
    "yield inside expressions",
    `function* g() { const o = { a: yield 1, b: [yield 2, yield 3] };
const f = (x, y) => x + y;
return JSON.stringify(o) + f(yield 4, yield 5) + \`\${yield 6}\` + ((yield 7) ? yield 8 : yield 9); } const i = g();
let r = i.next();
let n = 0;
while (!r.done) r = i.next(r.value === 7 ? 0 : \`v\${n++}\`);
return r.value;`,
  ],
  [
    "infinite generator with a take",
    `function* nat() { let i = 0;
while (true) yield i++; } function* take(n, it) { if (n <= 0) return;
for (const x of it) { yield x; if (--n <= 0) return; } } return [...take(5, nat())].join();`,
  ],
  [
    "recursion in generators",
    `function* tree(d) { if (d === 0) { yield "l";
return; } yield* tree(d - 1); yield d; yield* tree(d - 1); } return [...tree(3)].join("");`,
  ],
  [
    "generator in a Map, entries",
    `function* e() { yield ["a", 1]; yield ["b", 2]; } const m = new Map(e());
return JSON.stringify([...m]) + JSON.stringify(Object.fromEntries(e()));`,
  ],
  [
    "switch and labels in a generator",
    `function* g() { a: for (let i = 0; ; i++) { switch (i) { case 0: yield "z"; continue a; case 1: yield "o"; case 2: yield "t"; break; default: break a; } yield "|"; } return "end"; } const r = [];
const i = g();
let s;
while (!(s = i.next()).done) r.push(s.value);
return r.join("") + s.value;`,
  ],
  [
    "try in a loop with yield and continue",
    `function* g() { for (let i = 0; i < 3; i++) { try { if (i === 1) continue; yield i; } finally { yield "f" + i; } } } return [...g()].join();`,
  ],
  [
    "return in finally of a generator stopped by return",
    `function* g() { try { yield 1; } finally { return "mine"; } } const i = g(); i.next();
return JSON.stringify([i.return("theirs"), i.next()]);`,
  ],
  [
    "async recursion and concurrency",
    `let active = 0, most = 0;
const task = async (n) => { active++; most = Math.max(most, active);
await null;
for (let i = 0; i < n; i++) await null; active--;
return n; };
const r = await Promise.all([3, 1, 2].map(task));
return r.join() + most + active;`,
  ],
  [
    "a queue that limits work",
    `const limit = (max) => { const q = [];
let a = 0;
const next = () => { if (a < max && q.length > 0) { a++; q.shift()(); } };
return (fn) => new Promise((res, rej) => { q.push(async () => { try { res(await fn()); } catch (e) { rej(e); } a--; next(); }); next(); }); };
let now = 0, peak = 0;
const l = limit(2);
const w = (x) => l(async () => { now++; peak = Math.max(peak, now);
await null;
await null; now--;
return x; });
return (await Promise.all([1, 2, 3, 4, 5].map(w))).join() + peak;`,
  ],
  [
    "AsyncLocalStorage across await",
    `const { AsyncLocalStorage } = process.getBuiltinModule("async_hooks");
const s = new AsyncLocalStorage();
let t = "";
const f = async (x) => { t += s.getStore();
await null; t += s.getStore();
return x; };
const a = s.run("A", () => f(1));
const b = s.run("B", () => f(2));
await a;
await b;
const p = s.run("C", () => Promise.resolve().then(() => s.getStore()));
return t + String(s.getStore()) + (await p);`,
  ],
  [
    "await in a class field arrow",
    `class C { f = async () => { await null;
return this.v; }; v = 6; } return String(await new C().f());`,
  ],
  [
    "error thrown in a job of queueMicrotask chain is caught",
    `let t = "";
await new Promise((r) => queueMicrotask(() => { t += "m"; r(); }));
return t;`,
  ],
  [
    "var and function hoisting around await",
    `var t = typeof late; { await null;
function inner() { return "i"; } t += inner(); } if (await true) { var late = 1; } return t + late;`,
  ],
  [
    "tdz across await",
    `let t = "";
try { const f = () => z;
await null; f();
let z = 1; } catch (e) { t = e.name; } return t;`,
  ],
  [
    "nested async arrows and shadowing",
    `const x = 1;
const r = await (async (x) => { { const x = await 3; if (x !== 3) return "bad"; } return x + (await (async () => x * 2)()); })(5);
return String(r + x);`,
  ],
  [
    "catch binding patterns with await",
    `try { await Promise.reject({ code: 7, more: [1, 2] }); } catch ({ code, more: [, b] }) { await null;
return code + "," + b; }`,
  ],
  [
    "delete, in and instanceof with await",
    `const o = { a: 1 };
return [("a" in (await o)), (await []) instanceof Array, (await 1) + (await "s"), (await 5) > (await 3)].join();`,
  ],
  [
    "for in with await",
    `let t = "";
for (const k in await { x: 1, y: 2 }) { await null; t += k; } for (const [a, b] of await [[1, 2]]) t += a + b;
return t;`,
  ],
  [
    "order and once",
    `const t = new EventTarget();
let s = "";
const f = (e) => { s += e.type + (e.target === t) + (e.currentTarget === t); };
t.addEventListener("a", f);
t.addEventListener("a", f);
t.addEventListener("a", f, true);
t.addEventListener("a", () => { s += "|"; }, { once: true });
s += t.dispatchEvent(new Event("a"));
s += t.dispatchEvent(new Event("a"));
t.removeEventListener("a", f);
t.dispatchEvent(new Event("a"));
t.removeEventListener("a", f, { capture: true });
t.dispatchEvent(new Event("a"));
return s;`,
  ],
  [
    "listeners that change the list",
    `const t = new EventTarget();
let s = "";
const g = () => { s += "g"; };
const h = () => { s += "h"; };
t.addEventListener("a", () => { s += "f";
t.removeEventListener("a", g);
t.addEventListener("a", h); });
t.addEventListener("a", g);
t.addEventListener("a", () => { s += "i"; });
t.dispatchEvent(new Event("a"));
s += "/";
t.dispatchEvent(new Event("a"));
return s;`,
  ],
  [
    "listener added by the last listener",
    `const t = new EventTarget();
let s = "";
t.addEventListener("a", () => { s += "f";
t.addEventListener("a", () => { s += "n"; }, { once: true }); });
t.dispatchEvent(new Event("a"));
s += "/";
t.dispatchEvent(new Event("a"));
return s;`,
  ],
  [
    "custom events and cancel",
    `const t = new EventTarget();
let s = "";
t.addEventListener("x", (e) => { s += e.detail.n + String(e.cancelable); e.preventDefault();
s += e.defaultPrevented; });
s += t.dispatchEvent(new CustomEvent("x", { detail: { n: 3 }, cancelable: true }));
s += t.dispatchEvent(new CustomEvent("x", { detail: { n: 4 } }));
s += new CustomEvent("y").detail;
s += new CustomEvent("y", { detail: undefined }).detail;
return s;`,
  ],
  [
    "stop",
    `const t = new EventTarget();
let s = "";
t.addEventListener("x", (e) => { s += "1"; e.stopImmediatePropagation(); });
t.addEventListener("x", () => { s += "2"; });
t.dispatchEvent(new Event("x"));
return s;`,
  ],
  [
    "signal option",
    `const t = new EventTarget();
let s = "";
const c = new AbortController();
t.addEventListener("x", () => { s += "x"; }, { signal: c.signal });
t.dispatchEvent(new Event("x"));
c.abort();
t.dispatchEvent(new Event("x"));
t.addEventListener("x", () => { s += "y"; }, { signal: c.signal });
t.dispatchEvent(new Event("x"));
return s;`,
  ],
  [
    "abort inside listener",
    `const t = new EventTarget();
let s = "";
const c = new AbortController();
t.addEventListener("x", () => { s += "a";
c.abort(); }, { signal: c.signal });
t.addEventListener("x", () => { s += "b"; }, { signal: c.signal });
t.addEventListener("x", () => { s += "c"; });
t.dispatchEvent(new Event("x"));
t.dispatchEvent(new Event("x"));
return s;`,
  ],
  [
    "abort reasons",
    `const c = new AbortController();
let s = String(c.signal.aborted) + c.signal.reason;
c.signal.addEventListener("abort", (e) => { s += e.type + c.signal.aborted + c.signal.reason.name; });
c.abort();
c.abort(5);
const r = c.signal.reason;
s += r.name + r.message + r.code + (r instanceof Error) + (r instanceof DOMException) + String(r) + Object.prototype.toString.call(r);
return s;`,
  ],
  [
    "own reason",
    `const c = new AbortController();
c.abort(7);
let s = String(c.signal.reason);
try { c.signal.throwIfAborted(); } catch (e) { s += "threw" + e; } s += AbortSignal.abort().reason.name + AbortSignal.abort("z").reason + AbortSignal.abort("z").aborted;
return s;`,
  ],
  [
    "instanceof",
    `const c = new AbortController();
return [c instanceof AbortController, c.signal instanceof AbortSignal, c.signal instanceof EventTarget, new CustomEvent("a") instanceof Event, String(c), String(c.signal), c.signal === c.signal].join();`,
  ],
  [
    "errors",
    `const run = (f) => { try { f();
return "ok"; } catch (e) { return e.name; } };
const t = new EventTarget();
return [run(() => new AbortSignal()), run(() => EventTarget()), run(() => new Event()), run(() => t.addEventListener("a")), run(() => t.addEventListener("a", 5)), run(() => t.addEventListener("a", null)), run(() => t.dispatchEvent({})), run(() => t.addEventListener("a", () => {}, 3)), run(() => t.addEventListener("a", () => {}, { signal: 3 })), run(() => EventTarget.prototype.dispatchEvent.call({}, new Event("a")))].join();`,
  ],
  [
    "subclass",
    `class Q extends EventTarget { #n = 0; get n() { return this.#n; } hit() { this.#n++; this.dispatchEvent(new CustomEvent("hit", { detail: this.#n })); } } const q = new Q();
let s = "";
q.addEventListener("hit", (e) => { s += e.detail; });
q.hit();
q.hit();
return s + q.n + (q instanceof Q);`,
  ],
  [
    "exceptions",
    `const e = new DOMException("m", "TimeoutError");
const d = new DOMException();
return [e.name, e.message, e.code, d.name, d.message, d.code, Object.keys(e).length, e instanceof Error, String(new DOMException("q"))].join("|");`,
  ],
  [
    "promise with abort",
    `const c = new AbortController();
const p = new Promise((resolve, reject) => { c.signal.addEventListener("abort", () => reject(c.signal.reason), { once: true }); });
queueMicrotask(() => c.abort(new RangeError("r")));
try { await p;
return "no"; } catch (e) { return e.name; }`,
  ],
  [
    "array subclass",
    `class Z extends Array { constructor(n) { super(n); this.fill(0); } } const z = new Z(3); z[1] = 5;
let s = z.length + z.join() + (z instanceof Z) + Array.isArray(z) + z.includes(5) + z.indexOf(5);
for (const v of z) s += v;
return s + JSON.stringify(z);`,
  ],
  [
    "array subclass of items",
    `class L extends Array { last() { return this[this.length - 1]; } } const l = new L(4, 5, 6); l.push(9);
return l.last() + "," + l.length + new L().length + new L("a").length + new L(2).length;`,
  ],
  [
    "async resource",
    `const { AsyncResource, AsyncLocalStorage } = process.getBuiltinModule("node:async_hooks");
const st = new AsyncLocalStorage();
let run; st.run("in", () => { const r = new AsyncResource("T"); run = () => r.runInAsyncScope(() => String(st.getStore())); });
return run() + String(st.getStore()) + st.run("other", run);`,
  ],
  [
    "set max listeners",
    `const t = new EventTarget(); process.getBuiltinModule("node:events").setMaxListeners(Infinity, t);
let n = 0;
for (let i = 0; i < 12; i++) t.addEventListener("a", () => { n += i; });
t.dispatchEvent(new Event("a"));
return n;`,
  ],
  [
    "listener returning a promise",
    `const t = new EventTarget();
let s = "";
t.addEventListener("a", async () => { s += "1";
await null;
s += "3"; });
t.dispatchEvent(new Event("a"));
s += "2";
await null;
await null;
return s;`,
  ],
  [
    "zero delays in order",
    `let s = "";
setTimeout(() => { s += "a"; Promise.resolve().then(() => { s += "p"; }); }, 0);
setTimeout((x, y) => { s += x + y; }, 1, "b", "c");
queueMicrotask(() => { s += "m"; });
setTimeout(() => { s += "d"; });
await new Promise((r) => setTimeout(r));
return s;`,
  ],
  [
    "clear",
    `let s = "";
const t = setTimeout(() => { s += "x"; }, 0); clearTimeout(t); clearTimeout(undefined); clearTimeout(t);
await new Promise((r) => setTimeout(r, 0));
return s + "e";`,
  ],
  [
    "odd delays",
    `let s = "";
setTimeout(() => { s += "a"; }, -5);
setTimeout(() => { s += "b"; }, NaN);
setTimeout(() => { s += "c"; }, 0.5);
await new Promise((r) => setTimeout(r, 1));
return s;`,
  ],
  [
    "receiver",
    `let s = "";
const h = setTimeout(function () { s += String(this === h) + arguments.length; }, 0);
await new Promise((r) => setTimeout(r, 0));
return s + typeof h;`,
  ],
  [
    "nested delays",
    `let s = "";
await new Promise((r) => setTimeout(() => { s += "1";
setTimeout(() => { s += "2"; r(0); }, 1); }, 2));
return s;`,
  ],
  [
    "context",
    `const { AsyncLocalStorage } = process.getBuiltinModule("node:async_hooks");
const st = new AsyncLocalStorage();
let s = ""; st.run("in", () => setTimeout(() => { s += st.getStore(); }, 0));
setTimeout(() => { s += String(st.getStore()); }, 0);
await new Promise((r) => setTimeout(r, 0));
return s;`,
  ],
  [
    "bad callback",
    `try { setTimeout("x", 0);
return "no"; } catch (e) { return e.name; }`,
  ],
  [
    "race with a timer",
    `const slow = new Promise((r) => setTimeout(() => r("slow"), 3));
return await Promise.race([slow, Promise.resolve("fast")]);`,
  ],
];

const CROSSING = `function* list() {
  for (let index = 0; index < 9; index++) yield index;
}
let settle = (_value: number) => {};
const promise = new Promise<number>((resolve) => {
  settle = resolve;
});
let items = list();
let last = 0;
`;

const translate = (body: string) =>
  compileSymbolicProofSpec({
    source: `const run = async () => {
${body}
};
let text = "";
export const step = () => {
  void run().then(
    (value) => {
      text = "gives " + value;
    },
    (error) => {
      text = "throws " + error.name;
    },
  );
};
export const isText = () => text !== "never";
`,
    fileName: "spec.ts",
  }).source;

const runInNode = async (body: string): Promise<string> => {
  const run: unknown = new Function(`return (async () => {
${body}
})();`);
  if (typeof run !== "function") throw new Error("Function gives a function");
  try {
    return `gives ${await run()}`;
  } catch (error) {
    return `throws ${error instanceof Error ? error.name : String(error)}`;
  }
};

describe("the proof of a program whose code awaits, yields or listens", () => {
  it.each(PROGRAMS)("runs %s as Node does", async (_name, body) => {
    expect(translate(body)).toContain(`text' = ${JSON.stringify(await runInNode(body))}\n`);
  });

  it("lets a step whose promise rejects go anywhere", () => {
    expect(
      compileSymbolicProofSpec({
        source: `let count = 0;
export const step = async (next: 0 | 1 | 2) => {
  await null;
  if (next === 2) throw new Error("no");
  count = next;
};
export const isSmall = () => count <= 1;
`,
        fileName: "spec.ts",
      }).source,
    ).toContain("step(next) ==\n  \\/ next = 2\n");
  });

  it.each([
    [
      "resumes a generator of the load",
      "last = items.next().value ?? 0;",
      "a generator that outlives the step it began in",
    ],
    [
      "settles a promise of the load",
      "settle(1);",
      "a promise that settles after the step it began in",
    ],
    [
      "awaits a pending promise of the load",
      "void promise.then((value) => {\n    last = value;\n  });",
      "a promise that settles after the step it began in",
    ],
    [
      "keeps a generator",
      "items = list();",
      "a pending promise or a generator that a step leaves in the state",
    ],
  ])("stops at a step that %s", (_name, body, message) => {
    expect(() =>
      compileSymbolicProofSpec({
        source: `${CROSSING}export const step = () => {\n  ${body}\n};\nexport const isSmall = () => last < 9;\n`,
        fileName: "spec.ts",
      }),
    ).toThrow(`tla-ts can't prove ${message}`);
  });

  it.each([
    [
      "throws in an event listener",
      'const target = new EventTarget();\n  target.addEventListener("a", () => {\n    throw 1;\n  });\n  target.dispatchEvent(new Event("a"));',
      "an event listener that throws, which ends the process",
    ],
    [
      "leaves two timers that the clock orders",
      "setTimeout(() => {}, 5);\n  setTimeout(() => {}, 9);",
      "a timer of a delay among other timers, which the clock orders",
    ],
    [
      "sets a timer from each timer",
      "const poll = () => setTimeout(poll, 0);\n  poll();",
      "a step that fires more than 1000 timers",
    ],
  ])("stops at a step that %s", (_name, body, message) => {
    expect(() =>
      compileSymbolicProofSpec({
        source: `let last = 0;\nexport const step = (next: 0 | 1) => {\n  last = next;\n  ${body}\n};\nexport const isSmall = () => last < 9;\n`,
        fileName: "spec.ts",
      }),
    ).toThrow(`tla-ts can't prove ${message}`);
  });

  it("stops at a check that returns a promise", () => {
    expect(() =>
      compileSymbolicProofSpec({
        source: `let count = 0;
export const step = (next: 0 | 1) => {
  count = next;
};
export const isSmall = async () => count <= 1;
`,
        fileName: "spec.ts",
      }),
    ).toThrow("tla-ts can't prove the check isSmall, which returns a promise");
  });
});
