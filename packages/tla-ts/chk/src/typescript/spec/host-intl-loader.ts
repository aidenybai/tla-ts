import { TlaError } from "../../errors";

export type HostIntlDataModule = typeof import("./host-intl-data");

let loaded: HostIntlDataModule | undefined;

export const registerHostIntlData = (impl: HostIntlDataModule) => {
  loaded = impl;
};

export const getHostIntlDataSync = (): HostIntlDataModule => {
  if (loaded !== undefined) return loaded;
  const nodeModule = globalThis.process?.getBuiltinModule?.("node:module");
  if (nodeModule !== undefined) {
    const req = nodeModule.createRequire(import.meta.url);
    try {
      loaded = req("./host-intl-data.js") as HostIntlDataModule;
    } catch {
      // HACK: the file has no extension outside the build, so any error tries that name
      loaded = req("./host-intl-data") as HostIntlDataModule;
    }
    if (loaded !== undefined) return loaded;
  }
  throw new TlaError("tla-ts could not load host Intl data tables synchronously");
};
