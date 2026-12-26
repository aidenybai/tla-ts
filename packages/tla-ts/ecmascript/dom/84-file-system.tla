\* The File System Standard (https://fs.spec.whatwg.org/) for the file systems of an origin's storage buckets, and the Storage Buckets
\* API (https://wicg.github.io/storage-buckets/). The agent's disk is [nodes, roots]: every entry ever made, and the entry at the root of each bucket. A
\* bucket's key is [origin, bucket], where bucket is 0 for the default one. An entry is [isDirectory, names, ids, bytes, modified,
\* version, isGone, grant, lock, holders]: a directory's names and entries in order, or a file's bytes, the time and the count of its changes,
\* and the kind and pages of its locks. The buckets -1 and -2 are Cross-Origin Storage and the user's own disk.
FsDisk(s) == WebState(s).disk
SetFsDisk(s, disk) == SetWebState(s, [disk |-> disk])
FsNode(s, id) == FsDisk(s).nodes[id]
SetFsNode(s, id, node) == SetFsDisk(s, [FsDisk(s) EXCEPT !.nodes[id] = node])
FsNew(s, isDirectory) ==
  [isDirectory |-> isDirectory, names |-> <<>>, ids |-> <<>>, bytes |-> <<>>, modified |-> SystemTime(s), version |-> 0, isGone |-> FALSE, grant |-> N("prompt"), lock |-> "open", holders |-> <<>>]
FsAdd(s, node) == LET disk == FsDisk(s) IN [s |-> SetFsDisk(s, [disk EXCEPT !.nodes = Append(@, node)]), v |-> Len(disk.nodes) + 1]
FsRoot(s, key) ==
  LET made == FsAdd(s, FsNew(s, TRUE)) IN IF key \in DOMAIN FsDisk(s).roots THEN s ELSE SetFsDisk(made.s, [FsDisk(made.s) EXCEPT !.roots = (key :> made.v) @@ @])
\* The place of a name in a directory, or 0.
FsAt(node, name) == LET at == {i \in DOMAIN node.names : node.names[i] = name} IN IF at = {} THEN 0 ELSE CHOOSE i \in at : TRUE
FsPut(s, id, name, node) ==
  LET made == FsAdd(s, node)
      parent == FsNode(s, id)
  IN SetFsNode(made.s, id, [parent EXCEPT !.names = Append(@, name), !.ids = Append(@, made.v)])
FsWalk(s, id, path) ==
  LET at == FsAt(FsNode(s, id), Head(path)) IN IF path = <<>> THEN id ELSE IF at = 0 THEN 0 ELSE FsWalk(s, FsNode(s, id).ids[at], Tail(path))
\* The entry that a handle locates, or 0.
FsLocate(s, handle) ==
  LET slots == Slots(s, handle)
      roots == FsDisk(s).roots
      found == FsWalk(s, roots[slots.key], Tail(slots.path))
  IN IF slots.key \notin DOMAIN roots THEN 0 ELSE IF found = 0 THEN 0 ELSE IF FsNode(s, found).isDirectory # slots.isDirectory THEN 0 ELSE found
FsHolders(s, node) == SelectSeq(node.holders, LAMBDA page : ~WebPageAt(s, page).isClosed)
FsIsLocked(s, id) == FsHolders(s, FsNode(s, id)) # <<>>
FsTake(s, id, lock) ==
  LET node == FsNode(s, id)
      holders == FsHolders(s, node)
  IN IF holders # <<>> /\ (lock = "exclusive" \/ node.lock = "exclusive") THEN Empty ELSE SetFsNode(s, id, [node EXCEPT !.lock = lock, !.holders = Append(holders, s.realmId)])
FsRelease(s, id) ==
  LET node == FsNode(s, id)
      at == CHOOSE i \in DOMAIN node.holders : node.holders[i] = s.realmId
      rest == SubSeq(node.holders, 1, at - 1) \o SubSeq(node.holders, at + 1, Len(node.holders))
  IN IF id = 0 THEN s ELSE SetFsNode(s, id, [node EXCEPT !.holders = rest])
FsSave(s, id, bytes) == SetFsNode(s, id, [FsNode(s, id) EXCEPT !.bytes = bytes, !.modified = SystemTime(s), !.version = @ + 1])
\* An entry and all below it.
FsBelow(s, id) == <<id>> \o ConcatMap(FsNode(s, id).ids, LAMBDA inner : FsBelow(s, inner))
FsErase(s, id) == SetFsNode(s, id, [FsNode(s, id) EXCEPT !.isGone = TRUE, !.names = <<>>, !.ids = <<>>, !.bytes = <<>>])
\* The space that a bucket's caches, databases and file system take, where an entry's name costs what it costs in Chromium.
FsUsage(s, key) ==
  LET Size(id) == LET node == FsNode(s, id) IN Len(node.bytes) + WebFold(LAMBDA sum, name : sum + 146 + 2 * Len(name), 0, node.names)
      roots == FsDisk(s).roots
  IN CacheUsage(s, key) + IdbUsage(s, key) + (IF key \notin DOMAIN roots THEN 0 ELSE WebFold(LAMBDA sum, id : sum + Size(id), 0, FsBelow(s, roots[key])))
FsQuota == StrToNum(N("10737418240"))
FsMost == 67108864
\* Whether a file may grow to a size, a Number, from one that counts already.
FsHasRoom(s, key, size, from) ==
  LET bucket == IF key[2] <= 0 THEN Absent ELSE WebState(s).buckets[key[2]]
      quota == IF bucket = Absent THEN FsQuota ELSE IF bucket.quota = Absent THEN FsQuota ELSE MathMin2(bucket.quota, FsQuota)
  IN IF key[2] < 0 \/ NumLess(NumAdd(size, NumFromInt(FsUsage(s, key) - from)), quota) THEN IF NumLess(NumFromInt(FsMost), size) THEN WebStopWhere("a file over 64 MB") ELSE TRUE ELSE FALSE
\* The bytes of a file with others written at a position, which zeros reach.
FsWritten(old, at, bytes) ==
  LET end == at + Len(bytes) IN
  IF at >= Len(old) THEN old \o RepeatUnits(<<0>>, at - Len(old)) \o bytes ELSE SubSeq(old, 1, at) \o bytes \o SubSeq(old, end + 1, Len(old))
FsResized(old, size) == IF size > Len(old) THEN old \o RepeatUnits(<<0>>, size - Len(old)) ELSE SubSeq(old, 1, size)

\* The handles (§2.1 to §2.4), whose slots are the bucket's key, isDirectory and the path. Their methods do their work in a task, which stands for the
\* file system queue and the storage task after it.
FsHandle(s, key, path, isDirectory) == WebAlloc(s, IF isDirectory THEN "FileSystemDirectoryHandle" ELSE "FileSystemFileHandle", [key |-> key, path |-> path, isDirectory |-> isDirectory])
FsAsk(s, this, task) ==
  WebInPage(s, WebHomeOf(s, this), LAMBDA t :
    LET promise == StreamNewPromise(t) IN Ok(WebAddTimer(promise.s, NumFromInt(0), task @@ [kind |-> "fs", this |-> this, promise |-> promise.v]).s, promise.v))
FsRunTask(s, task) ==
  LET r == FsDo(s, task) IN
  IF IsAbrupt(r) THEN StreamReject(r.s, task.promise, r.c.value) ELSE IF task.step = "next" THEN FulfillPromise(r.s, task.promise, Val(r)) ELSE StreamResolve(r.s, task.promise, Val(r))
FsIsSame(s, one, other) == LET from == Slots(s, one) to == Slots(s, other) IN from.isDirectory = to.isDirectory /\ from.key = to.key /\ from.path = to.path
FsIsName(name) == name \notin {<<>>, <<46>>, <<46, 46>>} /\ WebHasNone(name, {47})
FsDo(s, task) ==
  LET this == task.this
      slots == Slots(s, this)
      Child(state, name, isDirectory) == LET made == FsHandle(state, slots.key, Append(slots.path, name), isDirectory) IN Ok(made.s, made.v)
      id == FsLocate(s, this)
      node == FsNode(s, id)
      file == WebAlloc(s, "File", [bytes |-> node.bytes, mime |-> IF slots.key[2] = -2 THEN PickType(slots.path[Len(slots.path)]) ELSE <<>>, name |-> Str(slots.path[Len(slots.path)]), modified |-> Num(node.modified), disk |-> <<id, node.version>>])
      lock == FsTake(s, id, IF task.step = "stream" THEN "shared" ELSE "exclusive")
      stream == FsStream(lock, id, slots.key, IF task.step = "stream" /\ task.isKept THEN node.bytes ELSE <<>>)
      access == WebAlloc(lock, "FileSystemSyncAccessHandle", [file |-> id, key |-> slots.key, at |-> 0, isOpen |-> TRUE])
      name == task.name
      at == FsAt(node, name)
      child == node.ids[at]
      below == FsBelow(s, child)
      cut == SetFsNode(s, id, [node EXCEPT !.names = SubSeq(@, 1, at - 1) \o SubSeq(@, at + 1, Len(@)), !.ids = SubSeq(@, 1, at - 1) \o SubSeq(@, at + 1, Len(@))])
      base == Slots(s, task.from).path
      isInside == Slots(s, task.from).key = slots.key /\ Len(base) <= Len(slots.path) /\ SubSeq(slots.path, 1, IntegerMin(Len(base), Len(slots.path))) = base
      rest == CreateArrayFromList(s, [i \in 1..(Len(slots.path) - Len(base)) |-> Str(slots.path[Len(base) + i])])
      isLocked == slots.key[2] = -2 /\ (task.step \in {"stream", "remove"} \/ (IF task.step = "get" THEN task.isMade ELSE FALSE)) /\ PickState(s, this, N("readwrite")) # N("granted")
      asked == PickRequest(s, this, N("readwrite"))
  IN CASE task.step = "query" -> Ok(s, Str(PickState(s, this, task.mode)))
       [] task.step = "request" -> PickRequest(s, this, task.mode)
       [] "trove" \in DOMAIN slots /\ task.step # "write" -> TroveDo(s, task)
       [] task.step = "same" -> Ok(s, Bool(FsIsSame(s, this, task.other)))
       [] task.step = "resolve" -> IF isInside THEN rest ELSE Ok(s, Null)
       [] isLocked -> IF IsAbrupt(asked) THEN asked ELSE WebThrow(asked.s, "NotAllowedError")
       [] task.step = "write" -> FsWriteChunk(s, this, task.chunk)
       [] task.step = "close" -> Ok(FsRelease(FsSave(s, slots.file, slots.buffer), slots.file), Undefined)
       [] task.step \in {"get", "remove"} /\ ~FsIsName(name) -> ThrowTypeError(s)
       [] id = 0 -> WebThrow(s, "NotFoundError")
       [] task.step = "file" -> Ok(file.s, file.v)
       [] task.step = "access" /\ slots.key[2] < 0 -> WebThrow(s, "InvalidStateError")
       [] task.step \in {"stream", "access"} /\ lock = Empty -> WebThrow(s, "NoModificationAllowedError")
       [] task.step = "stream" -> Ok(stream.s, stream.v)
       [] task.step = "access" -> Ok(access.s, access.v)
       [] task.step = "next" -> FsNext(s, task.state, node)
       [] task.step = "get" /\ at # 0 -> IF FsNode(s, child).isDirectory # task.isDirectory THEN WebThrow(s, "TypeMismatchError") ELSE Child(s, name, task.isDirectory)
       [] at = 0 -> IF task.step = "remove" \/ ~task.isMade THEN WebThrow(s, "NotFoundError") ELSE Child(FsPut(s, id, name, FsNew(s, task.isDirectory)), name, task.isDirectory)
       [] FsNode(s, child).names # <<>> /\ ~task.isDeep -> WebThrow(s, "InvalidModificationError")
       \* The standard leaves the errors of the file system open. Browsers refuse to remove a locked file with this one.
       [] \E i \in DOMAIN below : FsIsLocked(s, below[i]) -> WebThrow(s, "NoModificationAllowedError")
       [] OTHER -> Ok(WebFold(FsErase, cut, below), Undefined)
FileSystemHandle_get_kind(s, this) == Ok(s, IF Slots(s, this).isDirectory THEN SV("directory") ELSE SV("file"))
FileSystemHandle_get_name(s, this) == LET path == Slots(s, this).path IN Ok(s, Str(path[Len(path)]))
FileSystemHandle_isSameEntry(s, this, a) == FsAsk(s, this, [step |-> "same", other |-> a[1]])
FileSystemFileHandle_getFile(s, this, a) == FsAsk(s, this, [step |-> "file"])
FileSystemFileHandle_createWritable(s, this, a) == FsAsk(s, this, [step |-> "stream", isKept |-> a[1]["keepExistingData"] = True])
FileSystemFileHandle_createSyncAccessHandle(s, this, a) == FsAsk(s, this, [step |-> "access"])
FileSystemDirectoryHandle_getFileHandle(s, this, a) == FsAsk(s, this, [step |-> "get", name |-> a[1].value, isDirectory |-> FALSE, isMade |-> a[2]["create"] = True])
FileSystemDirectoryHandle_getDirectoryHandle(s, this, a) == FsAsk(s, this, [step |-> "get", name |-> a[1].value, isDirectory |-> TRUE, isMade |-> a[2]["create"] = True])
FileSystemDirectoryHandle_removeEntry(s, this, a) == FsAsk(s, this, [step |-> "remove", name |-> a[1].value, isDeep |-> a[2]["recursive"] = True])
FileSystemDirectoryHandle_resolve(s, this, a) == FsAsk(s, a[1], [step |-> "resolve", from |-> this])
\* A directory's asynchronous iterator, whose state is an object with the slots handle, as and past.
FileSystemDirectoryHandle_iterate(s, this, as) == LET made == StreamCell(s, [handle |-> this, as |-> as, past |-> {}]) IN Ok(made.s, made.v)
FsNext(s, state, node) ==
  LET slots == Slots(s, state)
      left == {i \in DOMAIN node.names : node.names[i] \notin slots.past}
      at == CHOOSE i \in left : \A j \in left : i <= j
      name == node.names[at]
      from == Slots(s, slots.handle)
      s1 == SetSlots(s, state, [past |-> slots.past \cup {name}])
      child == FsHandle(s1, from.key, Append(from.path, name), FsNode(s, node.ids[at]).isDirectory)
      pair == CreateArrayFromList(child.s, <<Str(name), child.v>>)
  IN IF left = {} THEN Ok(s, Empty) ELSE IF slots.as = "keys" THEN Ok(s1, [item |-> Str(name)]) ELSE IF slots.as = "values" THEN Ok(child.s, [item |-> child.v]) ELSE Ok(pair.s, [item |-> Val(pair)])
FsNextOf(s, state) == LET r == FsAsk(s, Slots(s, state).handle, [step |-> "next", state |-> state]) IN [s |-> r.s, v |-> Val(r)]

\* Whether the file that a File was made from has changed since, which gives the error for reading it (File API §4 and §6.2).
FsFault(s, blob) ==
  LET disk == WebSlotOr(s, blob, "disk", Absent)
      node == FsNode(s, disk[1])
  IN CASE disk = Absent -> "none" [] node.isGone -> "NotFoundError" [] node.version # disk[2] -> "NotReadableError" [] OTHER -> "none"

\* The writable stream (§2.5), with the slots file, key, buffer and seek, a Number.
FsStream(s, file, key, buffer) ==
  LET stream == WebAlloc(s, "FileSystemWritableFileStream", WritableStart @@ [file |-> file, key |-> key, buffer |-> buffer, seek |-> PosZero])
      Run(op) == [kind |-> "fs", op |-> op, stream |-> stream.v]
  IN WritableWith(stream, StreamNone, Run("write"), Run("close"), Run("abort"), OneNum, Absent)
FsRun(s, algorithm, args) ==
  LET stream == algorithm.stream
      asked == FsAsk(s, stream, IF algorithm.op = "write" THEN [step |-> "write", chunk |-> args[1]] ELSE [step |-> "close"])
  IN IF algorithm.op = "abort" THEN StreamResolved(FsRelease(s, Slots(s, stream).file), Undefined) ELSE [s |-> asked.s, v |-> Val(asked)]
\* What to do with a chunk, a WriteParams dictionary. One that a method of the stream converted has the type "converted".
FsIsPlain(v) == DOMAIN v \cap {"value", "id"} # {}
FsConverted(s, v) ==
  LET isBytes == WebIsSource(s, v) \/ WebIs(s, v, "Blob")
      r == IF v \in {Undefined, Null} \/ IsObject(v) THEN WebConvert(s, v, [k |-> "dictionary", name |-> "WriteParams"]) ELSE WebConvert(s, v, [k |-> "USVString"])
  IN IF v.type = "converted" THEN Ok(s, v.params) ELSE IF isBytes THEN Ok(s, FsPlain(v)) ELSE IF IsAbrupt(r) \/ v \in {Undefined, Null} \/ IsObject(v) THEN r ELSE Ok(r.s, FsPlain(Val(r)))
FsPlain(v) == [type |-> SV("write"), data |-> v]
FsWriteChunk(s, stream, chunk) ==
  LET input == FsConverted(s, chunk)
      r == IF IsAbrupt(input) THEN input ELSE FsWrite(input.s, stream, Val(input))
  \* A failed write leaves the stream errored for good. The standard doesn't release the lock then, but its tests expect it.
  IN IF IsAbrupt(r) THEN [r EXCEPT !.s = FsRelease(r.s, Slots(s, stream).file)] ELSE r
FsWrite(s, stream, params) ==
  LET slots == Slots(s, stream)
      Given(name) == IF name \in DOMAIN params THEN params[name] ELSE Null
      command == params["type"].value
      data == Given("data")
      fault == IF WebIs(s, data, "Blob") THEN FsFault(s, data) ELSE "none"
      bytes == IF data.type = "string" THEN WebUtf8Encode(data.value) ELSE IF WebIs(s, data, "Blob") THEN Slots(s, data).bytes ELSE WebSourceBytes(s, data)
      position == Given("position")
      size == Given("size")
      at == IF position = Null THEN slots.seek ELSE position.value
      end == NumAdd(at, NumFromInt(Len(bytes)))
      Change(buffer, seek) == Ok(SetSlots(s, stream, [buffer |-> buffer, seek |-> seek]), Undefined)
      old == Len(slots.buffer)
      Fits(to) == ~NumLess(NumFromInt(old), to) \/ FsHasRoom(s, slots.key, to, 0)
  IN CASE command = N("write") -> IF data = Null THEN ThrowTypeError(s) ELSE IF fault # "none" THEN WebThrow(s, fault) ELSE IF ~Fits(end) THEN WebThrowQuota(s, Null, Null)
                                  ELSE Change(FsWritten(slots.buffer, NumToInt(at), bytes), end)
       [] command = N("seek") -> IF position = Null THEN ThrowTypeError(s) ELSE Change(slots.buffer, position.value)
       [] OTHER -> IF size = Null THEN ThrowTypeError(s) ELSE IF ~Fits(size.value) THEN WebThrowQuota(s, Null, Null)
                   ELSE Change(FsResized(slots.buffer, NumToInt(size.value)), MathMin2(slots.seek, size.value))
FsSend(s, this, params) ==
  LET writer == WriterAcquire(s, this)
      r == WriterWrite(writer.s, Val(writer), [type |-> "converted", params |-> params])
  IN IF IsAbrupt(writer) THEN writer ELSE Ok(WriterRelease(r.s, Val(writer)), r.v)
FileSystemWritableFileStream_write(s, this, a) == FsSend(s, this, IF FsIsPlain(a[1]) THEN FsPlain(a[1]) ELSE a[1])
FileSystemWritableFileStream_seek(s, this, a) == FsSend(s, this, [type |-> SV("seek"), position |-> a[1]])
FileSystemWritableFileStream_truncate(s, this, a) == FsSend(s, this, [type |-> SV("truncate"), size |-> a[1]])

\* The synchronous access handle (§2.6).
FsAccess(s, this, Do(_, _)) == LET slots == Slots(s, this) IN IF slots.isOpen THEN Do(slots, FsNode(s, slots.file).bytes) ELSE WebThrow(s, "InvalidStateError")
FsStart(slots, options) == IF "at" \in DOMAIN options THEN options["at"].value ELSE NumFromInt(slots.at)
FileSystemSyncAccessHandle_read(s, this, a) ==
  FsAccess(s, this, LAMBDA slots, bytes :
    LET target == a[1]
        isBuffer == O(s, target).class = "arrayBuffer"
        view == StreamViewOf(s, target)
        room == IF ~isBuffer THEN view.length ELSE IF IsDetachedBuffer(s, target) THEN 0 ELSE ArrayBufferByteLength(s, target)
        start == FsStart(slots, a[2])
        from == NumToInt(start)
        count == IntegerMin(room, Len(bytes) - from)
        s1 == IF count = 0 THEN s ELSE SetBufferBytes(s, IF isBuffer THEN target ELSE view.buffer, IF isBuffer THEN 0 ELSE view.offset, SubSeq(bytes, from + 1, from + count))
    IN IF NumLess(NumFromInt(Len(bytes)), start) THEN Ok(SetSlots(s, this, [at |-> Len(bytes)]), IntV(0)) ELSE Ok(SetSlots(s1, this, [at |-> from + count]), IntV(count)))
FsIsOver(s, slots, old, size) == IF NumLess(NumFromInt(old), size) THEN ~FsHasRoom(s, slots.key, size, old) ELSE FALSE
FileSystemSyncAccessHandle_write(s, this, a) ==
  FsAccess(s, this, LAMBDA slots, bytes :
    LET given == WebSourceBytes(s, a[1])
        start == FsStart(slots, a[2])
        from == NumToInt(start)
        end == NumAdd(start, NumFromInt(Len(given)))
    IN IF FsIsOver(s, slots, Len(bytes), end) THEN WebThrowQuota(s, Null, Null)
       ELSE Ok(SetSlots(FsSave(s, slots.file, FsWritten(bytes, from, given)), this, [at |-> from + Len(given)]), IntV(Len(given))))
FileSystemSyncAccessHandle_truncate(s, this, a) ==
  FsAccess(s, this, LAMBDA slots, bytes :
    LET size == NumToInt(a[1].value)
    IN IF FsIsOver(s, slots, Len(bytes), a[1].value) THEN WebThrowQuota(s, Null, Null)
       ELSE Ok(SetSlots(FsSave(s, slots.file, FsResized(bytes, size)), this, [at |-> IntegerMin(slots.at, size)]), Undefined))
FileSystemSyncAccessHandle_getSize(s, this, a) == FsAccess(s, this, LAMBDA slots, bytes : Ok(s, IntV(Len(bytes))))
FileSystemSyncAccessHandle_flush(s, this, a) == FsAccess(s, this, LAMBDA slots, bytes : Ok(s, Undefined))
FileSystemSyncAccessHandle_close(s, this, a) ==
  LET slots == Slots(s, this) IN Ok(IF slots.isOpen THEN FsRelease(SetSlots(s, this, [isOpen |-> FALSE]), slots.file) ELSE s, Undefined)

\* A bucket's file system (§3).
FsOpen(s, this, bucket) ==
  LET key == <<LockOrigin(s, this), bucket>>
      made == WebInPage(FsRoot(s, key), WebHomeOf(s, this), LAMBDA t : FsHandle(t, key, <<<<>>>>, TRUE))
      done == StreamResolved(made.s, made.v)
  IN IF key[1] = <<>> THEN WebThrow(s, "SecurityError") ELSE Ok(done.s, done.v)
StorageManager_getDirectory(s, this, a) == FsOpen(s, this, 0)

\* Storage buckets. The agent's shelves give the buckets of an origin in order, and its buckets are records [name, origin, isRemoved, quota,
\* expires], where quota is a Number or Absent, and expires a script value.
NavigatorStorageBuckets_get_storageBuckets(s, this) == WebSame(s, this, "storageBuckets", "StorageBucketManager", <<>>)
BucketIsName(name) == Len(name) \in 1..64 /\ name[1] \notin {45, 95} /\ \A i \in DOMAIN name : name[i] \in 97..122 \cup 48..57 \cup {45, 95}
BucketShelf(s, origin) == LET shelves == WebState(s).shelves IN IF origin \in DOMAIN shelves THEN shelves[origin] ELSE <<>>
BucketIsOver(s, id) == LET bucket == WebState(s).buckets[id] IN IF bucket.expires = Null THEN FALSE ELSE NumLess(bucket.expires.value, SystemTime(s))
\* Takes a bucket's caches and files away.
BucketEmpty(s, key) ==
  LET emptied == SetCacheNames(s, key, <<>>)
      erased == WebFold(FsErase, emptied, FsBelow(s, FsDisk(s).roots[key]))
  IN IF key \notin DOMAIN FsDisk(s).roots THEN emptied ELSE SetFsDisk(erased, [FsDisk(erased) EXCEPT !.roots = [x \in DOMAIN @ \ {key} |-> @[x]]])
BucketDrop(s, origin, id) ==
  BucketEmpty(SetWebState(s, [shelves |-> (origin :> SelectSeq(BucketShelf(s, origin), LAMBDA x : x # id)) @@ WebState(s).shelves, buckets |-> [WebState(s).buckets EXCEPT ![id].isRemoved = TRUE]]), <<origin, id>>)
\* Removes the buckets that have expired.
BucketTidy(s, origin) == WebFold(LAMBDA t, id : IF BucketIsOver(t, id) THEN BucketDrop(t, origin, id) ELSE t, s, BucketShelf(s, origin))
BucketNamed(s, origin, name) == SelectSeq(BucketShelf(s, origin), LAMBDA id : WebState(s).buckets[id].name = name)
BucketAsk(s, this, task) ==
  LET origin == LockOrigin(s, this) IN
  IF origin = <<>> \/ WebPageAt(s, WebHomeOf(s, this)).isClosed THEN WebInPage(s, WebHomeOf(s, this), LAMBDA t : WebPromise(ThrowTypeError(t)))
  ELSE FsAsk(s, this, [kind |-> "bucket", origin |-> origin] @@ task)
StorageBucketManager_open(s, this, a) ==
  IF BucketIsName(a[1].value) THEN BucketAsk(s, this, [step |-> "open", name |-> a[1].value, options |-> a[2]]) ELSE ThrowTypeError(s)
StorageBucketManager_keys(s, this, a) == BucketAsk(s, this, [step |-> "keys"])
StorageBucketManager_delete(s, this, a) == IF BucketIsName(a[1].value) THEN BucketAsk(s, this, [step |-> "delete", name |-> a[1].value]) ELSE WebThrow(s, "InvalidCharacterError")
BucketRunTask(s, task) ==
  LET r == BucketDo(s, task) IN IF IsAbrupt(r) THEN StreamReject(r.s, task.promise, r.c.value) ELSE StreamResolve(r.s, task.promise, Val(r))
BucketDo(from, task) ==
  LET s == IF task.step \in {"open", "keys"} THEN BucketTidy(from, task.origin) ELSE from
      buckets == WebState(s).buckets
      Option(name, default) == IF name \in DOMAIN task.options THEN task.options[name] ELSE default
      quota == Option("quota", Absent)
      expires == Option("expires", Null)
      known == BucketNamed(s, task.origin, task.name)
      id == IF known = <<>> THEN Len(buckets) + 1 ELSE known[1]
      new == [name |-> task.name, origin |-> task.origin, isRemoved |-> FALSE, quota |-> IF quota = Absent THEN Absent ELSE quota.value, expires |-> Null]
      s1 == IF known # <<>> THEN s ELSE SetWebState(s, [buckets |-> Append(buckets, new), shelves |-> (task.origin :> Append(BucketShelf(s, task.origin), id)) @@ WebState(s).shelves])
      made == WebAlloc(SetWebState(s1, [buckets |-> [WebState(s1).buckets EXCEPT ![id].expires = expires]]), "StorageBucket", [bucket |-> id])
      isLate == IF expires = Null THEN FALSE ELSE NumLess(expires.value, SystemTime(s))
      isNothing == IF quota = Absent THEN FALSE ELSE NumIsZero(quota.value)
      shelf == BucketShelf(s, task.origin)
      own == Slots(s, task.this).bucket
      bucket == buckets[own]
      usage == Num(NumFromInt(FsUsage(s, <<bucket.origin, own>>)))
      estimate == WebRecord(s, <<<<SV("usage"), usage>>, <<SV("quota"), Num(IF bucket.quota = Absent THEN FsQuota ELSE MathMin2(bucket.quota, FsQuota))>>>>)
  IN CASE task.step = "open" -> IF isLate \/ isNothing THEN ThrowTypeError(s) ELSE Ok(made.s, made.v)
       [] task.step = "keys" -> CreateArrayFromList(s, [i \in DOMAIN shelf |-> Str(buckets[shelf[i]].name)])
       [] task.step = "delete" -> Ok(IF known = <<>> THEN s ELSE BucketDrop(s, task.origin, id), Undefined)
       [] bucket.isRemoved -> WebThrow(s, "InvalidStateError")
       [] task.step = "persisted" -> Ok(s, False)
       [] task.step = "estimate" -> Ok(estimate.s, estimate.v)
       [] task.step = "expire" -> Ok(SetWebState(s, [buckets |-> [buckets EXCEPT ![own].expires = task.expires]]), Undefined)
       [] task.step = "expires" -> Ok(s, bucket.expires)
StorageBucket_get_name(s, this) == Ok(s, Str(WebState(s).buckets[Slots(s, this).bucket].name))
\* The host has no user to ask, so a bucket never becomes persistent.
StorageBucket_persist(s, this, a) == BucketAsk(s, this, [step |-> "persisted"])
StorageBucket_persisted(s, this, a) == BucketAsk(s, this, [step |-> "persisted"])
StorageBucket_estimate(s, this, a) == BucketAsk(s, this, [step |-> "estimate"])
StorageBucket_setExpires(s, this, a) == BucketAsk(s, this, [step |-> "expire", expires |-> a[1]])
StorageBucket_expires(s, this, a) == BucketAsk(s, this, [step |-> "expires"])
StorageBucket_get_indexedDB(s, this) == WebSame(s, this, "indexedDB", "IDBFactory", [bucket |-> Slots(s, this).bucket])
StorageBucket_getDirectory(s, this, a) ==
  LET id == Slots(s, this).bucket IN IF WebState(s).buckets[id].isRemoved THEN WebThrow(s, "InvalidStateError") ELSE FsOpen(s, this, id)
