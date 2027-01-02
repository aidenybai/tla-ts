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

export const UNREAD_MEMBER = "tla-ts:unread:";

export const getUnreadDescriptor = (id: string, keys: readonly string[]) =>
  `if (${JSON.stringify(keys)}.includes(key)) {
    const stop = process.getBuiltinModule("${UNREAD_MEMBER}${id}." + key);
    return { get: stop, set: stop, enumerable: true, configurable: true };
  }`;

export const hasUnreadDescriptor = (text: string) =>
  text.includes(`getBuiltinModule("${UNREAD_MEMBER}`);

export const UNREAD_MEMBER_BUILTINS = String.raw`  IF id = <<"Module", "getBuiltinModule">> /\ IsUnreadName(HookName(s, args)) THEN CreateBuiltinFunction(s, <<"Module", "hostStop">>, 0, <<>>, HookName(s, args)) ELSE`;

export const UNREAD_MEMBER_CONFIG = [
  "CONSTANT HostStop <- HostMemberStop",
  "CONSTANT FromPropertyDescriptor <- FromUnreadDescriptor",
  "CONSTANT LookupAccessor <- LookupReadAccessor",
  "CONSTANT OrdinaryDefineOwnProperty <- DefineReadProperty",
];

export const UNREAD_MEMBER_DEFINITIONS = [
  {
    name: "IsUnreadName",
    arity: 1,
    text: String.raw`IsUnreadName(name) == Len(name) > ${UNREAD_MEMBER.length} /\ SubSeq(name, 1, ${UNREAD_MEMBER.length}) = N("${UNREAD_MEMBER}")`,
  },
  {
    name: "HostMemberStop",
    arity: 1,
    text: String.raw`HostMemberStop(name) ==
  IF IsUnreadName(name)
  THEN Assert(FALSE, "tla-ts can't run Node's " \o UnitsText(SubSeq(name, ${UNREAD_MEMBER.length + 1}, Len(name))) \o ", which it doesn't model yet")
  ELSE Assert(FALSE, "tla-ts can't run the host's " \o UnitsText(name) \o ", which JS.tla leaves out")`,
  },
  {
    name: "IsUnreadMember",
    arity: 2,
    text: String.raw`IsUnreadMember(s, d) ==
  d # Absent /\ d.get # Absent /\ IsBuiltinOf(s, d.get, {<<"Module", "hostStop">>}) /\ IsUnreadName(O(s, d.get).slots.data)`,
  },
  {
    name: "FromUnreadDescriptor",
    arity: 2,
    text: String.raw`FromUnreadDescriptor(s, d) ==
  IF d = Absent THEN Ok(s, Undefined) ELSE
  LET o == OrdinaryObjectCreate(s, Intrinsic(s, "ObjectPrototype"))
      isUnread == IsUnreadMember(s, d)
      shown == IF isUnread THEN [d EXCEPT !.writable = Bool(d.set # Undefined), !.get = Absent, !.set = Absent] ELSE d
      start == IF isUnread THEN PutProp(O(o.s, Val(o)), SV("value"), AccessorDesc(d.get, d.get, TRUE, TRUE)) ELSE O(o.s, Val(o))
      fields == SelectSeq(<<"value", "writable", "get", "set", "enumerable", "configurable">>, LAMBDA f : shown[f] # Absent)
  IN Ok(SetO(o.s, Val(o), WithDataProps(start, [i \in DOMAIN fields |-> <<DescriptorKey(fields[i]), shown[fields[i]]>>])), Val(o))`,
  },
  {
    name: "LookupReadAccessor",
    arity: 4,
    text: String.raw`LookupReadAccessor(s, o, k, field) ==
  LET d == GetOwnProperty(s, o, k) IN
  IF IsAbrupt(d) THEN d
  ELSE IF Val(d) # Absent THEN Ok(d.s, IF IsAccessorDescriptor(Val(d)) /\ ~IsUnreadMember(d.s, Val(d)) THEN Val(d)[field] ELSE Undefined)
  ELSE LET p == GetPrototypeOf(d.s, o) IN
       IF IsAbrupt(p) THEN p
       ELSE IF Val(p) = Null THEN Ok(p.s, Undefined)
       ELSE LookupReadAccessor(p.s, Val(p), k, field)`,
  },
  {
    name: "DefineReadProperty",
    arity: 4,
    text: String.raw`DefineReadProperty(s, v, k, d) ==
  LET o == O(s, v)
      current == OrdinaryGetOwnProperty(o, k)
  IN IF IsUnreadMember(s, current) THEN HostStop(O(s, current.get).slots.data) ELSE
  LET r == ValidateAndApply(o, k, o.ext, d, current) IN
  Ok(IF o.class = "function" /\ r.ok THEN FunctionDefined(SetO(s, v, r.o), v, k, d, current) ELSE SetO(s, v, r.o), Bool(r.ok))`,
  },
];
