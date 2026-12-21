import { createContext, use } from "react";
import { MissingRootError } from "./errors";

export const createPartsContext = <Value>(rootName: string) => {
  const PartsContext = createContext<Value | undefined>(undefined);
  const useParts = () => {
    const value = use(PartsContext);
    if (value === undefined) throw new MissingRootError(`Render this part inside ${rootName}.`);
    return value;
  };
  return { PartsContext, useParts };
};

export const APPLE_PLATFORM = /Mac|iPhone|iPad/;
export const ZOOM_STEP = 1.25;
