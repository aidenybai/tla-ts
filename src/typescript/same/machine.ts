import type ts from "@typescript/typescript6";
import { TlaComparisonError } from "../../errors";
import { getPresent } from "../../get-present";
import type { LoopRecord } from "./loops";
import type { Term, Terms } from "./terms";
import {
  chooseObject,
  chooseValue,
  getSource,
  visitItems,
  type Content,
  type Heap,
  type HeapObject,
  type Item,
  type Origin,
  type Value,
} from "./values";

export interface State {
  live: Term;
  cells: ReadonlyMap<number, Value>;
  heap: Heap;
}

type ExitKind = "return" | "throw" | "break" | "continue";

export interface Exit {
  kind: ExitKind;
  target: object | undefined;
  value: Value;
  state: State;
}

export interface Gap {
  guard: Term;
  reason: string;
  node: ts.Node | undefined;
  loopPath: string | undefined;
}

export type Assumption = "declared" | "dense" | "narrow" | "object" | "plain";

export const joinStates = (terms: Terms, test: Term, whenTrue: State, whenFalse: State): State => {
  if (whenTrue.live === terms.FALSE) return whenFalse;
  if (whenFalse.live === terms.FALSE) return whenTrue;
  const join = <Entry>(
    left: ReadonlyMap<number, Entry>,
    right: ReadonlyMap<number, Entry>,
    choose: (leftEntry: Entry, rightEntry: Entry) => Entry,
  ) => {
    const joined = new Map(right);
    for (const [id, entry] of left) {
      const other = right.get(id);
      joined.set(id, other === undefined || other === entry ? entry : choose(entry, other));
    }
    return joined;
  };
  return {
    live: terms.or(whenTrue.live, whenFalse.live),
    cells: join(whenTrue.cells, whenFalse.cells, (left, right) =>
      chooseValue(terms, test, left, right),
    ),
    heap: join(whenTrue.heap, whenFalse.heap, (left, right) =>
      chooseObject(terms, test, left, right),
    ),
  };
};

export const createMachine = (terms: Terms, subject: string) => {
  let state: State = { live: terms.TRUE, cells: new Map(), heap: new Map() };
  let exits: Exit[] = [];
  let nextId = 0;
  let loopPath: string | undefined;
  let gaps: Gap[] = [];
  let loops: LoopRecord[] = [];
  const assumptions = new Set<Assumption>();

  const UNDEFINED: Value = [{ guard: terms.TRUE, item: { kind: "undefined" } }];

  const toValue = (item: Item): Value => [{ guard: terms.TRUE, item }];

  const isDead = () => state.live === terms.FALSE;

  const branch = (test: Term, whenTrue: () => Value, whenFalse: () => Value): Value => {
    const before = state;
    const run = (condition: Term, get: () => Value) => {
      state = { ...before, live: terms.and(before.live, condition) };
      const value = isDead() ? UNDEFINED : get();
      return { value, state };
    };
    const left = run(test, whenTrue);
    const right = run(terms.not(test), whenFalse);
    state = joinStates(terms, test, left.state, right.state);
    return left.state.live === terms.FALSE
      ? right.value
      : right.state.live === terms.FALSE
        ? left.value
        : chooseValue(terms, test, left.value, right.value);
  };

  const when = (test: Term, run: () => void) => {
    branch(
      test,
      () => {
        run();
        return UNDEFINED;
      },
      () => UNDEFINED,
    );
  };

  const exit = (kind: ExitKind, value: Value, target?: object, test = terms.TRUE) => {
    const left = { ...state, live: terms.and(state.live, test) };
    if (left.live !== terms.FALSE) exits.push({ kind, target, value, state: left });
    state = { ...state, live: terms.and(state.live, terms.not(test)) };
  };

  const capture = (run: () => void) => {
    const outer = exits;
    exits = [];
    run();
    const captured = exits;
    exits = outer;
    return captured;
  };

  const join = (kind: ExitKind, target: object | undefined, get: () => Value): Value => {
    let value = UNDEFINED;
    const captured = capture(() => {
      value = get();
    });
    for (const left of captured) {
      if (left.kind !== kind || left.target !== target) {
        exits.push(left);
        continue;
      }
      value = isDead() ? left.value : chooseValue(terms, left.state.live, left.value, value);
      state = joinStates(terms, left.state.live, left.state, state);
    }
    return value;
  };

  const stop = (node: ts.Node, reason: string): Value => {
    if (state.live === terms.TRUE && loopPath === undefined) {
      throw new TlaComparisonError(`${subject}: ${reason}`, node);
    }
    if (!isDead()) gaps.push({ guard: state.live, reason, node, loopPath });
    state = { ...state, live: terms.FALSE };
    return UNDEFINED;
  };

  const split = (value: Value, get: (item: Item) => Value): Value => {
    const open = value.filter((entry) => terms.and(state.live, entry.guard) !== terms.FALSE);
    const run = (index: number): Value =>
      index >= open.length - 1
        ? open.length === 0
          ? UNDEFINED
          : get(open[index].item)
        : branch(
            open[index].guard,
            () => get(open[index].item),
            () => run(index + 1),
          );
    return isDead() ? UNDEFINED : run(0);
  };

  const createCell = (value: Value) => {
    const id = nextId++;
    state = { ...state, cells: new Map(state.cells).set(id, value) };
    return id;
  };

  const readCell = (id: number) => getPresent(state.cells.get(id));

  const writeCell = (id: number, value: Value) => {
    state = { ...state, cells: new Map(state.cells).set(id, value) };
  };

  const setObject = (id: number, object: HeapObject) => {
    state = { ...state, heap: new Map(state.heap).set(id, object) };
  };

  const getObject = (id: number) => getPresent(state.heap.get(id));

  const addObject = (object: HeapObject): Item => {
    const id = nextId++;
    setObject(id, object);
    return { kind: "reference", id };
  };

  const canBeOne = (left: number, right: number) =>
    left !== right && getSource(left, getObject(left)) === getSource(right, getObject(right));

  const getChangeRefusal = (id: number, added: Value) => {
    const object = getObject(id);
    if (object.origin !== undefined) {
      return "it doesn't model a function that changes its arguments yet";
    }
    if (
      object.standsFor !== undefined ||
      (object.loopPath !== loopPath && object.loopPath !== undefined)
    ) {
      return "it doesn't model a change to an object that a loop made";
    }
    let isCyclic = false;
    visitItems(added, state.heap, (inner) => {
      if (inner.kind === "reference" && inner.id === id) isCyclic = true;
    });
    return isCyclic ? "it doesn't model an object that holds itself" : undefined;
  };

  return {
    terms,
    assumptions,
    UNDEFINED,
    toValue,
    isDead,
    branch,
    when,
    exit,
    join,
    capture,
    stop,
    split,
    createCell,
    readCell,
    writeCell,
    addObject,
    addMade: (content: Content) =>
      addObject({ ...content, origin: undefined, loopPath, standsFor: undefined }),
    addArgument: (content: Content, origin: Origin) =>
      addObject({ ...content, origin, loopPath: undefined, standsFor: undefined }),
    setObject,
    getObject,
    canBeOne,
    getChangeRefusal,
    getState: () => state,
    setState: (next: State) => {
      state = next;
    },
    getLoopPath: () => loopPath,
    runStep: (path: string, run: () => void) => {
      loopPath = path;
      const gapCount = gaps.length;
      const captured = capture(run);
      loopPath = undefined;
      const found = gaps.slice(gapCount);
      gaps = gaps.slice(0, gapCount);
      return { exits: captured, gaps: found };
    },
    addGaps: (added: readonly Gap[]) => {
      gaps.push(...added);
    },
    addLoop: (loop: LoopRecord) => {
      loops.push(loop);
    },
    takeRecords: () => {
      const taken = { gaps, loops };
      gaps = [];
      loops = [];
      return taken;
    },
  };
};

export type Machine = ReturnType<typeof createMachine>;
