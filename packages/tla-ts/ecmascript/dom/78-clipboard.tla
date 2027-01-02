\* The system's clipboard, which holds one item. The agent's clip is its representations, each [type, bytes] with the type's essence, after
\* "web " for a custom format, and how many times it changed.
ClipStart == [items |-> <<>>, count |-> 0]
ClipHeld(s, type) == SelectSeq(WebState(s).clip.items, LAMBDA one : one.type = type)
ClipText(s) == WebUtf8Decode(ClipHeld(s, N("text/plain"))[1].bytes)
ClipKinds == <<N("text/plain"), N("text/html"), N("image/png")>>
ClipIsCustom(type) == FetchStarts(type, N("web "))
ClipIsKnown(type) == type \in Range(ClipKinds) \cup {N("image/svg+xml"), N("text/uri-list")} \/ ClipIsCustom(type)
\* The front page that has the system focus, or 0.
ClipFocused(s) == LET front == WebState(s).front IN IF front = 0 THEN 0 ELSE IF WebPageAt(s, front).isClosed THEN 0 ELSE UserFocus(s, front).id
\* Replaces what the clipboard holds, and tells the pages (clipboardchange).
ClipPut(s, items) ==
  LET s1 == SetWebState(s, [clip |-> [items |-> items, count |-> WebState(s).clip.count + 1]])
      IsTold(id) ==
        LET page == WebPageAt(s1, id) IN IF page.isClosed \/ page.worker # Absent THEN FALSE ELSE UserHasActed(s1, id) \/ PermissionIsGiven(s1, id, N("clipboard-read"))
  IN ClipSeen(WebFold(LAMBDA t, id : SetWebPageAt(t, id, [isClipDue |-> TRUE]), s1, SelectSeq([id \in 1..Len(s.realms) |-> id] \o <<>>, IsTold)))
\* Tells the page that has the focus of a change that it hasn't heard of.
ClipSeen(s) ==
  LET id == ClipFocused(s) IN
  IF WebState(s).clip.count = 0 \/ id = 0 THEN s ELSE IF ~WebPageAt(s, id).isClipDue THEN s
  ELSE EnterRealm(WebAddTimer(EnterRealm(SetWebPageAt(s, id, [isClipDue |-> FALSE]), id), NumFromInt(0), [kind |-> "device", step |-> "clip", client |-> id]).s, s.realmId)
ClipFire(s, id) ==
  LET types == SelectSeq(ClipKinds, LAMBDA type : ClipHeld(s, type) # <<>>)
      hash == DigestOf("SHA-256", WebUtf8Encode(IntUnits(WebState(s).clip.count) \o <<32>> \o WebInPage(s, id, LAMBDA t : [s |-> t, v |-> StorageKey(t)]).v))
  IN WebFireWith(s, WebWindowAt(s, id), "ClipboardChangeEvent", N("clipboardchange"),
                 [types |-> [i \in DOMAIN types |-> Str(types[i])] \o <<>>, changeId |-> BigInt(BigIntOf(FALSE, BytesBigNat(SubSeq(hash, 1, 16))))]).s
ClipboardChangeEvent_get_types(s, this) == LET init == Slots(s, this).init IN WebKeptArray(s, this, "kinds", IF "types" \in DOMAIN init THEN init["types"] ELSE <<>>)

\* Permissions (§8). The host lets a page write as its user acts on it, as Chrome does, and read once the user has granted it.
ClipMayRead(s) == PermissionIsGiven(s, s.realmId, N("clipboard-read"))
ClipMayWrite(s) == LET state == PermissionAt(s, s.realmId, N("clipboard-write")) IN state = N("granted") \/ (state = N("prompt") /\ UserIsActive(s, s.realmId))

\* ClipboardItem. The slot reps holds [type, isCustom, data], where data is a promise, or Null in an item that read() made while the clipboard had changed count
\* times. Its promises that getType gave are kept.
ClipType(units) ==
  LET isCustom == ClipIsCustom(units)
      mime == MimeParse(IF isCustom THEN WebFrom(units, 5) ELSE units)
  IN IF mime = Absent THEN Absent ELSE [type |-> MimeWrite(mime), essence |-> MimeEssence(mime), isCustom |-> isCustom]
ClipName(type) == (IF type.isCustom THEN N("web ") ELSE <<>>) \o type.type
ClipboardItem_new(s, this, a) ==
  LET given == a[1]
      types == [i \in DOMAIN given |-> ClipType(given[i][1].value)] \o <<>>
  IN IF given = <<>> \/ (\E i \in DOMAIN types : types[i] = Absent) \/ Cardinality(Range(types)) # Len(types) THEN ThrowTypeError(s)
     ELSE Ok(SetSlots(s, this, [reps |-> [i \in DOMAIN types |-> [type |-> types[i], data |-> given[i][2]]] \o <<>>, presentationStyle |-> a[2]["presentationStyle"], count |-> 0, unsanitized |-> <<>>, kept |-> <<>>]), this)
WebSlots_ClipboardItem == {"presentationStyle"}
ClipboardItem_get_types(s, this) == LET reps == Slots(s, this).reps IN WebKeptArray(s, this, "types", [i \in DOMAIN reps |-> Str(ClipName(reps[i].type))] \o <<>>)
ClipboardItem_supports(s, this, a) == LET type == ClipType(a[1].value) IN Ok(s, Bool(IF ClipIsCustom(a[1].value) THEN type # Absent ELSE ClipIsKnown(a[1].value)))
ClipboardItem_getType(s, this, a) ==
  LET type == ClipType(a[1].value)
      slots == Slots(s, this)
      found == SelectSeq(slots.reps, LAMBDA rep : rep.type = type)
      kept == SelectSeq(slots.kept, LAMBDA one : one[1] = type)
      promise == StreamNewPromise(s)
      held == ClipHeld(s, (IF type.isCustom THEN N("web ") ELSE <<>>) \o type.essence)[1]
      isClean == type.isCustom \/ type.essence # N("text/html") \/ SV("text/html") \in Range(slots.unsanitized)
      cleaned == IF isClean THEN [s |-> s, v |-> held.bytes] ELSE LET once == ClipClean(s, WebUtf8Decode(held.bytes)) IN LET twice == ClipClean(once.s, once.v) IN [s |-> twice.s, v |-> WebUtf8Encode(twice.v)]
      blob == BlobMake(cleaned.s, cleaned.v, type.type)
      answer == DeviceAnswer(blob.s, blob.v)
  IN IF type = Absent THEN DeviceBad(s) ELSE IF found = <<>> THEN DeviceRefused(s, "NotFoundError")
     ELSE IF slots.count = 0 THEN Ok(StreamUpon(promise.s, found[1].data, "clipBlob", "clipNone", <<promise.v, type.type>>), promise.v)
     ELSE IF slots.count # WebState(s).clip.count THEN DeviceRefused(s, "InvalidStateError")
     ELSE IF kept # <<>> THEN Ok(s, kept[1][2]) ELSE Ok(SetSlots(answer.s, this, [kept |-> Append(slots.kept, <<type, Val(answer)>>)]), Val(answer))
\* Markup without what runs a script. A second pass takes what the first one's text turns into as it's parsed again.
ClipClean(s, units) ==
  LET doc == WebNewDocument(s, "Document", "html", N("text/html"), WebDocumentUrl(s, WebPage(s).document))
      body == WebNewHtml(doc.s, doc.v, N("body"))
      parsed == HtmlParseFragment(body.s, body.v, units, FALSE, SanitizerRemoveUnsafe(SanitizerCanonical(<<>>, TRUE)).c)
  IN [s |-> s, v |-> HtmlSerialize(parsed.s, parsed.v)]

\* The octets and the type of what a representation's promise gave, as a completion. A text gets the representation's type.
ClipOctets(s, rep, value) ==
  LET text == ToStr(s, value)
      slots == Slots(s, value)
      name == ClipName(rep.type)
  IN IF IsObject(value) /\ (IF IsObject(value) THEN WebIs(s, value, "Blob") ELSE FALSE) THEN Ok(s, [type |-> IF rep.type.isCustom THEN name ELSE slots.mime, bytes |-> slots.bytes])
     ELSE IF IsAbrupt(text) THEN text ELSE Ok(text.s, [type |-> name, bytes |-> WebUtf8Encode(Val(text).value)])
\* What the clipboard keeps of it, or Absent where it isn't fit for one: the text of text formats as UTF-8, and a PNG that can be read.
ClipKept(one) ==
  LET type == ClipType(one.type)
      name == (IF type.isCustom THEN N("web ") ELSE <<>>) \o type.essence
  IN IF type = Absent THEN Absent ELSE IF ~ClipIsKnown(name) THEN Absent ELSE IF type.isCustom THEN [type |-> name, bytes |-> one.bytes]
     ELSE IF name = N("image/png") THEN IF ~FetchStarts(one.bytes, <<137, 80, 78, 71>>) THEN Absent ELSE IF PngDecode(one.bytes) = Absent THEN Absent ELSE [type |-> name, bytes |-> one.bytes] ELSE [type |-> name, bytes |-> WebUtf8Encode(WebUtf8Decode(one.bytes))]
ClipRefuse(s, promise, name) == LET e == WebException(s, name, WebExceptionNames[name]) IN StreamReject(e.s, promise, e.v)
Navigator_get_clipboard(s, this) == WebSame(s, this, "clipboard", "Clipboard", DeviceTarget @@ [realm |-> WebHomeOf(s, this)])
Clipboard_write(s, this, a) ==
  LET reps == IF a[1] = <<>> THEN <<>> ELSE Slots(s, a[1][1]).reps
      isFresh == a[1] = <<>> \/ (IF a[1] = <<>> THEN TRUE ELSE Slots(s, a[1][1]).count = 0)
      promise == StreamNewPromise(s)
      cell == StreamCell(promise.s, [promise |-> promise.v, reps |-> reps, got |-> [i \in DOMAIN reps |-> Absent] \o <<>>])
      started == WebFold(LAMBDA t, i : StreamUpon(t, reps[i].data, "clipGot", "clipLost", <<cell.v, i>>), cell.s, [i \in DOMAIN reps |-> i] \o <<>>)
  IN IF ~ClipMayWrite(s) \/ ~isFresh THEN DeviceRefused(s, "NotAllowedError") ELSE IF reps = <<>> THEN DeviceAnswer(s, Undefined) ELSE Ok(started, promise.v)
ClipStep(s, m, data, args) ==
  LET cell == Slots(s, data[1])
      octets == ClipOctets(s, cell.reps[data[2]], args[1])
      got == [cell.got EXCEPT ![data[2]] = Val(octets)]
      s1 == SetSlots(octets.s, data[1], [got |-> got])
      items == [i \in DOMAIN got |-> ClipKept(got[i])] \o <<>>
      text == ToStr(s, args[1])
      blob == BlobMake(text.s, WebUtf8Encode(Val(text).value), data[2])
      isBlob == IF m # "clipBlob" THEN FALSE ELSE IF IsObject(args[1]) THEN WebIs(s, args[1], "Blob") ELSE FALSE
  IN CASE m = "clipNone" -> Ok(ClipRefuse(s, data[1], "NotFoundError"), Undefined)
       [] m = "clipBlob" -> Ok(IF isBlob THEN StreamResolve(s, data[1], args[1]) ELSE IF IsAbrupt(text) THEN ClipRefuse(text.s, data[1], "NotFoundError") ELSE StreamResolve(blob.s, data[1], blob.v), Undefined)
       [] m = "clipLost" -> Ok(ClipRefuse(s, cell.promise, "NotAllowedError"), Undefined)
       [] ~StreamIsPending(s, cell.promise) -> Ok(s, Undefined)
       [] IsAbrupt(octets) -> Ok(ClipRefuse(octets.s, cell.promise, "NotAllowedError"), Undefined)
       [] \E i \in DOMAIN got : got[i] = Absent -> Ok(s1, Undefined)
       [] \E i \in DOMAIN items : items[i] = Absent -> Ok(ClipRefuse(s1, cell.promise, "NotAllowedError"), Undefined)
       [] OTHER -> Ok(StreamResolve(ClipPut(s1, items), cell.promise, Undefined), Undefined)
Clipboard_writeText(s, this, a) ==
  IF ClipMayWrite(s) THEN DeviceAnswer(ClipPut(s, <<[type |-> N("text/plain"), bytes |-> WebUtf8Encode(a[1].value)]>>), Undefined) ELSE DeviceRefused(s, "NotAllowedError")
Clipboard_readText(s, this, a) ==
  IF ~ClipMayRead(s) THEN DeviceRefused(s, "NotAllowedError") ELSE IF ClipHeld(s, N("text/plain")) = <<>> THEN DeviceRefused(s, "NotFoundError") ELSE DeviceAnswer(s, Str(ClipText(s)))
Clipboard_read(s, this, a) ==
  LET clip == WebState(s).clip
      asked == IF "unsanitized" \in DOMAIN a[1] THEN a[1]["unsanitized"] ELSE <<>>
      plain == SelectSeq(clip.items, LAMBDA one : ~ClipIsCustom(one.type))
      all == plain \o SelectSeq(clip.items, LAMBDA one : ClipIsCustom(one.type))
      item == WebAlloc(s, "ClipboardItem", [reps |-> [i \in DOMAIN all |-> [type |-> ClipType(all[i].type), data |-> Null]] \o <<>>, presentationStyle |-> SV("unspecified"), count |-> clip.count, unsanitized |-> asked, kept |-> <<>>])
  IN IF (\E i \in DOMAIN asked : asked[i] # SV("text/html")) \/ ~ClipMayRead(s) THEN DeviceRefused(s, "NotAllowedError") ELSE IF all = <<>> THEN DeviceList(s, <<>>) ELSE DeviceList(item.s, <<item.v>>)

\* The copy, cut and paste actions (§7) of the user's keys, in the page that has the focus.
\* Copies a range of a document, as text and as markup.
ClipSelection(s, range) ==
  LET slots == O(s, range).slots
      text == TextBetween(s, [start |-> slots.start, end |-> slots.end])
      copy == Range_cloneContents(text.s, range, <<>>)
  IN ClipPut(copy.s, <<[type |-> N("text/plain"), bytes |-> WebUtf8Encode(Val(text).value)], [type |-> N("text/html"), bytes |-> WebUtf8Encode(HtmlSerialize(copy.s, Val(copy)))]>>)
ClipKeys == (<<99>> :> N("copy")) @@ (<<120>> :> N("cut")) @@ (<<118>> :> N("paste"))
ClipAct(s, at, type) ==
  LET element == at.focused
      isPaste == type = N("paste")
      png == ClipHeld(s, N("image/png"))
      file == WebAlloc(s, "File", [bytes |-> png[1].bytes, mime |-> N("image/png"), name |-> SV("image.png"), modified |-> IntV(0)])
      Texts(name) == LET held == ClipHeld(s, name) IN IF held = <<>> THEN <<>> ELSE <<WebDragItem("string", name, WebUtf8Decode(held[1].bytes))>>
      store == IF isPaste THEN Texts(N("text/plain")) \o Texts(N("text/html")) \o (IF png = <<>> THEN <<>> ELSE <<WebDragItem("file", N("image/png"), file.v)>>) ELSE <<>>
      data == WebAlloc(IF isPaste /\ png # <<>> THEN file.s ELSE s, "DataTransfer", [dropEffect |-> SV("none"), effectAllowed |-> SV("none"), store |-> store, mode |-> IF isPaste THEN "read" ELSE "write"])
      fired == WebFireWith(data.s, at.target, "ClipboardEvent", type, [clipboardData |-> data.v, bubbles |-> True, cancelable |-> True, composed |-> True])
      given == Slots(fired.s, data.v).store
      s1 == SetSlots(fired.s, data.v, [mode |-> "none"])
      items == [i \in DOMAIN given |-> ClipKept([type |-> given[i].type, bytes |-> IF given[i].kind = "file" THEN Slots(s1, given[i].data).bytes ELSE WebUtf8Encode(given[i].data)])] \o <<>>
      known == SelectSeq(items, LAMBDA one : one # Absent)
      isText == IF element = Null \/ WebPageAt(s1, at.id).isClosed THEN FALSE ELSE EditIsText(s1, element)
      range == EditRange(s1, element)
      chosen == SubSeq(EditTextOf(s1, element), range.start + 1, range.end)
      isSecret == IF WebIsHtml(s1, element, {N("input")}) THEN WebInputType(s1, element) = N("password") ELSE FALSE
      copied == ClipPut(s1, <<[type |-> N("text/plain"), bytes |-> WebUtf8Encode(chosen)]>>)
      selection == WebPage(s1).selected
      isChosen == IF selection = Null THEN FALSE ELSE ~WebIsCollapsed(s1, selection)
      put == IF WebIsHtml(s1, element, {N("textarea")}) THEN ClipText(s1) ELSE SelectSeq(ClipText(s1), LAMBDA unit : unit \notin {10, 13})
      isHosted == IF element = Null THEN FALSE ELSE WebIs(s1, element, "Element") /\ WebIsMutable(s1, element)
  IN IF Val(fired) = False THEN IF isPaste \/ known = <<>> THEN s1 ELSE ClipPut(s1, known)
     ELSE IF WebPageAt(s1, at.id).isClosed THEN s1
     ELSE IF isPaste THEN IF ClipHeld(s1, N("text/plain")) = <<>> THEN s1 ELSE IF isText THEN IF WebIsMutable(s1, element) THEN EditInsert(s1, element, N("insertFromPaste"), put, put) ELSE s1
                                 ELSE IF ScribeOf(s1, element) # Null THEN ScribeAsk(s1, element, N("insertFromPaste"), Absent, [dataTransfer |-> data.v]).s ELSE IF isHosted THEN WebStopWhere("a paste into an editing host") ELSE s1
     ELSE IF ~isText THEN IF ~isChosen THEN s1 ELSE IF type = N("copy") THEN ClipSelection(s1, selection) ELSE IF isHosted THEN WebStopWhere("a cut from an editing host") ELSE s1
     ELSE IF chosen = <<>> \/ isSecret THEN s1 ELSE IF type = N("cut") /\ WebIsMutable(s1, element) THEN EditInsert(copied, element, N("deleteByCut"), Absent, <<>>) ELSE copied
