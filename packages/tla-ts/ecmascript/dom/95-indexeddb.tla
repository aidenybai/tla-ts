\* Indexed Database API 3.0 (https://w3c.github.io/IndexedDB). WebAgent's slot idb holds databases, whose
\* keys are <<origin, name>>, each [version, stores]; links, the connections that aren't closed; live, the
\* transactions that aren't finished, in the order that they were made; opens, the connection queue of each
\* key; and fresh, the transactions that the next checkpoint makes inactive.
\* A store is [id, name, path, next, records, indexes, isDeleted], where path is Null or a key path, next is
\* the key generator's current number, Absent for none and Empty past 2^53, and records are the sorted
\* [key, value]. An index is [id, name, path, isUnique, isMulti, records, isDeleted, isBuilt], whose records are
\* the sorted [key, primary]. What a script changes in a store's or index's description shows at once, and
\* what it changes in the records waits for its turn among the transaction's requests.
IdbState(s) == WebState(s).idb
SetIdb(s, idb) == SetWebState(s, [idb |-> idb])
IdbPlace(list, id) == LET found == {i \in DOMAIN list : list[i].id = id} IN IF found = {} THEN 0 ELSE CHOOSE i \in found : TRUE
IdbNamed(list, name) == LET found == {i \in DOMAIN list : ~list[i].isDeleted /\ list[i].name = name} IN IF found = {} THEN 0 ELSE CHOOSE i \in found : TRUE
IdbNames(list) == LET known == SelectSeq(list, LAMBDA x : ~x.isDeleted) IN SortCodeUnits({known[i].name : i \in DOMAIN known})
IdbNameList(s, names) == LET made == WebAlloc(s, "DOMStringList", [names |-> [i \in DOMAIN names |-> Str(names[i])]]) IN Ok(made.s, made.v)
IdbStores(s, key) == LET databases == IdbState(s).databases IN IF key \in DOMAIN databases THEN databases[key].stores ELSE <<>>
SetIdbStores(s, key, stores) == LET idb == IdbState(s) IN SetIdb(s, [idb EXCEPT !.databases[key].stores = stores])

\* Keys (§2.4), each [kind, value], and what a value that isn't a key converts to.
IdbInvalid == [kind |-> "invalid"]
IdbUntyped == [kind |-> "untyped"]
IdbIsKey(key) == key.kind \notin {"invalid", "untyped"}
IdbRanks == [number |-> 1, date |-> 2, string |-> 3, binary |-> 4, array |-> 5]
IdbCompare(a, b) ==
  CASE a.kind # b.kind -> IF IdbRanks[a.kind] > IdbRanks[b.kind] THEN 1 ELSE -1
    [] a.kind \in {"number", "date"} -> IF NumLess(a.value, b.value) THEN -1 ELSE IF NumLess(b.value, a.value) THEN 1 ELSE 0
    [] a.kind = "array" -> IdbCompareEach(a.value, b.value, 1)
    [] OTHER -> IF a.value = b.value THEN 0 ELSE IF LexLess(a.value, b.value) THEN -1 ELSE 1
IdbCompareEach(a, b, i) ==
  IF i > Len(a) THEN IF i > Len(b) THEN 0 ELSE -1 ELSE IF i > Len(b) THEN 1 ELSE
  LET order == IdbCompare(a[i], b[i]) IN IF order # 0 THEN order ELSE IdbCompareEach(a, b, i + 1)
IdbKeyOf(s, v, seen) ==
  CASE v.type = "number" -> Ok(s, IF NumIsNaN(v.value) THEN IdbInvalid ELSE [kind |-> "number", value |-> v.value])
    [] v.type = "string" -> Ok(s, [kind |-> "string", value |-> v.value])
    [] v.type # "object" -> Ok(s, IdbUntyped)
    [] v.id \in seen -> Ok(s, IdbInvalid)
    [] OTHER ->
         LET o == O(s, v)
             buffer == IF o.class = "arrayBuffer" THEN o.slots ELSE O(s, o.slots.buffer).slots
             size == LengthOfArrayLike(s, v)
         IN CASE o.class = "date" -> Ok(s, IF NumIsNaN(o.slots.data.value) THEN IdbInvalid ELSE [kind |-> "date", value |-> o.slots.data.value])
              [] WebIsSource(s, v) -> Ok(s, IF buffer.shared THEN IdbUntyped ELSE IF buffer.detached THEN IdbInvalid ELSE [kind |-> "binary", value |-> WebSourceBytes(s, v)])
              [] o.class = "array" -> IF IsAbrupt(size) THEN size ELSE IdbKeysOf(size.s, v, Val(size).value, 0, seen \cup {v.id}, <<>>)
              [] OTHER -> Ok(s, IdbUntyped)
IdbKeysOf(s, v, size, i, seen, acc) ==
  IF ~NumLess(NumFromInt(i), size) THEN Ok(s, [kind |-> "array", value |-> acc]) ELSE
  LET at == Str(NumToString(NumFromInt(i)))
      own == HasOwnProperty(s, v, at) IN IF IsAbrupt(own) THEN own ELSE IF Val(own) = False THEN Ok(own.s, IdbInvalid) ELSE
  LET item == Get(own.s, v, at) IN IF IsAbrupt(item) THEN item ELSE
  LET key == IdbKeyOf(item.s, Val(item), seen) IN IF IsAbrupt(key) THEN key ELSE IF ~IdbIsKey(Val(key)) THEN Ok(key.s, IdbInvalid) ELSE IdbKeysOf(key.s, v, size, i + 1, seen, Append(acc, Val(key)))
IdbMultiKeyOf(s, v) ==
  LET size == LengthOfArrayLike(s, v) IN
  IF (IF IsObject(v) THEN O(s, v).class # "array" ELSE TRUE) THEN IdbKeyOf(s, v, {}) ELSE IF IsAbrupt(size) THEN size ELSE IdbSomeKeysOf(size.s, v, Val(size).value, 0, <<>>)
IdbSomeKeysOf(s, v, size, i, acc) ==
  IF ~NumLess(NumFromInt(i), size) THEN Ok(s, [kind |-> "array", value |-> acc]) ELSE
  LET item == Get(s, v, Str(NumToString(NumFromInt(i))))
      key == IF IsAbrupt(item) THEN item ELSE IdbKeyOf(item.s, Val(item), {v.id})
      isKept == IF IsAbrupt(key) THEN FALSE ELSE IF ~IdbIsKey(Val(key)) THEN FALSE ELSE \A j \in DOMAIN acc : IdbCompare(acc[j], Val(key)) # 0
  IN IdbSomeKeysOf(key.s, v, size, i + 1, IF isKept THEN Append(acc, Val(key)) ELSE acc)
IdbValueOf(s, key) ==
  CASE key.kind = "number" -> [s |-> s, v |-> Num(key.value)]
    [] key.kind = "string" -> [s |-> s, v |-> Str(key.value)]
    [] key.kind = "date" -> Alloc(s, MakeObject(Intrinsic(s, "DatePrototype"), "date", [data |-> Num(key.value)]))
    [] key.kind = "binary" -> StreamBufferOf(s, key.value)
    [] OTHER ->
         LET made == WebFold(LAMBDA acc, one : LET item == IdbValueOf(acc.s, one) IN [s |-> item.s, v |-> Append(acc.v, item.v)], [s |-> s, v |-> <<>>], key.value)
             list == CreateArrayFromList(made.s, made.v)
         IN [s |-> list.s, v |-> Val(list)]
\* Converts what must be a key.
IdbNeedKey(s, v) == LET key == IdbKeyOf(s, v, {}) IN IF IsAbrupt(key) THEN key ELSE IF IdbIsKey(Val(key)) THEN key ELSE WebThrow(key.s, "DataError")

\* Key paths (§2.5), Null or [kind, value] of a string's units or of a list of them.
IdbPathOf(v) == CASE v = Null -> Null [] v.type = "sequence" -> [kind |-> "list", value |-> [i \in DOMAIN v.items |-> v.items[i].value]] [] OTHER -> [kind |-> "string", value |-> v.value]
IdbIsIdentifier(units) ==
  LET points == WebCodePoints(units) IN IF points = <<>> THEN FALSE ELSE \A i \in DOMAIN points : RxIsIdentifierChar(points[i], i = 1)
IdbIsPathText(units) == IF units = <<>> THEN TRUE ELSE LET parts == WebSplitOn(units, 46) IN \A i \in DOMAIN parts : IdbIsIdentifier(parts[i])
IdbIsPath(path) == IF path.kind = "string" THEN IdbIsPathText(path.value) ELSE path.value # <<>> /\ \A i \in DOMAIN path.value : IdbIsPathText(path.value[i])
\* The value at a key path of a clone, Absent for a failure.
IdbEvaluate(s, v, path) ==
  IF path.kind = "string" THEN IF path.value = <<>> THEN Ok(s, v) ELSE IdbWalk(s, v, WebSplitOn(path.value, 46)) ELSE IdbEvaluateEach(s, v, path.value, <<>>)
IdbEvaluateEach(s, v, paths, acc) ==
  IF paths = <<>> THEN CreateArrayFromList(s, acc) ELSE
  LET r == IdbEvaluate(s, v, [kind |-> "string", value |-> Head(paths)]) IN IF IsAbrupt(r) THEN r ELSE IF Val(r) = Absent THEN r ELSE IdbEvaluateEach(r.s, v, Tail(paths), Append(acc, Val(r)))
IdbWalk(s, v, parts) ==
  IF parts = <<>> THEN Ok(s, v) ELSE
  LET part == Head(parts)
      isBlob == WebIs(s, v, "Blob")
      isFile == WebIs(s, v, "File")
      isLength == part = N("length")
      own == HasOwnProperty(s, v, Str(part))
      read == Get(own.s, v, Str(part))
      r == CASE v.type = "string" /\ isLength -> Ok(s, IntV(Len(v.value)))
             [] isBlob /\ part = N("size") -> Blob_get_size(s, v)
             [] isBlob /\ part = N("type") -> Blob_get_type(s, v)
             [] isFile /\ part = N("name") -> File_get_name(s, v)
             [] isFile /\ part = N("lastModified") -> File_get_lastModified(s, v)
             [] ~IsObject(v) -> Ok(s, Absent)
             [] IsAbrupt(own) -> own
             [] Val(own) = False -> Ok(own.s, Absent)
             [] IsAbrupt(read) -> read
             [] Val(read) = Undefined -> Ok(read.s, Absent)
             [] OTHER -> read
  IN IF IsAbrupt(r) THEN r ELSE IF Val(r) = Absent THEN r ELSE IdbWalk(r.s, Val(r), Tail(parts))
\* The key at a key path: a key, IdbInvalid, or Absent for a failure.
IdbExtract(s, v, path, isMulti) ==
  LET found == IdbEvaluate(s, v, path) IN IF IsAbrupt(found) THEN found ELSE IF Val(found) = Absent THEN found ELSE
  LET key == IF isMulti THEN IdbMultiKeyOf(found.s, Val(found)) ELSE IdbKeyOf(found.s, Val(found), {}) IN
  IF IsAbrupt(key) THEN key ELSE Ok(key.s, IF IdbIsKey(Val(key)) THEN Val(key) ELSE IdbInvalid)
IdbCanInject(s, v, parts) ==
  IF ~IsObject(v) THEN FALSE ELSE IF Len(parts) = 1 THEN TRUE ELSE
  LET own == HasOwnProperty(s, v, Str(parts[1])) IN IF Val(own) = False THEN TRUE ELSE IdbCanInject(s, Val(Get(s, v, Str(parts[1]))), Tail(parts))
IdbInject(s, v, parts, value) ==
  LET at == Str(parts[1])
      own == HasOwnProperty(s, v, at)
      inner == OrdinaryObjectCreate(s, Intrinsic(s, "ObjectPrototype"))
      s1 == IF Val(own) = True THEN s ELSE CreateDataProperty(inner.s, v, at, Val(inner)).s
  IN IF Len(parts) = 1 THEN CreateDataProperty(s, v, at, value).s ELSE IdbInject(s1, Val(Get(s1, v, at)), Tail(parts), value)
IdbPathValue(s, this, path) ==
  LET made == CreateArrayFromList(s, [i \in DOMAIN path.value |-> Str(path.value[i])])
      known == WebSlotOr(s, this, "pathArray", Null)
  IN CASE path = Null -> Ok(s, Null) [] path.kind = "string" -> Ok(s, Str(path.value)) [] known # Null -> Ok(s, known)
       [] OTHER -> Ok(SetSlots(made.s, this, [pathArray |-> Val(made)]), Val(made))

\* How many of the sorted records come before a point: before all records of a key, or after them where isAfter, and among those of
\* the key before or after the primary key that a point may have.
IdbRank(records, key, primary, isAfter) == IdbRankIn(records, key, primary, isAfter, 0, Len(records))
IdbRankIn(records, key, primary, isAfter, low, high) ==
  IF low = high THEN low ELSE
  LET middle == (low + high + 1) \div 2
      first == IdbCompare(records[middle].key, key)
      order == IF first # 0 \/ primary = Absent THEN first ELSE IdbCompare(records[middle].primary, primary)
  IN IF order < 0 \/ (order = 0 /\ isAfter) THEN IdbRankIn(records, key, primary, isAfter, middle, high) ELSE IdbRankIn(records, key, primary, isAfter, low, middle - 1)
IdbInsert(records, at, record) == IF at = Len(records) THEN Append(records, record) ELSE Append(SubSeq(records, 1, at), record) \o SubSeq(records, at + 1, Len(records))
IdbHas(records, key) == IdbRank(records, key, Absent, FALSE) < IdbRank(records, key, Absent, TRUE)

\* Key ranges (§2.9), each [lower, upper, isLowerOpen, isUpperOpen] with Absent for no bound.
IdbAnything == [lower |-> Absent, upper |-> Absent, isLowerOpen |-> TRUE, isUpperOpen |-> TRUE]
IdbOnly(key) == [lower |-> key, upper |-> key, isLowerOpen |-> FALSE, isUpperOpen |-> FALSE]
IdbStart(records, range) == IF range.lower = Absent THEN 1 ELSE IdbRank(records, range.lower, Absent, range.isLowerOpen) + 1
IdbEnd(records, range) == IF range.upper = Absent THEN Len(records) ELSE IdbRank(records, range.upper, Absent, ~range.isUpperOpen)
IdbIsNone(v) == IF v = Absent THEN TRUE ELSE IsNullish(v)
IdbRangeOf(s, v, isNeeded) ==
  LET key == IdbNeedKey(s, v) IN
  CASE IdbIsNone(v) -> IF isNeeded THEN WebThrow(s, "DataError") ELSE Ok(s, IdbAnything)
    [] WebIs(s, v, "IDBKeyRange") -> Ok(s, Slots(s, v).range)
    [] IsAbrupt(key) -> key
    [] OTHER -> Ok(key.s, IdbOnly(Val(key)))
IdbMakeRange(s, range) == LET made == WebAlloc(s, "IDBKeyRange", [range |-> range]) IN Ok(made.s, made.v)
IDBKeyRange_only(s, this, a) == LET key == IdbNeedKey(s, a[1]) IN IF IsAbrupt(key) THEN key ELSE IdbMakeRange(key.s, IdbOnly(Val(key)))
IDBKeyRange_lowerBound(s, this, a) == LET key == IdbNeedKey(s, a[1]) IN IF IsAbrupt(key) THEN key ELSE IdbMakeRange(key.s, [IdbAnything EXCEPT !.lower = Val(key), !.isLowerOpen = a[2] = True])
IDBKeyRange_upperBound(s, this, a) == LET key == IdbNeedKey(s, a[1]) IN IF IsAbrupt(key) THEN key ELSE IdbMakeRange(key.s, [IdbAnything EXCEPT !.upper = Val(key), !.isUpperOpen = a[2] = True])
IDBKeyRange_bound(s, this, a) ==
  LET lower == IdbNeedKey(s, a[1]) IN IF IsAbrupt(lower) THEN lower ELSE
  LET upper == IdbNeedKey(lower.s, a[2]) IN IF IsAbrupt(upper) THEN upper ELSE
  LET order == IdbCompare(Val(lower), Val(upper)) IN
  IF order > 0 \/ (order = 0 /\ (a[3] = True \/ a[4] = True)) THEN WebThrow(upper.s, "DataError")
  ELSE IdbMakeRange(upper.s, [lower |-> Val(lower), upper |-> Val(upper), isLowerOpen |-> a[3] = True, isUpperOpen |-> a[4] = True])
IdbBound(s, key) == IF key = Absent THEN Ok(s, Undefined) ELSE LET made == IdbValueOf(s, key) IN Ok(made.s, made.v)
IDBKeyRange_get_lower(s, this) == IdbBound(s, Slots(s, this).range.lower)
IDBKeyRange_get_upper(s, this) == IdbBound(s, Slots(s, this).range.upper)
IDBKeyRange_get_lowerOpen(s, this) == Ok(s, Bool(Slots(s, this).range.isLowerOpen))
IDBKeyRange_get_upperOpen(s, this) == Ok(s, Bool(Slots(s, this).range.isUpperOpen))
IDBKeyRange_includes(s, this, a) ==
  LET key == IdbNeedKey(s, a[1])
      one == <<[key |-> Val(key)]>>
      range == Slots(s, this).range
  IN IF IsAbrupt(key) THEN key ELSE Ok(key.s, Bool(IdbStart(one, range) = 1 /\ IdbEnd(one, range) = 1))

\* The factory (§4.3).
WindowOrWorkerGlobalScope_get_indexedDB(s, this) == WebSame(s, this, "indexedDB", "IDBFactory", <<>>)
IDBFactory_cmp(s, this, a) ==
  LET first == IdbNeedKey(s, a[1]) IN IF IsAbrupt(first) THEN first ELSE
  LET second == IdbNeedKey(first.s, a[2]) IN IF IsAbrupt(second) THEN second ELSE Ok(second.s, IntV(IdbCompare(Val(first), Val(second))))
\* The place of a factory's databases: its origin, and its bucket after a space if it has one.
IdbOriginOf(key) == key[1] \o (IF key[2] = 0 THEN <<>> ELSE <<32>> \o IntUnits(key[2]))
IdbOrigin(s, this) == IdbOriginOf(<<LockOrigin(s, this), WebSlotOr(s, this, "bucket", 0)>>)
\* The space that a bucket's databases take, which the standard leaves open: the bytes and code units that they hold, and 8 for everything else.
IdbCost(units) == 8 + 2 * Len(units)
IdbKeyCost(key) ==
  CASE key.kind \in {"number", "date"} -> 8 [] key.kind = "array" -> WebFold(LAMBDA sum, one : sum + IdbKeyCost(one), 8, key.value) [] OTHER -> IdbCost(key.value)
IdbValueCost(v) == IF v.type = "string" THEN IdbCost(v.value) ELSE 8
IdbItemCost(record) ==
  CASE record.kind = "arrayBuffer" -> 8 + record.data.size
    [] record.kind \in {"map", "array", "object"} -> WebFold(LAMBDA sum, pair : sum + IdbValueCost(pair[1]) + IdbValueCost(pair[2]), 8, record.entries)
    [] record.kind = "set" -> WebFold(LAMBDA sum, one : sum + IdbValueCost(one), 8, record.entries)
    [] record.kind = "string" -> IdbValueCost(record.data)
    [] record.kind = "platform" -> 8 + (IF "bytes" \in DOMAIN record.slots THEN Len(record.slots.bytes) ELSE 0)
    [] OTHER -> 8
IdbStoreCost(store) ==
  LET Message(one) == WebFold(LAMBDA sum, record : sum + IdbItemCost(record), IdbValueCost(one.value), one.records)
      records == WebFold(LAMBDA sum, one : sum + IdbKeyCost(one.key) + Message(one.value), IdbCost(store.name), store.records)
      Listed(index) == WebFold(LAMBDA sum, one : sum + IdbKeyCost(one.key) + IdbKeyCost(one.primary), IdbCost(index.name), index.records)
  IN WebFold(LAMBDA sum, index : sum + Listed(index), records, store.indexes)
IdbUsage(s, key) ==
  LET databases == IdbState(s).databases
      origin == IdbOriginOf(key)
      Cost(name) == WebFold(LAMBDA sum, store : sum + IdbStoreCost(store), IdbCost(name[2]), databases[name].stores)
  IN WebFold(LAMBDA sum, name : sum + Cost(name), 0, StorageList({name \in DOMAIN databases : name[1] = origin}))
IdbIsOver(s, slots) ==
  LET buckets == WebState(s).buckets IN
  slots.mode # SV("readonly") /\ \E id \in DOMAIN buckets : IdbOriginOf(<<buckets[id].origin, id>>) = slots.key[1] /\ ~FsHasRoom(s, <<buckets[id].origin, id>>, PosZero, 0)
IDBFactory_open(s, this, a) ==
  IF (IF a[2] = Absent THEN FALSE ELSE NumLess(a[2].value, OneNum)) THEN ThrowTypeError(s)
  ELSE IdbAsk(s, this, a[1].value, [kind |-> "open", version |-> IF a[2] = Absent THEN Absent ELSE a[2].value])
IDBFactory_deleteDatabase(s, this, a) == IdbAsk(s, this, a[1].value, [kind |-> "delete", version |-> Absent])
\* A new request, whose error is Null and whose transaction is its slot tx.
IdbNewRequest(s, name, source, tx) == WebAlloc(s, name, [result |-> Undefined, error |-> Null, source |-> source, tx |-> tx, isDone |-> FALSE])
\* Adds a request to a connection queue. An entry's phase tells what it waits for, link its connection and tx its upgrade transaction.
IdbAsk(s, this, name, asked) == LET origin == IdbOrigin(s, this) IN IF origin = <<>> THEN WebThrow(s, "SecurityError") ELSE IdbQueue(s, <<origin, name>>, asked)
IdbQueue(s, key, asked) ==
  LET request == IdbNewRequest(s, "IDBOpenDBRequest", Null, Null)
      id == WebNextId(request.s)
      entry == [id |-> id.v, page |-> s.realmId, request |-> request.v, phase |-> "start", link |-> Null, tx |-> Null] @@ asked
      idb == IdbState(id.s)
      known == IF key \in DOMAIN idb.opens THEN idb.opens[key] ELSE <<>>
      s1 == SetIdb(id.s, [idb EXCEPT !.opens = (key :> Append(known, entry)) @@ @])
  IN Ok(IF known = <<>> THEN IdbTurn(s1, key) ELSE s1, request.v)
IDBFactory_databases(s, this, a) ==
  LET origin == IdbOrigin(s, this)
      databases == IdbState(s).databases
      live == IdbState(s).live
      Upgrade(key) == {i \in DOMAIN live : LET slots == Slots(s, live[i]) IN slots.key = key /\ IdbIsUpgrade(slots)}
      \* A database as it was before the upgrade that is under way, or Absent.
      Settled(key) == LET upgrades == Upgrade(key) IN IF upgrades = {} THEN databases[key] ELSE Slots(s, live[CHOOSE i \in upgrades : TRUE]).before
      names == SortCodeUnits({key[2] : key \in {one \in DOMAIN databases : one[1] = origin /\ Settled(one) # Absent}})
      Add(acc, name) == LET made == WebRecord(acc.s, <<<<SV("name"), Str(name)>>, <<SV("version"), Num(Settled(<<origin, name>>).version)>>>>) IN [s |-> made.s, v |-> Append(acc.v, made.v)]
      made == WebFold(Add, [s |-> s, v |-> <<>>], names)
      list == CreateArrayFromList(made.s, made.v)
      promise == StreamNewPromise(list.s)
  IN IF origin = <<>> THEN LockRefused(s, "SecurityError") ELSE Ok(IdbTask(promise.s, s.realmId, [kind |-> "resolve", promise |-> promise.v, value |-> Val(list)]), promise.v)
IdbTask(s, page, task) == WebInPage(s, page, LAMBDA t : WebAddTimer(t, NumFromInt(0), task)).s

\* Queues the next step of a connection queue's first entry.
IdbTurn(s, key) == LET entry == IdbState(s).opens[key][1] IN IdbTask(s, entry.page, [kind |-> "idb", step |-> "open", key |-> key, id |-> entry.id, phase |-> entry.phase])
\* Takes it up again where it waits for a connection or a transaction to end.
IdbWake(s, key) ==
  LET opens == IdbState(s).opens IN IF key \notin DOMAIN opens THEN s ELSE IF opens[key][1].phase \in {"waiting", "upgrading"} THEN IdbTurn(s, key) ELSE s
SetIdbEntry(s, key, entry) == LET idb == IdbState(s) IN SetIdb(s, [idb EXCEPT !.opens[key][1] = entry])
\* The connections to a database but one.
IdbOthers(s, key, link) == SelectSeq(IdbState(s).links, LAMBDA x : x # link /\ Slots(s, x).key = key)
IdbRunOpen(s, task) ==
  LET key == task.key
      idb == IdbState(s)
      entry == idb.opens[key][1]
      isCurrent == IF key \in DOMAIN idb.opens THEN entry.id = task.id /\ entry.phase = task.phase ELSE FALSE
      isKnown == key \in DOMAIN idb.databases
      held == IF isKnown THEN idb.databases[key].version ELSE NumFromInt(0)
      version == IF entry.version # Absent THEN entry.version ELSE IF isKnown THEN held ELSE OneNum
      others == IdbOthers(s, key, entry.link)
      Tell(state, kind, target, page) == IdbTask(state, page, [kind |-> "idb", step |-> "change", type |-> kind, target |-> target, old |-> held, new |-> IF entry.kind = "open" THEN Num(version) ELSE Null])
      Ask(state, list) ==
        LET told == WebFold(LAMBDA t, x : IF Slots(t, x).isPending THEN t ELSE Tell(t, N("versionchange"), x, Slots(t, x).page), state, list)
            s1 == SetIdbEntry(told, key, [IdbState(told).opens[key][1] EXCEPT !.phase = "asked"])
        IN IdbTurn(s1, key)
      made == WebAlloc(s, "IDBDatabase", [key |-> key, version |-> version, names |-> IF isKnown THEN IdbNames(idb.databases[key].stores) ELSE <<>>, isPending |-> FALSE, isClosed |-> FALSE, upgrade |-> Null, page |-> entry.page])
      linked == SetIdb(made.s, [idb EXCEPT !.links = Append(@, made.v), !.opens[key][1].link = made.v])
      change == WebCreateEvent(SetIdbEntry(s, key, [entry EXCEPT !.phase = "waiting"]), "IDBVersionChangeEvent", N("blocked"), [oldVersion |-> Num(held), newVersion |-> IF entry.kind = "open" THEN Num(version) ELSE Null])
      blocked == WebDispatch(change.s, change.v, entry.request, FALSE).s
      Refuse(state, name) == LET e == WebException(state, name, WebExceptionNames[name]) IN IdbAnswer(e.s, key, entry, [error |-> e.v])
      ended == Slots(s, entry.tx)
      closed == Slots(s, entry.link).isClosed
  IN CASE ~isCurrent -> s
       [] entry.phase = "start" /\ entry.kind = "delete" -> IF ~isKnown THEN IdbAnswer(s, key, entry, [old |-> held]) ELSE IF others = <<>> THEN IdbProceed(s, key, entry, held, version) ELSE Ask(s, others)
       [] entry.phase = "start" ->
            IF NumLess(version, held) THEN Refuse(s, "VersionError")
            ELSE IF ~NumLess(held, version) THEN IdbAnswer(linked, key, entry, [result |-> made.v])
            ELSE IF others = <<>> THEN IdbProceed(linked, key, IdbState(linked).opens[key][1], held, version) ELSE Ask(linked, others)
       [] entry.phase \in {"asked", "waiting"} /\ others = <<>> -> IdbProceed(s, key, entry, held, version)
       [] entry.phase = "asked" -> IdbWake(blocked, key)
       [] entry.phase = "waiting" -> s
       [] ended.state # "finished" \/ Slots(s, entry.link).upgrade # Null -> s
       [] closed \/ ended.isAborted -> Refuse(IdbCloseLink(s, entry.link), "AbortError")
       [] OTHER -> IdbAnswer(s, key, entry, [result |-> entry.link])
\* Upgrades (§5.7) or deletes a database that no other connection has.
IdbProceed(s, key, entry, held, version) ==
  LET idb == IdbState(s)
      request == entry.request
      isKnown == key \in DOMAIN idb.databases
      before == IF isKnown THEN idb.databases[key] ELSE Absent
      kept == [version |-> version, stores |-> IF isKnown THEN before.stores ELSE <<>>]
      tx == IdbNewTransaction(SetIdb(s, [idb EXCEPT !.databases = (key :> kept) @@ @]), entry.link, SV("versionchange"), {}, <<>>, SV("default"))
      s1 == SetIdbEntry(SetSlots(SetSlots(tx.s, tx.v, [before |-> before, isBegun |-> TRUE, opening |-> request, state |-> "active"]), entry.link, [upgrade |-> tx.v]), key, [entry EXCEPT !.phase = "upgrading", !.tx = tx.v])
      s2 == SetSlots(s1, request, [result |-> entry.link, tx |-> tx.v, isDone |-> TRUE, error |-> Null])
      fired == IdbFire(s2, request, "IDBVersionChangeEvent", N("upgradeneeded"), [oldVersion |-> Num(held), newVersion |-> Num(version)])
      gone == SetIdb(s, [idb EXCEPT !.databases = [one \in DOMAIN @ \ {key} |-> @[one]]])
  IN IF entry.kind = "delete" THEN IdbAnswer(gone, key, entry, [old |-> held]) ELSE IdbAfter(fired, tx.v, Null)
\* Ends a queue's first entry, starts the next and fires the event that tells the script: how has result, error or old.
IdbAnswer(s, key, entry, how) ==
  LET idb == IdbState(s)
      rest == Tail(idb.opens[key])
      s1 == IF rest = <<>> THEN SetIdb(s, [idb EXCEPT !.opens = [one \in DOMAIN @ \ {key} |-> @[one]]]) ELSE IdbTurn(SetIdb(s, [idb EXCEPT !.opens[key] = rest]), key)
      request == entry.request
      s2 == SetSlots(s1, request, [isDone |-> TRUE, result |-> WebFieldOr(how, "result", Undefined), error |-> WebFieldOr(how, "error", Null)])
  IN CASE "error" \in DOMAIN how -> WebFireWith(s2, request, "Event", N("error"), [bubbles |-> True, cancelable |-> True]).s
       [] "old" \in DOMAIN how -> WebFireWith(s2, request, "IDBVersionChangeEvent", N("success"), [oldVersion |-> Num(how.old), newVersion |-> Null]).s
       [] OTHER -> WebFire(s2, request, N("success")).s
\* Fires an event and tells whether a listener threw and whether the event was canceled.
IdbFire(s, target, interface, type, fields) ==
  LET event == WebCreateEvent(s, interface, type, fields)
      s1 == WebDispatch(event.s, event.v, target, FALSE).s
      slots == Slots(s1, event.v)
  IN [s |-> s1, didThrow |-> WebFieldOr(slots, "didThrow", FALSE), isCanceled |-> slots.isCanceled]
\* The parent of an event's target that isn't a node.
IdbParent(s, target) ==
  LET slots == Slots(s, target) IN
  IF "iface" \notin DOMAIN slots THEN Null ELSE IF slots.iface = "IDBRequest" THEN slots.tx ELSE IF slots.iface = "IDBTransaction" THEN slots.db ELSE Null

\* Closing a connection (§5.2): it's closed when its last transaction ends.
IdbCloseLink(s, link) ==
  LET s1 == SetSlots(s, link, [isPending |-> TRUE])
      idb == IdbState(s1)
      key == Slots(s, link).key
      isBusy == \E i \in DOMAIN idb.live : Slots(s, idb.live[i]).db = link
  IN IF isBusy THEN s1 ELSE IF Slots(s, link).isClosed THEN s
     ELSE IdbWake(SetIdb(SetSlots(s1, link, [isClosed |-> TRUE]), [idb EXCEPT !.links = SelectSeq(@, LAMBDA x : x # link)]), key)
\* The end of a page, which closes its connections and gives up its requests.
IdbLeave(s, page) ==
  LET idb == IdbState(s)
      mine == SelectSeq(idb.links, LAMBDA x : Slots(s, x).page = page)
      End(state, link) ==
        LET busy == SelectSeq(IdbState(state).live, LAMBDA x : Slots(state, x).db = link)
        IN IdbCloseLink(WebFold(LAMBDA t, x : IdbAbort(t, x, Null), state, busy), link)
      s1 == WebFold(End, s, mine)
      opens == IdbState(s1).opens
      left == [key \in DOMAIN opens |-> SelectSeq(opens[key], LAMBDA x : x.page # page)]
      keys == {key \in DOMAIN opens : left[key] # <<>>}
      moved == SetToSeqFrom({key \in keys : left[key][1] # opens[key][1]}, <<>>)
      s2 == SetIdb(s1, [IdbState(s1) EXCEPT !.opens = [key \in keys |-> left[key]]])
  IN IF mine = <<>> /\ opens = <<>> THEN s ELSE WebFold(IdbTurn, s2, moved)

\* Transactions (§2.7). A transaction's slot queue holds its requests that aren't done, each an operation with its request, or Null for
\* the building of an index; before is what an abort restores, and final its stores as they were when it finished.
IdbNewTransaction(s, link, mode, scope, names, durability) ==
  LET made == WebAlloc(s, "IDBTransaction", [db |-> link, key |-> Slots(s, link).key, mode |-> mode, scope |-> scope, names |-> names, durability |-> durability, state |-> "active",
                                             queue |-> <<>>, before |-> Absent, isBegun |-> FALSE, isWaiting |-> FALSE, isAborted |-> FALSE, error |-> Null, final |-> Absent, handles |-> <<>>, opening |-> Null])
      idb == IdbState(made.s)
  IN [s |-> SetIdb(made.s, [idb EXCEPT !.live = Append(@, made.v)]), v |-> made.v]
IdbIsUpgrade(slots) == slots.mode = SV("versionchange")
IdbMayRun(s, tx) ==
  LET live == IdbState(s).live
      slots == Slots(s, tx)
      place == CHOOSE i \in DOMAIN live : live[i] = tx
      Blocks(other) == other.key = slots.key /\ (slots.mode # SV("readonly") \/ other.mode # SV("readonly")) /\ other.scope \cap slots.scope # {}
  IN \A i \in 1..(place - 1) : ~Blocks(Slots(s, live[i]))
\* Queues a transaction's next step where one can run. A step takes a millisecond, so that a script that always asks for another
\* lets the page's timers run.
IdbKick(s, tx) ==
  LET slots == Slots(s, tx) IN
  IF slots.state = "finished" \/ slots.isWaiting THEN s ELSE IF ~IdbMayRun(s, tx) THEN s
  ELSE WebInPage(SetSlots(s, tx, [isWaiting |-> TRUE]), Slots(s, slots.db).page, LAMBDA t : WebAddTimer(t, NumFromInt(1), [kind |-> "idb", step |-> "transaction", tx |-> tx])).s
\* Makes the transactions that a script made inactive once it's done.
IdbRest(s) ==
  LET idb == IdbState(s) IN
  IF idb.fresh = <<>> THEN s
  ELSE WebFold(LAMBDA t, x : IF Slots(t, x).state = "active" THEN SetSlots(t, x, [state |-> "inactive"]) ELSE t, SetIdb(s, [idb EXCEPT !.fresh = <<>>]), idb.fresh)
IdbRun(s, task) ==
  CASE task.step = "open" -> IdbRunOpen(s, task)
    [] task.step = "transaction" -> IdbStep(SetSlots(s, task.tx, [isWaiting |-> FALSE]), task.tx)
    [] task.step = "change" ->
         IF Slots(s, task.target).isPending THEN s ELSE WebFireWith(s, task.target, "IDBVersionChangeEvent", task.type, [oldVersion |-> Num(task.old), newVersion |-> task.new]).s
    [] task.step = "failed" ->
         LET e == WebException(s, "AbortError", N("The transaction was aborted, so the request cannot be fulfilled.")) IN
         WebFireWith(SetSlots(e.s, task.request, [isDone |-> TRUE, result |-> Undefined, error |-> e.v]), task.request, "Event", N("error"), [bubbles |-> True, cancelable |-> True]).s
    [] task.step = "aborted" ->
         LET slots == Slots(s, task.tx)
             s1 == IF IdbIsUpgrade(slots) THEN SetSlots(s, slots.db, [upgrade |-> Null]) ELSE s
             fired == WebFireWith(s1, task.tx, "Event", N("abort"), [bubbles |-> True]).s
             s2 == IF IdbIsUpgrade(slots) THEN SetSlots(fired, slots.opening, [tx |-> Null, result |-> Undefined, isDone |-> FALSE]) ELSE fired
         IN IdbWake(s2, slots.key)
\* Performs the transaction's next request (§5.6), or commits it (§5.4) where none is left.
IdbStep(s, tx) ==
  LET slots == Slots(s, tx)
      entry == Head(slots.queue)
      stores == IdbStores(s, slots.key)
      begun == IF slots.isBegun THEN s ELSE SetSlots(s, tx, [isBegun |-> TRUE, before |-> SelectSeq(stores, LAMBDA x : x.id \in slots.scope)])
      r == IdbPerform(begun, slots.key, entry)
      failure == WebException(r.s, r.error, WebExceptionNames[r.error])
      isFailed == r.error # "none"
      s1 == SetSlots(IF isFailed THEN failure.s ELSE r.s, tx, [queue |-> Tail(slots.queue), state |-> IF slots.state = "inactive" THEN "active" ELSE slots.state])
      s2 == SetSlots(s1, entry.request, [isDone |-> TRUE, result |-> IF isFailed THEN Undefined ELSE r.v, error |-> IF isFailed THEN failure.v ELSE Null])
      fired == IF isFailed THEN IdbFire(s2, entry.request, "Event", N("error"), [bubbles |-> True, cancelable |-> True]) ELSE IdbFire(s2, entry.request, "Event", N("success"), <<>>)
  IN CASE slots.state = "finished" -> s
       [] slots.queue = <<>> -> IdbFinish(s, tx)
       [] isFailed /\ (entry.request = Null \/ slots.state = "committing") -> IdbAbort(failure.s, tx, failure.v)
       [] entry.request = Null -> IdbKick(SetSlots(r.s, tx, [queue |-> Tail(slots.queue)]), tx)
       [] OTHER -> IdbAfter(fired, tx, IF isFailed THEN failure.v ELSE Null)
\* What follows an event of a transaction (§5.9 and §5.10).
IdbAfter(fired, tx, failure) ==
  LET slots == Slots(fired.s, tx)
      s1 == SetSlots(fired.s, tx, [state |-> "inactive"])
      e == WebException(s1, "AbortError", N("Uncaught exception in event handler."))
  IN CASE slots.state # "active" -> IdbKick(fired.s, tx)
       [] fired.didThrow -> IdbAbort(e.s, tx, e.v)
       [] failure # Null /\ ~fired.isCanceled -> IdbAbort(s1, tx, failure)
       [] slots.queue = <<>> -> IdbKick(SetSlots(s1, tx, [state |-> "committing"]), tx)
       [] OTHER -> IdbKick(s1, tx)
\* Takes a finished transaction off, whose stores are final, and lets others go on.
IdbRelease(s, tx, final) ==
  LET idb == IdbState(s)
      s1 == SetSlots(SetIdb(s, [idb EXCEPT !.live = SelectSeq(@, LAMBDA x : x # tx)]), tx, [state |-> "finished", final |-> final, queue |-> <<>>, before |-> Absent])
      link == Slots(s, tx).db
      s2 == IF Slots(s1, link).isPending THEN IdbCloseLink(s1, link) ELSE s1
  IN WebFold(IdbKick, s2, IdbState(s2).live)
IdbFinish(s, tx) ==
  LET quota == WebThrowQuota(s, Null, Null) IN
  IF IdbIsOver(s, Slots(s, tx)) THEN IdbAbort(quota.s, tx, quota.c.value) ELSE IdbCommit(s, tx)
IdbCommit(s, tx) ==
  LET slots == Slots(s, tx)
      stores == IdbStores(s, slots.key)
      isUpgrade == IdbIsUpgrade(slots)
      left == SelectSeq(stores, LAMBDA x : ~x.isDeleted)
      s1 == IF isUpgrade THEN SetSlots(SetIdbStores(s, slots.key, [i \in DOMAIN left |-> [left[i] EXCEPT !.indexes = SelectSeq(@, LAMBDA x : ~x.isDeleted)]]), slots.db, [upgrade |-> Null]) ELSE s
      s2 == IdbRelease(s1, tx, IF isUpgrade THEN stores ELSE SelectSeq(stores, LAMBDA x : x.id \in slots.scope))
      fired == WebFire(s2, tx, N("complete")).s
  IN IF isUpgrade THEN IdbWake(SetSlots(fired, slots.opening, [tx |-> Null]), slots.key) ELSE fired
\* Aborting a transaction (§5.5), which undoes what it changed.
IdbAbort(s, tx, error) ==
  LET slots == Slots(s, tx)
      idb == IdbState(s)
      key == slots.key
      isUpgrade == IdbIsUpgrade(slots)
      stores == IdbStores(s, key)
      before == slots.before
      old == IF isUpgrade THEN IF before = Absent THEN <<>> ELSE before.stores ELSE IF slots.isBegun THEN before ELSE SelectSeq(stores, LAMBDA x : x.id \in slots.scope)
      Restored(store) == LET at == IdbPlace(old, store.id) IN IF at = 0 THEN store ELSE old[at]
      \* What the transaction made stays with its handles as deleted.
      Lost(list, known) == LET made == SelectSeq(list, LAMBDA x : IdbPlace(known, x.id) = 0) IN [i \in DOMAIN made |-> [made[i] EXCEPT !.isDeleted = TRUE]]
      Final(store) ==
        LET at == IdbPlace(old, store.id) IN
        IF at = 0 THEN [store EXCEPT !.isDeleted = TRUE, !.indexes = Lost(store.indexes, <<>>)] ELSE [old[at] EXCEPT !.indexes = @ \o Lost(store.indexes, @)]
      databases == IF ~isUpgrade THEN [idb.databases EXCEPT ![key].stores = [i \in DOMAIN @ |-> Restored(@[i])]]
                   ELSE IF before = Absent THEN [one \in DOMAIN idb.databases \ {key} |-> idb.databases[one]] ELSE [idb.databases EXCEPT ![key] = before]
      s1 == SetIdb(s, [idb EXCEPT !.databases = databases])
      s2 == IF isUpgrade THEN SetSlots(s1, slots.db, [version |-> IF before = Absent THEN NumFromInt(0) ELSE before.version, names |-> IdbNames(old)]) ELSE s1
      s3 == SetSlots(s2, tx, [error |-> error, isAborted |-> TRUE])
      Fail(state, entry) == IF entry.request = Null THEN state ELSE IdbTask(state, Slots(state, slots.db).page, [kind |-> "idb", step |-> "failed", request |-> entry.request])
      s4 == IdbTask(WebFold(Fail, s3, slots.queue), Slots(s, slots.db).page, [kind |-> "idb", step |-> "aborted", tx |-> tx])
  IN IF slots.state = "finished" THEN s ELSE IdbRelease(s4, tx, [i \in DOMAIN stores |-> Final(stores[i])])

\* Requests (§4.1).
IDBRequest_get_result(s, this) == LET slots == Slots(s, this) IN IF slots.isDone THEN Ok(s, slots.result) ELSE WebThrow(s, "InvalidStateError")
IDBRequest_get_error(s, this) == LET slots == Slots(s, this) IN IF slots.isDone THEN Ok(s, slots.error) ELSE WebThrow(s, "InvalidStateError")
IDBRequest_get_source(s, this) == Ok(s, Slots(s, this).source)
IDBRequest_get_transaction(s, this) == Ok(s, Slots(s, this).tx)
IDBRequest_get_readyState(s, this) == Ok(s, IF Slots(s, this).isDone THEN SV("done") ELSE SV("pending"))
\* Places an operation, on a request that a cursor uses again or a new one.
IdbPlaceRequest(s, tx, operation, request) ==
  IdbKick(SetSlots(s, tx, [queue |-> Append(Slots(s, tx).queue, [request |-> request] @@ operation)]), tx)
IdbSubmit(s, source, tx, operation) == LET request == WebInHome(s, source, LAMBDA t : IdbNewRequest(t, "IDBRequest", source, tx)) IN Ok(IdbPlaceRequest(request.s, tx, operation, request.v), request.v)

\* Connections (§4.4).
IDBDatabase_get_name(s, this) == Ok(s, Str(Slots(s, this).key[2]))
IDBDatabase_get_version(s, this) == Ok(s, Num(Slots(s, this).version))
IDBDatabase_get_objectStoreNames(s, this) == IdbNameList(s, Slots(s, this).names)
IDBDatabase_close(s, this, a) == Ok(IdbCloseLink(s, this), Undefined)
IDBDatabase_transaction(s, this, a) ==
  LET slots == Slots(s, this)
      stores == IdbStores(s, slots.key)
      names == IF "type" \in DOMAIN a[1] /\ a[1].type = "sequence" THEN {a[1].items[i].value : i \in DOMAIN a[1].items} ELSE {a[1].value}
      isLive == IF slots.upgrade = Null THEN FALSE ELSE Slots(s, slots.upgrade).state # "finished"
      ids == {stores[IdbNamed(stores, name)].id : name \in names}
      tx == IdbNewTransaction(s, this, a[2], ids, SortCodeUnits(names), a[3]["durability"])
      idb == IdbState(tx.s)
      s1 == SetIdb(tx.s, [idb EXCEPT !.fresh = Append(@, tx.v)])
  IN CASE isLive \/ slots.isPending -> WebThrow(s, "InvalidStateError")
       [] \E name \in names : IdbNamed(stores, name) = 0 -> WebThrow(s, "NotFoundError")
       [] names = {} -> WebThrow(s, "InvalidAccessError")
       [] a[2] = SV("versionchange") -> ThrowTypeError(s)
       [] OTHER -> Ok(IdbKick(s1, tx.v), tx.v)
\* The error that keeps a connection from changing its stores, or "none".
IdbUpgradeError(s, this) ==
  LET tx == Slots(s, this).upgrade IN IF tx = Null THEN "InvalidStateError" ELSE IF Slots(s, tx).state # "active" THEN "TransactionInactiveError" ELSE "none"
\* Changes the stores of the database that a connection upgrades.
IdbChangeStores(s, link, stores) == SetSlots(SetIdbStores(s, Slots(s, link).key, stores), link, [names |-> IdbNames(stores)])
IDBDatabase_createObjectStore(s, this, a) ==
  LET refused == IdbUpgradeError(s, this)
      stores == IdbStores(s, Slots(s, this).key)
      path == IdbPathOf(a[2]["keyPath"])
      isCounting == a[2]["autoIncrement"] = True
      id == WebNextId(s)
      store == [id |-> id.v, name |-> a[1].value, path |-> path, next |-> IF isCounting THEN OneNum ELSE Absent, records |-> <<>>, indexes |-> <<>>, isDeleted |-> FALSE]
  IN CASE refused # "none" -> WebThrow(s, refused)
       [] IF path = Null THEN FALSE ELSE ~IdbIsPath(path) -> WebThrow(s, "SyntaxError")
       [] IdbNamed(stores, a[1].value) # 0 -> WebThrow(s, "ConstraintError")
       [] IF isCounting /\ path # Null THEN path.kind = "list" \/ path.value = <<>> ELSE FALSE -> WebThrow(s, "InvalidAccessError")
       [] OTHER -> IdbHandle(IdbChangeStores(id.s, this, Append(stores, store)), Slots(s, this).upgrade, id.v)
IDBDatabase_deleteObjectStore(s, this, a) ==
  LET refused == IdbUpgradeError(s, this)
      stores == IdbStores(s, Slots(s, this).key)
      at == IdbNamed(stores, a[1].value)
      Gone(list) == [i \in DOMAIN list |-> [list[i] EXCEPT !.isDeleted = TRUE]]
  IN CASE refused # "none" -> WebThrow(s, refused)
       [] at = 0 -> WebThrow(s, "NotFoundError")
       [] OTHER -> Ok(IdbChangeStores(s, this, [stores EXCEPT ![at].isDeleted = TRUE, ![at].indexes = Gone(@)]), Undefined)

IDBTransaction_get_objectStoreNames(s, this) == LET slots == Slots(s, this) IN IdbNameList(s, IF IdbIsUpgrade(slots) THEN Slots(s, slots.db).names ELSE slots.names)
WebSlots_IDBTransaction == {"mode", "durability", "db", "error"}
IDBTransaction_objectStore(s, this, a) ==
  LET slots == Slots(s, this)
      stores == SelectSeq(IdbStores(s, slots.key), LAMBDA x : IdbIsUpgrade(slots) \/ x.id \in slots.scope)
      at == IdbNamed(stores, a[1].value)
  IN IF slots.state = "finished" THEN WebThrow(s, "InvalidStateError") ELSE IF at = 0 THEN WebThrow(s, "NotFoundError") ELSE IdbHandle(s, this, stores[at].id)
IDBTransaction_abort(s, this, a) == IF Slots(s, this).state \in {"committing", "finished"} THEN WebThrow(s, "InvalidStateError") ELSE Ok(IdbAbort(s, this, Null), Undefined)
IDBTransaction_commit(s, this, a) ==
  IF Slots(s, this).state # "active" THEN WebThrow(s, "InvalidStateError") ELSE Ok(IdbKick(SetSlots(s, this, [state |-> "committing"]), this), Undefined)

\* Handles (§2.2.1 and §2.6.1). A store's handle has tx and store, and an index's also index and objectStore. Each reads the description of
\* what it stands for, from the transaction once that's finished.
IdbHandle(s, tx, id) ==
  LET handles == Slots(s, tx).handles
      made == WebAlloc(s, "IDBObjectStore", [tx |-> tx, store |-> id, handles |-> <<>>])
  IN IF id \in DOMAIN handles THEN Ok(s, handles[id]) ELSE Ok(SetSlots(made.s, tx, [handles |-> (id :> made.v) @@ handles]), made.v)
IdbIndexHandle(s, this, id) ==
  LET slots == Slots(s, this)
      made == WebAlloc(s, "IDBIndex", [tx |-> slots.tx, store |-> slots.store, index |-> id, objectStore |-> this])
  IN IF id \in DOMAIN slots.handles THEN Ok(s, slots.handles[id]) ELSE Ok(SetSlots(made.s, this, [handles |-> (id :> made.v) @@ slots.handles]), made.v)
IdbStoreOf(s, this) ==
  LET slots == Slots(s, this)
      tx == Slots(s, slots.tx)
      stores == IF tx.final = Absent THEN IdbStores(s, tx.key) ELSE tx.final
  IN stores[IdbPlace(stores, slots.store)]
IdbIndexOf(s, this) == LET indexes == IdbStoreOf(s, this).indexes IN indexes[IdbPlace(indexes, Slots(s, this).index)]
\* Whether the store, or index, of a handle or cursor has been deleted.
IdbIsGone(s, this) ==
  LET slots == Slots(s, this)
      stores == IdbStores(s, Slots(s, slots.tx).key)
      at == IdbPlace(stores, slots.store)
      indexes == stores[at].indexes
      place == IdbPlace(indexes, slots.index)
  IN IF at = 0 THEN TRUE ELSE IF stores[at].isDeleted THEN TRUE ELSE IF WebFieldOr(slots, "index", 0) = 0 THEN FALSE ELSE IF place = 0 THEN TRUE ELSE indexes[place].isDeleted
\* The error that keeps a handle from placing a request, or "none".
IdbError(s, this, isWriting) ==
  LET tx == Slots(s, Slots(s, this).tx) IN
  IF IdbIsGone(s, this) THEN "InvalidStateError" ELSE IF tx.state # "active" THEN "TransactionInactiveError" ELSE IF isWriting /\ tx.mode = SV("readonly") THEN "ReadOnlyError" ELSE "none"
\* Changes the description of a handle's store.
IdbChange(s, this, Change(_)) ==
  LET slots == Slots(s, this)
      tx == Slots(s, slots.tx)
      stores == IdbStores(s, tx.key)
      at == IdbPlace(stores, slots.store)
  IN IdbChangeStores(s, tx.db, [stores EXCEPT ![at] = Change(@)])
IDBObjectStore_get_name(s, this) == Ok(s, Str(IdbStoreOf(s, this).name))
IDBObjectStore_set_name(s, this, v) ==
  LET tx == Slots(s, Slots(s, this).tx) IN
  CASE IdbIsGone(s, this) \/ ~IdbIsUpgrade(tx) -> WebThrow(s, "InvalidStateError")
    [] tx.state # "active" -> WebThrow(s, "TransactionInactiveError")
    [] IdbStoreOf(s, this).name = v.value -> Ok(s, Undefined)
    [] IdbNamed(IdbStores(s, tx.key), v.value) # 0 -> WebThrow(s, "ConstraintError")
    [] OTHER -> Ok(IdbChange(s, this, LAMBDA store : [store EXCEPT !.name = v.value]), Undefined)
IDBObjectStore_get_keyPath(s, this) == IdbPathValue(s, this, IdbStoreOf(s, this).path)
IDBObjectStore_get_indexNames(s, this) == IdbNameList(s, IdbNames(IdbStoreOf(s, this).indexes))
IDBObjectStore_get_transaction(s, this) == Ok(s, Slots(s, this).tx)
IDBObjectStore_get_autoIncrement(s, this) == Ok(s, Bool(IdbStoreOf(s, this).next # Absent))
IDBObjectStore_createIndex(s, this, a) ==
  LET tx == Slots(s, Slots(s, this).tx)
      refused == IF IdbIsUpgrade(tx) THEN IdbError(s, this, FALSE) ELSE "InvalidStateError"
      path == IdbPathOf(a[2])
      isMulti == a[3]["multiEntry"] = True
      id == WebNextId(s)
      index == [id |-> id.v, name |-> a[1].value, path |-> path, isUnique |-> a[3]["unique"] = True, isMulti |-> isMulti, records |-> <<>>, isDeleted |-> FALSE, isBuilt |-> FALSE]
      s1 == IdbChange(id.s, this, LAMBDA store : [store EXCEPT !.indexes = Append(@, index)])
      s2 == IdbPlaceRequest(s1, Slots(s, this).tx, [kind |-> "build", store |-> Slots(s, this).store, index |-> id.v], Null)
  IN CASE refused # "none" -> WebThrow(s, refused)
       [] IdbNamed(IdbStoreOf(s, this).indexes, a[1].value) # 0 -> WebThrow(s, "ConstraintError")
       [] ~IdbIsPath(path) -> WebThrow(s, "SyntaxError")
       [] path.kind = "list" /\ isMulti -> WebThrow(s, "InvalidAccessError")
       [] OTHER -> IdbIndexHandle(s2, this, id.v)
IDBObjectStore_index(s, this, a) ==
  LET indexes == IdbStoreOf(s, this).indexes
      at == IdbNamed(indexes, a[1].value)
  IN IF IdbIsGone(s, this) \/ Slots(s, Slots(s, this).tx).state = "finished" THEN WebThrow(s, "InvalidStateError") ELSE IF at = 0 THEN WebThrow(s, "NotFoundError") ELSE IdbIndexHandle(s, this, indexes[at].id)
IDBObjectStore_deleteIndex(s, this, a) ==
  LET refused == IF IdbIsUpgrade(Slots(s, Slots(s, this).tx)) THEN IdbError(s, this, FALSE) ELSE "InvalidStateError"
      indexes == IdbStoreOf(s, this).indexes
      at == IdbNamed(indexes, a[1].value)
      s1 == IdbChange(s, this, LAMBDA store : [store EXCEPT !.indexes[at].isDeleted = TRUE])
  IN CASE refused # "none" -> WebThrow(s, refused)
       [] at = 0 -> WebThrow(s, "NotFoundError")
       [] OTHER -> Ok(IdbPlaceRequest(s1, Slots(s, this).tx, [kind |-> "drop", store |-> Slots(s, this).store, index |-> indexes[at].id], Null), Undefined)
IDBIndex_get_name(s, this) == Ok(s, Str(IdbIndexOf(s, this).name))
IDBIndex_set_name(s, this, v) ==
  LET tx == Slots(s, Slots(s, this).tx)
      indexes == IdbStoreOf(s, this).indexes
      at == IdbPlace(indexes, Slots(s, this).index)
  IN CASE ~IdbIsUpgrade(tx) -> WebThrow(s, "InvalidStateError")
       [] tx.state # "active" -> WebThrow(s, "TransactionInactiveError")
       [] IdbIsGone(s, this) -> WebThrow(s, "InvalidStateError")
       [] indexes[at].name = v.value -> Ok(s, Undefined)
       [] IdbNamed(indexes, v.value) # 0 -> WebThrow(s, "ConstraintError")
       [] OTHER -> Ok(IdbChange(s, this, LAMBDA store : [store EXCEPT !.indexes[at].name = v.value]), Undefined)
WebSlots_IDBIndex == {"objectStore"}
IDBIndex_get_keyPath(s, this) == IdbPathValue(s, this, IdbIndexOf(s, this).path)
IDBIndex_get_multiEntry(s, this) == Ok(s, Bool(IdbIndexOf(s, this).isMulti))
IDBIndex_get_unique(s, this) == Ok(s, Bool(IdbIndexOf(s, this).isUnique))

\* Clones a value to store (§5.11). The value is [message, value]. The transaction is inactive while the value's getters run.
IdbClone(s, tx, v) ==
  LET message == WebSerializeStored(SetSlots(s, tx, [state |-> "inactive"]), v)
      Awake(state) == IF Slots(state, tx).state = "inactive" THEN SetSlots(state, tx, [state |-> "active"]) ELSE state
      copy == WebDeserializeWith(message.s, Val(message))
  IN IF IsAbrupt(message) THEN [message EXCEPT !.s = Awake(@)] ELSE Ok(Awake(copy.s), [message |-> Val(message), value |-> Val(copy).value])
IdbWrite(s, this, a, isNew) ==
  LET refused == IdbError(s, this, TRUE)
      store == IdbStoreOf(s, this)
      path == store.path
      isGiven == a[2] # Absent
      tx == Slots(s, this).tx
  IN IF refused # "none" THEN WebThrow(s, refused) ELSE IF (path # Null /\ isGiven) \/ (path = Null /\ store.next = Absent /\ ~isGiven) THEN WebThrow(s, "DataError") ELSE
  LET key == IF isGiven THEN IdbNeedKey(s, a[2]) ELSE Ok(s, Absent) IN IF IsAbrupt(key) THEN key ELSE
  LET clone == IdbClone(key.s, tx, a[1]) IN IF IsAbrupt(clone) THEN clone ELSE
  LET value == Val(clone).value
      found == IF path = Null THEN Ok(clone.s, Val(key)) ELSE IdbExtract(clone.s, value, path, FALSE)
      isRefused == IF Val(found) = Absent THEN path # Null /\ (IF store.next = Absent THEN TRUE ELSE ~IdbCanInject(found.s, value, WebSplitOn(path.value, 46))) ELSE Val(found) = IdbInvalid
  IN IF IsAbrupt(found) THEN found ELSE IF isRefused THEN WebThrow(found.s, "DataError")
     ELSE IdbSubmit(found.s, this, tx, [kind |-> "put", store |-> store.id, value |-> value, message |-> Val(clone).message, key |-> Val(found), isNew |-> isNew])
IDBObjectStore_put(s, this, a) == IdbWrite(s, this, a, FALSE)
IDBObjectStore_add(s, this, a) == IdbWrite(s, this, a, TRUE)
IDBObjectStore_delete(s, this, a) ==
  LET refused == IdbError(s, this, TRUE)
      range == IdbRangeOf(s, a[1], TRUE)
      slots == Slots(s, this)
  IN IF refused # "none" THEN WebThrow(s, refused) ELSE IF IsAbrupt(range) THEN range ELSE IdbSubmit(range.s, this, slots.tx, [kind |-> "delete", store |-> slots.store, range |-> Val(range)])
IDBObjectStore_clear(s, this, a) ==
  LET refused == IdbError(s, this, TRUE)
      slots == Slots(s, this)
  IN IF refused # "none" THEN WebThrow(s, refused) ELSE IdbSubmit(s, this, slots.tx, [kind |-> "delete", store |-> slots.store, range |-> IdbAnything])

\* What stores and indexes both read (§4.5 and §4.6).
IdbQuery(s, this, v, isNeeded, operation) ==
  LET refused == IdbError(s, this, FALSE)
      range == IdbRangeOf(s, v, isNeeded)
      slots == Slots(s, this)
  IN IF refused # "none" THEN WebThrow(s, refused) ELSE IF IsAbrupt(range) THEN range
     ELSE IdbSubmit(range.s, this, slots.tx, [store |-> slots.store, index |-> WebFieldOr(slots, "index", 0), range |-> Val(range)] @@ operation)
IdbQueryAll(s, this, v, count, what) ==
  LET refused == IdbError(s, this, FALSE)
      key == IdbKeyOf(s, v, {})
      isRange == IF IdbIsNone(v) \/ WebIs(s, v, "IDBKeyRange") THEN TRUE ELSE IF IsAbrupt(key) THEN TRUE ELSE Val(key) # IdbUntyped
      options == WebConvert(s, v, [k |-> "dictionary", name |-> "IDBGetAllOptions"])
  IN IF refused # "none" THEN WebThrow(s, refused) ELSE IF isRange THEN IdbQuery(s, this, v, FALSE, [kind |-> "all", what |-> what, count |-> IdbCount(count), direction |-> SV("next")])
     ELSE IF IsAbrupt(options) THEN options ELSE IdbQueryWith(options.s, this, Val(options), what)
IdbQueryWith(s, this, options, what) ==
  IdbQuery(s, this, options["query"], FALSE, [kind |-> "all", what |-> what, count |-> IdbCount(WebFieldOr(options, "count", Absent)), direction |-> options["direction"]])
\* A count, or 0 for no limit.
IdbCount(v) == IF v = Absent THEN 0 ELSE IF v.value.k = "int" THEN v.value.i ELSE 0
IdbQueryCursor(s, this, a, isKeyOnly) ==
  LET refused == IdbError(s, this, FALSE)
      range == IdbRangeOf(s, a[1], FALSE)
      slots == Slots(s, this)
      cursor == WebInPage(range.s, Slots(s, Slots(s, slots.tx).db).page, LAMBDA t : WebAlloc(t, IF isKeyOnly THEN "IDBCursor" ELSE "IDBCursorWithValue",
                         [source |-> this, tx |-> slots.tx, store |-> slots.store, index |-> WebFieldOr(slots, "index", 0), range |-> Val(range), direction |-> a[2], position |-> Absent, spot |-> Absent,
                          isKeyOnly |-> isKeyOnly, hasValue |-> FALSE, request |-> Null, key |-> Undefined, primaryKey |-> Undefined, value |-> Undefined]))
      r == IdbSubmit(cursor.s, this, slots.tx, [kind |-> "cursor", store |-> slots.store, cursor |-> cursor.v, key |-> Absent, primary |-> Absent, count |-> 1])
  IN IF refused # "none" THEN WebThrow(s, refused) ELSE IF IsAbrupt(range) THEN range ELSE Ok(SetSlots(r.s, cursor.v, [request |-> Val(r)]), Val(r))
IDBObjectStore_get(s, this, a) == IdbQuery(s, this, a[1], TRUE, [kind |-> "get", what |-> "value"])
IDBObjectStore_getKey(s, this, a) == IdbQuery(s, this, a[1], TRUE, [kind |-> "get", what |-> "key"])
IDBObjectStore_getAll(s, this, a) == IdbQueryAll(s, this, a[1], a[2], "value")
IDBObjectStore_getAllKeys(s, this, a) == IdbQueryAll(s, this, a[1], a[2], "key")
IDBObjectStore_getAllRecords(s, this, a) == IdbQueryWith(s, this, a[1], "record")
IDBObjectStore_count(s, this, a) == IdbQuery(s, this, a[1], FALSE, [kind |-> "count"])
IDBObjectStore_openCursor(s, this, a) == IdbQueryCursor(s, this, a, FALSE)
IDBObjectStore_openKeyCursor(s, this, a) == IdbQueryCursor(s, this, a, TRUE)
IDBIndex_get(s, this, a) == IdbQuery(s, this, a[1], TRUE, [kind |-> "get", what |-> "value"])
IDBIndex_getKey(s, this, a) == IdbQuery(s, this, a[1], TRUE, [kind |-> "get", what |-> "key"])
IDBIndex_getAll(s, this, a) == IdbQueryAll(s, this, a[1], a[2], "value")
IDBIndex_getAllKeys(s, this, a) == IdbQueryAll(s, this, a[1], a[2], "key")
IDBIndex_getAllRecords(s, this, a) == IdbQueryWith(s, this, a[1], "record")
IDBIndex_count(s, this, a) == IdbQuery(s, this, a[1], FALSE, [kind |-> "count"])
IDBIndex_openCursor(s, this, a) == IdbQueryCursor(s, this, a, FALSE)
IDBIndex_openKeyCursor(s, this, a) == IdbQueryCursor(s, this, a, TRUE)
WebSlots_IDBRecord == {"key", "primaryKey", "value"}

\* Cursors (§4.9).
WebSlots_IDBCursor == {"source", "direction", "key", "primaryKey", "request"}
WebSlots_IDBCursorWithValue == {"value"}
\* The error that keeps a cursor from moving, or "none".
IdbCursorError(s, this) ==
  LET slots == Slots(s, this) IN
  IF Slots(s, slots.tx).state # "active" THEN "TransactionInactiveError" ELSE IF IdbIsGone(s, this) \/ ~slots.hasValue THEN "InvalidStateError" ELSE "none"
IdbMove(s, this, key, primary, count) ==
  LET slots == Slots(s, this)
      s1 == SetSlots(SetSlots(s, this, [hasValue |-> FALSE]), slots.request, [isDone |-> FALSE])
  IN Ok(IdbPlaceRequest(s1, slots.tx, [kind |-> "cursor", store |-> slots.store, cursor |-> this, key |-> key, primary |-> primary, count |-> count], slots.request), Undefined)
IDBCursor_advance(s, this, a) ==
  LET refused == IdbCursorError(s, this)
      count == a[1].value
  IN IF NumLess(count, OneNum) THEN ThrowTypeError(s) ELSE IF refused # "none" THEN WebThrow(s, refused) ELSE IdbMove(s, this, Absent, Absent, IF count.k = "int" THEN count.i ELSE 2147483647)
IDBCursor_continue(s, this, a) ==
  LET refused == IdbCursorError(s, this)
      slots == Slots(s, this)
      key == IdbNeedKey(s, a[1])
      order == IdbCompare(Val(key), slots.position)
      isForward == slots.direction \in {SV("next"), SV("nextunique")}
  IN IF refused # "none" THEN WebThrow(s, refused) ELSE IF a[1] = Absent THEN IdbMove(s, this, Absent, Absent, 1) ELSE IF IsAbrupt(key) THEN key
     ELSE IF (isForward /\ order <= 0) \/ (~isForward /\ order >= 0) THEN WebThrow(key.s, "DataError") ELSE IdbMove(key.s, this, Val(key), Absent, 1)
IDBCursor_continuePrimaryKey(s, this, a) ==
  LET slots == Slots(s, this)
      refused == CASE Slots(s, slots.tx).state # "active" -> "TransactionInactiveError"
                   [] IdbIsGone(s, this) -> "InvalidStateError"
                   [] slots.index = 0 \/ slots.direction \notin {SV("next"), SV("prev")} -> "InvalidAccessError"
                   [] OTHER -> IdbCursorError(s, this)
  IN IF refused # "none" THEN WebThrow(s, refused) ELSE
  LET key == IdbNeedKey(s, a[1]) IN IF IsAbrupt(key) THEN key ELSE
  LET primary == IdbNeedKey(key.s, a[2]) IN IF IsAbrupt(primary) THEN primary ELSE
  LET first == IdbCompare(Val(key), slots.position)
      order == IF first # 0 THEN first ELSE IdbCompare(Val(primary), slots.spot)
  IN IF (slots.direction = SV("next") /\ order <= 0) \/ (slots.direction = SV("prev") /\ order >= 0) THEN WebThrow(primary.s, "DataError") ELSE IdbMove(primary.s, this, Val(key), Val(primary), 1)
\* The error that keeps a cursor from writing, or "none".
IdbCursorWriteError(s, this) ==
  LET slots == Slots(s, this)
      tx == Slots(s, slots.tx)
  IN IF tx.state = "active" /\ tx.mode = SV("readonly") THEN "ReadOnlyError" ELSE LET refused == IdbCursorError(s, this) IN IF refused = "none" /\ slots.isKeyOnly THEN "InvalidStateError" ELSE refused
IdbCursorKey(slots) == IF slots.index = 0 THEN slots.position ELSE slots.spot
IDBCursor_update(s, this, a) ==
  LET refused == IdbCursorWriteError(s, this)
      slots == Slots(s, this)
      path == IdbStoreOf(s, this).path
      key == IdbCursorKey(slots)
  IN IF refused # "none" THEN WebThrow(s, refused) ELSE
  LET clone == IdbClone(s, slots.tx, a[1]) IN IF IsAbrupt(clone) THEN clone ELSE
  LET found == IF path = Null THEN Ok(clone.s, key) ELSE IdbExtract(clone.s, Val(clone).value, path, FALSE)
      isSame == IF Val(found) = Absent THEN FALSE ELSE IF Val(found) = IdbInvalid THEN FALSE ELSE IdbCompare(Val(found), key) = 0
  IN IF IsAbrupt(found) THEN found ELSE IF ~isSame THEN WebThrow(found.s, "DataError")
     ELSE IdbSubmit(found.s, this, slots.tx, [kind |-> "put", store |-> slots.store, value |-> Val(clone).value, message |-> Val(clone).message, key |-> key, isNew |-> FALSE])
IDBCursor_delete(s, this, a) ==
  LET refused == IdbCursorWriteError(s, this)
      slots == Slots(s, this)
  IN IF refused # "none" THEN WebThrow(s, refused) ELSE IdbSubmit(s, this, slots.tx, [kind |-> "delete", store |-> slots.store, range |-> IdbOnly(IdbCursorKey(slots))])

\* Database operations (§6). Each returns [s, error, v], where error is "none" for one that succeeds.
IdbDone(s, v) == [s |-> s, error |-> "none", v |-> v]
IdbFailed(s, name) == [s |-> s, error |-> name, v |-> Undefined]
IdbPerform(s, key, operation) ==
  LET stores == IdbStores(s, key)
      at == IdbPlace(stores, operation.store)
      store == stores[at]
      place == IdbPlace(store.indexes, operation.index)
      records == IF operation.index = 0 THEN store.records ELSE store.indexes[place].records
      Keep(state, changed) == SetIdbStores(state, key, [stores EXCEPT ![at] = changed])
      put == IdbPut(s, store, operation)
      built == IdbBuild(s, store, store.indexes[place], 1, <<>>)
  IN CASE operation.kind = "put" -> IF put.error # "none" THEN IdbFailed(put.s, put.error) ELSE LET value == IdbValueOf(put.s, put.key) IN IdbDone(Keep(value.s, put.store), value.v)
       [] operation.kind = "delete" -> IdbDone(Keep(s, IdbDelete(store, operation.range)), Undefined)
       [] operation.kind = "build" -> IF built.isBad THEN IdbFailed(built.s, "ConstraintError") ELSE IdbDone(Keep(built.s, [store EXCEPT !.indexes[place].records = built.records, !.indexes[place].isBuilt = TRUE]), Undefined)
       [] operation.kind = "drop" -> IdbDone(Keep(s, [store EXCEPT !.indexes[place].records = <<>>, !.indexes[place].isBuilt = FALSE]), Undefined)
       [] operation.kind = "cursor" -> IdbIterate(s, store, operation)
       [] operation.kind = "count" -> LET size == IdbEnd(records, operation.range) - IdbStart(records, operation.range) + 1 IN IdbDone(s, IntV(IF size < 0 THEN 0 ELSE size))
       [] operation.kind = "get" ->
            LET first == IdbStart(records, operation.range)
                read == IdbRead(s, store, records[first], operation.index # 0, operation.what)
            IN IF first > IdbEnd(records, operation.range) THEN IdbDone(s, Undefined) ELSE IdbDone(read.s, read.v)
       [] operation.kind = "all" ->
            LET chosen == IdbChoose(records, IdbStart(records, operation.range), IdbEnd(records, operation.range), operation.direction, operation.count)
                made == WebFold(LAMBDA acc, record : LET read == IdbRead(acc.s, store, record, operation.index # 0, operation.what) IN [s |-> read.s, v |-> Append(acc.v, read.v)], [s |-> s, v |-> <<>>], chosen)
                list == CreateArrayFromList(made.s, made.v)
            IN IdbDone(list.s, Val(list))
IdbChoose(records, first, last, direction, count) ==
  LET all == SubSeq(records, first, last)
      Fresh(i) == IF i = 1 THEN TRUE ELSE IdbCompare(all[i - 1].key, all[i].key) # 0
      places == SelectSeq([i \in DOMAIN all |-> i], Fresh)
      some == IF direction \in {SV("nextunique"), SV("prevunique")} THEN [i \in DOMAIN places |-> all[places[i]]] ELSE all
      ordered == IF direction \in {SV("prev"), SV("prevunique")} THEN Reverse(some) ELSE some
  IN IF last < first THEN <<>> ELSE IF count = 0 \/ count >= Len(ordered) THEN ordered ELSE SubSeq(ordered, 1, count)
\* Reads the key, the value or a snapshot of a store's or an index's record.
IdbRead(s, store, record, isIndex, what) ==
  LET primary == IF isIndex THEN record.primary ELSE record.key
      message == IF isIndex THEN store.records[IdbRank(store.records, primary, Absent, TRUE)].value ELSE record.value
      key == IdbValueOf(s, primary)
      value == WebDeserializeWith(s, message)
      whole == WebDeserializeWith(key.s, message)
      own == IdbValueOf(whole.s, record.key)
      made == WebAlloc(own.s, "IDBRecord", [key |-> own.v, primaryKey |-> key.v, value |-> Val(whole).value])
  IN CASE what = "key" -> key [] what = "value" -> [s |-> value.s, v |-> Val(value).value] [] OTHER -> made
IdbDelete(store, range) ==
  LET first == IdbStart(store.records, range)
      last == IdbEnd(store.records, range)
      Outside(record) == LET one == <<[key |-> record.primary]>> IN IdbStart(one, range) # 1 \/ IdbEnd(one, range) # 1
      left == SubSeq(store.records, 1, first - 1) \o SubSeq(store.records, last + 1, Len(store.records))
  IN IF last < first THEN store ELSE [store EXCEPT !.records = left, !.indexes = [i \in DOMAIN @ |-> [@[i] EXCEPT !.records = IF left = <<>> THEN <<>> ELSE SelectSeq(@, Outside)]]]
\* Stores a record (§6.1), into [s, error, store, key].
IdbLimit == NumExp(NumFromInt(2), NumFromInt(53))
IdbPut(s, store, operation) ==
  LET isMaking == store.next # Absent /\ operation.key = Absent
      made == [kind |-> "number", value |-> store.next]
      key == IF isMaking THEN made ELSE operation.key
      floor == MathFloor(key.value)
      isBumping == IF store.next = Absent \/ store.next = Empty THEN FALSE ELSE IF key.kind # "number" THEN FALSE ELSE ~NumLess(floor, store.next)
      next == IF ~isBumping THEN store.next ELSE IF NumLess(floor, IdbLimit) THEN NumAdd(floor, OneNum) ELSE Empty
      isInjecting == isMaking /\ store.path # Null
      shown == IdbValueOf(s, key)
      s1 == IF isInjecting THEN IdbInject(shown.s, operation.value, WebSplitOn(store.path.value, 46), shown.v) ELSE s
      message == IF isInjecting THEN WebSerializeWith(s1, operation.value, <<>>) ELSE Ok(s1, operation.message)
      isThere == IdbHas(store.records, key)
      cleared == IF isThere THEN IdbDelete(store, IdbOnly(key)) ELSE store
      kept == [cleared EXCEPT !.next = next, !.records = IdbInsert(@, IdbRank(@, key, Absent, FALSE), [key |-> key, value |-> Val(message)])]
  IN IF (IF isMaking THEN store.next = Empty ELSE FALSE) THEN [s |-> s, error |-> "ConstraintError"]
     ELSE IF operation.isNew /\ isThere THEN [s |-> message.s, error |-> "ConstraintError"]
     ELSE IdbIndexAll(message.s, kept, operation.value, key, 1)
IdbIndexAll(s, store, value, key, i) ==
  IF i > Len(store.indexes) THEN [s |-> s, error |-> "none", store |-> store, key |-> key]
  ELSE IF ~store.indexes[i].isBuilt THEN IdbIndexAll(s, store, value, key, i + 1) ELSE
  LET index == store.indexes[i]
      added == IdbIndexOne(s, index, value, key)
  IN IF added.isBad THEN [s |-> added.s, error |-> "ConstraintError"] ELSE IdbIndexAll(added.s, [store EXCEPT !.indexes[i].records = added.records], value, key, i + 1)
IdbIndexOne(s, index, value, key) ==
  LET found == IdbExtract(s, value, index.path, index.isMulti)
      keys == IF IsAbrupt(found) THEN <<>> ELSE IF Val(found) = Absent THEN <<>> ELSE IF Val(found) = IdbInvalid THEN <<>> ELSE IF index.isMulti /\ Val(found).kind = "array" THEN Val(found).value ELSE <<Val(found)>>
      isBad == index.isUnique /\ \E i \in DOMAIN keys : IdbHas(index.records, keys[i])
      Add(records, one) == IdbInsert(records, IdbRank(records, one, key, FALSE), [key |-> one, primary |-> key])
  IN [s |-> found.s, isBad |-> isBad, records |-> IF isBad THEN <<>> ELSE WebFold(Add, index.records, keys)]
\* Fills a new index with what its store holds.
IdbBuild(s, store, index, i, acc) ==
  IF i > Len(store.records) THEN [s |-> s, isBad |-> FALSE, records |-> acc] ELSE
  LET value == WebDeserializeWith(s, store.records[i].value)
      added == IdbIndexOne(value.s, [index EXCEPT !.records = acc], Val(value).value, store.records[i].key)
  IN IF added.isBad THEN added ELSE IdbBuild(added.s, store, index, i + 1, added.records)
\* Iterates a cursor (§6.8).
IdbIterate(s, store, operation) ==
  LET cursor == operation.cursor
      slots == Slots(s, cursor)
      isIndex == slots.index # 0
      records == IF isIndex THEN store.indexes[IdbPlace(store.indexes, slots.index)].records ELSE store.records
      found == IdbSeek(records, slots, operation, slots.position, slots.spot, operation.count)
      record == records[found]
      key == IdbValueOf(s, record.key)
      primary == IF isIndex THEN IdbValueOf(key.s, record.primary) ELSE IdbValueOf(key.s, record.key)
      value == IF slots.isKeyOnly THEN [s |-> primary.s, v |-> Undefined] ELSE IdbRead(primary.s, store, record, isIndex, "value")
      s1 == SetSlots(value.s, cursor, [position |-> record.key, spot |-> IF isIndex THEN record.primary ELSE Absent, key |-> key.v, primaryKey |-> primary.v, value |-> value.v, hasValue |-> TRUE])
  IN IF found = 0 THEN IdbDone(SetSlots(s, cursor, [key |-> Undefined, primaryKey |-> Undefined, value |-> Undefined]), Null) ELSE IdbDone(s1, cursor)
\* The place of the record that a cursor comes to, or 0.
IdbSeek(records, slots, operation, position, spot, count) ==
  LET range == slots.range
      isUnique == slots.direction \in {SV("nextunique"), SV("prevunique")}
      isForward == slots.direction \in {SV("next"), SV("nextunique")}
      Larger(x, y) == IF x > y THEN x ELSE y
      beside == IF isUnique THEN Absent ELSE spot
      start == Larger(IdbStart(records, range),
                      Larger(IF operation.key = Absent THEN 1 ELSE IdbRank(records, operation.key, operation.primary, FALSE) + 1, IF position = Absent THEN 1 ELSE IdbRank(records, position, beside, TRUE) + 1))
      end == -Larger(-IdbEnd(records, range),
                     Larger(IF operation.key = Absent THEN -Len(records) ELSE -IdbRank(records, operation.key, operation.primary, TRUE), IF position = Absent THEN -Len(records) ELSE -IdbRank(records, position, beside, FALSE)))
      isFound == IF isForward THEN start <= IdbEnd(records, range) ELSE end >= IdbStart(records, range)
      place == IF isForward THEN start ELSE IF isUnique THEN IdbRank(records, records[end].key, Absent, FALSE) + 1 ELSE end
  IN IF ~isFound THEN 0 ELSE IF count = 1 THEN place
     ELSE IdbSeek(records, slots, operation, records[place].key, IF slots.index = 0 THEN Absent ELSE records[place].primary, count - 1)
