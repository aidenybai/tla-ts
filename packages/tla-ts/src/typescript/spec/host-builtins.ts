const getHostVm = () =>
  globalThis.process?.versions?.bun === undefined
    ? globalThis.process?.getBuiltinModule?.("node:vm")
    : undefined;

/** The built-ins of a new context, which the code that calls tla-ts can't have changed. */
export const HOST_BUILTINS: typeof globalThis =
  getHostVm()?.runInNewContext("globalThis") ?? globalThis;
