import type { Search, SearchState } from "./search";

export interface GraphRow {
  state: SearchState;
  depth: number;
  link: "root" | "chain" | "branch";
  rails: number[];
  hasNextSibling: boolean;
}

export const getGraphRows = (search: Search) => {
  const states = search.listedStates;
  const indexes = new Map(states.map((state, index) => [state.id, index]));
  const finders = new Map<string, string>();
  for (const edge of search.edges) {
    const fromIndex = indexes.get(edge.fromId);
    const toIndex = indexes.get(edge.toId);
    const finder = finders.get(edge.toId);
    if (fromIndex === undefined || toIndex === undefined || fromIndex >= toIndex) continue;
    if (finder === undefined || fromIndex < (indexes.get(finder) ?? 0)) {
      finders.set(edge.toId, edge.fromId);
    }
  }
  const childrenById = Map.groupBy(states, (state) => {
    const parentId = state.parentId ?? finders.get(state.id);
    return parentId !== undefined && indexes.has(parentId) ? parentId : undefined;
  });
  const roots = childrenById.get(undefined) ?? [];
  const rows: GraphRow[] = [];
  const pending: GraphRow[] = roots
    .map((state): GraphRow => ({ state, depth: 0, link: "root", rails: [], hasNextSibling: false }))
    .reverse();
  for (let row = pending.pop(); row !== undefined; row = pending.pop()) {
    rows.push(row);
    const children = childrenById.get(row.state.id);
    if (children === undefined) continue;
    const rails = row.hasNextSibling ? [...row.rails, row.depth - 1] : row.rails;
    const end = pending.length + children.length;
    pending.length = end;
    for (let index = 0; index < children.length; index++) {
      pending[end - index - 1] = {
        state: children[index],
        depth: children.length === 1 ? row.depth : row.depth + 1,
        link: children.length === 1 ? "chain" : "branch",
        rails,
        hasNextSibling: index < children.length - 1,
      };
    }
  }
  return {
    rows,
    isLoop:
      roots.length === 1 &&
      rows.every((row) => row.link !== "branch") &&
      search.edges.some(
        (edge) => edge.fromId === rows.at(-1)?.state.id && edge.toId === roots[0].id,
      ),
  };
};
