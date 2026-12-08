import type { Environment } from "../../evaluate";
import type { PreparedModule } from "../../tlc/order";
import { createStateDecoder, createStateEncoder, type EncodedStates } from "../../transfer";
import type { Value } from "../../values";

export interface WorkerValues {
  valued: [module: number, definition: number][];
  values: EncodedStates;
  deferred: [module: number, definition: number][];
}

export const encodeWorkerValues = (
  preparedModules: readonly PreparedModule[],
  environment: Environment,
) => {
  const entries = preparedModules.flatMap((prepared, moduleIndex) =>
    prepared.module.definitions.flatMap(
      (definition, definitionIndex): { key: [number, number]; value: Value }[] => {
        const id = environment.facts.ids.get(definition);
        const value = id === undefined ? undefined : environment.startupValues[id];
        return value === undefined ? [] : [{ key: [moduleIndex, definitionIndex], value }];
      },
    ),
  );
  const encoder = createStateEncoder();
  const kept = encoder.encodeEach(entries.map((entry) => entry.value));
  const values: WorkerValues = {
    valued: kept.map((index) => entries[index].key),
    values: encoder.finish(),
    deferred: preparedModules.flatMap((prepared, moduleIndex) =>
      prepared.module.definitions.flatMap((definition, definitionIndex): [number, number][] =>
        environment.deferredStartup.has(definition) ? [[moduleIndex, definitionIndex]] : [],
      ),
    ),
  };
  return { values, objects: encoder.getObjects() };
};

export const installWorkerValues = (
  values: WorkerValues,
  preparedModules: readonly PreparedModule[],
  environment: Environment,
) => {
  const objectLists: object[][] = [];
  const decoded = createStateDecoder(values.valued.length)(values.values, [], objectLists)[0] ?? [];
  for (const [index, key] of values.valued.entries()) {
    const definition = preparedModules[key[0]].module.definitions[key[1]];
    const id = environment.facts.ids.get(definition);
    if (id !== undefined) environment.startupValues[id] = decoded[index];
  }
  for (const key of values.deferred) {
    environment.deferredStartup.add(preparedModules[key[0]].module.definitions[key[1]]);
  }
  return objectLists[0] ?? [];
};
