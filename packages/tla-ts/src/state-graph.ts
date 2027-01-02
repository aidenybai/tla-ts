import { TlaDumpLimitError, TlaDumpSizeError } from "./errors";
import { getHashMapOrder, getJavaHashCode, getLongHash } from "./java-hash";
import { PrettyWriter } from "./pretty-value";
import type { TlcVersion } from "./tlc/version";
import { formatState, getViewText, isViewPrinted, type Value } from "./values";

const IS_LABELED = true;
const IS_NOT_LABELED = false;
const IS_NOT_SEEN = false;
const IS_NOT_COLORIZED = false;

export interface StateDump {
  path: string;
  dot?: boolean;
  colorize?: boolean;
  actionLabels?: boolean;
  snapshot?: boolean;
  constrained?: boolean;
  stuttering?: boolean;
  strict?: boolean;
  /** TLC's -difftrace, which labels a successor with the variables its step changes. */
  isDiffTrace?: boolean;
  /** The most characters a DOT dump keeps before the check stops with TlaDumpLimitError. */
  maxLength?: number;
}

export interface GraphState {
  // TLC's DotStateWriter evaluates the VIEW each time it fingerprints a state.
  getFingerprint: () => bigint;
  level: number;
  getRecord: () => Record<string, Value>;
  getAlias: () => Record<string, Value> | undefined;
  getView?: () => Value | undefined;
}

export interface GraphAction {
  name: string;
  signature: string;
  label: string;
}

export interface StateGraph {
  addInitialState: (state: GraphState) => void;
  addStep: (state: GraphState, successor: GraphState, action: GraphAction | undefined) => void;
}

export interface StateWriter {
  writeInitialState: (state: GraphState) => void;
  writeSuccessor: (
    state: GraphState,
    successor: GraphState,
    isSeen: boolean,
    action: GraphAction | undefined,
  ) => void;
  writeUnlabeledSuccessor: (state: GraphState, successor: GraphState, isSeen: boolean) => void;
  writeConstrained: (
    state: GraphState,
    successor: GraphState,
    action: GraphAction | undefined,
    constraint: string,
  ) => void;
  writeStuttering: (state: GraphState) => void;
  close: () => void;
}

type WriteFile = ((path: string, content: string | Uint8Array) => void) | undefined;

type DumpPiece = string | Uint8Array;

interface DumpText {
  append: (text: string) => void;
  getPieces: () => DumpPiece[];
}

const PIECE_LENGTH = 2 ** 20;
// Deviation from TLC: it writes a dump of any length, but Node's writeSync refuses a longer buffer.
const MAX_DUMP_BYTES = 2 ** 31 - 1;
const ENCODER = new TextEncoder();
const DECODER = new TextDecoder();

const createDumpPieces = () => {
  const pieces: Uint8Array[] = [];
  let byteCount = 0;
  return {
    add: (piece: Uint8Array) => {
      pieces.push(piece);
      byteCount += piece.length;
      if (byteCount > MAX_DUMP_BYTES) throw new TlaDumpSizeError(MAX_DUMP_BYTES);
    },
    getAll: () => pieces,
  };
};

const createDumpText = (): DumpText => {
  const pieces = createDumpPieces();
  let texts: string[] = [];
  let textLength = 0;
  return {
    append: (text) => {
      texts.push(text);
      textLength += text.length;
      if (textLength < PIECE_LENGTH) return;
      const piece = ENCODER.encode(texts.join(""));
      texts = [];
      textLength = 0;
      pieces.add(piece);
    },
    getPieces: () => [...pieces.getAll(), texts.join("")],
  };
};

const joinPieces = (pieces: readonly DumpPiece[]) => {
  if (pieces.every((piece) => typeof piece === "string")) return pieces.join("");
  const encoded = pieces.map((piece) =>
    typeof piece === "string" ? ENCODER.encode(piece) : piece,
  );
  const byteCount = encoded.reduce((sum, piece) => sum + piece.length, 0);
  if (byteCount > MAX_DUMP_BYTES) throw new TlaDumpSizeError(MAX_DUMP_BYTES);
  if (encoded.length === 1) return encoded[0];
  const bytes = new Uint8Array(byteCount);
  let offset = 0;
  for (const piece of encoded) {
    bytes.set(piece, offset);
    offset += piece.length;
  }
  return bytes;
};

const COLOR_SCHEME = "paired12";

const escapeDotString = (text: string) =>
  text.replaceAll("\\", "\\\\").replaceAll('"', '\\"').trim();

const getLabelRecord = (state: GraphState) => state.getAlias() ?? state.getRecord();

const writeRecord = (writer: PrettyWriter, record: Record<string, Value>) => {
  const viewText = getViewText(record);
  if (viewText !== undefined) {
    writer.writeText(viewText);
    return;
  }
  const names = Object.keys(record);
  for (let index = 0; index < names.length; index++) {
    if (names.length > 1) writer.writeText("/\\ ");
    writer.writeText(names[index]);
    writer.writeText(" = ");
    writer.writeValue(record[names[index]]);
    writer.writeText("\n");
  }
};

const createLabeler = () => {
  const writer = new PrettyWriter();
  return (record: Record<string, Value>, previous?: Record<string, Value>) => {
    writer.length = 0;
    if (previous === undefined && !("_format" in record)) writeRecord(writer, record);
    else writer.writeText(formatState(record, previous));
    return writer.takeDotLabel();
  };
};

const createPlainWriter = (dump: StateDump, writeFile: WriteFile): StateWriter => {
  const pieces = createDumpPieces();
  const writer = new PrettyWriter();
  let stateCount = 0;
  let lastStateEnd = 0;
  const writeState = (state: GraphState) => {
    stateCount++;
    writer.length = lastStateEnd;
    const record = state.getRecord();
    writer.writeText("State ");
    writer.writeNumber(stateCount);
    writer.writeText(":\n");
    writeRecord(writer, record);
    writer.writeText("\n");
    if (writer.length >= PIECE_LENGTH) pieces.add(writer.takeBytes());
    lastStateEnd = writer.length;
  };
  const writeSuccessor = (_state: GraphState, successor: GraphState, isSeen: boolean) => {
    if (!isSeen) writeState(successor);
  };
  return {
    writeInitialState: writeState,
    writeSuccessor,
    writeUnlabeledSuccessor: writeSuccessor,
    writeConstrained: () => {},
    writeStuttering: writeState,
    close: () => {
      writer.length = lastStateEnd;
      const rest = writer.takeBytes();
      const all = pieces.getAll();
      writeFile?.(dump.path, joinPieces([...all, all.length === 0 ? DECODER.decode(rest) : rest]));
    },
  };
};

const getGraphHeader = (
  prefix: string,
  isColorized: boolean | undefined,
  version: TlcVersion | undefined,
) =>
  [
    `${prefix}digraph DiskGraph {\n`,
    version === "1.7.4" ? "" : "node [shape=box,style=rounded]\n",
    isColorized ? `edge [colorscheme="${COLOR_SCHEME}"]\n` : "",
    "nodesep=0.35;\n",
    "subgraph cluster_graph {\n",
    'color="white";\n',
  ].join("");

export const getDotHeader = (dump: StateDump, version: TlcVersion | undefined) =>
  getGraphHeader("strict ", dump.colorize, version);

const createDotWriter = (
  dump: StateDump,
  writeFile: WriteFile,
  version: TlcVersion | undefined,
  header: string,
): StateWriter => {
  const is174 = version === "1.7.4";
  const text = createDumpText();
  text.append(header);
  const maxLength = dump.maxLength ?? Infinity;
  let length = header.length;
  let stateCount = 0;
  const addLine = (line: string) => {
    length += line.length;
    if (length > maxLength) throw new TlaDumpLimitError(maxLength, stateCount);
    text.append(line);
  };
  const ranks = new Map<number, Set<bigint>>();
  const colors = new Map<string, number>();
  // Deviation from TLC: it keys an edge by the XOR of its fingerprints, which merges distinct edges.
  const edges = new Set<string>();
  const isDuplicate = (source: bigint, target: bigint) => {
    if (!dump.strict) return false;
    // oxlint-disable-next-line tla-ts/no-joined-keys -- one set of edges takes less memory than one per state
    const key = `${source} ${target}`;
    if (edges.has(key)) return true;
    edges.add(key);
    return false;
  };
  const addRank = (state: GraphState) => {
    const rank = ranks.get(state.level) ?? new Set();
    ranks.set(state.level, rank.add(state.getFingerprint()));
  };
  const getStateLabel = createLabeler();
  const getColor = (action: GraphAction | undefined) => {
    if (!action) return 1;
    const color = colors.get(action.name) ?? colors.size + 2;
    colors.set(action.name, color);
    return color;
  };
  const getLegend = () =>
    [
      `subgraph cluster_legend {graph[style=bold];label = "Next State Actions" style="solid"\n`,
      `node [ labeljust="l",colorscheme="${COLOR_SCHEME}",style=filled,shape=record ]\n`,
      ...getHashMapOrder(colors.keys(), getJavaHashCode).map(
        (name) => `${name.replaceAll("!", ":")} [label="${name}",fillcolor=${colors.get(name)}]\n`,
      ),
      "}",
    ].join("");
  const getEnding = () =>
    [
      ...getHashMapOrder(ranks, (rank) => rank[0]).map(
        (rank) =>
          `{rank = same; ${getHashMapOrder(rank[1], getLongHash)
            .map((fingerprint) => `${fingerprint};`)
            .join("")}}\n`,
      ),
      "}\n",
      dump.colorize && colors.size > 1 ? getLegend() : "",
      "}",
    ].join("");
  const writeSnapshot = () => {
    if (dump.snapshot) {
      writeFile?.(
        dump.path.replaceAll(".dot", "_snapshot.dot"),
        joinPieces([...text.getPieces(), getEnding()]),
      );
    }
  };
  const writeEdge = (
    state: GraphState,
    successor: GraphState,
    isSeen: boolean,
    isLabeled: boolean,
    action?: GraphAction,
    constraint?: string,
  ) => {
    const target = successor.getFingerprint();
    const source = state.getFingerprint();
    if (isDuplicate(source, target)) return;
    const color = dump.colorize ? String(getColor(action)) : "black";
    const name =
      dump.actionLabels && action ? escapeDotString(is174 ? action.name : action.signature) : "";
    const label = constraint === undefined ? name : `${name}\n${constraint}`;
    const attributes = isLabeled ? ` [label="${label}",color="${color}",fontcolor="${color}"]` : "";
    addLine(`${source} -> ${target}${attributes};\n`);
    if (!isSeen) {
      stateCount++;
      const stateLabel = is174 ? undefined : getStateLabel(successor.getRecord());
      const tooltip = stateLabel === undefined ? "" : `,tooltip="${stateLabel}"`;
      const alias = successor.getAlias();
      const isDiffed = dump.isDiffTrace && !is174;
      // TLC diffs a successor that its ALIAS leaves as it is against the predecessor as it is.
      const previous = !isDiffed
        ? undefined
        : alias === undefined
          ? state.getRecord()
          : getLabelRecord(state);
      const innerLabel =
        previous === undefined && alias === undefined && !isViewPrinted() && stateLabel
          ? stateLabel
          : getStateLabel(alias ?? successor.getRecord(), previous);
      const fill = constraint === undefined ? "" : ",style = filled, fillcolor=lightyellow";
      addLine(`${target} [label="${innerLabel}"${tooltip}${fill}];\n`);
    }
    addRank(state);
    writeSnapshot();
  };
  return {
    writeInitialState: (state) => {
      stateCount++;
      addLine(
        `${state.getFingerprint()} [label="${getStateLabel(getLabelRecord(state))}",style = filled]\n`,
      );
      addRank(state);
      writeSnapshot();
    },
    writeSuccessor: (state, successor, isSeen, action) =>
      writeEdge(state, successor, isSeen, IS_LABELED, action),
    writeUnlabeledSuccessor: (state, successor, isSeen) =>
      writeEdge(state, successor, isSeen, IS_NOT_LABELED),
    writeConstrained: (state, successor, action, constraint) =>
      writeEdge(state, successor, IS_NOT_SEEN, IS_LABELED, action, constraint),
    writeStuttering: (state) => {
      if (!(is174 || dump.stuttering)) return;
      const target = state.getFingerprint();
      const source = state.getFingerprint();
      if (isDuplicate(source, target)) return;
      addLine(`${source} -> ${target} [style="dashed"${is174 ? "" : ',color="lightgray"'}];\n`);
      addRank(state);
      writeSnapshot();
    },
    close: () => {
      if (length > maxLength) return;
      writeFile?.(dump.path, joinPieces([...text.getPieces(), getEnding()]));
    },
  };
};

export const createGraphWriter = (
  graph: StateGraph,
  writer: StateWriter | undefined,
): StateWriter => ({
  writeInitialState: (state) => {
    graph.addInitialState(state);
    writer?.writeInitialState(state);
  },
  writeSuccessor: (state, successor, isSeen, action) => {
    graph.addStep(state, successor, action);
    writer?.writeSuccessor(state, successor, isSeen, action);
  },
  writeUnlabeledSuccessor: (state, successor, isSeen) => {
    graph.addStep(state, successor, undefined);
    writer?.writeUnlabeledSuccessor(state, successor, isSeen);
  },
  writeConstrained: (state, successor, action, constraint) =>
    writer?.writeConstrained(state, successor, action, constraint),
  writeStuttering: (state) => writer?.writeStuttering(state),
  close: () => writer?.close(),
});

export const createStateWriter = (
  dump: StateDump,
  writeFile: WriteFile,
  version: TlcVersion | undefined,
) =>
  dump.dot
    ? createDotWriter(dump, writeFile, version, getDotHeader(dump, version))
    : createPlainWriter(dump, writeFile);

export interface LivenessWriter {
  writeInitialState: (state: GraphState, tableauNode: number) => void;
  writeSuccessor: (
    state: GraphState,
    tableauNode: number,
    successor: GraphState,
    successorNode: number,
    actionChecks: string,
    isSeen: boolean,
    isDotted: boolean,
  ) => void;
}

export interface LivenessDump {
  createWriter: (isTableau: boolean) => LivenessWriter;
  close: () => void;
}

export const createLivenessDump = (
  dump: StateDump,
  writeFile: WriteFile,
  version: TlcVersion | undefined,
): LivenessDump => {
  const path = dump.path.replaceAll(".dot", "_liveness.dot");
  const header = getGraphHeader("", IS_NOT_COLORIZED, version);
  const graphs: DumpPiece[] = [];
  const closers: (() => void)[] = [];
  const createWriter = (isTableau: boolean): LivenessWriter => {
    const position = graphs.push(header) - 1;
    writeFile?.(path, header);
    const setGraph = (_path: string, graph: DumpPiece) => {
      graphs[position] = graph;
    };
    if (!isTableau) {
      const writer = createDotWriter(
        { path, isDiffTrace: dump.isDiffTrace },
        setGraph,
        version,
        header,
      );
      closers.push(writer.close);
      return {
        writeInitialState: writer.writeInitialState,
        writeSuccessor: (state, _tableauNode, successor, _successorNode, _actionChecks, isSeen) =>
          writer.writeUnlabeledSuccessor(state, successor, isSeen),
      };
    }
    const text = createDumpText();
    text.append(header);
    closers.push(() => setGraph(path, joinPieces([...text.getPieces(), "}\n}"])));
    const getStateLabel = createLabeler();
    const getNode = (state: GraphState, tableauNode: number) =>
      `"${state.getFingerprint()}.${tableauNode}"`;
    const getLabel = (state: GraphState, tableauNode: number) =>
      `${getStateLabel(state.getRecord())}\n#${state.getFingerprint()}.${tableauNode}#`;
    return {
      writeInitialState: (state, tableauNode) =>
        text.append(
          `${getNode(state, tableauNode)} [style = filled] [label="${getLabel(state, tableauNode)}"]\n`,
        ),
      writeSuccessor: (
        state,
        tableauNode,
        successor,
        successorNode,
        actionChecks,
        isSeen,
        isDotted,
      ) => {
        const target = getNode(successor, successorNode);
        text.append(
          `${getNode(state, tableauNode)} -> ${target}${isDotted ? ' [style="dotted"]' : ""}${actionChecks === "" ? "" : ` [label="${actionChecks}"]`};\n`,
        );
        if (!isSeen) text.append(`${target} [label="${getLabel(successor, successorNode)}"];\n`);
      },
    };
  };
  return {
    createWriter,
    close: () => {
      if (graphs.length === 0) return;
      for (const close of closers) close();
      // Deviation from TLC: the writers of its branches overwrite one another in the file, which leaves the tail of an earlier branch's graph past the end of a later one's.
      writeFile?.(
        path,
        joinPieces(graphs.flatMap((graph, index) => (index === 0 ? [graph] : ["\n", graph]))),
      );
    },
  };
};
