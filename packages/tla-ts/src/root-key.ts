import type { Environment } from "./evaluate";

// Deviation from TLC: SpecProcessor#processModuleOverrides puts a standard module's Java override over a root definition of the same name.
export const getRootKey = (name: string, environment: Environment) =>
  environment.rootKeys.get(name) ?? name;
