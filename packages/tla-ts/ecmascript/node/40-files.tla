\* The file system that a program has: inodes, of which a directory's entries map a name to an inode's index. The first is the root.
\* An inode that isn't given is one that the host knows of and the program doesn't have yet.
NodeUser == 501
NodeGroup == 20
NodeInode(kind, stamp) ==
  [kind |-> kind, isGiven |-> TRUE, isHost |-> FALSE, bytes |-> <<>>, entries |-> <<>>, target |-> <<>>, mode |-> IF kind = "directory" THEN 493 ELSE 420, links |-> 1, uid |-> NodeUser, gid |-> NodeGroup,
   accessed |-> stamp, modified |-> stamp, changed |-> stamp, born |-> stamp]
\* A time is <<seconds, nanoseconds>> as Numbers.
NodeClock(s) == NumAdd(WebOriginNumber(s), NumFromInt(NodeNow(s)))
NodeStampOf(milliseconds) ==
  LET thousand == NumFromInt(1000)
      seconds == MathFloor(NumDivide(milliseconds, thousand))
  IN <<seconds, NumMul(MathFloor(NumSub(milliseconds, NumMul(seconds, thousand))), NumFromInt(1000000))>>
NodeStamp(s) == NodeStampOf(NodeClock(s))
NodeNames(path) == SelectSeq(WebSplitOn(path, 47), LAMBDA name : name # <<>>)
NodeJoin(names) == ConcatMap(names, LAMBDA name : <<47>> \o name)
NodePathText(names) == IF names = <<>> THEN <<47>> ELSE NodeJoin(names)

\* The program file of Node itself has the first octets of a Mach-O file and then zeros.
NodeExecOctets == <<207, 250, 237, 254>> \o [i \in 1 .. 262140 |-> 0]
\* The files that a program starts with, below directories that it knows in whole but for those in its lazy root.
NodeTree(s, given) ==
  LET stamp == NodeStamp(s)
      root == [NodeInode("directory", stamp) EXCEPT !.uid = 0, !.gid = 0]
      shared == [NodeInode("directory", stamp) EXCEPT !.mode = 511]
      fixed == <<<<N("/tmp"), shared>>, <<given.directory, NodeInode("directory", stamp)>>, <<N("/home/node"), NodeInode("directory", stamp)>>,
                 <<NodeExecPath, [NodeInode("file", stamp) EXCEPT !.mode = 493, !.bytes = NodeExecOctets]>>, <<N("/dev/null"), [NodeInode("device", stamp) EXCEPT !.mode = 438, !.uid = 0]>>>>
      Of(file) ==
        IF file.kind = "file" THEN [NodeInode("file", stamp) EXCEPT !.isHost = TRUE, !.bytes = file.data] ELSE NodeInode("directory", stamp)
      Step(tree, file) ==
        LET placed == NodePlant(tree, NodeNames(file.path), 1, <<>>, Of(file), given.lazyRoot, stamp) IN
        IF file.kind = "file" THEN placed.tree ELSE NodeList(placed.tree, placed.at, file.data, 1, stamp)
      plain == WebFold(LAMBDA tree, one : NodePlant(tree, NodeNames(one[1]), 1, <<>>, one[2], given.lazyRoot, stamp).tree, <<root>>, fixed)
  IN WebFold(Step, plain, given.files)
NodePlant(tree, names, at, above, inode, lazy, stamp) ==
  LET name == names[1]
      here == above \o <<47>> \o name
      isKnown == name \in DOMAIN tree[at].entries
      id == IF isKnown THEN tree[at].entries[name] ELSE Len(tree) + 1
      isLast == Len(names) = 1
      between == [NodeInode("directory", stamp) EXCEPT !.isGiven = IF lazy = Absent THEN TRUE ELSE here # lazy /\ ~FetchStarts(here, lazy \o <<47>>)]
      made == IF isLast THEN (IF isKnown /\ inode.kind = "directory" THEN [inode EXCEPT !.entries = tree[id].entries] ELSE inode) ELSE between
      grown == IF isKnown THEN (IF isLast THEN [tree EXCEPT ![id] = made] ELSE tree) ELSE Append([tree EXCEPT ![at].entries = (name :> id) @@ @], made)
  IN IF isLast THEN [tree |-> grown, at |-> id] ELSE NodePlant(grown, Tail(names), id, here, inode, lazy, stamp)
\* A host's directory gives its names, those of directories with a slash at their end.
NodeList(tree, at, names, i, stamp) ==
  LET name == names[i]
      isDirectory == name[Len(name)] = 47
      bare == IF isDirectory THEN SubSeq(name, 1, Len(name) - 1) ELSE name
      inode == [NodeInode(IF isDirectory THEN "directory" ELSE "file", stamp) EXCEPT !.isGiven = FALSE, !.isHost = TRUE]
  IN IF i > Len(names) THEN tree
     ELSE IF bare \in DOMAIN tree[at].entries THEN NodeList(tree, at, names, i + 1, stamp)
     ELSE NodeList(Append([tree EXCEPT ![at].entries = (bare :> (Len(tree) + 1)) @@ @], inode), at, names, i + 1, stamp)

NodeInodeAt(s, id) == NodeState(s).files[id]
NodeSetInode(s, id, inode) == SetNode(s, [files |-> [NodeState(s).files EXCEPT ![id] = inode]])
NodeAskFile(names) == NodeStopFile(N("file:") \o NodePathText(names))
NodeMay(inode, want) == BitwiseInt("and", IF inode.uid = NodeUser THEN (inode.mode \div 64) % 8 ELSE inode.mode % 8, want) = want
\* Finds a path: [error, at, parent, name, names], where a file that is missing from a directory that isn't has at = 0.
NodeFind(s, path, isFollowed) ==
  LET whole == IF path = <<>> THEN <<>> ELSE IF path[1] = 47 THEN path ELSE NodeState(s).directory \o <<47>> \o path
      isInner == path # <<>> /\ (IF path = <<>> THEN FALSE ELSE path[Len(path)] = 47)
      found == NodeWalk(s, NodeNames(whole), <<>>, 0, isFollowed \/ isInner)
  IN IF NodeState(s).isPolling THEN Assert(FALSE, "tla-ts can't run a loop that waits for a file") ELSE IF path = <<>> THEN NodeLost("ENOENT")
     ELSE IF \E i \in DOMAIN path : path[i] = 0 THEN NodeLost("ENOENT")
     ELSE IF Len(path) > 1023 THEN NodeLost("ENAMETOOLONG")
     ELSE IF isInner /\ found.error = "" THEN (IF NodeInodeAt(s, found.at).kind = "directory" THEN found ELSE NodeLost("ENOTDIR")) ELSE found
NodeLost(error) == [error |-> error, at |-> 0, parent |-> 0, name |-> <<>>, names |-> <<>>]
NodeWalk(s, left, trail, count, isFollowed) ==
  LET at == IF trail = <<>> THEN 1 ELSE trail[Len(trail)][1]
      parent == IF Len(trail) < 2 THEN 1 ELSE trail[Len(trail) - 1][1]
      names == [i \in DOMAIN trail |-> trail[i][2]]
      inode == NodeInodeAt(s, at)
      name == left[1]
      id == inode.entries[name]
      child == NodeInodeAt(s, id)
      target == NodeNames(child.target)
  IN IF left = <<>> THEN [error |-> "", at |-> at, parent |-> parent, name |-> IF trail = <<>> THEN <<>> ELSE trail[Len(trail)][2], names |-> names]
     ELSE IF inode.kind # "directory" THEN NodeLost("ENOTDIR")
     ELSE IF ~NodeMay(inode, 1) THEN NodeLost("EACCES")
     ELSE IF name = N(".") THEN NodeWalk(s, Tail(left), trail, count, isFollowed)
     ELSE IF name = N("..") THEN NodeWalk(s, Tail(left), IF trail = <<>> THEN trail ELSE SubSeq(trail, 1, Len(trail) - 1), count, isFollowed)
     ELSE IF Len(name) > 255 THEN NodeLost("ENAMETOOLONG")
     ELSE IF name \notin DOMAIN inode.entries
     THEN IF ~inode.isGiven THEN NodeAskFile(names)
          ELSE [error |-> "ENOENT", at |-> 0, parent |-> IF Len(left) = 1 THEN at ELSE 0, name |-> name, names |-> Append(names, name)]
     ELSE IF child.kind = "link" /\ (Len(left) > 1 \/ isFollowed)
     THEN IF count >= 32 THEN NodeLost("ELOOP") ELSE NodeWalk(s, target \o Tail(left), IF child.target[1] = 47 THEN <<>> ELSE trail, count + 1, isFollowed)
     ELSE NodeWalk(s, Tail(left), Append(trail, <<id, name>>), count, isFollowed)
\* The inode at a path that was found, with what it holds.
NodeHeld(s, found) == LET inode == NodeInodeAt(s, found.at) IN IF inode.isGiven THEN inode ELSE NodeAskFile(found.names)

\* Changes to the tree, which touch the times of what they change.
NodeTouch(s, id, isModified) ==
  LET inode == NodeInodeAt(s, id)
      now == NodeStamp(s)
  IN NodeSetInode(s, id, IF isModified THEN [inode EXCEPT !.modified = now, !.changed = now] ELSE [inode EXCEPT !.changed = now])
NodeEnter(s, parent, name, id) == LET inode == NodeInodeAt(s, parent) IN NodeTouch(NodeSetInode(s, parent, [inode EXCEPT !.entries = (name :> id) @@ @]), parent, TRUE)
NodeLeaveOut(s, parent, name) ==
  LET inode == NodeInodeAt(s, parent) IN NodeTouch(NodeSetInode(s, parent, [inode EXCEPT !.entries = [other \in DOMAIN @ \ {name} |-> @[other]]]), parent, TRUE)
NodeMakeInode(s, found, inode) ==
  LET files == NodeState(s).files IN [s |-> NodeEnter(SetNode(s, [files |-> Append(files, inode)]), found.parent, found.name, Len(files) + 1), at |-> Len(files) + 1]
NodeMasked(s, mode) == BitwiseInt("and", mode % 4096, 4095 - NodeState(s).umask)
NodeMayChange(s, id) == NodeMay(NodeInodeAt(s, id), 3)
NodeHasBit(flags, bit) == (flags \div bit) % 2 = 1

\* A system call's outcome: [s, error, value], where the error is "" or the name of an errno. The value is a script's, or a stat's fields.
NodeDid(s, v) == [s |-> s, error |-> "", value |-> v, fields |-> <<>>]
NodeFailed(s, error) == [s |-> s, error |-> error, value |-> Undefined, fields |-> <<>>]
NodeOpened(s, fd) == IF fd \in DOMAIN NodeState(s).opened THEN NodeState(s).opened[fd] ELSE Absent
NodeIsOpen(s, fd) == NodeOpened(s, fd) # Absent
\* The process's own descriptors that it hasn't closed, and those of sockets, which start where no file's do.
NodeIsStd(s, fd) == fd \in DOMAIN NodeState(s).std
NodeSocketFds == 10000
NodeSocketOf(s, fd) ==
  LET links == NodeMember(s, NodeProcessOf(s)).links IN IF fd \in DOMAIN links THEN links[fd] ELSE IF fd - NodeSocketFds \in DOMAIN NodeState(s).sockets THEN fd - NodeSocketFds ELSE 0
NodeIsSocketFd(s, fd) == NodeSocketOf(s, fd) # 0
NodeSetOpened(s, fd, file) == SetNode(s, [opened |-> (fd :> file) @@ NodeState(s).opened])
\* The descriptors below 20 are the process's own. The lowest that is free comes next.
NodeFreeFd(s, fd) == IF NodeIsOpen(s, fd) THEN NodeFreeFd(s, fd + 1) ELSE fd
NodeOpenPath(s, path, flags, mode) ==
  LET isMade == NodeHasBit(flags, 512)
      isNew == isMade /\ NodeHasBit(flags, 2048)
      isLink == NodeHasBit(flags, 256) \/ NodeHasBit(flags, 2097152)
      found == NodeFind(s, path, ~isNew /\ ~isLink)
      access == flags % 4
      want == CASE access = 0 -> 4 [] access = 1 -> 2 [] OTHER -> 6
      inode == NodeInodeAt(s, found.at)
      made == NodeMakeInode(s, found, [NodeInode("file", NodeStamp(s)) EXCEPT !.mode = NodeMasked(s, mode)])
      Give(state, id) ==
        LET fd == NodeFreeFd(state, 20) IN
        [NodeDid(NodeSetOpened(state, fd, [at |-> id, position |-> 0, access |-> access, isAppending |-> NodeHasBit(flags, 8), names |-> found.names]), IntV(fd)) EXCEPT !.fields = <<fd>>]
  IN IF found.error = "ENOENT" /\ isMade /\ found.parent # 0
     THEN (IF NodeMayChange(s, found.parent) THEN Give(made.s, made.at) ELSE NodeFailed(s, "EACCES"))
     ELSE IF found.error # "" THEN NodeFailed(s, found.error)
     ELSE IF isNew THEN NodeFailed(s, "EEXIST")
     ELSE IF inode.kind = "link" /\ NodeHasBit(flags, 256) THEN NodeFailed(s, "ELOOP")
     ELSE IF inode.kind = "directory" /\ (access # 0 \/ isMade) THEN NodeFailed(s, "EISDIR")
     ELSE IF inode.kind # "directory" /\ NodeHasBit(flags, 1048576) THEN NodeFailed(s, "ENOTDIR")
     ELSE IF ~NodeMay(inode, want) THEN NodeFailed(s, "EACCES")
     ELSE IF NodeHasBit(flags, 1024) /\ inode.kind = "file" THEN Give(NodeFill(s, found.at, <<>>), found.at)
     ELSE Give(s, found.at)
NodeFill(s, id, bytes) == NodeTouch(NodeSetInode(s, id, [NodeInodeAt(s, id) EXCEPT !.bytes = bytes, !.isGiven = TRUE, !.isHost = FALSE]), id, TRUE)
NodeCloseFd(s, fd) ==
  LET opened == NodeState(s).opened IN
  IF NodeIsStd(s, fd) THEN NodeDid(SetNode(s, [std |-> [other \in DOMAIN NodeState(s).std \ {fd} |-> NodeState(s).std[other]]]), Undefined)
  ELSE IF ~NodeIsOpen(s, fd) THEN NodeFailed(s, "EBADF") ELSE NodeDid(SetNode(s, [opened |-> [other \in DOMAIN opened \ {fd} |-> opened[other]]]), Undefined)
NodeFileBytes(s, file) == LET inode == NodeInodeAt(s, file.at) IN IF inode.isGiven THEN inode.bytes ELSE NodeAskFile(file.names)
\* Reads up to a count of octets from a position, or from the descriptor's own where it is below 0: the outcome's fields are the octets.
NodeReadFd(s, fd, count, position) ==
  LET file == NodeOpened(s, fd)
      from == IF position < 0 THEN file.position ELSE position
      bytes == NodeFileBytes(s, file)
      got == SubSeq(bytes, from + 1, IF from + count > Len(bytes) THEN Len(bytes) ELSE from + count)
      s1 == IF position < 0 THEN NodeSetOpened(s, fd, [file EXCEPT !.position = from + Len(got)]) ELSE s
  IN IF file = Absent THEN IF NodeSocketOf(s, fd) # 0 THEN NodeReadSocket(s, NodeSocketOf(s, fd), count) ELSE IF NodeIsStd(s, fd) THEN NodeDid(s, IntV(0)) ELSE NodeFailed(s, "EBADF")
     ELSE IF file.access = 1 THEN NodeFailed(s, "EBADF")
     ELSE IF NodeInodeAt(s, file.at).kind = "directory" THEN NodeFailed(s, "EISDIR")
     ELSE [NodeDid(s1, IntV(Len(got))) EXCEPT !.fields = got]
NodeReadSocket(s, m, count) ==
  LET s1 == NodeAwaitInput(s, m)
      inbox == NodeSocketAt(s1, m).inbox
      got == IF Len(inbox) <= count THEN inbox ELSE SubSeq(inbox, 1, count)
      taken == NodeSetSocket(s1, m, [inbox |-> SubSeq(inbox, Len(got) + 1, Len(inbox))])
      other == NodeSocketAt(s1, m).other
  IN [NodeDid(IF other = 0 THEN taken ELSE NodePollWriter(taken, other), IntV(Len(got))) EXCEPT !.fields = got]
NodePrint(s, fd, bytes) == NodeWriteFd(s, fd, bytes, 0 - 1).s
NodeWriteFd(s, fd, bytes, position) ==
  LET file == NodeOpened(s, fd)
      old == NodeFileBytes(s, file)
      from == IF file.isAppending THEN Len(old) ELSE IF position < 0 THEN file.position ELSE position
      padded == IF from > Len(old) THEN old \o Repeat(0, from - Len(old)) ELSE SubSeq(old, 1, from)
      filled == NodeFill(s, file.at, padded \o bytes \o SubSeq(old, from + Len(bytes) + 1, Len(old)))
      s1 == IF NodeInodeAt(s, file.at).kind = "device" \/ bytes = <<>> THEN s ELSE filled
  IN IF file = Absent THEN (IF NodeIsStd(s, fd) THEN IF NodeState(s).std[fd] = 0 THEN NodeFailed(s, "EBADF") ELSE NodeDid(NodeWriteTo(s, NodeState(s).std[fd], bytes), IntV(Len(bytes)))
                              ELSE IF NodeSocketOf(s, fd) = 0 THEN NodeFailed(s, "EBADF") ELSE LET sent == NodeSocketSend(s, NodeSocketOf(s, fd), bytes) IN IF sent.error # "" THEN NodeFailed(sent.s, sent.error) ELSE NodeDid(sent.s, IntV(Len(bytes) - Len(sent.left))))
     ELSE IF file.access = 0 THEN NodeFailed(s, "EBADF")
     ELSE NodeDid(IF position < 0 THEN NodeSetOpened(s1, fd, [file EXCEPT !.position = from + Len(bytes)]) ELSE s1, IntV(Len(bytes)))
NodeWriteTo(s, fd, bytes) == LET written == NodeState(s).written IN SetNode(s, [written |-> IF fd = 1 THEN [written EXCEPT !.out = @ \o bytes] ELSE [written EXCEPT !.err = @ \o bytes]])

\* A stat's fields, in the order of FsStatsOffset, as Numbers.
NodeStatFields(s, id) ==
  LET inode == NodeInodeAt(s, id)
      size == CASE inode.kind = "directory" -> 64 + 32 * Cardinality(DOMAIN inode.entries) [] inode.kind = "link" -> Len(inode.target) [] inode.kind = "device" -> 0 [] OTHER -> Len(inode.bytes)
      type == CASE inode.kind = "directory" -> 16384 [] inode.kind = "link" -> 40960 [] inode.kind = "device" -> 8192 [] inode.kind = "socket" -> 49152 [] OTHER -> 32768
      blocks == IF inode.kind = "file" THEN 8 * ((size + 4095) \div 4096) ELSE 0
      whole == <<16777220, type + inode.mode, IF inode.kind = "directory" THEN 2 + Cardinality(DOMAIN inode.entries) ELSE inode.links, inode.uid, inode.gid, IF inode.kind = "device" THEN 50331650 ELSE 0, 4096, 1000 + id, size, blocks>>
  IN [i \in DOMAIN whole |-> NumFromInt(whole[i])] \o inode.accessed \o inode.modified \o inode.changed \o inode.born
NodeStatPath(s, path, isFollowed) ==
  LET found == NodeFind(s, path, isFollowed) IN
  IF found.error # "" THEN NodeFailed(s, found.error)
  ELSE LET inode == NodeInodeAt(s, found.at) IN
       IF inode.kind = "file" /\ ~inode.isGiven THEN NodeAskFile(found.names) ELSE [NodeDid(s, Absent) EXCEPT !.fields = NodeStatFields(s, found.at)]
NodeKindOf(s, path) == LET found == NodeFind(s, path, TRUE) IN IF found.error # "" THEN found.error ELSE NodeInodeAt(s, found.at).kind
\* The names in a directory, in order, each with its uv_dirent_type_t.
NodeEntryList(s, found) ==
  LET entries == NodeHeld(s, found).entries
      names == SortCodeUnits(DOMAIN entries)
      Type(name) == LET kind == NodeInodeAt(s, entries[name]).kind IN CASE kind = "file" -> 1 [] kind = "directory" -> 2 [] kind = "link" -> 3 [] kind = "socket" -> 5 [] OTHER -> 6
  IN [i \in DOMAIN names |-> <<names[i], Type(names[i])>>]

NodeRemovePath(s, path) ==
  LET found == NodeFind(s, path, FALSE)
      inode == NodeInodeAt(s, found.at)
      left == NodeLeaveOut(s, found.parent, found.name)
  IN IF found.error # "" THEN NodeFailed(s, found.error)
     ELSE IF inode.kind = "directory" THEN NodeFailed(s, "EPERM")
     ELSE IF ~NodeMayChange(s, found.parent) THEN NodeFailed(s, "EACCES")
     ELSE NodeDid(NodeTouch(NodeSetInode(left, found.at, [inode EXCEPT !.links = @ - 1]), found.at, FALSE), Undefined)
NodeRemoveDirectory(s, path) ==
  LET found == NodeFind(s, path, FALSE) IN
  IF found.error # "" THEN NodeFailed(s, found.error)
  ELSE IF NodeInodeAt(s, found.at).kind # "directory" THEN NodeFailed(s, "ENOTDIR")
  ELSE IF DOMAIN NodeHeld(s, found).entries # {} THEN NodeFailed(s, "ENOTEMPTY")
  ELSE IF found.names = <<>> THEN NodeFailed(s, "EBUSY")
  ELSE IF ~NodeMayChange(s, found.parent) THEN NodeFailed(s, "EACCES")
  ELSE NodeDid(NodeLeaveOut(s, found.parent, found.name), Undefined)
\* Whether a tree can go, which it can't where a directory in it that isn't empty may not be written.
NodeIsLocked(s, id) ==
  LET inode == NodeInodeAt(s, id) IN
  inode.kind = "directory" /\ DOMAIN inode.entries # {} /\ (~NodeMay(inode, 3) \/ \E name \in DOMAIN inode.entries : NodeIsLocked(s, inode.entries[name]))
NodeMakeDirectory(s, path, mode) ==
  LET found == NodeFind(s, path, FALSE) IN
  IF found.error = "" THEN NodeFailed(s, "EEXIST")
  ELSE IF found.error # "ENOENT" \/ found.parent = 0 THEN NodeFailed(s, found.error)
  ELSE IF ~NodeMayChange(s, found.parent) THEN NodeFailed(s, "EACCES")
  ELSE NodeDid(NodeMakeInode(s, found, [NodeInode("directory", NodeStamp(s)) EXCEPT !.mode = NodeMasked(s, mode)]).s, Undefined)
\* mkdir -p (MKDirpSync): the outcome's fields are the first path that it made.
NodeMakeDirectories(s, path, mode) ==
  LET made == NodeMakeDirectory(s, path, mode)
      slash == NodeLast(LAMBDA i : path[i] = 47, Len(path))
      above == SubSeq(path, 1, slash - 1)
      outer == NodeMakeDirectories(s, above, mode)
      again == NodeMakeDirectory(outer.s, path, mode)
      kind == NodeKindOf(s, path)
  IN CASE made.error = "" -> [made EXCEPT !.fields = path]
       [] made.error = "ENOENT" /\ slash > 1 ->
            IF outer.error # "" THEN outer ELSE IF again.error # "" THEN again ELSE [again EXCEPT !.fields = IF outer.fields = <<>> THEN path ELSE outer.fields]
       [] made.error = "EEXIST" /\ kind = "directory" -> NodeDid(s, Undefined)
       [] OTHER -> made
NodeRenamePath(s, old, new) ==
  LET from == NodeFind(s, old, FALSE)
      to == NodeFind(s, new, FALSE)
      inode == NodeInodeAt(s, from.at)
      other == NodeInodeAt(s, to.at)
      left == NodeLeaveOut(s, from.parent, from.name)
      isInside == Len(to.names) > Len(from.names) /\ SubSeq(to.names, 1, Len(from.names)) = from.names
      freed == IF to.at # 0 THEN NodeSetInode(left, to.at, [other EXCEPT !.links = @ - 1]) ELSE left
      moved == NodeTouch(NodeEnter(freed, to.parent, to.name, from.at), from.at, FALSE)
  IN CASE from.error # "" -> NodeFailed(s, from.error)
       [] to.error # "" /\ (to.error # "ENOENT" \/ to.parent = 0) -> NodeFailed(s, to.error)
       [] to.at = from.at -> NodeDid(s, Undefined)
       [] inode.kind = "directory" /\ isInside -> NodeFailed(s, "EINVAL")
       [] to.at # 0 /\ (IF to.at = 0 THEN FALSE ELSE other.kind = "directory" /\ inode.kind # "directory") -> NodeFailed(s, "EISDIR")
       [] to.at # 0 /\ (IF to.at = 0 THEN FALSE ELSE other.kind # "directory" /\ inode.kind = "directory") -> NodeFailed(s, "ENOTDIR")
       [] to.at # 0 /\ (IF to.at = 0 THEN FALSE ELSE other.kind = "directory" /\ DOMAIN other.entries # {}) -> NodeFailed(s, "ENOTEMPTY")
       [] ~NodeMayChange(s, from.parent) \/ ~NodeMayChange(s, to.parent) -> NodeFailed(s, "EACCES")
       [] OTHER -> NodeDid(moved, Undefined)
NodeLinkPath(s, old, new) ==
  LET from == NodeFind(s, old, FALSE)
      to == NodeFind(s, new, FALSE)
      inode == NodeInodeAt(s, from.at)
  IN CASE from.error # "" -> NodeFailed(s, from.error)
       [] to.error = "" -> NodeFailed(s, "EEXIST")
       [] to.error # "ENOENT" \/ to.parent = 0 -> NodeFailed(s, to.error)
       [] inode.kind = "directory" -> NodeFailed(s, "EPERM")
       [] ~NodeMayChange(s, to.parent) -> NodeFailed(s, "EACCES")
       [] OTHER -> NodeDid(NodeTouch(NodeSetInode(NodeEnter(s, to.parent, to.name, from.at), from.at, [inode EXCEPT !.links = @ + 1]), from.at, FALSE), Undefined)
NodeSymlinkPath(s, target, path) ==
  LET to == NodeFind(s, path, FALSE) IN
  CASE to.error = "" -> NodeFailed(s, "EEXIST")
    [] to.error # "ENOENT" \/ to.parent = 0 -> NodeFailed(s, to.error)
    [] target = <<>> -> NodeFailed(s, "ENOENT")
    [] ~NodeMayChange(s, to.parent) -> NodeFailed(s, "EACCES")
    [] OTHER -> NodeDid(NodeMakeInode(s, to, [NodeInode("link", NodeStamp(s)) EXCEPT !.target = target, !.mode = 493]).s, Undefined)
NodeCopyPath(s, old, new, mode) ==
  LET from == NodeFind(s, old, TRUE)
      to == NodeFind(s, new, TRUE)
      inode == NodeHeld(s, from)
      other == NodeInodeAt(s, to.at)
      made == NodeMakeInode(s, to, [NodeInode("file", NodeStamp(s)) EXCEPT !.mode = inode.mode, !.bytes = inode.bytes])
  IN CASE from.error # "" -> NodeFailed(s, from.error)
       [] to.error # "" /\ (to.error # "ENOENT" \/ to.parent = 0) -> NodeFailed(s, to.error)
       [] NodeInodeAt(s, from.at).kind = "directory" -> NodeFailed(s, "ENOTSUP")
       [] ~NodeMay(inode, 4) -> NodeFailed(s, "EACCES")
       [] to.at = 0 -> IF NodeMayChange(s, to.parent) THEN NodeDid(made.s, Undefined) ELSE NodeFailed(s, "EACCES")
       [] NodeHasBit(mode, 1) -> NodeFailed(s, "EEXIST")
       [] to.at = from.at -> NodeDid(s, Undefined)
       [] other.kind = "directory" -> NodeFailed(s, "EISDIR")
       [] ~NodeMay(other, 2) -> NodeFailed(s, "EACCES")
       [] OTHER -> NodeDid(NodeFill(s, to.at, inode.bytes), Undefined)
\* What changes an inode in place, for a path or a descriptor.
NodeChange(s, found, Changed(_)) ==
  IF found.error # "" THEN NodeFailed(s, found.error)
  ELSE LET inode == NodeInodeAt(s, found.at) IN
       IF inode.uid # NodeUser THEN NodeFailed(s, "EPERM") ELSE NodeDid(NodeTouch(NodeSetInode(s, found.at, Changed(inode)), found.at, FALSE), Undefined)
NodeFindFd(s, fd) == IF NodeIsOpen(s, fd) THEN [NodeLost("") EXCEPT !.at = NodeOpened(s, fd).at] ELSE NodeLost("EBADF")
NodeResize(s, fd, length) ==
  LET file == NodeOpened(s, fd)
      old == NodeFileBytes(s, file)
  IN IF file = Absent THEN NodeFailed(s, "EBADF") ELSE IF file.access = 0 THEN NodeFailed(s, "EINVAL")
     ELSE NodeDid(NodeFill(s, file.at, IF length <= Len(old) THEN SubSeq(old, 1, length) ELSE old \o Repeat(0, length - Len(old))), Undefined)
