import { TlaEvalSourceError } from "../../errors";
import { getSequenceElements, type Value } from "../../values";
import type { HostRealm } from "./realm";
import { printCode } from "./code-tree";
import { getLocaleEntry } from "./host-locale";
import { getUnitsText } from "./units";

export const createCachedHostAnswer = (realm: HostRealm) => (key: Value) => {
  const elements = getSequenceElements(key);
  if (elements?.[0] === "locale") {
    return printCode(getLocaleEntry(realm.getLocale?.(getUnitsText(elements[1]))));
  }
  const kind = elements?.[0];
  if (kind === "intl" || kind === "env" || kind === "envNames") {
    throw new TlaEvalSourceError(kind, key);
  }
  return undefined;
};
