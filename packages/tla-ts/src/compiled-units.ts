export type GeneratedFactory = InstanceType<FunctionConstructor>;

/** The generated functions that a native build compiled, by getUnitKey. The build replaces this module. */
export const compiledUnits: ReadonlyMap<string, GeneratedFactory> = new Map();

/** Whether they are all that one model needs, as `tla compile` records them. */
export const isModelCompiled = false;
