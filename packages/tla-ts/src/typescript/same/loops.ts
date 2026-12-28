import type ts from "@typescript/typescript6";
import { getPresent } from "../../get-present";
import { joinStates, type Exit, type Machine } from "./machine";
import { createShape, getEmptyTerms, type Shape } from "./shapes";
import { getSubterms, type Term } from "./terms";
import {
  chooseValue,
  type GuardedValue,
  type Heap,
  type HeapObject,
  type Part,
  type Value,
  visitItems,
} from "./values";

export interface LoopVariable {
  current: Term;
  next: Term;
  initial: Term;
  final: Term;
}

export interface LoopRecord {
  path: string;
  variables: readonly LoopVariable[];
}

const HIDDEN: Part = {
  kind: "hidden",
  reason: "it doesn't model a loop that reads the array it adds to",
};

interface Stream {
  path: string;
  elements: readonly GuardedValue[];
}

interface ExitGroup {
  kind: Exit["kind"];
  target: object | undefined;
  exits: Exit[];
}

export const createLoops = (machine: Machine, stepSymbols: Set<Term>) => {
  const terms = machine.terms;

  const getOwnObjects = (value: Value, heap: Heap) => {
    const found: number[] = [];
    visitItems(value, heap, (item) => {
      if (item.kind === "reference" && getPresent(heap.get(item.id)).origin === undefined) {
        found.push(item.id);
      }
    });
    return found;
  };

  const isExtended = (start: HeapObject, end: HeapObject) =>
    start.kind === "array" &&
    end.kind === "array" &&
    end.parts.slice(start.parts.length).every((part) => part.kind === "element") &&
    start.parts.every((part, index) => part === end.parts[index]);

  const runStream = (stream: Stream, visit: (value: Value) => void, node: ts.Node) => {
    if (machine.getLoopPath() !== undefined) {
      machine.stop(node, "it doesn't model a loop inside another loop yet");
      return;
    }
    const before = machine.getState();
    const variables: LoopVariable[] = [];
    const addVariables = (
      currents: readonly Term[],
      nexts: readonly Term[],
      initials: readonly Term[],
    ) =>
      currents.map((current, index) => {
        const final = terms.createSymbol(current.sort);
        variables.push({ current, next: nexts[index], initial: initials[index], final });
        return final;
      });
    const createSymbols = (shape: Shape) =>
      shape.sorts.map((sort) => {
        const symbol = terms.createSymbol(sort);
        stepSymbols.add(symbol);
        return symbol;
      });
    const shapes = new Map<number, Shape>();
    const arrays: number[] = [];
    const run = () => {
      const heap = new Map(before.heap);
      for (const id of arrays) {
        heap.set(id, {
          kind: "array",
          parts: [HIDDEN],
          origin: undefined,
          loopPath: undefined,
          standsFor: undefined,
        });
      }
      machine.setState({ live: terms.TRUE, cells: before.cells, heap });
      const symbols = new Map<number, readonly Term[]>();
      let start = machine.getState();
      const left = machine.runStep(stream.path, () => {
        for (const [id, shape] of shapes) {
          const created = createSymbols(shape);
          symbols.set(id, created);
          machine.writeCell(id, shape.build(machine, created));
        }
        start = machine.getState();
        for (const element of stream.elements) {
          machine.when(element.guard, () => visit(element.value));
        }
      });
      const end = left.exits.reduce(
        (joined, exit) => joinStates(terms, exit.state.live, exit.state, joined),
        machine.getState(),
      );
      return { start, symbols, exits: left.exits, gaps: left.gaps, end };
    };
    const refuse = (reason: string) => {
      machine.setState(before);
      machine.stop(node, reason);
    };
    let step = run();
    for (let isStable = false; !isStable;) {
      isStable = true;
      for (const id of before.cells.keys()) {
        const value = getPresent(step.end.cells.get(id));
        if (value === step.start.cells.get(id)) continue;
        const initial = getPresent(before.cells.get(id));
        const shape = createShape(terms, [initial, value], step.end.heap);
        const isKeepingNew = getOwnObjects(value, step.end.heap).some(
          (inner) => !before.heap.has(inner),
        );
        if (shape === undefined || isKeepingNew) {
          return refuse("it doesn't model a variable that keeps an object from a loop's step");
        }
        const known = shapes.get(id);
        if (known !== undefined && shape.keys.every((key) => known.keys.includes(key))) continue;
        shapes.set(id, shape);
        isStable = false;
      }
      for (const [id, object] of step.start.heap) {
        const changed = getPresent(step.end.heap.get(id));
        if (changed === object || !before.heap.has(id)) continue;
        if (object.loopPath !== undefined || !isExtended(object, changed)) {
          return refuse("it doesn't model a loop that changes an object made before it");
        }
        if (arrays.includes(id)) continue;
        arrays.push(id);
        isStable = false;
      }
      if (!isStable) step = run();
    }
    const end = step.end;
    const groups: ExitGroup[] = [];
    for (const left of step.exits) {
      const group = groups.find(
        (other) => other.kind === left.kind && other.target === left.target,
      );
      if (group !== undefined) {
        group.exits.push(left);
        continue;
      }
      groups.push({ kind: left.kind, target: left.target, exits: [left] });
    }
    const flags = groups.map(() => terms.createSymbol("Bool"));
    for (const flag of flags) stepSymbols.add(flag);
    const running = terms.not(terms.or(...flags));
    const cells = new Map<number, readonly Term[]>();
    for (const [id, shape] of shapes) {
      const currents = getPresent(step.symbols.get(id));
      const nexts = shape
        .read(getPresent(end.cells.get(id)), end.heap, currents)
        .map((next, index) => terms.choose(running, next, currents[index]));
      const initials = shape.read(
        getPresent(before.cells.get(id)),
        before.heap,
        getEmptyTerms(terms, shape.sorts),
      );
      cells.set(id, addVariables(currents, nexts, initials));
    }
    const added = new Map<number, readonly GuardedValue[]>();
    const kept: number[] = [];
    let hasFunctions = false;
    for (const id of arrays) {
      const object = getPresent(end.heap.get(id));
      const elements =
        object.kind === "array"
          ? object.parts.flatMap((part) =>
              part.kind === "element"
                ? [{ guard: terms.and(running, part.guard), value: part.value }]
                : [],
            )
          : [];
      added.set(id, elements);
      for (const element of elements) {
        kept.push(...getOwnObjects(element.value, end.heap));
        visitItems(element.value, end.heap, (item) => {
          if (item.kind === "function") hasFunctions = true;
        });
      }
    }
    if (hasFunctions) return refuse("it doesn't model an array of functions that a loop makes");
    const leaving = groups.map((group, index) => {
      const value = group.exits
        .slice(0, -1)
        .reduceRight(
          (rest, left) => chooseValue(terms, left.state.live, left.value, rest),
          getPresent(group.exits.at(-1)).value,
        );
      const test = terms.or(...group.exits.map((left) => left.state.live));
      const isLeaving = terms.and(running, test);
      const [final] = addVariables(
        [flags[index]],
        [terms.or(flags[index], isLeaving)],
        [terms.FALSE],
      );
      const shape = createShape(terms, [value], end.heap);
      const isShared = getOwnObjects(value, end.heap).some((id) => kept.includes(id));
      if (shape === undefined || isShared) return undefined;
      const read = shape.read(value, end.heap, getEmptyTerms(terms, shape.sorts));
      const captured = new Map(
        getSubterms(read)
          .filter((term) => stepSymbols.has(term))
          .map((symbol) => {
            const current = terms.createSymbol(symbol.sort);
            stepSymbols.add(current);
            const [last] = addVariables(
              [current],
              [terms.choose(isLeaving, symbol, current)],
              getEmptyTerms(terms, [symbol.sort]),
            );
            return [symbol, last];
          }),
      );
      const given = read.map((term) => terms.substitute(term, captured));
      return { group, final, build: () => shape.build(machine, given) };
    });
    const heap = new Map<number, HeapObject>(before.heap);
    for (const [id, object] of end.heap) if (!heap.has(id)) heap.set(id, object);
    for (const [id, elements] of added) {
      const object = getPresent(before.heap.get(id));
      if (object.kind !== "array") continue;
      const part: Part = { kind: "stream", path: stream.path, elements };
      heap.set(id, { ...object, parts: [...object.parts, part] });
    }
    machine.setState({ live: before.live, cells: before.cells, heap });
    machine.addGaps(
      step.gaps.map((gap) => ({ ...gap, guard: terms.and(before.live, running, gap.guard) })),
    );
    machine.addLoop({ path: stream.path, variables });
    for (const [id, given] of cells) {
      machine.writeCell(id, getPresent(shapes.get(id)).build(machine, given));
    }
    for (const left of leaving) {
      if (left === undefined)
        return refuse("it doesn't model a loop that returns an array it makes");
      machine.exit(left.group.kind, left.build(), left.group.target, left.final);
    }
  };

  const iterate = (id: number, target: object, visit: (value: Value) => void, node: ts.Node) => {
    const object = machine.getObject(id);
    if (object.kind !== "array") {
      machine.stop(node, `it doesn't model a loop over ${node.getText()}`);
      return;
    }
    if (object.origin !== undefined) machine.assumptions.add("dense").add("plain");
    const step = (value: Value) => {
      machine.join("continue", target, () => {
        visit(value);
        return machine.UNDEFINED;
      });
    };
    machine.join("break", target, () => {
      for (const part of object.parts) {
        if (part.kind === "hidden") return machine.stop(node, part.reason);
        if (part.kind === "stream") runStream(part, step, node);
        else machine.when(part.guard, () => step(part.value));
        if (!machine.isDead() && machine.getObject(id) !== object) {
          return machine.stop(node, "it doesn't model a loop that changes the array it reads");
        }
      }
      return machine.UNDEFINED;
    });
  };

  return { iterate };
};

export type Loops = ReturnType<typeof createLoops>;
