import { getLayout } from "../../../../skills/state-diagram/layout";
import type { Search } from "./search";

export const getStatechart = (search: Search) => {
  const ids = new Set(search.listedStates.map((state) => state.id));
  return getLayout(
    search.listedStates.map((state) => ({
      id: state.id,
      label: state.change,
      isStart: state.parentId === undefined || !ids.has(state.parentId),
    })),
    search.edges.map((edge) => ({
      fromId: edge.fromId,
      toId: edge.toId,
      label: edge.calls.join(", "),
    })),
  );
};
