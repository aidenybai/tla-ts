\* File and Directory Entries, https://wicg.github.io/entries-api. A FileSystem's files are what its root has, since the user gives no
\* directories. An entry's slot file is Null for the root.
EntrySystem(s, files) ==
  LET id == WebNextId(s) IN WebAlloc(id.s, "FileSystem", [files |-> files, name |-> Str(N("entries-") \o IntUnits(id.v)), realm |-> s.realmId])
EntryMake(s, system, file) ==
  LET name == IF file = Null THEN EmptyStr ELSE Slots(s, file).name
  IN WebAlloc(s, IF file = Null THEN "FileSystemDirectoryEntry" ELSE "FileSystemFileEntry",
       [filesystem |-> system, file |-> file, isFile |-> Bool(file # Null), isDirectory |-> Bool(file = Null), name |-> name, fullPath |-> Str(<<47>> \o name.value)])
EntryList(s, system) ==
  WebFold(LAMBDA acc, file : LET made == EntryMake(acc.s, system, file) IN [s |-> made.s, v |-> Append(acc.v, made.v)], [s |-> s, v |-> <<>>], Slots(s, system).files)
WebSlots_FileSystem == {"name"}
FileSystem_get_root(s, this) ==
  LET made == EntryMake(s, this, Null)
      known == WebSlotOr(s, this, "root", Null)
  IN IF known # Null THEN Ok(s, known) ELSE Ok(SetSlots(made.s, this, [root |-> made.v]), made.v)
WebSlots_FileSystemEntry == {"isFile", "isDirectory", "name", "fullPath", "filesystem"}
\* Calls a callback, which may be missing, with a value or an error in a task.
EntryTell(s, f, v) == IF f \in {Absent, Null} THEN s ELSE WebAddTimer(s, NumFromInt(0), [kind |-> "timer", handler |-> f, args |-> <<v>>, handle |-> 0, isRepeating |-> FALSE]).s
EntryFail(s, f, name) == LET e == WebException(s, name, WebExceptionNames[name]) IN Ok(EntryTell(e.s, f, e.v), Undefined)
EntryGive(made, f) == Ok(EntryTell(made.s, f, made.v), Undefined)
FileSystemEntry_getParent(s, this, a) == EntryGive(EntryMake(s, Slots(s, this).filesystem, Null), a[1])
\* The names of a path from the root, whose directories have no parts but those of the root itself.
EntryPath(units) ==
  LET Step(acc, part) == IF part \in {<<>>, <<46>>} THEN acc ELSE IF part # <<46, 46>> THEN Append(acc, part) ELSE IF acc = <<>> THEN acc ELSE SubSeq(acc, 1, Len(acc) - 1)
  IN WebFold(Step, <<>>, WebSplitOn(units, 47))
EntryFind(s, this, a, isFile) ==
  LET system == Slots(s, this).filesystem
      path == IF a[1] \in {Absent, Null} THEN <<>> ELSE a[1].value
      names == EntryPath(path)
      found == IF Len(names) # 1 THEN <<>> ELSE SelectSeq(Slots(s, system).files, LAMBDA file : Slots(s, file).name.value = names[1])
  IN IF ~WebHasNone(path, {0, 92}) THEN EntryFail(s, a[4], "TypeMismatchError") ELSE IF a[2]["create"] = True THEN EntryFail(s, a[4], "SecurityError")
     ELSE IF names # <<>> /\ found = <<>> THEN EntryFail(s, a[4], "NotFoundError") ELSE IF isFile = (names = <<>>) THEN EntryFail(s, a[4], "TypeMismatchError")
     ELSE EntryGive(EntryMake(s, system, IF isFile THEN found[1] ELSE Null), a[3])
FileSystemDirectoryEntry_getFile(s, this, a) == EntryFind(s, this, a, TRUE)
FileSystemDirectoryEntry_getDirectory(s, this, a) == EntryFind(s, this, a, FALSE)
FileSystemDirectoryEntry_createReader(s, this, a) ==
  LET made == WebAlloc(s, "FileSystemDirectoryReader", [filesystem |-> Slots(s, this).filesystem, isReading |-> FALSE, isDone |-> FALSE]) IN Ok(made.s, made.v)
FileSystemDirectoryReader_readEntries(s, this, a) ==
  LET slots == Slots(s, this)
      all == EntryList(s, slots.filesystem)
      list == CreateArrayFromList(IF slots.isDone THEN s ELSE all.s, IF slots.isDone THEN <<>> ELSE all.v)
      read == WebAddTimer(SetSlots(list.s, this, [isReading |-> TRUE, isDone |-> TRUE]), NumFromInt(0), [kind |-> "device", step |-> "entries", reader |-> this]).s
  IN IF slots.isReading THEN EntryFail(s, a[2], "InvalidStateError") ELSE Ok(EntryTell(read, a[1], Val(list)), Undefined)
FileSystemFileEntry_file(s, this, a) == Ok(EntryTell(s, a[1], Slots(s, this).file), Undefined)
\* The entries of a drag data store share a file system until the files change.
DataTransferItem_webkitGetAsEntry(s, this, a) ==
  LET found == WebDragRead(s, this)
      transfer == WebDragOf(s, this)
      held == SelectSeq(WebDragStore(s, transfer), LAMBDA x : x.kind = "file")
      files == [i \in DOMAIN held |-> held[i].data] \o <<>>
      known == WebSlotOr(s, transfer, "system", Null)
      isKnown == IF known = Null THEN FALSE ELSE Slots(s, known).files = files
      system == IF isKnown THEN [s |-> s, v |-> known] ELSE EntrySystem(s, files)
      made == EntryMake(SetSlots(system.s, transfer, [system |-> system.v]), system.v, found[1].data)
  IN IF found = <<>> THEN Ok(s, Null) ELSE IF found[1].kind # "file" THEN Ok(s, Null) ELSE Ok(made.s, made.v)
File_get_webkitRelativePath(s, this) == Ok(s, EmptyStr)
HTMLInputElement_get_webkitdirectory(s, this) == Ok(s, Bool(WebHasAttr(s, this, N("webkitdirectory"))))
HTMLInputElement_set_webkitdirectory(s, this, v) == IF v = True THEN WebSetText(s, this, N("webkitdirectory"), <<>>) ELSE WebDropAttr(s, this, N("webkitdirectory"))
HTMLInputElement_get_webkitEntries(s, this) ==
  LET list == HTMLInputElement_get_files(s, this)
      system == EntrySystem(list.s, Slots(list.s, Val(list)).files)
      entries == EntryList(system.s, system.v)
      made == WebFrozenArray(entries.s, entries.v)
      known == WebSlotOr(s, this, "entries", Absent)
      isKnown == IF known = Absent THEN FALSE ELSE known.files = Slots(list.s, Val(list)).files
  IN IF Val(list) = Null THEN list ELSE IF isKnown THEN Ok(s, known.v) ELSE Ok(SetSlots(made.s, this, [entries |-> [files |-> Slots(list.s, Val(list)).files, v |-> Val(made)]]), Val(made))
