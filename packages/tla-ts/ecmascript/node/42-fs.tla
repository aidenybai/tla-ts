\* The fs binding (node_file.cc). A call without a request does its work at once, and one with a request, or with the symbol that stands for a
\* promise, does it when the event loop gets to it.
NodeErrnos ==
  LET entries == NodeShape_uv_getErrorMap.entries
      Step(known, entry) == (NodeNameOf(entry[2].items[1].v) :> [name |-> entry[2].items[1].v.value, code |-> entry[1].v, text |-> entry[2].items[2].v.value]) @@ known
  IN WebFold(Step, <<>>, entries)
NodeErrno(error) == NodeErrnos[error].code
NodeQuoted(path) == IF path = Absent THEN <<>> ELSE <<32, 39>> \o path \o <<39>>
\* UVException (api/exceptions.cc): an error of a system call that failed, [s, v].
NodeUvError(s, error, syscall, path, dest) ==
  LET known == NodeErrnos[error]
      text == NodeUnits(error) \o N(": ") \o known.text \o N(", ") \o NodeUnits(syscall) \o NodeQuoted(path) \o (IF dest = Absent THEN <<>> ELSE N(" ->") \o NodeQuoted(dest))
      made == Construct(s, Intrinsic(s, "Error"), <<Str(text)>>, Intrinsic(s, "Error"))
      pairs == <<<<N("errno"), known.code>>, <<N("code"), Str(NodeUnits(error))>>, <<N("syscall"), Str(NodeUnits(syscall))>>>> \o (IF path = Absent THEN <<>> ELSE <<<<N("path"), Str(path)>>>>) \o (IF dest = Absent THEN <<>> ELSE <<<<N("dest"), Str(dest)>>>>)
  IN [s |-> NodeGive(made.s, Val(made), pairs), v |-> Val(made)]
NodePathOf(s, v) == IF IsString(v) THEN v.value ELSE WebUtf8Decode(WebSourceBytes(s, v))
\* A name or path as a script gets it, in the encoding that it asks for.
NodePathValue(s, units, encoding) ==
  LET kind == NodeEncodingOf(encoding, NodeUtf8)
      bytes == WebUtf8Encode(units)
      made == NodeBuffer(s, bytes)
  IN IF kind = NodeRaw THEN made ELSE [s |-> s, v |-> Str(IF kind = NodeUtf8 THEN units ELSE NodeTextOf(bytes, kind))]
NodePathValues(s, list, encoding) ==
  LET Step(got, units) == LET made == NodePathValue(got.s, units, encoding) IN [s |-> made.s, list |-> Append(got.list, made.v)]
      all == WebFold(Step, [s |-> s, list |-> <<>>], list)
      made == CreateArrayFromList(all.s, all.list)
  IN [s |-> made.s, v |-> Val(made)]

\* What each call does: an outcome, as those of the files are.
NodeFsPath(s, a, i) == NodePathOf(s, a[i])
NodeFsFd(a) == NodeInt(a[1])
NodeFsFound(s, a, isFollowed) == NodeFind(s, NodeFsPath(s, a, 1), isFollowed)
NodePosition(v) == IF v = Undefined \/ v = Null THEN 0 - 1 ELSE IF IsBigInt(v) THEN NumToSmallInt(BigIntToNumber(v.value)) ELSE NodeInt(v)
NodeFsAccess(s, a) ==
  LET found == NodeFsFound(s, a, TRUE) IN
  IF found.error # "" THEN NodeFailed(s, found.error) ELSE IF NodeMay(NodeInodeAt(s, found.at), NodeInt(a[2])) THEN NodeDid(s, Undefined) ELSE NodeFailed(s, "EACCES")
NodeFsRead(s, a, position) ==
  LET r == NodeReadFd(s, NodeFsFd(a), NodeInt(a[4]), position) IN
  IF r.error # "" THEN r ELSE [r EXCEPT !.s = NodePutBytes(@, a[2], NodeInt(a[3]), r.fields), !.fields = <<>>]
NodeFsBuffers(s, v) == LET list == CreateListFromArrayLike(s, v, "all") IN Val(list)
NodeFsReadBuffers(s, a) ==
  LET buffers == NodeFsBuffers(s, a[2])
      count == WebFold(LAMBDA sum, one : sum + NodeLengthOf(s, one), 0, buffers)
      r == NodeReadFd(s, NodeFsFd(a), count, NodePosition(Arg(a, 3)))
      Step(got, one) == LET size == NodeLengthOf(s, one) IN [s |-> NodePutBytes(got.s, one, 0, SubSeq(got.left, 1, IF size > Len(got.left) THEN Len(got.left) ELSE size)), left |-> WebFrom(got.left, size + 1)]
  IN IF r.error # "" THEN r ELSE [r EXCEPT !.s = WebFold(Step, [s |-> r.s, left |-> r.fields], buffers).s, !.fields = <<>>]
NodeFsOpen(s, a) == LET r == NodeOpenPath(s, NodeFsPath(s, a, 1), NodeInt(a[2]), NodeInt(a[3])) IN [r EXCEPT !.fields = <<>>]
NodeFsOpenHandle(s, a) ==
  LET r == NodeOpenPath(s, NodeFsPath(s, a, 1), NodeInt(a[2]), NodeInt(a[3]))
      made == NodeFileHandle(r.s, r.fields[1])
  IN IF r.error # "" THEN r ELSE NodeDid(made.s, Val(made))
NodeFsMakeDirectory(s, a) ==
  LET path == NodeFsPath(s, a, 1)
      r == NodeMakeDirectories(s, path, NodeInt(a[2]))
  IN IF a[3] # True THEN NodeMakeDirectory(s, path, NodeInt(a[2])) ELSE IF r.error # "" THEN r ELSE NodeDid(r.s, IF r.fields = <<>> THEN Undefined ELSE Str(r.fields))
NodeFsList(s, a) ==
  LET found == NodeFsFound(s, a, TRUE)
      kind == NodeInodeAt(s, found.at).kind
      entries == NodeEntryList(s, found)
      names == NodePathValues(s, [i \in DOMAIN entries |-> entries[i][1]], a[2])
      types == CreateArrayFromList(names.s, [i \in DOMAIN entries |-> IntV(entries[i][2])])
      both == CreateArrayFromList(types.s, <<names.v, Val(types)>>)
  IN IF found.error # "" THEN NodeFailed(s, found.error)
     ELSE IF kind # "directory" THEN NodeFailed(s, "ENOTDIR")
     ELSE IF ~NodeMay(NodeInodeAt(s, found.at), 4) THEN NodeFailed(s, "EACCES")
     ELSE IF NodeIsTrue(a[3]) THEN NodeDid(both.s, Val(both)) ELSE NodeDid(names.s, names.v)
\* Every directory below a path, breadth first, as [name, entries].
NodeBelow(s, path, queue, done) ==
  LET name == queue[1]
      found == NodeFind(s, path \o <<47>> \o name, TRUE)
      entries == NodeEntryList(s, found)
      inner == SelectSeq(entries, LAMBDA one : one[2] = 2)
      Inside(one) == IF name = <<>> THEN one ELSE name \o <<47>> \o one
  IN IF queue = <<>> THEN done ELSE NodeBelow(s, path, Tail(queue) \o [i \in DOMAIN inner |-> Inside(inner[i][1])], Append(done, [name |-> name, entries |-> entries]))
NodeFsListAll(s, a) ==
  LET found == NodeFsFound(s, a, TRUE)
      all == NodeBelow(s, NodeFsPath(s, a, 1), <<<<>>>>, <<>>)
      Inside(dir) == [i \in DOMAIN dir.entries |-> IF dir.name = <<>> THEN dir.entries[i][1] ELSE dir.name \o <<47>> \o dir.entries[i][1]]
      Bare(dir) == [i \in DOMAIN dir.entries |-> dir.entries[i][1]]
      Types(dir) == [i \in DOMAIN dir.entries |-> dir.entries[i][2]]
      paths == NodePathValues(s, ConcatMap(all, Inside), a[2])
      names == NodePathValues(s, ConcatMap(all, Bare), a[2])
      types == StreamBytes(names.s, ConcatMap(all, Types))
      counts == NodeTyped(types.s, "Uint32Array", Len(all))
      counted == WebFold(LAMBDA state, i : NodeWriteInt(state, counts.v, i - 1, Len(all[i].entries)), counts.s, [i \in DOMAIN all |-> i])
      dirs == NodePathValues(counted, [i \in DOMAIN all |-> all[i].name], a[2])
      whole == CreateArrayFromList(dirs.s, <<names.v, types.v, counts.v, dirs.v>>)
  IN IF found.error # "" THEN NodeFailed(s, found.error)
     ELSE IF NodeInodeAt(s, found.at).kind # "directory" THEN NodeFailed(s, "ENOTDIR")
     ELSE IF NodeIsTrue(a[3]) THEN NodeDid(whole.s, Val(whole)) ELSE NodeDid(paths.s, paths.v)
NodeFsReadLink(s, a) ==
  LET found == NodeFsFound(s, a, FALSE)
      made == NodePathValue(s, NodeInodeAt(s, found.at).target, Arg(a, 2))
  IN IF found.error # "" THEN NodeFailed(s, found.error) ELSE IF NodeInodeAt(s, found.at).kind # "link" THEN NodeFailed(s, "EINVAL") ELSE NodeDid(made.s, made.v)
NodeFsRealPath(s, a) ==
  LET found == NodeFsFound(s, a, TRUE)
      made == NodePathValue(s, NodePathText(found.names), Arg(a, 2))
  IN IF found.error # "" THEN NodeFailed(s, found.error) ELSE NodeDid(made.s, made.v)
NodeFsStat(s, a) ==
  LET r == NodeStatPath(s, NodeFsPath(s, a, 1), TRUE) IN IF Arg(a, 4) = False /\ r.error \in {"ENOENT", "ENOTDIR"} THEN NodeDid(s, Undefined) ELSE r
NodeFsStatLink(s, a) ==
  LET r == NodeStatPath(s, NodeFsPath(s, a, 1), FALSE) IN IF Arg(a, 4) = False /\ r.error \in {"ENOENT", "ENOTDIR"} THEN NodeDid(s, Undefined) ELSE r
NodeFsStatFd(s, a) ==
  LET file == NodeOpened(s, NodeFsFd(a))
      own == [i \in 1 .. 18 |-> IF i = 2 THEN NumFromInt(33188) ELSE PosZero]
  IN IF file = Absent /\ NodeIsStd(s, NodeFsFd(a)) THEN [NodeDid(s, Absent) EXCEPT !.fields = own]
     ELSE IF file = Absent THEN NodeFailed(s, "EBADF")
     ELSE IF NodeInodeAt(s, file.at).kind = "file" /\ ~NodeInodeAt(s, file.at).isGiven THEN NodeAskFile(file.names)
     ELSE [NodeDid(s, Absent) EXCEPT !.fields = NodeStatFields(s, file.at)]
\* A file system's own fields: its type, block size, blocks, free and available ones, files and free ones, and fragment size.
NodeFsStatWhole(s, a) ==
  LET found == NodeFsFound(s, a, TRUE) IN
  IF found.error # "" THEN NodeFailed(s, found.error) ELSE [NodeDid(s, Absent) EXCEPT !.fields = [i \in 1 .. 8 |-> NumFromInt(<<26, 4096, 121000000, 60000000, 60000000, 1200000000, 1199000000, 4096>>[i])]]
NodeTimeOf(v) ==
  LET seconds == MathFloor(v.value) IN <<seconds, MathFloor(NumMul(NumSub(v.value, seconds), NumFromInt(1000000000)))>>
NodeFsTimes(s, found, a) == NodeChange(s, found, LAMBDA inode : [inode EXCEPT !.accessed = NodeTimeOf(a[2]), !.modified = NodeTimeOf(a[3])])
NodeFsMode(s, found, a) == NodeChange(s, found, LAMBDA inode : [inode EXCEPT !.mode = NodeInt(a[2]) % 4096])
NodeFsOwner(s, found, a) ==
  LET inode == NodeInodeAt(s, found.at)
      IsKept(v, own) == NumLess(v.value, PosZero) \/ NumLess(NumFromInt(2147483646), v.value) \/ NodeInt(v) = own
  IN IF found.error # "" THEN NodeFailed(s, found.error)
     ELSE IF IsKept(a[2], inode.uid) /\ IsKept(a[3], inode.gid) THEN NodeChange(s, found, LAMBDA one : one) ELSE NodeFailed(s, "EPERM")
NodeRandomNames == N("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789")
NodeRandomText(s, count) ==
  LET Step(got, i) == LET r == WebRandom(got.s) IN [s |-> r.s, units |-> Append(got.units, NodeRandomNames[1 + NumToInt(MathFloor(NumMul(Val(r).value, NumFromInt(62))))])]
  IN WebFold(Step, [s |-> s, units |-> <<>>], [i \in 1 .. count |-> i])
NodeFsTemporary(s, a, isFile) ==
  LET name == NodeRandomText(s, 6)
      path == NodeFsPath(s, a, 1) \o name.units
      made == IF isFile THEN NodeOpenPath(name.s, path, 2562, 384) ELSE NodeMakeDirectory(name.s, path, 448)
      text == NodePathValue(made.s, path, Arg(a, 2))
      pair == CreateArrayFromList(text.s, <<text.v, made.value>>)
  IN IF made.error # "" THEN made ELSE IF isFile THEN NodeDid(pair.s, Val(pair)) ELSE NodeDid(text.s, text.v)
NodeFsSync(s, a) == IF NodeIsOpen(s, NodeFsFd(a)) \/ NodeIsStd(s, NodeFsFd(a)) THEN NodeDid(s, Undefined) ELSE NodeFailed(s, "EBADF")
NodeFsDo(s, name, a) ==
  CASE name = "access" -> NodeFsAccess(s, a)
    [] name = "open" -> NodeFsOpen(s, a)
    [] name = "openFileHandle" -> NodeFsOpenHandle(s, a)
    [] name = "close" -> NodeCloseFd(s, NodeFsFd(a))
    [] name = "read" -> NodeFsRead(s, a, NodePosition(Arg(a, 5)))
    [] name = "readBuffers" -> NodeFsReadBuffers(s, a)
    [] name = "writeBuffer" -> NodeWriteFd(s, NodeFsFd(a), NodeBytesIn(s, a[2], NodeInt(a[3]), NodeInt(a[4])), NodePosition(Arg(a, 5)))
    [] name = "writeBuffers" -> NodeWriteFd(s, NodeFsFd(a), ConcatMap(NodeFsBuffers(s, a[2]), LAMBDA one : WebSourceBytes(s, one)), NodePosition(Arg(a, 3)))
    [] name = "writeString" -> NodeWriteFd(s, NodeFsFd(a), NodeBytesOf(a[2].value, NodeEncodingOf(Arg(a, 4), NodeUtf8)), NodePosition(Arg(a, 3)))
    [] name = "rename" -> NodeRenamePath(s, NodeFsPath(s, a, 1), NodeFsPath(s, a, 2))
    [] name = "ftruncate" -> NodeResize(s, NodeFsFd(a), NodeInt(a[2]))
    [] name = "rmdir" -> NodeRemoveDirectory(s, NodeFsPath(s, a, 1))
    [] name = "mkdir" -> NodeFsMakeDirectory(s, a)
    [] name = "readdir" -> NodeFsList(s, a)
    [] name = "readdirRecursive" -> NodeFsListAll(s, a)
    [] name = "stat" -> NodeFsStat(s, a)
    [] name = "lstat" -> NodeFsStatLink(s, a)
    [] name = "fstat" -> NodeFsStatFd(s, a)
    [] name = "statfs" -> NodeFsStatWhole(s, a)
    [] name = "link" -> NodeLinkPath(s, NodeFsPath(s, a, 1), NodeFsPath(s, a, 2))
    [] name = "symlink" -> NodeSymlinkPath(s, NodeFsPath(s, a, 1), NodeFsPath(s, a, 2))
    [] name = "readlink" -> NodeFsReadLink(s, a)
    [] name = "unlink" -> NodeRemovePath(s, NodeFsPath(s, a, 1))
    [] name = "realpath" -> NodeFsRealPath(s, a)
    [] name = "copyFile" -> NodeCopyPath(s, NodeFsPath(s, a, 1), NodeFsPath(s, a, 2), NodeInt(a[3]))
    [] name = "chmod" -> NodeFsMode(s, NodeFsFound(s, a, TRUE), a)
    [] name = "fchmod" -> NodeFsMode(s, NodeFindFd(s, NodeFsFd(a)), a)
    [] name = "chown" -> NodeFsOwner(s, NodeFsFound(s, a, TRUE), a)
    [] name = "fchown" -> NodeFsOwner(s, NodeFindFd(s, NodeFsFd(a)), a)
    [] name = "lchown" -> NodeFsOwner(s, NodeFsFound(s, a, FALSE), a)
    [] name = "utimes" -> NodeFsTimes(s, NodeFsFound(s, a, TRUE), a)
    [] name = "futimes" -> NodeFsTimes(s, NodeFindFd(s, NodeFsFd(a)), a)
    [] name = "lutimes" -> NodeFsTimes(s, NodeFsFound(s, a, FALSE), a)
    [] name = "mkdtemp" -> NodeFsTemporary(s, a, FALSE)
    [] name = "mkstemp" -> NodeFsTemporary(s, a, TRUE)
    [] name \in {"fsync", "fdatasync"} -> NodeFsSync(s, a)

\* The name of each call's system call where it is another, and which of the arguments are paths.
NodeFsSyscall(name) ==
  CASE name \in {"readdir", "readdirRecursive"} -> "scandir" [] name = "openFileHandle" -> "open" [] name = "readBuffers" -> "read" [] name \in {"writeBuffer", "writeBuffers", "writeString"} -> "write"
    [] name = "copyFile" -> "copyfile" [] name \in {"utimes", "futimes", "lutimes"} -> (CASE name = "utimes" -> "utime" [] name = "futimes" -> "futime" [] OTHER -> "lutime") [] OTHER -> name
NodeFsFdCalls == {"close", "read", "readBuffers", "writeBuffer", "writeBuffers", "writeString", "ftruncate", "fstat", "fchmod", "fchown", "futimes", "fsync", "fdatasync"}
NodeFsError(s, name, a, error) ==
  NodeUvError(s, error, NodeFsSyscall(name), IF name \in NodeFsFdCalls THEN Absent ELSE NodeFsPath(s, a, 1) \o (IF name \in {"mkdtemp", "mkstemp"} THEN N("XXXXXX") ELSE <<>>),
              IF name \in {"rename", "link", "symlink", "copyFile"} THEN NodeFsPath(s, a, 2) ELSE Absent)
\* The value of an outcome, whose fields go in an array that all calls share, or in a promise's own.
NodeFsIsBig(name, a) == name \in {"stat", "lstat", "fstat", "statfs"} /\ Arg(a, 2) = True
NodeFsValue(s, name, a, r, isOwn) ==
  LET isBig == NodeFsIsBig(name, a)
      shared == NodeField(s, "fs", IF name = "statfs" THEN (IF isBig THEN N("bigintStatFsValues") ELSE N("statFsValues")) ELSE IF isBig THEN N("bigintStatValues") ELSE N("statValues"))
      own == NodeTyped(s, IF isBig THEN "BigInt64Array" ELSE "Float64Array", Len(r.fields))
  IN IF r.value # Absent THEN [s |-> s, v |-> r.value]
     ELSE IF isOwn THEN [s |-> NodeFillFields(own.s, own.v, r.fields, isBig, 0), v |-> own.v]
     ELSE [s |-> NodeFillFields(s, shared, r.fields, isBig, 0), v |-> shared]
NodeFillFields(s, array, fields, isBig, from) ==
  IF isBig THEN NodePutBytes(s, array, 8 * from, ConcatMap(fields, LAMBDA number : NodeLittle(number, 8)))
  ELSE WebFold(LAMBDA state, i : NodeWrite(state, array, from + i - 1, fields[i]), s, [i \in DOMAIN fields |-> i])
NodeLittle(number, count) ==
  IF count = 0 THEN <<>> ELSE LET high == MathFloor(NumDivide(number, NumFromInt(256))) IN <<NumToInt(NumSub(number, NumMul(high, NumFromInt(256))))>> \o NodeLittle(high, count - 1)

\* A call whose request, where it has one, is its argument i.
NodeFs(s, name, a, i) ==
  LET request == Arg(a, i)
      r == NodeFsDo(s, name, a)
      thrown == NodeFsError(r.s, name, a, r.error)
      value == NodeFsValue(r.s, name, a, r, FALSE)
      wrapped == NodeWrap(s, Intrinsic(s, "Object"), N("FSREQPROMISE"), [none |-> TRUE])
      promise == StreamNewPromise(wrapped.s)
      Later(state, v, settled) == NodeRequest(state, [kind |-> "request", name |-> name, a |-> a, request |-> v, promise |-> settled])
  IN IF IsObject(request) THEN Ok(Later(s, request, Absent), Undefined)
     ELSE IF request = NodeSymbol("fs_use_promises_symbol") THEN Ok(Later(promise.s, Val(wrapped), promise.v), promise.v)
     ELSE IF r.error # "" THEN ThrowValue(thrown.s, thrown.v) ELSE Ok(value.s, value.v)
\* A write that gives its failure to an object rather than throw it.
NodeFsWrite(s, name, a, i) ==
  LET r == NodeFsDo(s, name, a) IN
  IF Len(a) <= i THEN NodeFs(s, name, a, i)
  ELSE IF r.error = "" THEN Ok(r.s, r.value)
  ELSE Ok(NodeGive(r.s, a[i + 1], <<<<N("errno"), NodeErrno(r.error)>>, <<N("code"), Str(NodeUnits(r.error))>>, <<N("syscall"), SV("write")>>>>), Undefined)
NodeRequest(s, task) == NodeLater(SetNode(s, [requests |-> NodeState(s).requests + 1]), 0, task)
NodeRunRequest(s, task) ==
  LET s0 == SetNode(s, [requests |-> NodeState(s).requests - 1])
      r == NodeFsDo(s0, task.name, task.a)
      failed == NodeFsError(r.s, task.name, task.a, r.error)
      value == NodeFsValue(r.s, task.name, task.a, r, task.promise # Absent)
      args == IF r.error # "" THEN <<failed.v>> ELSE IF value.v = Undefined THEN <<Null>> ELSE <<Null, value.v>>
      ended == IF r.error # "" THEN failed.s ELSE value.s
      slots == Slots(ended, task.request)
      Settle(state) == IF r.error # "" THEN StreamReject(state, task.promise, failed.v) ELSE StreamResolve(state, task.promise, value.v)
  IN IF task.promise = Absent THEN NodeCall(ended, task.request, SV("oncomplete"), args).s
     ELSE NodeAfterCall(NodePopAsync(Settle(NodePushAsync(NodeDeepen(ended, 1), slots.asyncId, slots.triggerId, task.request)), slots.asyncId))
NodeBases_fs_FSReqCallback == <<"Async">>
Node_fs_FSReqCallback_new(s, nt, a) == NodeWrap(s, nt, N("FSREQCALLBACK"), [none |-> TRUE])
Node_fs_FSReqCallback_cancel(s, this, a) == Ok(s, IntV(NodeInt(NodeErrno("EBUSY"))))

Node_fs_access(s, this, a) == NodeFs(s, "access", a, 3)
Node_fs_open(s, this, a) == NodeFs(s, "open", a, 4)
Node_fs_openFileHandle(s, this, a) == NodeFs(s, "openFileHandle", a, 4)
Node_fs_close(s, this, a) == NodeFs(s, "close", a, 2)
Node_fs_read(s, this, a) == NodeFs(s, "read", a, 6)
Node_fs_readBuffers(s, this, a) == NodeFs(s, "readBuffers", a, 4)
Node_fs_writeBuffer(s, this, a) == NodeFsWrite(s, "writeBuffer", a, 6)
Node_fs_writeBuffers(s, this, a) == NodeFs(s, "writeBuffers", a, 4)
Node_fs_writeString(s, this, a) == NodeFsWrite(s, "writeString", a, 5)
Node_fs_rename(s, this, a) == NodeFs(s, "rename", a, 3)
Node_fs_ftruncate(s, this, a) == NodeFs(s, "ftruncate", a, 3)
Node_fs_rmdir(s, this, a) == NodeFs(s, "rmdir", a, 2)
Node_fs_mkdir(s, this, a) == NodeFs(s, "mkdir", a, 4)
Node_fs_readdir(s, this, a) == NodeFs(s, "readdir", a, 4)
Node_fs_readdirRecursive(s, this, a) == NodeFs(s, "readdirRecursive", a, 4)
Node_fs_stat(s, this, a) == NodeFs(s, "stat", a, 3)
Node_fs_lstat(s, this, a) == NodeFs(s, "lstat", a, 3)
Node_fs_fstat(s, this, a) ==
  IF Arg(a, 4) = True /\ NodeFsStatFd(s, a).error # "" THEN Ok(s, Undefined) ELSE NodeFs(s, "fstat", a, 3)
Node_fs_statfs(s, this, a) == NodeFs(s, "statfs", a, 3)
Node_fs_link(s, this, a) == NodeFs(s, "link", a, 3)
Node_fs_symlink(s, this, a) == NodeFs(s, "symlink", a, 4)
Node_fs_readlink(s, this, a) == NodeFs(s, "readlink", a, 3)
Node_fs_unlink(s, this, a) == NodeFs(s, "unlink", a, 2)
Node_fs_realpath(s, this, a) == NodeFs(s, "realpath", a, 3)
Node_fs_copyFile(s, this, a) == NodeFs(s, "copyFile", a, 4)
Node_fs_chmod(s, this, a) == NodeFs(s, "chmod", a, 3)
Node_fs_fchmod(s, this, a) == NodeFs(s, "fchmod", a, 3)
Node_fs_chown(s, this, a) == NodeFs(s, "chown", a, 4)
Node_fs_fchown(s, this, a) == NodeFs(s, "fchown", a, 4)
Node_fs_lchown(s, this, a) == NodeFs(s, "lchown", a, 4)
Node_fs_utimes(s, this, a) == NodeFs(s, "utimes", a, 4)
Node_fs_futimes(s, this, a) == NodeFs(s, "futimes", a, 4)
Node_fs_lutimes(s, this, a) == NodeFs(s, "lutimes", a, 4)
Node_fs_mkdtemp(s, this, a) == NodeFs(s, "mkdtemp", a, 3)
Node_fs_mkstemp(s, this, a) == NodeFs(s, "mkstemp", a, 3)
Node_fs_fsync(s, this, a) == NodeFs(s, "fsync", a, 2)
Node_fs_fdatasync(s, this, a) == NodeFs(s, "fdatasync", a, 2)

Node_fs_existsSync(s, this, a) == Ok(s, Bool(NodeFsFound(s, a, TRUE).error = ""))
Node_fs_internalModuleStat(s, this, a) ==
  LET kind == NodeKindOf(s, NodeFsPath(s, a, Len(a))) IN Ok(s, CASE kind = "directory" -> IntV(1) [] kind \in {"file", "device"} -> IntV(0) [] OTHER -> NodeErrno(kind))
Node_fs_getFormatOfExtensionlessFile(s, this, a) ==
  LET found == NodeFsFound(s, a, TRUE) IN
  IF found.error # "" THEN Ok(s, IntV(0)) ELSE LET bytes == NodeHeld(s, found).bytes IN Ok(s, IntV(IF Len(bytes) >= 4 /\ SubSeq(bytes, 1, 4) = <<0, 97, 115, 109>> THEN 1 ELSE 0))
Node_fs_readFileUtf8(s, this, a) ==
  LET opened == NodeOpenPath(s, NodeFsPath(s, a, 1), NodeInt(a[2]), 438)
      isFd == IsNumber(a[1])
      fd == IF isFd THEN NodeInt(a[1]) ELSE opened.fields[1]
      r == NodeReadFd(IF isFd THEN s ELSE opened.s, fd, 1073741823, 0 - 1)
      closed == IF isFd THEN r.s ELSE NodeCloseFd(r.s, fd).s
      Thrown(e) == ThrowValue(e.s, e.v)
  IN IF ~isFd /\ opened.error # "" THEN Thrown(NodeUvError(s, opened.error, "open", NodeFsPath(s, a, 1), Absent))
     ELSE IF r.error # "" THEN Thrown(NodeUvError(closed, r.error, "read", Absent, Absent)) ELSE Ok(closed, Str(WebUtf8Decode(r.fields)))
Node_fs_writeFileUtf8(s, this, a) ==
  LET opened == NodeOpenPath(s, NodeFsPath(s, a, 1), NodeInt(a[3]), NodeInt(a[4]))
      isFd == IsNumber(a[1])
      fd == IF isFd THEN NodeInt(a[1]) ELSE opened.fields[1]
      bytes == NodeBytesOf(a[2].value, NodeUtf8)
      s1 == IF isFd THEN s ELSE opened.s
      r == IF bytes = <<>> THEN NodeDid(s1, Undefined) ELSE NodeWriteFd(s1, fd, bytes, 0 - 1)
      closed == IF isFd THEN r.s ELSE NodeCloseFd(r.s, fd).s
      Thrown(e) == ThrowValue(e.s, e.v)
  IN IF ~isFd /\ opened.error # "" THEN Thrown(NodeUvError(s, opened.error, "open", NodeFsPath(s, a, 1), Absent))
     ELSE IF r.error # "" THEN Thrown(NodeUvError(closed, r.error, "write", Absent, Absent)) ELSE Ok(closed, Undefined)
\* rm (std::filesystem::remove_all), which leaves what it may not remove.
NodeDropTree(s, path) == LET found == NodeFind(s, path, FALSE) IN NodeLeaveOut(s, found.parent, found.name)
Node_fs_rmSync(s, this, a) ==
  LET path == NodeFsPath(s, a, 1)
      found == NodeFind(s, path, FALSE)
      kind == NodeInodeAt(s, found.at).kind
      removed == IF kind = "directory" THEN NodeDid(NodeDropTree(s, path), Undefined) ELSE NodeRemovePath(s, path)
      error == IF found.error # "" THEN found.error ELSE IF kind = "directory" /\ (NodeIsLocked(s, found.at) \/ ~NodeMayChange(s, found.parent)) THEN "EACCES" ELSE removed.error
      prefix == CASE error = "EPERM" -> N("Operation not permitted:") [] error = "ENOTDIR" -> N("Not a directory:") [] OTHER -> N("Permission denied:")
      made == NodeErrnoError(s, error, "rm", prefix, path)
  IN IF found.error = "ENOENT" THEN Ok(s, Undefined)
     ELSE IF found.error = "" /\ kind = "directory" /\ a[3] # True THEN NodeThrow(s, "Error", N("ERR_FS_EISDIR"), N("Path is a directory: ") \o path)
     ELSE IF error # "" THEN ThrowValue(made.s, made.v) ELSE Ok(removed.s, Undefined)
\* ErrnoException (api/exceptions.cc), whose errno is the platform's own.
NodeErrnoError(s, error, syscall, message, path) ==
  LET text == NodeUnits(error) \o N(": ") \o (IF message = <<>> THEN NodeErrnos[error].text ELSE message) \o N(", ") \o NodeUnits(syscall) \o NodeQuoted(path)
      made == Construct(s, Intrinsic(s, "Error"), <<Str(text)>>, Intrinsic(s, "Error"))
      pairs == <<<<N("errno"), IntV(0 - NodeInt(NodeErrno(error)))>>, <<N("code"), Str(NodeUnits(error))>>>> \o (IF path = Absent THEN <<>> ELSE <<<<N("path"), Str(path)>>>>) \o <<<<N("syscall"), Str(NodeUnits(syscall))>>>>
  IN [s |-> NodeGive(made.s, Val(made), pairs), v |-> Val(made)]
\* The file that a package's main field stands for (LegacyMainResolve): the index of the ending that has one.
NodeMainEndings == <<<<>>, N(".js"), N(".json"), N(".node"), N("/index.js"), N("/index.json"), N("/index.node"), N(".js"), N(".json"), N(".node")>>
Node_fs_legacyMainResolve(s, this, a) ==
  LET package == NodeFsPath(s, a, 1)
      hasMain == IsString(Arg(a, 2))
      Path(i) == IF i <= 7 THEN package \o <<47>> \o a[2].value \o NodeMainEndings[i] ELSE package \o N("/index") \o NodeMainEndings[i]
      IsFile(i) == NodeKindOf(s, Path(i)) = "file"
      at == NodeFirst(IsFile, IF hasMain THEN 1 ELSE 8, 10)
      base == IF IsString(Arg(a, 3)) THEN WebParseUrl(a[3].value, Empty) ELSE [ok |-> FALSE]
      from == IF base.ok THEN WebUtf8Decode(WebPercentDecode(WebWritePath(base.url))) ELSE <<>>
      wanted == IF hasMain THEN NodeNames(package \o <<47>> \o a[2].value) ELSE NodeNames(package \o N("/index.js"))
  IN IF at > 0 THEN Ok(s, IntV(at - 1))
     ELSE NodeThrow(s, "Error", N("ERR_MODULE_NOT_FOUND"), N("Cannot find package '") \o NodePathText(wanted) \o N("' imported from ") \o from)

\* A FileHandle, which the library wraps in its own.
NodeFileHandle(s, fd) ==
  LET class == NodeField(s, "fs", N("FileHandle")) IN NodeWrap(s, class, N("FILEHANDLE"), NodeFileStart(fd, 0 - 1, 0 - 1))
NodeBases_fs_FileHandle == <<"Stream", "Async">>
Node_fs_FileHandle_new(s, nt, a) == NodeWrap(s, nt, N("FILEHANDLE"), NodeFileStart(NodeInt(a[1]), IF IsNumber(Arg(a, 2)) THEN NodeInt(a[2]) ELSE 0 - 1, IF IsNumber(Arg(a, 3)) THEN NodeInt(a[3]) ELSE 0 - 1))
Node_fs_FileHandle_fd_get(s, this) == Ok(s, IntV(Slots(s, this).fd))
Node_fs_FileHandle_close(s, this, a) ==
  LET promise == StreamNewPromise(s)
      wrapped == NodeWrap(promise.s, Intrinsic(s, "Object"), N("FILEHANDLECLOSEREQ"), [none |-> TRUE])
      s1 == SetSlots(wrapped.s, this, [closing |-> promise.v])
  IN IF Slots(s, this).closing # Absent THEN Ok(s, Slots(s, this).closing)
     ELSE Ok(NodeLater(SetNode(s1, [requests |-> NodeState(s1).requests + 1]), 0, [kind |-> "closeHandle", handle |-> this, request |-> Val(wrapped), promise |-> promise.v]), promise.v)
NodeRunCloseHandle(s, task) ==
  LET s0 == SetNode(s, [requests |-> NodeState(s).requests - 1])
      r == NodeCloseFd(s0, Slots(s, task.handle).fd)
      lost == SetSlots(r.s, task.handle, [fd |-> 0 - 1])
      s1 == IF Slots(s, task.handle).isReading THEN NodeGiveError(lost, task.handle, "EOF") ELSE lost
      failed == NodeUvError(s1, r.error, "close", Absent, Absent)
      slots == Slots(s, task.request)
      Settle(state) == IF r.error # "" THEN StreamReject(state, task.promise, failed.v) ELSE StreamResolve(state, task.promise, Undefined)
  IN NodeAfterCall(NodePopAsync(Settle(NodePushAsync(NodeDeepen(IF r.error # "" THEN failed.s ELSE s1, 1), slots.asyncId, slots.triggerId, task.request)), slots.asyncId))
Node_fs_FileHandle_closeSync(s, this, a) ==
  LET r == NodeCloseFd(s, Slots(s, this).fd)
      s1 == SetSlots(r.s, this, [fd |-> 0 - 1, closing |-> Undefined])
      failed == NodeUvError(s1, r.error, "close", Absent, Absent)
  IN IF Slots(s, this).closing # Absent THEN Ok(s, Undefined) ELSE IF r.error # "" THEN ThrowValue(failed.s, failed.v) ELSE Ok(s1, Undefined)
Node_fs_FileHandle_releaseFD(s, this, a) == Ok(SetSlots(s, this, [fd |-> 0 - 1, closing |-> Undefined]), IntV(Slots(s, this).fd))

\* A whole file read or written in one piece of work, which calls ondone.
NodeBases_fs_ReadFileJob == <<"Async">>
NodeBases_fs_WriteFileJob == <<"Async">>
Node_fs_ReadFileJob_new(s, nt, a) == NodeWrap(s, nt, N("READFILEJOB"), [path |-> NodeFsPath(s, a, 1), flags |-> NodeInt(a[2]), limit |-> NodeInt(a[3])])
Node_fs_WriteFileJob_new(s, nt, a) == NodeWrap(s, nt, N("WRITEFILEJOB"), [path |-> NodeFsPath(s, a, 1), flags |-> NodeInt(a[2]), mode |-> NodeInt(a[3]), bytes |-> WebSourceBytes(s, a[4])])
NodeStartJob(s, this, kind) == Ok(NodeLater(SetNode(s, [requests |-> NodeState(s).requests + 1]), 0, [kind |-> kind, job |-> this]), Undefined)
Node_fs_ReadFileJob_run(s, this, a) == NodeStartJob(s, this, "readFile")
Node_fs_WriteFileJob_run(s, this, a) == NodeStartJob(s, this, "writeFile")
NodeRunReadFile(s, task) ==
  LET slots == Slots(s, task.job)
      s0 == SetNode(s, [requests |-> NodeState(s).requests - 1])
      opened == NodeOpenPath(s0, slots.path, slots.flags, 438)
      fd == opened.fields[1]
      inode == NodeInodeAt(opened.s, NodeOpened(opened.s, fd).at)
      size == IF inode.kind = "file" THEN Len(NodeFileBytes(opened.s, NodeOpened(opened.s, fd))) ELSE 0
      r == NodeReadFd(opened.s, fd, 1073741823, 0 - 1)
      made == NodeBuffer(NodeCloseFd(r.s, fd).s, r.fields)
      Failed(state, error, syscall) == LET e == NodeUvError(state, error, syscall, IF syscall = "open" THEN slots.path ELSE Absent, Absent) IN NodeCall(e.s, task.job, SV("ondone"), <<e.v>>).s
  IN IF opened.error # "" THEN Failed(opened.s, opened.error, "open")
     ELSE IF size > slots.limit \/ inode.kind # "file" THEN NodeCall(opened.s, task.job, SV("ondone"), <<Null, Undefined, IntV(fd), IntV(size)>>).s
     ELSE IF r.error # "" THEN Failed(NodeCloseFd(r.s, fd).s, r.error, "read")
     ELSE NodeCall(made.s, task.job, SV("ondone"), <<Null, made.v, IntV(0 - 1)>>).s
NodeRunWriteFile(s, task) ==
  LET slots == Slots(s, task.job)
      s0 == SetNode(s, [requests |-> NodeState(s).requests - 1])
      opened == NodeOpenPath(s0, slots.path, slots.flags, slots.mode)
      fd == opened.fields[1]
      r == NodeWriteFd(opened.s, fd, slots.bytes, 0 - 1)
      closed == NodeCloseFd(r.s, fd).s
      Failed(state, error, syscall) == LET e == NodeUvError(state, error, syscall, IF syscall = "open" THEN slots.path ELSE Absent, Absent) IN NodeCall(e.s, task.job, SV("ondone"), <<e.v>>).s
  IN IF opened.error # "" THEN Failed(opened.s, opened.error, "open")
     ELSE IF r.error # "" THEN Failed(closed, r.error, "write") ELSE NodeCall(closed, task.job, SV("ondone"), <<Null>>).s
NodeValue_fs_kUsePromises(s) == [s |-> s, v |-> NodeSymbol("fs_use_promises_symbol")]
