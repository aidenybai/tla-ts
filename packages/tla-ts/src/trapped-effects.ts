import type { CheckerRuntime } from "./runtime";

export const runWithTrappedEffects = <Result>(
  runtime: CheckerRuntime,
  stop: () => never,
  run: () => Result,
): Result | undefined => {
  let isTrapped = false;
  const trap = () => {
    isTrapped = true;
    return stop();
  };
  const copyTrapped = <Key, Entry>(entries: Map<Key, Entry>) =>
    Object.assign(new Map(entries), { set: trap });
  const files = { ...runtime.files };
  const original = {
    print: runtime.print,
    printPrompt: runtime.printPrompt,
    warn: runtime.warn,
    pause: runtime.pause,
    readLine: runtime.readLine,
    setEveryWorkerRegister: runtime.setEveryWorkerRegister,
    registers: runtime.registers,
    namedRegisters: runtime.namedRegisters,
    properties: runtime.properties,
    possibleCounts: runtime.possibleCounts,
    isStopped: runtime.isStopped,
  };
  Object.assign(runtime.files, { writeFile: trap, appendFile: trap, makeDirectory: trap });
  Object.assign(runtime, {
    print: trap,
    printPrompt: trap,
    warn: trap,
    pause: trap,
    readLine: trap,
    setEveryWorkerRegister: trap,
    registers: copyTrapped(runtime.registers),
    namedRegisters: copyTrapped(runtime.namedRegisters),
    properties: copyTrapped(runtime.properties),
    possibleCounts: copyTrapped(runtime.possibleCounts),
  } satisfies Partial<CheckerRuntime>);
  try {
    const result = run();
    return isTrapped || runtime.isStopped ? undefined : result;
  } catch (error) {
    if (isTrapped) return undefined;
    throw error;
  } finally {
    Object.assign(runtime, original);
    Object.assign(runtime.files, files);
  }
};
