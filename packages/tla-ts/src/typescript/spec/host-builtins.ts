const getHostModule = <Name extends "node:vm" | "node:worker_threads">(name: Name) =>
  globalThis.process?.versions?.bun === undefined
    ? globalThis.process?.getBuiltinModule?.(name)
    : undefined;

export const isOwnThread = () =>
  Reflect.get(Object(getHostModule("node:worker_threads")?.workerData), "isOwnThread") === true;

/** The built-ins of a new context, which the code that calls tla-ts can't have changed. */
export const HOST_BUILTINS: typeof globalThis =
  (isOwnThread() ? undefined : getHostModule("node:vm")?.runInNewContext("globalThis")) ??
  globalThis;
