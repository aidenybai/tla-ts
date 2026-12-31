// What the generated programs use. It runs before each of them, on all sides, and is a program like others: what it
// calls is compared too. The runners keep the realm it leaves, so only what a program calls takes time.

// Every call of a function costs one, so a program that calls itself ends, at the same place on both sides.
var ticks = 300;
function tick() {
  if ((ticks -= 1) < 0) throw 'out of ticks';
}

// The objects that go by a name: those that say what is done to them, and the built-in ones, for the order of their
// properties is the implementation's own.
var named = new Map([[globalThis, 'globalThis']]);
// What an object is, by its prototype.
var kinds = new Map([[Object.prototype, ''], [null, 'null']]);
for (const name of [
  'Object', 'Function', 'Array', 'Number', 'String', 'Boolean', 'Symbol', 'BigInt', 'Map', 'Set', 'WeakMap', 'Promise',
  'Proxy', 'Reflect', 'JSON', 'Math', 'Iterator', 'Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError',
  'AggregateError', 'RegExp', 'Date', 'ArrayBuffer', 'DataView', 'Uint8Array', 'Int8Array', 'Uint8ClampedArray',
  'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float16Array', 'Float32Array', 'Float64Array',
  'BigInt64Array', 'BigUint64Array', 'WeakRef', 'WeakSet', 'Atomics',
]) {
  const { [name]: object } = globalThis;
  named.set(object, name);
  if (object.prototype === undefined) continue;
  named.set(object.prototype, name + '.prototype');
  if (name !== 'Object') kinds.set(object.prototype, name);
}
for (const [name, instance] of [
  ['Generator', (function* () {}).prototype], ['GeneratorFunction', function* () {}],
  ['AsyncGenerator', (async function* () {}).prototype], ['AsyncGeneratorFunction', async function* () {}],
  ['AsyncFunction', async function () {}], ['ArrayIterator', [].values()], ['SetIterator', new Set().values()],
  ['MapIterator', new Map().values()], ['StringIterator', ''[Symbol.iterator]()],
  ['IteratorHelper', [].values().map((value) => value)], ['RegExpStringIterator', ''.matchAll(new RegExp('', 'g'))],
  ['TypedArray', Uint8Array.prototype],
]) {
  const prototype = Reflect.getPrototypeOf(instance);
  named.set(prototype, name + '.prototype');
  kinds.set(prototype, name);
}

var builtIn = new Set(named.keys());

// A value as text, without calling anything of a value that is an object.
var show = (value, depth = 2) =>
  typeof value === 'string' ? JSON.stringify(value)
  : typeof value === 'object' || typeof value === 'function' ? named.get(value) ?? showObject(value, depth)
  : typeof value === 'bigint' ? `${value}n`
  : Object.is(value, -0) ? '-0'
  : String(value);
var showObject = (object, depth) => {
  if (object === null) return 'null';
  if (depth === 0) return '…';
  // How long a function is and what it makes objects of is seen elsewhere, and its name comes first
  // (known: function-properties-as-asked-for).
  const isFunction = typeof object === 'function';
  const kind = isFunction ? `function ${show(Reflect.getOwnPropertyDescriptor(object, 'name')?.value, 0)}`
    : Array.isArray(object) ? 'array'
    : kinds.get(Reflect.getPrototypeOf(object)) ?? 'object';
  let text = `${kind}{`;
  for (const key of Reflect.ownKeys(object)) {
    // What an error says is the implementation's own (known: cause-of-an-aggregate-error).
    if (isFunction ? ofFunctions.includes(key) : ofErrors.has(key) && Error.isError(object)) continue;
    text += showProperty(key, Reflect.getOwnPropertyDescriptor(object, key), depth);
  }
  return `${text} }${Reflect.isExtensible(object) ? '' : '!'}`;
};
var showProperty = (key, { get, set, value, writable, enumerable, configurable }, depth) =>
  ` ${String(key)}${enumerable ? '' : '-e'}${configurable ? '' : '-c'}`
  + (get || set ? `:${get ? ' get' : ''}${set ? ' set' : ''}` : `${writable ? '' : '-w'}: ${show(value, depth - 1)}`);
var ofFunctions = ['length', 'name', 'prototype'];
var ofErrors = new Set([
  'message', 'cause', 'stack', 'fileName', 'lineNumber', 'columnNumber', 'line', 'column', 'sourceURL',
]);

function log(...values) {
  let text = '';
  for (const value of values) text += `${text && ' '}${show(value)}`;
  print(text);
}

// An object that says how it is made a primitive value, and what it then is.
function prim(name, value) {
  const object = {
    [Symbol.toPrimitive](hint) {
      tick();
      log(name, hint);
      return value;
    },
  };
  named.set(object, name);
  return object;
}

function conv(name, asNumber, asString) {
  const object = {
    valueOf() {
      tick();
      log(name, 'valueOf');
      return asNumber;
    },
    toString() {
      tick();
      log(name, 'toString');
      return asString;
    },
  };
  named.set(object, name);
  return object;
}

// What can be asked for all of its properties: not a built-in object, for their order is the implementation's own,
// no error, for it has more of them than the standard says, and no function
// (known: function-properties-as-asked-for).
function listable(value) {
  return builtIn.has(value) || Error.isError(value) || typeof value === 'function' ? {} : value;
}

// The text of an error has its message, which is the implementation's own.
Error.prototype.toString = function toString() {
  return 'an error';
};

// A Proxy that says every operation on it.
var traces = new WeakSet();
function trace(name, object) {
  const isFunction = typeof object === 'function';
  const target = !isFunction ? listable(object) : builtIn.has(object) ? class extends object {} : object;
  const handler = {};
  for (const trap of Reflect.ownKeys(Reflect)) {
    if (typeof trap === 'symbol') continue;
    handler[trap] = (...operands) => {
      const [, key] = operands;
      // Nobody but SpiderMonkey asks for it (known: to-source-for-a-message).
      if (key === 'toSource') return () => '';
      tick();
      log(name, trap, typeof key === 'string' || typeof key === 'symbol' ? key : '');
      const result = Reflect[trap](...operands);
      if (trap !== 'ownKeys' || !isFunction) return result;
      return [
        ...ofFunctions.filter((own) => result.includes(own)), ...result.filter((own) => !ofFunctions.includes(own)),
      ];
    };
  }
  const proxy = new Proxy(target, handler);
  named.set(proxy, name);
  traces.add(proxy);
  return proxy;
}

// Called as a function, `Date` says what time it is, and that is another one on each side.
delete Date.prototype.constructor;

// A Proxy with these traps.
function proxy(object, handler) {
  // SpiderMonkey asks for `toSource` to write a message (known: to-source-for-a-message).
  const { get } = handler;
  if (get) {
    handler.get = function (target, key) {
      return key === 'toSource' ? () => '' : Reflect.apply(get, this, arguments);
    };
  }
  const result = new Proxy(typeof object === 'function' ? object : listable(object), handler);
  traces.add(result);
  return result;
}

// What `for-in` can go over: the standard leaves the order open in which it asks a Proxy, also for a prototype
// (known: for-in-over-a-proxy).
function ordinary(value) {
  let object = Object(value);
  while (object !== null && !traces.has(object)) object = Reflect.getPrototypeOf(object);
  return object === null ? value : {};
}

// Something to iterate over that says when it is asked, closed or thrown into.
function iter(name, ...values) {
  const iterator = {
    [Symbol.iterator]() {
      tick();
      log(name, 'iterator');
      return iterator;
    },
    next(value) {
      tick();
      log(name, 'next', value);
      return values.length === 0 ? { done: true, value: name } : { done: false, value: values.shift() };
    },
    return(value) {
      tick();
      log(name, 'return', value);
      return { done: true, value };
    },
    throw(error) {
      tick();
      log(name, 'throw', error);
      throw error;
    },
  };
  named.set(iterator, name);
  return iterator;
}

// The engines do not agree on the text of an array that contains itself (known: array-in-itself), so here it is
// an error on all of them.
var plainJoin = Array.prototype.join;
var joining = new Set();
Array.prototype.join = function join(separator) {
  if (joining.has(this)) throw 'an array in itself';
  joining.add(this);
  try {
    return Reflect.apply(plainJoin, this, [separator]);
  } finally {
    joining.delete(this);
  }
};

// The ways to hold an object: each gives something that leads to `x` as long as anything leads to it. The programs about
// garbage collection (`garbage.rs`) take them by their names, one on each line.
var Private = class {
  #x;
  constructor(x) { this.#x = x; }
  read() { return this.#x; }
};
var Accessor = class {
  #kept;
  get #x() { return this.#kept; }
  set #x(value) { this.#kept = value; }
  constructor(x) { this.#x = x; }
};
var holders = {
  property: (x) => ({ x }),
  symbolProperty: (x) => ({ [Symbol('key')]: x }),
  spread: (x) => ({ ...{ x } }),
  nested: (x) => ({ a: { b: [{ c: x }] } }),
  element: (x) => [x],
  elementAfterHoles: (x) => { const array = []; array[5] = x; return array; },
  prototype: (x) => Object.create(x),
  getter: (x) => ({ get value() { return x; } }),
  setter: (x) => ({ set value(_) { x; } }),
  closure: (x) => () => x,
  closureInside: (x) => (() => () => x)(),
  thisOfAnArrow: (x) => (function () { return () => this; }).call(x),
  boundThis: (x) => function () { return this; }.bind(x),
  boundArgument: (x) => function (a) { return a; }.bind(null, 1, x),
  homeObject: (x) => ({ __proto__: x, m() { return super.y; } }).m,
  staticField: (x) => class { static field = x; },
  privateField: (x) => new Private(x),
  privateAccessor: (x) => new Accessor(x),
  proxyTarget: (x) => new Proxy(x, {}),
  proxyHandler: (x) => new Proxy({}, { target: x }),
  mapKey: (x) => new Map([[x, 1]]),
  mapValue: (x) => new Map([[1, x]]),
  setElement: (x) => new Set([x]),
  mapIterator: (x) => new Map([[x, x]]).entries(),
  arrayIterator: (x) => [x][Symbol.iterator](),
  iteratorHelper: (x) => [1, 2].values().map(() => x),
  weakMapOwner: (x) => ({ map: new WeakMap([[x, 1]]), x }),
  generator: (x) => { const g = (function* () { yield 1; yield x; })(); g.next(); return g; },
  generatorNotStarted: (x) => (function* (y) { yield y; })(x),
  generatorThis: (x) => { const g = function* () { yield 1; yield this; }.call(x); g.next(); return g; },
  asyncGenerator: (x) => (async function* () { yield 1; yield x; })(),
  asyncFunction: (x) => { let go; (async () => { await new Promise((f) => { go = f; }); x; })(); return go; },
  promiseValue: (x) => Promise.resolve([x]),
  promiseReason: (x) => { const promise = Promise.reject([x]); promise.catch(() => {}); return promise; },
  promiseReaction: (x) => { const { promise, resolve } = Promise.withResolvers(); promise.then(() => x); return resolve; },
  errorCause: (x) => new Error('', { cause: x }),
  argumentsObject: (x) => (function () { return arguments; })(x),
  mappedArguments: (x) => (function (a) { a = x; return arguments; })(1),
  regExpProperty: (x) => Object.assign(/a/g, { x }),
  withStatement: (x) => new Function('x', 'with ({ y: x }) { return () => y; }')(x),
  scopeOfAnEval: (x) => (0, eval)('(function (x) { return function (text) { return eval(text); }; })')(x),
};
