import { getProcessExports } from "../host-env";
import { UNREAD_MEMBER } from "./unread-exports";
import { getUnitsOf } from "./units";

const getBoolean = (value: boolean | undefined) => (value === true ? "TRUE" : "FALSE");

const getMembers = (owner: object, keys: readonly string[]) =>
  `<<${keys
    .map((key) => {
      const descriptor = Object.getOwnPropertyDescriptor(owner, key) ?? {
        writable: true,
        enumerable: true,
        configurable: true,
      };
      const isAccessor = descriptor.get !== undefined;
      return `[key |-> SV(${JSON.stringify(key)}), isAccessor |-> ${getBoolean(isAccessor)}, getter |-> ${getUnitsOf(descriptor.get?.name ?? "")}, isWritable |-> ${getBoolean(isAccessor ? descriptor.set !== undefined : descriptor.writable)}, isEnumerable |-> ${getBoolean(descriptor.enumerable)}, isConfigurable |-> ${getBoolean(descriptor.configurable)}]`;
    })
    .join(", ")}>>`;

export const MEMBER_DEFINITIONS = [
  {
    name: "DescribeMember",
    arity: 4,
    text: String.raw`DescribeMember(s, own, m, name) ==
  LET label == N("${UNREAD_MEMBER}") \o name \o <<46>> \o m.key.value
  IN IF m.isAccessor
     THEN LET get == HostMethod(s, m.getter, 0, FALSE, label, IF own = Absent THEN "hostStop" ELSE "hostGlobal", IF own = Absent THEN label ELSE own.value)
              set == IF m.isWritable THEN HostFunction(get.s, label) ELSE Ok(get.s, Undefined)
          IN [s |-> set.s, d |-> AccessorDesc(Val(get), Val(set), m.isEnumerable, m.isConfigurable)]
     ELSE IF own # Absent THEN [s |-> s, d |-> DataDesc(own.value, m.isWritable, m.isEnumerable, m.isConfigurable)]
     ELSE LET stop == CreateBuiltinFunction(s, <<"Module", "hostStop">>, 0, <<>>, label)
          IN [s |-> stop.s, d |-> AccessorDesc(Val(stop), IF m.isWritable THEN Val(stop) ELSE Undefined, m.isEnumerable, m.isConfigurable)]`,
  },
  {
    name: "DescribeMembers",
    arity: 5,
    text: String.raw`DescribeMembers(s, own, made, members, name) ==
  IF members = <<>> THEN [s |-> s, o |-> made] ELSE
  LET described == DescribeMember(s, OrdinaryGetOwnProperty(own, Head(members).key), Head(members), name)
  IN DescribeMembers(described.s, own, PutProp(made, Head(members).key, described.d), Tail(members), name)`,
  },
  {
    name: "DescribeModule",
    arity: 6,
    text: String.raw`DescribeModule(s, proxy, name, members, inherited, prototype) ==
  LET target == O(s, proxy).slots.target
      handler == O(s, proxy).slots.handler
      described == DescribeMembers(s, O(s, target), MakeObject(inherited, "ordinary", O(s, target).slots), members, name)
      withKeys == CreateDataProperty(SetO(described.s, target, described.o), handler, SV("ownKeys"), Undefined)
      withDescriptor == CreateDataProperty(withKeys.s, handler, SV("getOwnPropertyDescriptor"), Undefined)
      withHas == CreateDataProperty(withDescriptor.s, handler, SV("has"), Undefined)
  IN CreateDataProperty(withHas.s, handler, SV("getPrototypeOf"), prototype).s`,
  },
];

const getProcessKeys = (isCommonJsEntry: boolean) => [
  ...getProcessExports(false),
  ...(isCommonJsEntry ? ["mainModule"] : []),
];

export const getProcessDefinition = (isCommonJsEntry: boolean) => ({
  name: "ProcessSetup",
  arity: 1,
  text: String.raw`ProcessSetup(host) ==
  LET global == OrdinaryGetOwnProperty(O(host.s, Intrinsic(host.s, "GlobalObject")), SV("process")) IN
  IF IsAbrupt(host) \/ global = Absent THEN host ELSE
  LET proxy == O(host.s, global.get).slots.data
      target == O(host.s, proxy).slots.target
      featuresTarget == OrdinaryObjectCreate(host.s, Null)
      features == StoppingProxy(featuresTarget.s, Val(featuresTarget), N("process.features"), <<>>)
      prototypeTarget == OrdinaryObjectCreate(features.s, Null)
      prototype == StoppingProxy(prototypeTarget.s, Val(prototypeTarget), N("process"), <<>>)
      inheritedTarget == OrdinaryObjectCreate(prototype.s, Intrinsic(prototype.s, "ObjectPrototype"))
      inherited == DefineDataProperties(inheritedTarget.s, Val(inheritedTarget), <<${Object.getOwnPropertyNames(
        Object.getPrototypeOf(Object.getPrototypeOf(process)),
      )
        .map((key) => `<<${getUnitsOf(key)}, Undefined>>`)
        .join(", ")}>>)
      getPrototype == CreateBuiltinFunction(inherited.s, <<"Module", "hostGlobal">>, 0, <<>>, Val(prototype))
      shapeMode == NewSymbol(getPrototype.s, SV("shapeMode"))
      kCapture == NewSymbol(shapeMode.s, SV("kCapture"))
      known == DefineDataProperties(kCapture.s, target, <<<<N("domain"), Null>>, <<N("argv0"), Str(${getUnitsOf(process.argv0)})>>, <<N("features"), Val(features)>>>>)
      withShapeMode == CreateDataProperty(known.s, target, shapeMode.v, False)
      withCapture == CreateDataProperty(withShapeMode.s, target, kCapture.v, False)
      withTag == CreateDataProperty(withCapture.s, target, SymToStringTag, SV("process"))
      Hidden(key, isEnumerable) == [key |-> key, isAccessor |-> FALSE, getter |-> <<>>, isWritable |-> TRUE, isEnumerable |-> isEnumerable, isConfigurable |-> isEnumerable]
      members == ${getMembers(process, getProcessKeys(isCommonJsEntry))} \o <<Hidden(shapeMode.v, TRUE), Hidden(kCapture.v, TRUE), Hidden(SymToStringTag, FALSE)>>
  IN Ok(DescribeModule(withTag.s, proxy, N("process"), members, Val(inheritedTarget), Val(getPrototype)), Val(host))`,
});

export const getAsyncHooksDefinition = () => {
  const hooks: object = process.getBuiltinModule("node:async_hooks");
  return {
    name: "AsyncHooksSetup",
    arity: 1,
    text: String.raw`AsyncHooksSetup(host) ==
  IF IsAbrupt(host) THEN host ELSE
  LET hooks == AsyncHooksModule(host.s)
      open == CreateDataProperty(hooks.s, O(hooks.s, Val(hooks)).slots.handler, SV("get"), Undefined)
  IN Ok(DescribeModule(open.s, Val(hooks), N("async_hooks"), ${getMembers(hooks, Object.keys(hooks))}, Intrinsic(open.s, "ObjectPrototype"), Undefined), Val(host))`,
  };
};
