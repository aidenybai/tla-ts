import { type GeneratedDefinition, getGeneratedDefinition } from "./library";

const DEFINITIONS = String.raw`SplicedHeap(later, earlier) ==
  [size |-> IF later.size < earlier.size THEN earlier.size ELSE later.size,
   pages |-> [p \in 1..(IF Len(later.pages) < Len(earlier.pages) THEN Len(earlier.pages) ELSE Len(later.pages)) |->
     IF p * HeapPageSize <= earlier.size \/ p > Len(later.pages) THEN earlier.pages[p]
     ELSE IF (p - 1) * HeapPageSize >= earlier.size THEN later.pages[p]
     ELSE LET kept == earlier.size - (p - 1) * HeapPageSize
          IN SubSeq(earlier.pages[p], 1, kept) \o SubSeq(later.pages[p], kept + 1, Len(later.pages[p]))]]
Spliced(later, earlier) ==
  LET envs == SplicedHeap(later.envs, earlier.envs) IN
  [earlier EXCEPT !.objs = SplicedHeap(later.objs, earlier.objs), !.envs = envs, !.envsHeld = envs.size,
                  !.syms = later.syms, !.privateCount = later.privateCount, !.symbolRegistry = later.symbolRegistry]
MarkedState(s, mark) == O(s, mark).slots.marked
StateMark(s) == LET a == Alloc(s, MakeObject(Null, "ordinary", [marked |-> HoldEnvs(s)])) IN Ok(a.s, a.v)
StateAt(s, mark, f) ==
  LET r == Call(Spliced(s, MarkedState(s, mark)), f, Undefined, <<>>)
  IN IF IsExiting(r.s) THEN r ELSE [r EXCEPT !.s = Spliced(r.s, s)]
StateChanged(s, mark, v) ==
  LET marked == MarkedState(s, mark) IN v.id <= marked.objs.size /\ O(marked, v) # O(s, v)
FrameCells(s, listed) ==
  LET list == Val(CreateListFromArrayLike(s, listed, "all"))[1]
      cells == Val(CreateListFromArrayLike(s, list, "all")) IN
  {LET cell == Val(CreateListFromArrayLike(s, cells[i], "all")) IN <<cell[1], cell[2]>> : i \in DOMAIN cells}
FrameHeld(s, listed) == Range(Val(CreateListFromArrayLike(s, Val(CreateListFromArrayLike(s, listed, "all"))[2], "all")))
FrameWhole(s, cells, held) ==
  {v \in {LET o == O(s, cell[1]) IN IF HasProp(o, cell[2]) THEN o.props[PropBucket(cell[2])][cell[2]].value ELSE Undefined : cell \in cells} \cup held :
     IsObject(v) /\ O(s, v).class \in {"array", "map", "set"}}
FrameKeys(o) == {o.keys[i] : i \in DOMAIN o.keys} \cup {OwnIndexKeys(o)[i] : i \in DOMAIN OwnIndexKeys(o)}
FrameObjectKept(o, after, v, cells) ==
  \/ o = after
  \/ o.class = "builtin" /\ o.slots.id # <<"Class", "default">>
  \/ /\ [after EXCEPT !.props = o.props, !.keys = o.keys] = o
     /\ \A k \in FrameKeys(o) \cup FrameKeys(after) :
          \/ <<v, k>> \in cells
          \/ HasProp(o, k) /\ HasProp(after, k) /\ o.props[PropBucket(k)][k] = after.props[PropBucket(k)][k]
FrameNames(s, list) == {name.value : name \in Range(Val(CreateListFromArrayLike(s, list, "all")))}
FrameEnvironmentKept(e, after, names) ==
  \/ e = after
  \/ e.kind \in {"object", "global"}
  \/ \A name \in DOMAIN after.b :
       name \in names \/ (Len(name) > 4 /\ SubSeq(name, 1, 1) = <<36>>) \/ (name \in DOMAIN e.b /\ e.b[name] = after.b[name])
IsMark(o) == "marked" \in DOMAIN o.slots
StateFrame(s, before, after, list, names) ==
  LET old == MarkedState(s, before)
      new == MarkedState(s, after)
      cells == FrameCells(s, list)
      replaced == {cell \in cells : cell[1].id <= old.objs.size /\ FrameWhole(old, {cell}, {}) # {}}
      whole == FrameWhole(old, replaced, FrameHeld(s, list)) \cup FrameWhole(new, replaced, {})
      named == FrameNames(s, names)
  IN /\ \A i \in 1..old.objs.size :
          IsMark(HeapGet(old.objs, i)) \/ HeapGet(old.objs, i) = HeapGet(new.objs, i) \/ Obj(i) \in whole \/ FrameObjectKept(HeapGet(old.objs, i), HeapGet(new.objs, i), Obj(i), cells)
     /\ \A i \in 1..old.envs.size :
          HeapGet(old.envs, i) = HeapGet(new.envs, i) \/ FrameEnvironmentKept(HeapGet(old.envs, i), HeapGet(new.envs, i), named)
ReplaceCall(s, f, g) ==
  IF ~IsCallable(s, f) THEN Assert(FALSE, "TLA.assumes takes a function") ELSE
  LET a == Alloc(s, O(s, f)) IN Ok(SetO(a.s, f, [O(s, f) EXCEPT !.class = "function", !.slots = O(s, g).slots]), a.v)
ChangedCall(s, mark, v) ==
  LET o == O(s, v)
      changed == Bool(StateChanged(s, mark, v))
      isPlain == o.proto = Null \/ o.proto.id <= Len(Intrinsics)
  IN IF isPlain /\ o.class # "proxy" THEN Ok(s, changed) ELSE
     CreateArrayFromList(s, <<changed, IF isPlain THEN Undefined ELSE o.proto>> \o
       (IF o.class = "proxy" THEN SelectSeq(<<o.slots.target, o.slots.handler>>, LAMBDA part : part # Null) ELSE <<>>))
PrivateCall(s, v) ==
  CreateArrayFromList(s, ConcatMap(O(s, v).privs, LAMBDA e : IF e.kind = "field" THEN <<IntV(e.key.id), e.value>> ELSE <<>>))
ConcealCall(s, copy, v, list) ==
  LET values == Val(CreateListFromArrayLike(s, list, "all"))
      privs == O(s, v).privs
      CountTo(i) == Cardinality({j \in 1..i : privs[j].kind = "field"})
  IN Ok(SetO(s, copy, [O(s, copy) EXCEPT !.privs =
       [i \in DOMAIN privs |-> IF privs[i].kind = "field" THEN [privs[i] EXCEPT !.value = values[2 * CountTo(i)]] ELSE privs[i]]]), copy)
CloneCall(s, v) == LET a == Alloc(s, O(s, v)) IN Ok(a.s, a.v)
MetCall(s, name) == Ok(s, Undefined)
MarkCall(s, m, args) ==
  CASE m = "mark" -> StateMark(s)
    [] m = "at" -> StateAt(s, Arg(args, 1), Arg(args, 2))
    [] m = "changed" -> ChangedCall(s, Arg(args, 1), Arg(args, 2))
    [] m = "frame" -> Ok(s, Bool(StateFrame(s, Arg(args, 1), Arg(args, 2), Arg(args, 3), Arg(args, 4))))
    [] m = "replace" -> ReplaceCall(s, Arg(args, 1), Arg(args, 2))
    [] m = "private" -> PrivateCall(s, Arg(args, 1))
    [] m = "conceal" -> ConcealCall(s, Arg(args, 1), Arg(args, 2), Arg(args, 3))
    [] m = "clone" -> CloneCall(s, Arg(args, 1))
    [] m = "refuse" -> Assert(FALSE, "tla-ts can't check " \o UnitsText(Arg(args, 1).value))
    [] m = "met" -> MetCall(s, Arg(args, 1))
    [] m = "fail" -> Assert(FALSE, UnitsText(Arg(args, 1).value))`;

export const STATE_MARK_DEFINITIONS: GeneratedDefinition[] =
  DEFINITIONS.split(/\n(?=[A-Z])/).map(getGeneratedDefinition);
