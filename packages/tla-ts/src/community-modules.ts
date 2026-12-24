import {
  checkJavaArity,
  createClassCastError,
  createModuleArgumentError,
  defineBinary,
  defineHigherOrderOperator,
  defineOperator,
  getJavaClassName,
  getJavaInteger,
  getOperator,
  getValue,
  overrideWithJava,
} from "./builtins";
import { createCborOperators } from "./cbor";
import { isChiSquareRejected } from "./chi-square";
import {
  createSequencesOperators,
  FINITE_SETS_OPERATORS,
  FUNCTIONS_OPERATORS,
} from "./community-sequences";
import { createCsvOperators } from "./csv";
import { TlaEvaluationError, TlaModuleError, TlaNullPointerError } from "./errors";
import type { Builtin } from "./evaluate";
import { getHashMapOrder, getLongHash } from "./java-hash";
import { parseJavaDouble, parseJavaInt, trimJava } from "./java-string";
import {
  createDeserializeOperator,
  createSerializeOperator,
  deserializeText,
  serializeNdJson,
  serializeText,
  type EvaluateReplaced,
  type FileSystem,
} from "./json";
import { prettyPrint } from "./pretty-print";
import { SVG_OPERATORS } from "./svg";
import { getTlcFingerprint } from "./tlc/fingerprint";
import { createValueFileOperators } from "./tlc/value-stream";
import {
  applyFunction,
  compareValues,
  createEnumeratedSet,
  createRecord,
  createSet,
  createTuple,
  findSortedIndex,
  formatValue,
  getElementIndexLikeTlc,
  getSequenceElements,
  getValueKey,
  isFunctionValue,
  isOverriddenSet,
  isSetValue,
  normalizeShallowly,
  rankString,
  toFiniteFunction,
  toFiniteSet,
  toFunctionRecord,
  toTlcRecord,
  type FunctionValue,
  type SetValue,
  type Value,
} from "./values";

const INT_VALUE = "tlc2.value.impl.IntValue";

const getBitwiseSignature = (method: string, arity: number) =>
  `public static ${INT_VALUE} tlc2.overrides.Bitwise.${method}(${Array.from({ length: arity }, () => INT_VALUE).join(",")})`;

// TLC's MethodHandle casts all four arguments, from the last to the first.
const defineBitwisePair = (name: string, compute: (left: number, right: number) => number) => {
  const signature = getBitwiseSignature(name, 4);
  return checkJavaArity(
    defineOperator(name, 4, (args) => {
      getJavaInteger(getValue(args, 3, name), signature);
      getJavaInteger(getValue(args, 2, name), signature);
      const right = getJavaInteger(getValue(args, 1, name), signature);
      return compute(getJavaInteger(getValue(args, 0, name), signature), right);
    }),
    signature,
  );
};

export const invertBits = (value: number) => ~value & (0x7fffffff >> (Math.clz32(value) - 1));

export const shiftRight = (value: number, shift: number) => (value >>> shift) | 0;

const NOT_SIGNATURE = getBitwiseSignature("NotR", 1);

const SHIFT_SIGNATURE = getBitwiseSignature("shiftR", 2);

const BITWISE_OPERATORS: Builtin[] = [
  defineBitwisePair("And", (left, right) => left & right),
  defineBitwisePair("Or", (left, right) => left | right),
  defineBitwisePair("Xor", (left, right) => left ^ right),
  checkJavaArity(
    defineOperator("Not", 1, (args) =>
      invertBits(getJavaInteger(getValue(args, 0, "Not"), NOT_SIGNATURE)),
    ),
    NOT_SIGNATURE,
  ),
  checkJavaArity(
    defineBinary("shiftR", (value, position) => {
      const shift = getJavaInteger(position, SHIFT_SIGNATURE);
      return shiftRight(getJavaInteger(value, SHIFT_SIGNATURE), shift);
    }),
    SHIFT_SIGNATURE,
  ),
];

const VALUE = "tlc2.value.impl.Value";

const createIoUtilsOperators = (
  files: FileSystem,
  evaluateReplaced: EvaluateReplaced,
  environmentVariables: ReadonlyMap<string, string>,
) => [
  createSerializeOperator(
    "tlc2.overrides.IOUtils",
    (args, context) =>
      serializeNdJson(files, args) ??
      serializeText(files, args) ??
      evaluateReplaced("Serialize", args, context),
  ),
  createDeserializeOperator(
    (args, context) =>
      deserializeText(files, args) ?? evaluateReplaced("Deserialize", args, context),
  ),
  ...createValueFileOperators(files),
  overrideWithJava(
    defineOperator("atoi", 1, (args) => {
      const text = getValue(args, 0, "atoi");
      const value = typeof text === "string" ? parseJavaInt(text) : undefined;
      if (value === undefined) {
        throw new TlaModuleError(
          `The argument of atoi should be a string, but instead it is:\n${prettyPrint(formatValue(text))}`,
        );
      }
      return value;
    }),
    `public static ${VALUE} tlc2.overrides.IOUtils.atoi(${VALUE})`,
  ),
  overrideWithJava(
    defineOperator("IOEnv", 0, () => createRecord([...environmentVariables])),
    `public static ${VALUE} tlc2.overrides.IOUtils.ioEnv() throws java.io.IOException,java.lang.InterruptedException`,
  ),
];

const toSetEnumeration = (value: Value | undefined) =>
  value !== undefined && isSetValue(value) && !isOverriddenSet(value)
    ? toFiniteSet(value)
    : undefined;

const getField = (record: FunctionValue, name: string) => {
  const index = findSortedIndex(record.domain, name);
  return index < 0 ? undefined : record.range[index];
};

const getGraphElements = (graph: FunctionValue, name: string) => {
  const field = getField(graph, name);
  if (field === undefined) {
    throw new TlaNullPointerError(
      'Cannot invoke "tlc2.value.impl.Value.toSetEnum()" because the return value of "tlc2.value.impl.RecordValue.select(tlc2.value.impl.Value)" is null',
    );
  }
  const set = toSetEnumeration(field);
  if (set === undefined) {
    throw new TlaNullPointerError(
      'Cannot invoke "tlc2.value.impl.Value.normalize()" because the return value of "tlc2.value.impl.Value.toSetEnum()" is null',
    );
  }
  normalizeShallowly(set);
  return set.elements;
};

interface Graph {
  node: Value;
  edge: Value;
}

const toGraph = (operator: string, position: string, value: Value): Graph => {
  const record = toTlcRecord(value);
  if (record === undefined) {
    throw createModuleArgumentError(
      position,
      operator,
      "undirected graph record with a node and an edge field",
      value,
    );
  }
  const node = getField(record, "node");
  if (node === undefined || toSetEnumeration(node) === undefined) {
    throw createModuleArgumentError(
      position,
      operator,
      "undirected graph record whose node field is a set",
      value,
    );
  }
  const edge = getField(record, "edge");
  if (edge === undefined || toSetEnumeration(edge) === undefined) {
    throw createModuleArgumentError(
      position,
      operator,
      "undirected graph record whose edge field is a set",
      value,
    );
  }
  return { node, edge };
};

const toNormalizedSet = (value: Value) => {
  const set = toFiniteSet(value);
  normalizeShallowly(set);
  return set;
};

const getEndpoints = (edge: Value) => {
  const set = toSetEnumeration(edge);
  if (set === undefined) return undefined;
  normalizeShallowly(set);
  if (set.elements.length === 0 || set.elements.length > 2) return undefined;
  return [set.elements[0], set.elements[set.elements.length - 1]];
};

const getAdjacency = (graph: Graph, nodes: SetValue) => {
  const adjacency = nodes.elements.map((): number[] => []);
  for (const edge of toNormalizedSet(graph.edge).elements) {
    const endpoints = getEndpoints(edge);
    if (endpoints === undefined) continue;
    const source = getElementIndexLikeTlc(endpoints[0], nodes);
    if (source < 0) continue;
    const target = getElementIndexLikeTlc(endpoints[1], nodes);
    if (target < 0) continue;
    adjacency[source].push(target);
    if (source !== target) adjacency[target].push(source);
  }
  return adjacency;
};

const isReachable = (source: number, target: number, adjacency: number[][]) => {
  const isVisited = adjacency.map(() => false);
  isVisited[source] = true;
  const frontier = [source];
  for (let index = 0; index < frontier.length; index++) {
    for (const successor of adjacency[frontier[index]]) {
      if (isVisited[successor]) continue;
      isVisited[successor] = true;
      frontier.push(successor);
    }
  }
  return isVisited[target];
};

const extendSimplePath = (
  nodes: Value[],
  adjacency: number[][],
  path: number[],
  isVisited: boolean[],
  paths: Value[],
) => {
  paths.push(createTuple(path.map((node) => nodes[node])));
  for (const successor of adjacency[path[path.length - 1]]) {
    if (isVisited[successor]) continue;
    isVisited[successor] = true;
    path.push(successor);
    extendSimplePath(nodes, adjacency, path, isVisited, paths);
    path.pop();
    isVisited[successor] = false;
  }
};

const findRoot = (parents: number[], node: number) => {
  let root = node;
  while (parents[root] !== root) root = parents[root];
  for (let current = node; current !== root;) {
    const parent = parents[current];
    parents[current] = root;
    current = parent;
  }
  return root;
};

const GRAPH_SIGNATURE = `public static ${VALUE} tlc2.overrides.UndirectedGraphs`;

const UNDIRECTED_GRAPHS_OPERATORS: Builtin[] = [
  overrideWithJava(
    defineOperator("SimplePath", 1, (args) => {
      const graph = toGraph("SimplePath", "first", getValue(args, 0, "SimplePath"));
      const nodes = toNormalizedSet(graph.node);
      const adjacency = getAdjacency(graph, nodes);
      const paths: Value[] = [];
      const isVisited = adjacency.map(() => false);
      for (let start = 0; start < nodes.elements.length; start++) {
        isVisited[start] = true;
        extendSimplePath(nodes.elements, adjacency, [start], isVisited, paths);
        isVisited[start] = false;
      }
      return createEnumeratedSet(paths);
    }),
    `${GRAPH_SIGNATURE}.simplePath(${VALUE})`,
  ),
  overrideWithJava(
    defineOperator("AreConnectedIn", 3, (args) => {
      const graph = toGraph("AreConnectedIn", "third", getValue(args, 2, "AreConnectedIn"));
      const nodes = toNormalizedSet(graph.node);
      const source = getElementIndexLikeTlc(getValue(args, 0, "AreConnectedIn"), nodes);
      if (source < 0) return false;
      const target = getElementIndexLikeTlc(getValue(args, 1, "AreConnectedIn"), nodes);
      if (target < 0) return false;
      return source === target || isReachable(source, target, getAdjacency(graph, nodes));
    }),
    `${GRAPH_SIGNATURE}.areConnectedIn(${VALUE},${VALUE},${VALUE})`,
  ),
  overrideWithJava(
    defineOperator("ConnectedComponents", 1, (args) => {
      const graph = toGraph(
        "ConnectedComponents",
        "first",
        getValue(args, 0, "ConnectedComponents"),
      );
      const nodes = toNormalizedSet(graph.node);
      const parents = nodes.elements.map((_node, index) => index);
      for (const edge of toNormalizedSet(graph.edge).elements) {
        const endpoints = getEndpoints(edge);
        if (endpoints === undefined) continue;
        const source = getElementIndexLikeTlc(endpoints[0], nodes);
        if (source < 0) continue;
        const target = getElementIndexLikeTlc(endpoints[1], nodes);
        if (target < 0) continue;
        const sourceRoot = findRoot(parents, source);
        const targetRoot = findRoot(parents, target);
        if (sourceRoot !== targetRoot) parents[targetRoot] = sourceRoot;
      }
      const components = new Map<number, Value[]>();
      for (let node = 0; node < nodes.elements.length; node++) {
        const root = findRoot(parents, node);
        const component = components.get(root);
        if (component === undefined) components.set(root, [nodes.elements[node]]);
        else component.push(nodes.elements[node]);
      }
      return createSet([...components.values()].map((component) => createSet(component)));
    }),
    `${GRAPH_SIGNATURE}.connectedComponents(${VALUE})`,
  ),
];

const CAUSAL_ORDER_SIGNATURE = `public static ${VALUE} tlc2.overrides.VectorClocks.causalOrder(tlc2.value.impl.TupleValue,tlc2.value.impl.OpValue,tlc2.value.impl.OpValue,tlc2.value.impl.OpValue)`;

interface HostLog {
  host: Value;
  entries: number[];
  head: number;
  time: Value;
}

interface LogEntry {
  value: Value;
  clock: Value;
  time: Value;
  hosts: Value[];
  parents: Set<number>;
  children: Set<number>;
}

const getHostLog = (logs: Map<string, HostLog>, host: Value) => {
  const log = logs.get(getValueKey(host));
  if (log === undefined) {
    throw new TlaNullPointerError(
      'Cannot invoke "tlc2.value.impl.Value.compareTo(Object)" because the return value of "java.util.Map.get(Object)" is null',
    );
  }
  return log;
};

const VECTOR_CLOCKS_OPERATORS: Builtin[] = [
  overrideWithJava(
    defineHigherOrderOperator("CausalOrder", 4, (args) => {
      const log = getValue(args, 0, "CausalOrder");
      if (getJavaClassName(log) !== "TupleValue") {
        throw new TlaEvaluationError(
          `Cannot cast tlc2.value.impl.${getJavaClassName(log)} to tlc2.value.impl.TupleValue`,
        );
      }
      const getClock = getOperator(args, 1, "CausalOrder");
      const getNode = getOperator(args, 2, "CausalOrder");
      const getDomain = getOperator(args, 3, "CausalOrder");
      const entries: LogEntry[] = [];
      const logs = new Map<string, HostLog>();
      for (const value of toFiniteFunction(log).range) {
        const host = getNode.call([value]);
        const clock = getClock.call([value]);
        const time = applyFunction(clock, host);
        const hosts = toFiniteSet(getDomain.call([clock])).elements;
        const key = getValueKey(host);
        const hostLog = logs.get(key) ?? { host, entries: [], head: 0, time: 0 };
        logs.set(key, hostLog);
        hostLog.entries.push(entries.length);
        entries.push({ value, clock, time, hosts, parents: new Set(), children: new Set() });
      }
      // VectorClocks keeps each host's log in a HashMap, whose order follows TLC's fingerprints.
      const hostLogs = getHashMapOrder(logs.values(), (hostLog) =>
        getLongHash(getTlcFingerprint([hostLog.host])),
      );
      for (const hostLog of hostLogs) {
        hostLog.entries.sort((left, right) =>
          compareValues(entries[left].time, entries[right].time),
        );
      }
      for (const hostLog of hostLogs) {
        for (const other of hostLogs) other.time = 0;
        for (const index of hostLog.entries) {
          const entry = entries[index];
          hostLog.time = entry.time;
          for (const otherHost of entry.hosts) {
            const time = applyFunction(entry.clock, otherHost);
            const otherLog = getHostLog(logs, otherHost);
            if (compareValues(otherLog.time, time) >= 0) continue;
            otherLog.time = time;
            if (typeof time !== "number") {
              throw createClassCastError(
                `tlc2.value.impl.${getJavaClassName(time)}`,
                "tlc2.value.impl.IntValue",
              );
            }
            const parent = otherLog.entries[time - 1];
            if (parent === undefined) {
              throw new TlaEvaluationError(`Index: ${time - 1}, Size: ${otherLog.entries.length}`);
            }
            entry.parents.add(parent);
            entries[parent].children.add(index);
          }
        }
      }
      const sorted: Value[] = [];
      for (let round = 0; round < entries.length; round++) {
        for (const hostLog of hostLogs) {
          if (hostLog.head === hostLog.entries.length) continue;
          const index = hostLog.entries[hostLog.head];
          if (entries[index].parents.size > 0) continue;
          hostLog.head++;
          for (const child of entries[index].children) entries[child].parents.delete(index);
          sorted.push(entries[index].value);
        }
      }
      return createTuple(sorted);
    }),
    CAUSAL_ORDER_SIGNATURE,
  ),
];

const getDotFingerprint = (value: Value) => BigInt.asIntN(64, getTlcFingerprint([value]));

const GRAPH_VIZ_OPERATORS: Builtin[] = [
  overrideWithJava(
    defineHigherOrderOperator("DotDiGraph", 3, (args) => {
      const graph = getValue(args, 0, "DotDiGraph");
      if (getJavaClassName(graph) !== "RecordValue") {
        throw new TlaEvaluationError(
          `An DiGraph must be a record. Value given is of type: tlc2.value.impl.${getJavaClassName(graph)}`,
        );
      }
      const getNodeLabel = getOperator(args, 1, "DotDiGraph");
      const getEdgeLabel = getOperator(args, 2, "DotDiGraph");
      const record = toFiniteFunction(graph);
      let text = "digraph MyGraph {";
      for (const node of getGraphElements(record, "node")) {
        text += `${getDotFingerprint(node)}[label=${formatValue(getNodeLabel.call([node]))}];`;
      }
      for (const edge of getGraphElements(record, "edge")) {
        const ends = getSequenceElements(edge);
        if (ends === undefined) {
          throw new TlaNullPointerError('Cannot read field "elems" because "<local9>" is null');
        }
        if (ends.length < 2) {
          throw new TlaEvaluationError(
            `Index ${ends.length} out of bounds for length ${ends.length}`,
          );
        }
        const label = formatValue(getEdgeLabel.call([createTuple(ends)]));
        text += `${getDotFingerprint(ends[0])}->${getDotFingerprint(ends[1])}[label=${label}];`;
      }
      return rankString(`${text}}`);
    }),
    `public static ${VALUE} tlc2.overrides.GraphViz.dotDiGraph(${VALUE},tlc2.value.impl.OpValue,tlc2.value.impl.OpValue) throws java.lang.Exception`,
  ),
];

const toChiSquareFunction = (value: Value, position: string) => {
  // Deviation from TLC: the Java method crashes with a NullPointerException instead of reporting the argument.
  if (!isFunctionValue(value)) {
    throw createModuleArgumentError(position, "ChiSquare", "function", value);
  }
  return toFunctionRecord(value);
};

const getCounts = (functionValue: FunctionValue) =>
  functionValue.range.map((count) => {
    if (typeof count !== "number") {
      throw createClassCastError(
        `tlc2.value.impl.${getJavaClassName(count)}`,
        "tlc2.value.impl.IntValue",
      );
    }
    return count;
  });

const STATISTICS_OPERATORS: Builtin[] = [
  overrideWithJava(
    defineOperator("ChiSquare", 3, (args) => {
      const expected = toChiSquareFunction(getValue(args, 0, "ChiSquare"), "first");
      const observed = toChiSquareFunction(getValue(args, 1, "ChiSquare"), "second");
      const level = getValue(args, 2, "ChiSquare");
      if (typeof level !== "string") {
        throw createModuleArgumentError(
          "third",
          "ChiSquare",
          "StringValue representing a double in (0, .5]",
          level,
        );
      }
      const expectedCounts = getCounts(expected);
      const observedCounts = getCounts(observed);
      const alpha = parseJavaDouble(level);
      if (alpha === undefined) {
        throw new TlaEvaluationError(
          trimJava(level) === "" ? "empty String" : `For input string: "${level}"`,
        );
      }
      return !isChiSquareRejected(expectedCounts, observedCounts, alpha);
    }),
    `public static ${VALUE} tlc2.overrides.Statistics.chiSquare(${VALUE},${VALUE},${VALUE})`,
  ),
];

export const getCommunityOverrides = (
  name: string,
  files: FileSystem,
  evaluateReplaced: EvaluateReplaced,
  environmentVariables: ReadonlyMap<string, string>,
) => {
  if (name === "Bitwise") return BITWISE_OPERATORS;
  if (name === "CBOR") return createCborOperators(files);
  if (name === "CSV") return createCsvOperators(files);
  if (name === "GraphViz") return GRAPH_VIZ_OPERATORS;
  if (name === "IOUtils") {
    return createIoUtilsOperators(files, evaluateReplaced, environmentVariables);
  }
  if (name === "FiniteSetsExt") return FINITE_SETS_OPERATORS;
  if (name === "Functions") return FUNCTIONS_OPERATORS;
  if (name === "SequencesExt") return createSequencesOperators(evaluateReplaced);
  if (name === "Statistics") return STATISTICS_OPERATORS;
  if (name === "SVG") return SVG_OPERATORS;
  if (name === "VectorClocks") return VECTOR_CLOCKS_OPERATORS;
  return name === "UndirectedGraphs" ? UNDIRECTED_GRAPHS_OPERATORS : undefined;
};
