const hasTag = (value: unknown, tag: string) =>
  Object.prototype.toString.call(value) === `[object ${tag}]`;

// Jest and Vitest's vm pools load tla-ts in a vm context, where instanceof fails for what Node's own modules throw or return.
export const isError = (value: unknown): value is Error =>
  value instanceof Error || hasTag(value, "Error");

export const isErrorNamed = (
  value: unknown,
  name: "EvalError" | "RangeError" | "SyntaxError" | "TypeError",
): value is Error => isError(value) && value.name === name;

export const isErrorPrototype = (value: unknown, name: string) =>
  Object.hasOwn(Object(value), "name") && Reflect.get(Object(value), "name") === name;

export const isUint8Array = (value: unknown): value is Uint8Array => hasTag(value, "Uint8Array");
