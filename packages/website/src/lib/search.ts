interface StateVariable {
  name: string;
  value: string;
}

export interface SearchState {
  id: string;
  parentId: string | undefined;
  call: string | undefined;
  line: number | undefined;
  text: string;
  change: string;
  variables: StateVariable[];
  isFailing: boolean;
}

export interface SearchEdge {
  fromId: string;
  toId: string;
  calls: string[];
}

export interface Search {
  states: SearchState[];
  listedStates: SearchState[];
  checkedStates: SearchState[];
  edges: SearchEdge[];
}

const SHOWN_STATES = 4;
const WHOLE_STATE_LENGTH = 24;
const EDGE = /^(-?\d+) -> (-?\d+) \[label="((?:[^"\\]|\\.)*)"/;
const NODE = /^(-?\d+) \[label="((?:[^"\\]|\\.)*)"/;

const getText = (label: string) =>
  label.replaceAll(/\\(.)/g, (_match, escaped: string) => (escaped === "n" ? "\n" : escaped));

interface Step {
  id: string;
  parentId: string | undefined;
  call: string | undefined;
  line: number | undefined;
  variables: string[];
  parentVariables: string[] | undefined;
  isFailing: boolean;
}

const getState = (step: Step): SearchState => {
  const text = step.variables.join(", ");
  const changed = step.variables.filter((variable) => !step.parentVariables?.includes(variable));
  return {
    id: step.id,
    parentId: step.parentId,
    call: step.call,
    line: step.line,
    text,
    change:
      text.length <= WHOLE_STATE_LENGTH
        ? text
        : (changed.length > 0 ? changed : step.variables).join(", "),
    variables: step.variables.map((variable) => ({
      name: variable.slice(0, variable.indexOf(" = ")),
      value: variable.slice(variable.indexOf(" = ") + 3),
    })),
    isFailing: step.isFailing,
  };
};

export const getSearch = (
  graph: string,
  failingState: string | undefined,
  getLine: (call: string | undefined) => number | undefined,
): Search => {
  const steps = new Map<string, { parentId: string; call: string }>();
  const states = new Map<string, SearchState>();
  const changes = new Map<string, string[]>();
  const edges = new Map<string, SearchEdge>();
  for (const line of graph.split("\n")) {
    const edge = EDGE.exec(line);
    if (edge && edge[1] !== edge[2]) {
      const key = `${edge[1]} ${edge[2]}`;
      const calls = edges.get(key)?.calls ?? [];
      edges.set(key, {
        fromId: edge[1],
        toId: edge[2],
        calls: calls.includes(getText(edge[3])) ? calls : [...calls, getText(edge[3])],
      });
    }
    if (edge && !states.has(edge[2]) && !steps.has(edge[2])) {
      steps.set(edge[2], { parentId: edge[1], call: getText(edge[3]) });
    }
    const node = edge ? null : NODE.exec(line);
    if (!node || states.has(node[1])) continue;
    const variables = getText(node[2])
      .replaceAll(/^\/\\ /gm, "")
      .trim()
      .split("\n");
    const parentId = steps.get(node[1])?.parentId;
    changes.set(node[1], variables);
    states.set(
      node[1],
      getState({
        id: node[1],
        parentId,
        call: steps.get(node[1])?.call,
        line: getLine(steps.get(node[1])?.call),
        variables,
        parentVariables: changes.get(parentId ?? ""),
        isFailing: variables.join(", ") === failingState,
      }),
    );
  }
  const failing = [...states.values()].find((state) => state.isFailing);
  const failingIds = getPath(states, failing?.id).map((state) => state.id);
  const shown = new Set(
    failingIds.length > 0 ? failingIds : [...states.keys()].slice(0, SHOWN_STATES),
  );
  const shownStates = [...states.values()].filter((state) => shown.has(state.id));
  return {
    states: shownStates,
    listedStates: failingIds.length > 0 ? shownStates : [...states.values()],
    checkedStates: [...states.values()],
    edges: [...edges.values()],
  };
};

export interface TraceStep {
  call: string | undefined;
  variables: string[];
}

export const getTraceSearch = (
  trace: TraceStep[],
  getLine: (call: string | undefined) => number | undefined,
): Search => {
  const states = trace.map((step, index) =>
    getState({
      id: String(index),
      parentId: index === 0 ? undefined : String(index - 1),
      call: step.call,
      line: getLine(step.call),
      variables: step.variables,
      parentVariables: trace[index - 1]?.variables,
      isFailing: index === trace.length - 1,
    }),
  );
  return {
    states,
    listedStates: states,
    checkedStates: states,
    edges: states.flatMap((state) =>
      state.parentId === undefined || state.call === undefined
        ? []
        : [{ fromId: state.parentId, toId: state.id, calls: [state.call] }],
    ),
  };
};

export const getCallName = (call: string) => call.replace(/\(.*/s, "");

export const getStateNames = (state: SearchState) =>
  state.call === undefined
    ? state.variables.map((variable) => variable.name)
    : [getCallName(state.call)];

export const getStatesById = (states: SearchState[]): Map<string, SearchState> => {
  const statesById = new Map<string, SearchState>();
  for (const state of states) statesById.set(state.id, state);
  return statesById;
};

export const getPath = (
  states: Map<string, SearchState>,
  stateId: string | undefined,
): SearchState[] => {
  const path: SearchState[] = [];
  for (
    let state = states.get(stateId ?? "");
    state !== undefined;
    state = states.get(state.parentId ?? "")
  ) {
    path.push(state);
  }
  return path;
};

export const getExploredSearch = (search: Search): Search => {
  const statesById = getStatesById(search.checkedStates);
  return {
    ...search,
    listedStates: search.checkedStates,
    edges: search.edges.filter((edge) => statesById.get(edge.toId)?.parentId === edge.fromId),
  };
};
