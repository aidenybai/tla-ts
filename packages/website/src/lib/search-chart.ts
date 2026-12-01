import { getChartLayout } from "../../../../skills/statechart/layout";
import { getPath, type Search } from "./search";

const MOST_LABEL_CHARACTERS = 32;

export const getSearchChart = (search: Search) => {
  const states = search.listedStates;
  const statesById = new Map(states.map((state) => [state.id, state]));
  const failingPath = getPath(statesById, states.find((state) => state.isFailing)?.id);
  const failingSteps = new Set(failingPath.map((state) => `${state.parentId} ${state.id}`));
  return {
    states,
    layout: getChartLayout(
      states.map((state) => {
        const label = state.text.length <= MOST_LABEL_CHARACTERS ? state.text : state.change;
        return {
          id: state.id,
          label:
            label.length <= MOST_LABEL_CHARACTERS
              ? label
              : `${label.slice(0, MOST_LABEL_CHARACTERS - 1)}…`,
          color: undefined,
          hasIcon: false,
          isStart: state.parentId === undefined || !statesById.has(state.parentId),
        };
      }),
      search.edges.map((edge) => ({
        fromId: edge.fromId,
        toId: edge.toId,
        label: edge.calls.join(", "),
        isOnBugPath: failingSteps.has(`${edge.fromId} ${edge.toId}`),
      })),
      {},
    ),
  };
};
