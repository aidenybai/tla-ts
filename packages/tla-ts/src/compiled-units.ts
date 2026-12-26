export type GeneratedFactory = InstanceType<FunctionConstructor>;

/** The generated functions that a native build compiled, by getUnitKey. The build replaces this module. */
export const compiledUnits: ReadonlyMap<string, GeneratedFactory> = new Map();
