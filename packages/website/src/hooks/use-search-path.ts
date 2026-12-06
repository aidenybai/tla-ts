import { useMemo } from "react";
import { getPath, type Search } from "@/lib/search";

export const useSearchPath = (search: Search | undefined, hoveredStateId: string | undefined) => {
  const statesById = useMemo(
    () => new Map(search?.checkedStates.map((state) => [state.id, state])),
    [search],
  );
  return useMemo(() => getPath(statesById, hoveredStateId), [statesById, hoveredStateId]);
};
