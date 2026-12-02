import { getChartLayout, type CardSize } from "../../../../skills/statechart/layout";
import { getPath, type Search } from "./search";

const MOST_LABEL_CHARACTERS = 32;

export type ChartRole = "start" | "failing" | "end" | "plain";

export const getSearchChart = (search: Search, cardSize: CardSize | undefined) => {
  const states = search.listedStates;
  const statesById = new Map(states.map((state) => [state.id, state]));
  const failingPath = getPath(statesById, states.find((state) => state.isFailing)?.id);
  const failingSteps = new Set(failingPath.map((state) => `${state.parentId} ${state.id}`));
  const sources = new Set(
    search.edges.flatMap((edge) => (statesById.has(edge.toId) ? [edge.fromId] : [])),
  );
  const roles = states.map((state): ChartRole =>
    state.isFailing
      ? "failing"
      : state.parentId === undefined || !statesById.has(state.parentId)
        ? "start"
        : sources.has(state.id)
          ? "plain"
          : "end",
  );
  return {
    states,
    roles,
    layout: getChartLayout(
      states.map((state, index) => {
        const label = state.text.length <= MOST_LABEL_CHARACTERS ? state.text : state.change;
        return {
          id: state.id,
          label:
            label.length <= MOST_LABEL_CHARACTERS
              ? label
              : `${label.slice(0, MOST_LABEL_CHARACTERS - 1)}…`,
          color: undefined,
          hasIcon: roles[index] !== "plain",
          isStart: roles[index] === "start",
        };
      }),
      search.edges.map((edge) => ({
        fromId: edge.fromId,
        toId: edge.toId,
        label: edge.calls.join(", "),
        isOnBugPath: failingSteps.has(`${edge.fromId} ${edge.toId}`),
      })),
      {},
      cardSize,
    ),
  };
};
