\* The blob binding (node_blob.cc) over its data queue (dataqueue/queue.cc). A handle's slot entries has what a blob is made of: octets of a buffer that
\* the blob took over, a part of a file, another blob's entries, or nothing.
NodeBlobClass(s, key, name, methods) ==
  LET f == Alloc(s, BuiltinObject(Intrinsic(s, "FunctionPrototype"), <<"WebNodeHidden", key>>, 0, name, TRUE, Empty, s.realmId))
      prototype == Alloc(f.s, PutProp(MakeObject(Intrinsic(s, "ObjectPrototype"), "ordinary", [none |-> TRUE]), SV("constructor"), DataDesc(f.v, TRUE, FALSE, TRUE)))
      Step(state, method) == LET made == NodeFunction(state, method[1], method[2], 0) IN SetO(made.s, prototype.v, PutProp(O(made.s, prototype.v), method[2], DataDesc(made.v, TRUE, TRUE, TRUE)))
      s1 == WebFold(Step, SetO(prototype.s, f.v, PutProp(O(prototype.s, f.v), SV("prototype"), DataDesc(prototype.v, TRUE, FALSE, FALSE))), methods)
  IN IF NodeKept(s, key) # Absent THEN [s |-> s, v |-> NodeKept(s, key)] ELSE [s |-> NodeKeep(s1, key, f.v).s, v |-> f.v]
NodeBlobMethods == {"blobGetReader", "blobSlice", "blobPull", "blobSetWakeup"}
NodeBlobCall(s, m, this, a) ==
  CASE m = "blobGetReader" -> NodeBlobGetReader(s, this)
    [] m = "blobSlice" -> NodeBlobHandle(s, NodeBlobPart(Slots(s, this).entries, NodeInt(a[1]), NodeInt(a[2])))
    [] m = "blobPull" -> NodeBlobPull(s, this, a[1])
    [] m = "blobSetWakeup" -> Ok(s, Undefined)
NodeBlobHandle(s, entries) ==
  LET class == NodeBlobClass(s, "blob", N("Blob"), <<<<<<"WebNodeHidden", "blobGetReader">>, SV("getReader")>>, <<<<"WebNodeHidden", "blobSlice">>, SV("slice")>>>>) IN
  OrdinaryCreateFromConstructor(class.s, class.v, "ObjectPrototype", "ordinary", [isHosted |-> TRUE, mode |-> 2, entries |-> entries])
NodeBlobSizes(entries) == NodeBlobTotal([i \in DOMAIN entries |-> entries[i].size], 1)
NodeBlobTotal(sizes, i) == IF i > Len(sizes) THEN 0 ELSE sizes[i] + NodeBlobTotal(sizes, i + 1)
NodeBlobPart(entries, from, to) ==
  LET size == NodeBlobSizes(entries)
      start == IF from > size THEN size ELSE from
      end == IF to > size THEN size ELSE to
  IN IF end <= start THEN <<>> ELSE NodeBlobParts(entries, 1, start, end - start)
NodeBlobParts(entries, i, start, remaining) ==
  LET entry == entries[i]
      count == IF remaining < entry.size - start THEN remaining ELSE entry.size - start
  IN IF remaining = 0 \/ i > Len(entries) THEN <<>> ELSE IF start > entry.size THEN NodeBlobParts(entries, i + 1, start - entry.size, remaining)
     ELSE <<NodeBlobCut(entry, start, count)>> \o NodeBlobParts(entries, i + 1, 0, remaining - count)
NodeBlobCut(entry, start, count) ==
  CASE entry.kind = "queue" -> [kind |-> "queue", size |-> count, entries |-> NodeBlobPart(entry.entries, start, start + count)]
    [] entry.kind = "bytes" /\ count = 0 -> [kind |-> "empty", size |-> 0]
    [] entry.kind = "empty" -> entry
    [] OTHER -> [entry EXCEPT !.from = @ + start, !.size = count]

Node_blob_createBlob(s, this, a) ==
  LET sources == Val(CreateListFromArrayLike(s, a[1], "all"))
      Step(got, v) ==
        LET isBuffer == O(got.s, v).class = "arrayBuffer"
            view == StreamViewOf(got.s, v)
            buffer == IF isBuffer THEN v ELSE view.buffer
            entry == [kind |-> "bytes", block |-> BufferBlock(got.s, buffer), from |-> IF isBuffer THEN 0 ELSE view.offset, size |-> IF isBuffer THEN BufferBlock(got.s, buffer).size ELSE view.length]
        IN IF NodeHasSlot(got.s, v, "entries") THEN [got EXCEPT !.entries = Append(@, [kind |-> "queue", size |-> NodeBlobSizes(Slots(got.s, v).entries), entries |-> Slots(got.s, v).entries])]
           ELSE [s |-> IF StreamCanTransfer(got.s, buffer) THEN DetachArrayBuffer(got.s, buffer) ELSE got.s, entries |-> Append(got.entries, entry)]
      made == WebFold(Step, [s |-> s, entries |-> <<>>], sources)
  IN NodeBlobHandle(made.s, made.entries)
Node_blob_concat(s, this, a) ==
  LET sources == Val(CreateListFromArrayLike(s, a[1], "all"))
      Bytes(v) == IF O(s, v).class = "arrayBuffer" THEN BufferBytes(s, v, 0, BufferBlock(s, v).size) ELSE NodeBytesIn(s, v, 0, StreamViewOf(s, v).length)
      made == StreamBufferOf(s, FoldLeftSeq([i \in DOMAIN sources |-> Bytes(sources[i])]))
  IN Ok(made.s, made.v)
Node_blob_createBlobFromFilePath(s, this, a) ==
  LET path == NodePathOf(s, a[1])
      found == NodeStatPath(s, path, TRUE)
      e == NodeUvError(s, found.error, "stat", path, Absent)
      mark == NodeBlobMark(s, path)
      made == NodeBlobHandle(s, <<[kind |-> "file", path |-> path, mark |-> mark, from |-> 0, size |-> mark[1]]>>)
  IN IF found.error # "" THEN ThrowValue(e.s, e.v) ELSE CreateArrayFromList(made.s, <<Val(made), IntV(mark[1])>>)
\* What tells that a file changed: its size and when.
NodeBlobMark(s, path) ==
  LET found == NodeFind(s, path, TRUE)
      inode == NodeInodeAt(s, found.at)
  IN IF found.error # "" THEN <<>> ELSE <<Len(inode.bytes), inode.modified>>

\* The binding's data objects, by their id.
NodeBlobObjects(s) == LET held == NodeKept(s, "blobObjects") IN IF held = Absent THEN <<>> ELSE held
Node_blob_storeDataObject(s, this, a) == NodeKeep(s, "blobObjects", (a[1].value :> <<a[2], a[3], a[4]>>) @@ NodeBlobObjects(s))
Node_blob_getDataObject(s, this, a) ==
  LET objects == NodeBlobObjects(s) IN IF a[1].value \in DOMAIN objects THEN CreateArrayFromList(s, objects[a[1].value]) ELSE Ok(s, Undefined)
Node_blob_revokeObjectURL(s, this, a) ==
  LET parsed == WebParseUrl(a[1].value, Empty)
      parts == WebSplitOn(WebWritePath(parsed.url), 58)
      objects == NodeBlobObjects(s)
  IN IF ~parsed.ok THEN Ok(s, Undefined) ELSE IF Len(parts) # 2 THEN Ok(s, Undefined) ELSE NodeKeep(s, "blobObjects", [id \in DOMAIN objects \ {parts[2]} |-> objects[id]])

\* A reader's pulls: each entry gives its octets and then an end, which only the last one's tells as the end.
NodeBlobSteps(entries, i) == IF i > Len(entries) THEN <<>> ELSE NodeBlobEntrySteps(entries[i]) \o <<[kind |-> "end"]>> \o NodeBlobSteps(entries, i + 1)
NodeBlobEntrySteps(entry) ==
  LET inner == NodeBlobSteps(entry.entries, 1) IN
  CASE entry.kind = "empty" -> <<>> [] entry.kind = "queue" -> SubSeq(inner, 1, Len(inner) - (IF inner = <<>> THEN 0 ELSE 1)) [] OTHER -> <<entry>>
NodeBlobGetReader(s, this) ==
  LET class == NodeBlobClass(s, "blobReader", N("BlobReader"), <<<<<<"WebNodeHidden", "blobPull">>, SV("pull")>>, <<<<"WebNodeHidden", "blobSetWakeup">>, SV("setWakeup")>>>>)
      steps == NodeBlobSteps(Slots(s, this).entries, 1)
  IN NodeWrap(class.s, class.v, N("BLOBREADER"), [steps |-> IF steps = <<>> THEN <<[kind |-> "end"]>> ELSE steps, at |-> 1, fd |-> Absent, position |-> 0])
NodeBlobTell(s, this, callback, args, status) == LET r == NodeCallWith(s, this, callback, args) IN IF IsAbrupt(r) THEN r ELSE Ok(r.s, IntV(status))
NodeBlobNext(s, this) == SetSlots(s, this, [at |-> Slots(s, this).at + 1])
NodeBlobEnd(s, this, callback) ==
  LET status == IF Slots(s, this).at = Len(Slots(s, this).steps) THEN 0 ELSE 1 IN NodeBlobTell(NodeBlobNext(s, this), this, callback, <<IntV(status), Undefined>>, status)
NodeBlobPull(s, this, callback) ==
  LET slots == Slots(s, this)
      step == slots.steps[slots.at]
      buffer == StreamBufferOf(NodeBlobNext(s, this), BlockBytes(step.block, step.from, step.size))
      opened == NodeOpenPath(s, step.path, 0, 0)
      isGood == IF slots.fd # Absent THEN TRUE ELSE IF opened.error # "" THEN FALSE ELSE NodeBlobMark(s, step.path) = step.mark
      s1 == IF slots.fd # Absent THEN s ELSE SetSlots(opened.s, this, [fd |-> opened.fields[1], position |-> 0])
  IN IF slots.at > Len(slots.steps) THEN NodeBlobTell(s, this, callback, <<IntV(0)>>, 0)
     ELSE IF step.kind = "end" THEN NodeBlobEnd(s, this, callback)
     ELSE IF step.kind = "bytes" THEN NodeBlobTell(buffer.s, this, callback, <<IntV(1), buffer.v>>, 1)
     ELSE IF ~isGood THEN NodeBlobTell(IF opened.error # "" THEN s ELSE NodeCloseFd(opened.s, opened.fields[1]).s, this, callback, <<IntV(0 - 22), Undefined>>, 0 - 22)
     ELSE IF NodeBlobMark(s, step.path) # step.mark THEN NodeBlobRefuse(s1, this, callback)
     ELSE Ok(NodeRequest(s1, [kind |-> "pullBlob", reader |-> this, callback |-> callback]), IntV(3))
NodeBlobClose(s, this) == NodeBlobNext(SetSlots(NodeCloseFd(s, Slots(s, this).fd).s, this, [fd |-> Absent]), this)
NodeBlobRefuse(s, this, callback) == NodeBlobTell(NodeBlobClose(s, this), this, callback, <<IntV(0 - 22), Undefined>>, 0 - 22)
NodeRunPullBlob(s, task) ==
  LET this == task.reader
      s0 == NodeRequestCount(s, 0 - 1)
      slots == Slots(s, this)
      step == slots.steps[slots.at]
      left == step.size - slots.position
      read == NodeReadFd(s0, slots.fd, IF left > 65536 THEN 65536 ELSE left, step.from + slots.position)
      made == StreamBufferOf(SetSlots(read.s, this, [position |-> slots.position + Len(read.fields)]), read.fields)
  IN IF NodeBlobMark(s, step.path) # step.mark THEN NodeBlobRefuse(s0, this, task.callback).s
     ELSE IF read.fields = <<>> THEN NodeBlobEnd(NodeBlobClose(s0, this), this, task.callback).s
     ELSE NodeBlobTell(made.s, this, task.callback, <<IntV(1), made.v>>, 1).s
