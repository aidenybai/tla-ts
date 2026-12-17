import { useMemo } from "react";
import { getPath, getStatesById, type Search } from "@/lib/search";

export const useSearchPath = (search: Search | undefined, hoveredStateId: string | undefined) => {
  const statesById = useMemo(() => getStatesById(search?.checkedStates ?? []), [search]);
  return useMemo(() => getPath(statesById, hoveredStateId), [statesById, hoveredStateId]);
};
