import { CODE_KINDS, type CodeNode, type CodeStore, getCodeStore } from "./code-store";
import { type CodeDefinition, getLeastCodeLength, type LengthFloor } from "./code-tree";
import { HOOKS } from "./library";

const SHORTEST_SEQUENCE = "<<9>>".length;
const STR_LENGTH = "Str()".length;

const NAMED_KINDS = new Uint8Array(Object.keys(CODE_KINDS).length);
for (const kind of [
  CODE_KINDS.Number,
  CODE_KINDS.String,
  CODE_KINDS.Identifier,
  CODE_KINDS.FieldAccess,
  CODE_KINDS.Units,
  CODE_KINDS.Apply,
  CODE_KINDS.Case,
  CODE_KINDS.Definition,
  CODE_KINDS.Parameter,
  CODE_KINDS.Field,
  CODE_KINDS.FieldStep,
  CODE_KINDS.Bound,
]) {
  NAMED_KINDS[kind] = 1;
}

export const getFoldedLiteral = (store: CodeStore, node: CodeNode) => {
  if (store.kinds[node] !== CODE_KINDS.Apply || store.counts[node] !== 1) return undefined;
  const name = store.getName(node);
  const literal = store.getOperand(node, 0);
  return (name === "N" || name === "SV") && store.kinds[literal] === CODE_KINDS.String
    ? literal
    : undefined;
};

export const isStoredNumbers = (store: CodeStore, node: CodeNode) => {
  const count = store.counts[node];
  if (store.kinds[node] !== CODE_KINDS.Tuple || count === 0) return false;
  for (let position = 0; position < count; position++) {
    if (store.kinds[store.getOperand(node, position)] !== CODE_KINDS.Number) return false;
  }
  return true;
};

const getReplacedLength = (store: CodeStore, node: CodeNode) => {
  const literal = getFoldedLiteral(store, node);
  if (literal !== undefined) {
    const units = store.getName(literal) === "" ? "<<>>".length : SHORTEST_SEQUENCE;
    return store.getName(node) === "SV" ? STR_LENGTH + units : units;
  }
  if (store.kinds[node] === CODE_KINDS.Units) {
    return store.getName(node) === "" ? 0 : SHORTEST_SEQUENCE;
  }
  return isStoredNumbers(store, node) ? SHORTEST_SEQUENCE : undefined;
};

const getFoldedName = (name: string) => (HOOKS.has(name) ? `Program${name}` : name);

const mix = (hash: number, value: number) => Math.imul(hash ^ value, 0x01000193);

const getShapeHash = (
  store: CodeStore,
  definition: CodeNode,
  renamed: ReadonlySet<number>,
  strId: number,
) => {
  let hash = 0x811c9dc5;
  const nodes = [definition];
  let size = 1;
  while (size > 0) {
    size--;
    const node = nodes[size];
    const literal = getFoldedLiteral(store, node);
    if (literal !== undefined) {
      if (store.getName(node) === "SV") {
        hash = mix(mix(mix(hash, CODE_KINDS.Apply), strId), 1);
      }
      hash =
        store.getName(literal) === ""
          ? mix(mix(hash, CODE_KINDS.Tuple), 0)
          : mix(mix(hash, CODE_KINDS.Units), store.names[literal]);
      continue;
    }
    const kind = store.kinds[node];
    const name = store.names[node];
    const isRenamed =
      node === definition ||
      ((kind === CODE_KINDS.Identifier || kind === CODE_KINDS.Apply) && renamed.has(name));
    hash = mix(hash, kind);
    hash = mix(hash, isRenamed ? -1 : NAMED_KINDS[kind] === 1 ? name : 0);
    hash = mix(hash, store.counts[node]);
    const first = store.firsts[node];
    for (let slot = first + store.counts[node] - 1; slot >= first; slot--) {
      nodes[size] = store.operands[slot];
      size++;
    }
  }
  return hash;
};

export const getLeastLengths = (definitions: readonly CodeDefinition[]) => {
  const store = getCodeStore();
  const names = [
    ...definitions.map((definition) => definition.name),
    ...[...HOOKS.keys()].flatMap((hook) => [hook, `Program${hook}`]),
  ];
  const floor: LengthFloor = {
    renamed: new Set(names),
    shortestName: definitions.reduce(
      (shortest, definition) => Math.min(shortest, definition.name.length),
      Infinity,
    ),
    getReplacedLength: (node) => getReplacedLength(store, node),
  };
  const renamed = new Set(names.flatMap((name) => store.textIds.get(name) ?? []));
  const strId = store.textIds.get("Str") ?? -2;
  const counts = new Map<string, number>();
  for (const definition of definitions) {
    const name = getFoldedName(definition.name);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const lengths = definitions.map(() => 0);
  const shapes = new Map<number, number>();
  for (const [index, definition] of definitions.entries()) {
    if (definition.code === undefined || counts.get(getFoldedName(definition.name)) !== 1) continue;
    const length = 1 + getLeastCodeLength(definition.code, floor);
    const hash = getShapeHash(store, definition.code, renamed, strId);
    const known = shapes.get(hash);
    if (known === undefined) {
      shapes.set(hash, index);
      lengths[index] = length;
    } else if (length < lengths[known]) {
      shapes.set(hash, index);
      lengths[known] = 0;
      lengths[index] = length;
    }
  }
  return lengths;
};
