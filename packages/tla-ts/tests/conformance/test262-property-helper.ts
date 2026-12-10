// test262's harness/propertyHelper.js, typed so that tla-ts can compile it. A test calls only some
// of its functions.
/* oxlint-disable no-unused-vars */

interface Properties {
  [key: PropertyKey]: unknown;
}

interface VerifyOptions {
  label?: string;
  restore?: boolean;
  verifyProperty?: typeof verifyProperty;
  verifyCallableProperty?: typeof verifyCallableProperty;
}

// What verifyAccessorProperty expects of a getter or setter: the function itself, or the name and
// length of a built-in function.
interface AccessorExpectation {
  name?: string;
  length?: number;
}

interface AccessorDescriptor {
  get?: Function | AccessorExpectation;
  set?: Function | AccessorExpectation;
  enumerable?: boolean;
  configurable?: boolean;
}

// propertyHelper.js takes any value. {} | null | undefined is unknown, spelled out because the
// runner infers this type for a test's untyped variable that it passes here, and then loosens
// the variable's reads, which it doesn't for one of type unknown.
function verifyProperty(
  obj: {} | null | undefined,
  name: PropertyKey,
  desc: PropertyDescriptor | undefined,
  options?: VerifyOptions,
) {
  // Object.getOwnPropertyDescriptor throws a TypeError for undefined and null. propertyHelper.js
  // reads a primitive's wrapper, which this port doesn't.
  if (obj === undefined || obj === null) {
    throw new TypeError("Cannot convert undefined or null to object");
  }
  if (typeof obj !== "object" && typeof obj !== "function") {
    throw new Test262Error("verifyProperty reads only an object's properties");
  }
  const label =
    options === undefined || options.label === undefined || options.label === ""
      ? String(name)
      : options.label;
  const originalDesc = Object.getOwnPropertyDescriptor(obj, name);
  if (desc === undefined) {
    assert.sameValue(originalDesc, undefined, label + " descriptor should be undefined");
    return true;
  }
  assert(Object.prototype.hasOwnProperty.call(obj, name), label + " should be an own property");
  const names = Object.getOwnPropertyNames(desc);
  for (let i = 0; i < names.length; i++) {
    assert(
      names[i] === "value" ||
        names[i] === "writable" ||
        names[i] === "enumerable" ||
        names[i] === "configurable" ||
        names[i] === "get" ||
        names[i] === "set",
      "Invalid descriptor field: " + names[i],
    );
  }
  let failures: string[] = [];
  if (Object.prototype.hasOwnProperty.call(desc, "value")) {
    if (!isSameValue(desc.value, originalDesc!.value)) {
      failures.push(label + " descriptor value should be " + String(desc.value));
    }
    if (!isSameValue(desc.value, (obj as Properties)[name])) {
      failures.push(label + " value should be " + String(desc.value));
    }
  }
  if (Object.prototype.hasOwnProperty.call(desc, "enumerable") && desc.enumerable !== undefined) {
    if (
      desc.enumerable !== originalDesc!.enumerable ||
      desc.enumerable !== isEnumerable(obj, name)
    ) {
      failures.push(
        label + " descriptor should " + (desc.enumerable ? "" : "not ") + "be enumerable",
      );
    }
  }
  // tla-ts changes objects only in statements, so isWritable and isConfigurable run as their
  // own statements, where propertyHelper.js calls them as the right side of an ||.
  if (Object.prototype.hasOwnProperty.call(desc, "writable") && desc.writable !== undefined) {
    let isFailed = desc.writable !== originalDesc!.writable;
    if (!isFailed) {
      const writable = isWritable(obj, name);
      isFailed = desc.writable !== writable;
    }
    if (isFailed) {
      failures.push(label + " descriptor should " + (desc.writable ? "" : "not ") + "be writable");
    }
  }
  if (
    Object.prototype.hasOwnProperty.call(desc, "configurable") &&
    desc.configurable !== undefined
  ) {
    let isFailed = desc.configurable !== originalDesc!.configurable;
    if (!isFailed) {
      const configurable = isConfigurable(obj, name);
      isFailed = desc.configurable !== configurable;
    }
    if (isFailed) {
      failures.push(
        label + " descriptor should " + (desc.configurable ? "" : "not ") + "be configurable",
      );
    }
  }
  if (failures.length > 0) {
    assert(false, failures.join("; "));
  }
  if (options !== undefined && options.restore === true) {
    Object.defineProperty(obj, name, originalDesc!);
  }
  return true;
}

function isConfigurable(obj: object, name: PropertyKey) {
  try {
    delete (obj as Properties)[name];
  } catch (e) {
    if (!(e instanceof TypeError)) {
      throw new Test262Error("Expected TypeError, got " + String(e));
    }
  }
  return !Object.prototype.hasOwnProperty.call(obj, name);
}

// for-in visits every own enumerable key, so propertyHelper.js's for-in that looks for name
// agrees with propertyIsEnumerable, and a function that computes a value can't loop.
function isEnumerable(obj: object, name: PropertyKey) {
  return (
    Object.prototype.hasOwnProperty.call(obj, name) &&
    Object.prototype.propertyIsEnumerable.call(obj, name)
  );
}

function isSameValue(a: unknown, b: unknown) {
  return Object.is(a, b);
}

// propertyHelper.js tells whether a caller gave value by arguments.length, which only
// verifyWritable does.
function isWritable(
  obj: object,
  name: PropertyKey,
  verifyProp?: PropertyKey | null,
  value?: unknown,
) {
  const properties = obj as Properties;
  // propertyHelper.js writes 2 ** 32 - 1 to an array's length, which TLC's integers can't hold,
  // and tla-ts can't read an array's properties by name, so it never verifies one.
  const unlikelyValue = "unlikelyValue";
  const hadValue = Object.prototype.hasOwnProperty.call(obj, name);
  const oldValue = properties[name];
  const newValue =
    value === undefined && unlikelyValue === oldValue
      ? String(unlikelyValue) + "2"
      : value === undefined || value === null || value === false || value === 0 || value === ""
        ? unlikelyValue
        : value;
  try {
    properties[name] = newValue;
  } catch (e) {
    if (!(e instanceof TypeError)) {
      throw new Test262Error("Expected TypeError, got " + String(e));
    }
  }
  const writeSucceeded = isSameValue(
    properties[
      verifyProp === undefined || verifyProp === null || verifyProp === "" ? name : verifyProp
    ],
    newValue,
  );
  if (writeSucceeded) {
    if (hadValue) {
      properties[name] = oldValue;
    } else {
      delete properties[name];
    }
  }
  return writeSucceeded;
}

function verifyEqualTo(obj: object, name: PropertyKey, value: unknown) {
  if (!isSameValue((obj as Properties)[name], value)) {
    throw new Test262Error(
      "Expected obj[" +
        String(name) +
        "] to equal " +
        String(value) +
        ", actually " +
        String((obj as Properties)[name]),
    );
  }
}

function verifyWritable(
  obj: object,
  name: PropertyKey,
  verifyProp?: PropertyKey | null,
  value?: unknown,
) {
  if (verifyProp === undefined || verifyProp === null || verifyProp === "") {
    assert(
      Object.getOwnPropertyDescriptor(obj, name)!.writable,
      "Expected obj[" + String(name) + "] to have writable:true.",
    );
  }
  const writable = isWritable(obj, name, verifyProp, value);
  if (!writable) {
    throw new Test262Error("Expected obj[" + String(name) + "] to be writable, but was not.");
  }
}

// propertyHelper.js takes a value here too, which it doesn't use.
function verifyNotWritable(
  obj: object,
  name: PropertyKey,
  verifyProp?: PropertyKey | null,
  value?: unknown,
) {
  if (verifyProp === undefined || verifyProp === null || verifyProp === "") {
    assert(
      Object.getOwnPropertyDescriptor(obj, name)!.writable !== true,
      "Expected obj[" + String(name) + "] to have writable:false.",
    );
  }
  const writable = isWritable(obj, name, verifyProp);
  if (writable) {
    throw new Test262Error("Expected obj[" + String(name) + "] NOT to be writable, but was.");
  }
}

function verifyEnumerable(obj: object, name: PropertyKey) {
  assert(
    Object.getOwnPropertyDescriptor(obj, name)!.enumerable,
    "Expected obj[" + String(name) + "] to have enumerable:true.",
  );
  if (!isEnumerable(obj, name)) {
    throw new Test262Error("Expected obj[" + String(name) + "] to be enumerable, but was not.");
  }
}

function verifyNotEnumerable(obj: object, name: PropertyKey) {
  assert(
    Object.getOwnPropertyDescriptor(obj, name)!.enumerable !== true,
    "Expected obj[" + String(name) + "] to have enumerable:false.",
  );
  if (isEnumerable(obj, name)) {
    throw new Test262Error("Expected obj[" + String(name) + "] NOT to be enumerable, but was.");
  }
}

function verifyConfigurable(obj: object, name: PropertyKey) {
  assert(
    Object.getOwnPropertyDescriptor(obj, name)!.configurable,
    "Expected obj[" + String(name) + "] to have configurable:true.",
  );
  const configurable = isConfigurable(obj, name);
  if (!configurable) {
    throw new Test262Error("Expected obj[" + String(name) + "] to be configurable, but was not.");
  }
}

function verifyNotConfigurable(obj: object, name: PropertyKey) {
  assert(
    Object.getOwnPropertyDescriptor(obj, name)!.configurable !== true,
    "Expected obj[" + String(name) + "] to have configurable:false.",
  );
  const configurable = isConfigurable(obj, name);
  if (configurable) {
    throw new Test262Error("Expected obj[" + String(name) + "] NOT to be configurable, but was.");
  }
}

function verifyPrimordialProperty(
  obj: object,
  name: PropertyKey,
  desc: PropertyDescriptor | undefined,
  options?: VerifyOptions,
) {
  verifyProperty(obj, name, desc, options);
  return true;
}

// Verifies that obj[name] is a function with the name and length of a built-in function, held as a
// built-in's data property is unless desc says otherwise.
function verifyCallableProperty(
  obj: {} | null | undefined,
  name: PropertyKey,
  functionName: string | undefined,
  functionLength: number,
  desc?: PropertyDescriptor,
  options?: VerifyOptions,
) {
  const label = (options && options.label) || String(name);
  const propertyVerifier = (options && options.verifyProperty) || verifyProperty;
  const value = obj && (obj as Properties)[name];
  assert.sameValue(typeof value, "function", label + " should be a function");
  const resolvedDesc =
    desc === undefined ? { writable: true, enumerable: false, configurable: true, value } : desc;
  if (
    desc !== undefined &&
    !Object.prototype.hasOwnProperty.call(desc, "value") &&
    !Object.prototype.hasOwnProperty.call(desc, "get")
  ) {
    desc.value = value;
  }
  propertyVerifier(obj, name, resolvedDesc, options);
  const resolvedName =
    functionName !== undefined
      ? functionName
      : typeof name === "symbol"
        ? "[" + name.description + "]"
        : name;
  propertyVerifier(
    value as {},
    "name",
    {
      value: resolvedName,
      writable: false,
      enumerable: false,
      configurable: resolvedDesc.configurable,
    },
    { label: label + " name", restore: options && options.restore },
  );
  propertyVerifier(
    value as {},
    "length",
    {
      value: functionLength,
      writable: false,
      enumerable: false,
      configurable: resolvedDesc.configurable,
    },
    { label: label + " length", restore: options && options.restore },
  );
}

// Verifies that obj[name] is an accessor whose getter and setter are those that desc gives, or
// built-in functions of the names and lengths that it gives, held as a built-in's accessor is
// unless desc says otherwise.
function verifyAccessorProperty(
  obj: object,
  name: PropertyKey,
  desc: AccessorDescriptor,
  options?: VerifyOptions,
) {
  const checkGet = Object.prototype.hasOwnProperty.call(desc, "get");
  const checkSet = Object.prototype.hasOwnProperty.call(desc, "set");
  assert(checkGet || checkSet, 'verifyAccessorProperty requires at least one of "get" and "set"');
  const label = (options && options.label) || String(name);
  const propertyVerifier = (options && options.verifyProperty) || verifyProperty;
  const callabilityVerifier = (options && options.verifyCallableProperty) || verifyCallableProperty;
  const originalDesc = Object.getOwnPropertyDescriptor(obj, name)!;
  const keyName = typeof name === "symbol" ? "[" + name.description + "]" : name;
  if (checkGet) {
    const expectGetter = desc.get;
    const getterLabel = label + " getter";
    if (expectGetter === undefined || typeof expectGetter === "function") {
      assert.sameValue(originalDesc.get, expectGetter, getterLabel);
    } else {
      callabilityVerifier(
        originalDesc,
        "get",
        expectGetter.name === undefined ? "get " + keyName : expectGetter.name,
        expectGetter.length !== undefined ? expectGetter.length : 0,
        {},
        { label: getterLabel },
      );
    }
  }
  if (checkSet) {
    const expectSetter = desc.set;
    const setterLabel = label + " setter";
    if (expectSetter === undefined || typeof expectSetter === "function") {
      assert.sameValue(originalDesc.set, expectSetter, setterLabel);
    } else {
      callabilityVerifier(
        originalDesc,
        "set",
        expectSetter.name === undefined ? "set " + keyName : expectSetter.name,
        expectSetter.length !== undefined ? expectSetter.length : 1,
        {},
        { label: setterLabel },
      );
    }
  }
  const resolvedDesc: PropertyDescriptor = { get: originalDesc.get, set: originalDesc.set };
  if (!Object.prototype.hasOwnProperty.call(desc, "enumerable")) {
    resolvedDesc.enumerable = false;
  } else if (desc.enumerable !== undefined) {
    resolvedDesc.enumerable = desc.enumerable;
  }
  if (!Object.prototype.hasOwnProperty.call(desc, "configurable")) {
    resolvedDesc.configurable = true;
  } else if (desc.configurable !== undefined) {
    resolvedDesc.configurable = desc.configurable;
  }
  propertyVerifier(obj, name, resolvedDesc, options);
}

function verifyPrimordialCallableProperty(
  obj: {} | null | undefined,
  name: PropertyKey,
  functionName: string | undefined,
  functionLength: number,
  desc?: PropertyDescriptor,
  options?: VerifyOptions,
) {
  const resolvedOptions: VerifyOptions = {
    verifyProperty:
      options && options.verifyProperty !== undefined
        ? options.verifyProperty
        : verifyPrimordialProperty,
  };
  if (options && options.label !== undefined) resolvedOptions.label = options.label;
  if (options && options.restore !== undefined) resolvedOptions.restore = options.restore;
  return verifyCallableProperty(obj, name, functionName, functionLength, desc, resolvedOptions);
}

function verifyPrimordialAccessorProperty(
  obj: object,
  name: PropertyKey,
  desc: AccessorDescriptor,
  options?: VerifyOptions,
) {
  const resolvedOptions: VerifyOptions = {
    verifyProperty:
      options && options.verifyProperty !== undefined
        ? options.verifyProperty
        : verifyPrimordialProperty,
    verifyCallableProperty:
      options && options.verifyCallableProperty !== undefined
        ? options.verifyCallableProperty
        : verifyPrimordialCallableProperty,
  };
  if (options && options.label !== undefined) resolvedOptions.label = options.label;
  if (options && options.restore !== undefined) resolvedOptions.restore = options.restore;
  return verifyAccessorProperty(obj, name, desc, resolvedOptions);
}
