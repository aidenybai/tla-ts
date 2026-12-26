\* File System Access (https://wicg.github.io/file-system-access/). The user opens no picker's file and lets no page write to their disk, so the
\* only local files are those that they drop or that a test driver picks. An origin's local files are a file system of the bucket -2, where each dropped file has a directory of
\* its own and the picked ones share the directory disk.
PickKey(origin) == <<WebWriteOrigin(origin), -2>>
\* What a handle's permission is: granted, denied or prompt, as units. An entry has the permission of the one that the user gave the page.
PickState(s, handle, mode) ==
  LET slots == Slots(s, handle)
      trove == WebSlotOr(s, handle, "trove", Absent)
      id == PickTop(s, handle)
  IN CASE trove # Absent -> IF mode = N("read") \/ trove.isMade THEN N("granted") ELSE N("denied")
       [] slots.key[2] # -2 \/ mode = N("read") -> N("granted")
       [] OTHER -> IF id = 0 THEN N("prompt") ELSE FsNode(s, id).grant
PickTop(s, handle) == LET slots == Slots(s, handle) IN FsWalk(s, FsDisk(s).roots[slots.key], SubSeq(slots.path, 2, 3))
\* The user turns a request down.
PickRequest(s, handle, mode) ==
  LET state == PickState(s, handle, mode)
      id == PickTop(s, handle)
      asked == IF id = 0 THEN s ELSE SetFsNode(s, id, [FsNode(s, id) EXCEPT !.grant = N("denied")])
  IN IF state # N("prompt") THEN Ok(s, Str(state)) ELSE IF WebPage(s).worker # Absent THEN WebThrow(s, "SecurityError")
     ELSE IF ~UserIsActive(s, s.realmId) \/ ~PickIsNear(s) THEN WebThrow(s, "SecurityError") ELSE Ok(asked, SV("denied"))
PickIsNear(s) == NavSameOrigin(WebOriginUrl(s), NavOriginAt(s, WebTopPage(s, s.realmId)))
FileSystemHandle_queryPermission(s, this, a) == FsAsk(s, this, [step |-> "query", mode |-> a[1]["mode"].value])
FileSystemHandle_requestPermission(s, this, a) == FsAsk(s, this, [step |-> "request", mode |-> a[1]["mode"].value])
\* The handle of a file that the user dropped.
PickDropped(s, file) ==
  LET key == PickKey(WebOriginUrl(s))
      name == Slots(s, file).name.value
      rooted == FsRoot(s, key)
      root == FsDisk(rooted).roots[key]
      place == IntUnits(Len(FsDisk(rooted).nodes) + 1)
      parent == FsPut(rooted, root, place, FsNew(rooted, TRUE))
      node == [FsNew(s, FALSE) EXCEPT !.bytes = Slots(s, file).bytes, !.modified = NumToInt(MathFloor(Slots(s, file).modified.value))]
      put == SetSlots(FsPut(parent, Len(FsDisk(parent).nodes), name, node), file, [dropped |-> place])
      known == WebSlotOr(s, file, "dropped", Absent)
  IN IF known = Absent THEN FsHandle(put, key, <<<<>>, place, name>>, FALSE) ELSE FsHandle(s, key, <<<<>>, known, name>>, FALSE)
DataTransferItem_getAsFileSystemHandle(s, this, a) ==
  LET found == WebDragRead(s, this)
      made == PickDropped(s, found[1].data)
  IN IF found = <<>> THEN Ok(s, Null) ELSE IF found[1].kind # "file" THEN Ok(s, Null) ELSE Ok(made.s, made.v)

\* Whether the types that a picker should accept are well formed (process accept types).
PickSuffixUnits == WebAsciiAlpha \cup WebAsciiDigits \cup {43, 46}
PickIsSuffix(units) == Len(units) \in 1..16 /\ (IF units = <<>> THEN FALSE ELSE units[1] = 46 /\ units[Len(units)] # 46) /\ Range(units) \subseteq PickSuffixUnits
PickIsAccepted(pair) ==
  LET mime == MimeParse(pair[1].value)
      suffixes == IF "type" \notin DOMAIN pair[2] THEN pair[2] ELSE IF pair[2].type = "sequence" THEN pair[2].items ELSE <<pair[2]>>
  IN (IF mime = Absent THEN FALSE ELSE mime.parameters = <<>>) /\ \A i \in DOMAIN suffixes : PickIsSuffix(suffixes[i].value)
PickIsWell(options) ==
  LET types == WebFieldOr(options, "types", <<>>)
      IsFit(type) == \A i \in DOMAIN type["accept"] : PickIsAccepted(type["accept"][i])
  IN (types # <<>> \/ options["excludeAcceptAllOption"] # True) /\ \A i \in DOMAIN types : IF "accept" \in DOMAIN types[i] THEN IsFit(types[i]) ELSE TRUE
PickShow(s, options, isWell, act) ==
  LET id == IF "id" \in DOMAIN options THEN options["id"].value ELSE <<>>
      isNamed == Len(id) <= 32 /\ Range(id) \subseteq WebAsciiAlpha \cup WebAsciiDigits \cup {45, 95}
      promise == StreamNewPromise(s)
  IN IF ~isWell \/ ~isNamed THEN ThrowTypeError(s)
     ELSE IF WebOriginUrl(s).scheme = N("opaque") \/ ~PickIsNear(s) \/ ~UserIsActive(s, s.realmId) THEN WebThrow(s, "SecurityError")
     ELSE IF WebPage(s).isClosed THEN WebThrow(s, "AbortError")
     ELSE Ok(WebAddTimer(promise.s, NumFromInt(0), [kind |-> "device", step |-> "pick", act |-> act, options |-> options, promise |-> promise.v]).s, promise.v)
\* The user's answer, which dismisses a picker unless the test driver chose files for it.
PickGot(s, task) ==
  LET pick == WebState(s).pick
      key == PickKey(WebOriginUrl(s))
      isWhole == IF task.act = "open" THEN task.options["multiple"] = True ELSE FALSE
      names == IF isWhole \/ pick.names = <<>> THEN pick.names ELSE <<pick.names[1]>>
      At(state, name) == FsWalk(state, FsDisk(state).roots[key], <<N("disk"), name>>)
      isFit == names # <<>> /\ \A i \in DOMAIN names : FsNode(s, At(s, names[i])).isDirectory = (task.act = "directory")
      isGranted == IF task.act = "directory" THEN task.options["mode"] = SV("readwrite") ELSE task.act = "save"
      Give(acc, name) ==
        LET id == At(acc.s, name)
            node == FsNode(acc.s, id)
            put == SetFsNode(acc.s, id, [node EXCEPT !.bytes = IF task.act = "save" THEN <<>> ELSE @, !.grant = IF isGranted THEN N("granted") ELSE @])
            made == FsHandle(put, key, <<<<>>, N("disk"), name>>, node.isDirectory)
        IN [s |-> made.s, v |-> Append(acc.v, made.v)]
      given == WebFold(Give, [s |-> UserActivated(s, s.realmId), v |-> <<>>], names)
      list == CreateArrayFromList(given.s, given.v)
  IN IF ~isFit THEN DeviceRefusal(s, task.promise, "AbortError") ELSE IF task.act = "open" THEN StreamResolve(list.s, task.promise, Val(list)) ELSE StreamResolve(given.s, task.promise, given.v[1])
\* What the test driver chooses: nothing, or a file by its path and bytes.
PickChoose(s, id, path, bytes) ==
  LET key == PickKey(NavOriginAt(s, id))
      rooted == FsRoot(s, key)
      parts == <<N("disk")>> \o WebSplitOn(path, 47)
      Step(acc, i) ==
        LET at == FsAt(FsNode(acc.s, acc.id), parts[i])
            isLast == i = Len(parts)
            put == FsPut(acc.s, acc.id, parts[i], FsNew(acc.s, ~isLast))
        IN IF at = 0 THEN [s |-> put, id |-> Len(FsDisk(put).nodes)] ELSE [s |-> acc.s, id |-> FsNode(acc.s, acc.id).ids[at]]
      last == WebFold(Step, [s |-> rooted, id |-> FsDisk(rooted).roots[key]], [i \in DOMAIN parts |-> i])
      names == WebState(s).pick.names
  IN SetWebState(FsSave(last.s, last.id, bytes), [pick |-> [names |-> IF parts[2] \in Range(names) THEN names ELSE Append(names, parts[2])]])
\* The type that the host's file system knows a name's extension by.
PickType(name) ==
  LET parts == WebSplitOn(WebLower(name), 46)
      last == parts[Len(parts)]
  IN CASE Len(parts) = 1 -> <<>> [] last \in {N("txt"), N("text")} -> N("text/plain") [] last \in {N("html"), N("htm")} -> N("text/html") [] last = N("css") -> N("text/css") [] last = N("js") -> N("text/javascript")
       [] last = N("json") -> N("application/json") [] last = N("png") -> N("image/png") [] last \in {N("jpg"), N("jpeg")} -> N("image/jpeg") [] last = N("gif") -> N("image/gif") [] last = N("svg") -> N("image/svg+xml") [] OTHER -> <<>>
Window_showOpenFilePicker(s, this, a) == PickShow(s, a[1], PickIsWell(a[1]), "open")
Window_showSaveFilePicker(s, this, a) == PickShow(s, a[1], PickIsWell(a[1]), "save")
Window_showDirectoryPicker(s, this, a) == PickShow(s, a[1], TRUE, "directory")
