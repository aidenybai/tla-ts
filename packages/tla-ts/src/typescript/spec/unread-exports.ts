export const UNREAD_PREFIX = "tlaTs$unread$";

export const UNREAD_CONFIG = "CONSTANT BeforeInitialization <- UnreadExport";

export const UNREAD_DEFINITION = {
  name: "UnreadExport",
  arity: 1,
  text: String.raw`UnreadExport(name) ==
  IF Len(name) > ${UNREAD_PREFIX.length} /\ SubSeq(name, 1, ${UNREAD_PREFIX.length}) = N("${UNREAD_PREFIX}")
  THEN Assert(FALSE, "tla-ts can't run Node's " \o UnitsText([i \in 1..(Len(name) - ${UNREAD_PREFIX.length}) |-> IF name[${UNREAD_PREFIX.length} + i] = 36 THEN 46 ELSE name[${UNREAD_PREFIX.length} + i]]) \o ", which it doesn't model yet")
  ELSE N("Cannot access '") \o name \o N("' before initialization")`,
};

const getUnreadCall = (id: string, key: string) =>
  `process.getBuiltinModule(${JSON.stringify(`tla-ts:unmodeled:${id}.${key}`)})`;

export const getUnreadGetter = (id: string, key: string) =>
  `get ${key}() { return ${getUnreadCall(id, key)}; }`;

export const getUnreadExport = (id: string, key: string) => {
  const local = `${UNREAD_PREFIX}${id.replaceAll("/", "$")}$${key}`;
  return `let ${local} = ${getUnreadCall(id, key)};\nexport { ${local} as ${key} };\n`;
};
