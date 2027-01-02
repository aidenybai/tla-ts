export const isCompiledBinary = () =>
  Reflect.get(Object(Reflect.get(globalThis, "Bun")), "isStandaloneExecutable") === true;
