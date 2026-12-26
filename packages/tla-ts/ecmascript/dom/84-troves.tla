\* Cross-Origin Storage (https://wicg.github.io/cross-origin-storage/). The agent's trove is [entries, lookups, writes]. An entry is
\* [name, value, bytes, readers, holders], whose lists have records [origin, own, site, isFirst]: an origin, its site, and the site of the page
\* on top. The other two have [since, count, size] for each site. No file is on the host's Public Hash List, so sharing one with every
\* origin adds no reader.
TroveNames == {"SHA-256", "SHA-384", "SHA-512", "SHA3-256", "SHA3-384", "SHA3-512"}
TroveSize(name) == IF name \in {"SHA-256", "SHA3-256"} THEN 32 ELSE IF name \in {"SHA-384", "SHA3-384"} THEN 48 ELSE 64
TroveDigest(name, bytes) == IF name \in CryptoSponges THEN SpongeOf(name, bytes, TroveSize(name)) ELSE DigestOf(name, bytes)
\* The limits are the host's own: a list's origins, a site's lookups and writes in a week, and the bytes of a site's writes and an origin's files.
TroveMost == 16
TroveWeek == 604800000
TroveRoom == 1073741824
TroveStart == [entries |-> <<>>, lookups |-> <<>>, writes |-> <<>>]
\* The page on top of a page or of a worker's owners.
TroveTop(s, id) == LET worker == WebPageAt(s, id).worker IN IF worker = Absent THEN WebTopPage(s, id) ELSE IF worker.owners = {} THEN id ELSE TroveTop(s, CHOOSE owner \in worker.owners : TRUE)
TroveIsFit(origin) == NetIsHttp(origin) /\ NetIsSafeOrigin(origin)
\* A shared worker would need features that its maker passes on, for which nothing defines a way yet.
TroveMay(s, id) ==
  LET worker == WebPageAt(s, id).worker IN
  IF worker = Absent THEN ~WebPageAt(s, id).isClosed /\ PolicyAllows(s, id, N("cross-origin-storage"))
  ELSE worker.kind = "DedicatedWorker" /\ worker.owners # {} /\ \A owner \in worker.owners : TroveMay(s, owner)
\* The origins that a response's header lets a write share its file with.
TroveCeiling(list) ==
  LET units == FetchGet(list, N("cross-origin-storage-allow-origin"))
      parts == IF units = Absent THEN <<>> ELSE SelectSeq(WebSplitOn(units, 44), LAMBDA part : WebStripSpaces(part) # <<>>)
      urls == [i \in DOMAIN parts |-> WebParseUrl(WebStripSpaces(parts[i]), Empty)]
  IN IF \A i \in DOMAIN urls : IF urls[i].ok THEN TroveIsFit(urls[i].url) ELSE FALSE THEN [i \in DOMAIN urls |-> WebWriteOrigin(urls[i].url)] ELSE <<>>
TroveCeilingAt(s, id) ==
  LET page == WebPageAt(s, id) IN
  IF page.worker = Absent THEN page.ceiling ELSE IF page.worker.owners = {} THEN <<>> ELSE TroveCeilingAt(s, CHOOSE owner \in page.worker.owners : TRUE)
TroveUnder(s, asked) == LET ceiling == Range(TroveCeilingAt(s, s.realmId)) IN SelectSeq(asked, LAMBDA one : one.origin \in ceiling)
TroveRecord(s, origin, own) ==
  LET site == StorageSite(NavOriginAt(s, TroveTop(s, s.realmId))) IN [origin |-> origin, own |-> own, site |-> site, isFirst |-> StorageSite(WebOriginUrl(s)) = site]
\* A list of records with one more, unless it's full.
TroveWith(records, record, most) ==
  LET at == WebFirstOf([i \in DOMAIN records |-> <<records[i].origin, records[i].site>>], {<<record.origin, record.site>>}, 1) IN
  IF at <= Len(records) THEN [records EXCEPT ![at].isFirst = @ \/ record.isFirst] ELSE IF Len(records) >= most THEN records ELSE Append(records, record)
TroveAt(s, name, value) == LET entries == WebState(s).trove.entries IN WebFirstOf([i \in DOMAIN entries |-> <<entries[i].name, entries[i].value>>], {<<name, value>>}, 1)
\* What a site has used of a limit in the current week.
TroveUsed(s, table, site) ==
  LET now == WebState(s).time
      used == IF site \in DOMAIN table THEN table[site] ELSE [since |-> now, count |-> 0, size |-> 0]
  IN IF now - used.since >= TroveWeek THEN [since |-> now, count |-> 0, size |-> 0] ELSE used
TrovePut(s, fields) == SetWebState(s, [trove |-> fields @@ WebState(s).trove])
\* Whose budget pays for a page's lookups: the site that the user brought up last.
TrovePayer(s) == WebPageAt(s, TroveTop(s, s.realmId)).payer
TroveIsRead(entry, self) ==
  LET Has1(records, isWide) == \E i \in DOMAIN records : records[i].own = self.own /\ (records[i].site = self.site \/ (isWide /\ records[i].isFirst /\ self.isFirst))
  IN [isNear |-> Has1(entry.holders, FALSE) \/ Has1(entry.readers, FALSE), isGiven |-> Has1(entry.holders, FALSE) \/ Has1(entry.readers, TRUE)]
\* Looks an entry up, as [s, isGiven]. A lookup that the page's own site doesn't answer counts against a budget.
TroveLook(s, name, value) ==
  LET trove == WebState(s).trove
      at == TroveAt(s, name, value)
      origin == WebOriginUrl(s)
      read == IF at > Len(trove.entries) THEN [isNear |-> FALSE, isGiven |-> FALSE] ELSE TroveIsRead(trove.entries[at], TroveRecord(s, WebWriteOrigin(origin), StorageSite(origin)))
      payer == TrovePayer(s)
      used == TroveUsed(s, trove.lookups, payer)
      paid == TrovePut(s, [lookups |-> (payer :> [used EXCEPT !.count = @ + 1]) @@ trove.lookups])
  IN IF read.isNear THEN [s |-> s, isGiven |-> TRUE] ELSE IF payer = Absent THEN [s |-> s, isGiven |-> FALSE] ELSE IF used.count >= TroveMost THEN [s |-> s, isGiven |-> FALSE] ELSE [s |-> paid, isGiven |-> read.isGiven]
\* The origins that a write asks for, as [ok, asked].
TroveAsked(options) ==
  LET given == IF "origins" \in DOMAIN options THEN options["origins"] ELSE [type |-> "sequence", items |-> <<>>]
      list == IF given.type = "sequence" THEN given.items ELSE <<given>>
      urls == [i \in DOMAIN list |-> WebParseUrl(list[i].value, Empty)]
      isWell == Len(list) <= TroveMost /\ \A i \in DOMAIN urls : IF urls[i].ok THEN TroveIsFit(urls[i].url) ELSE FALSE
  IN IF given = SV("*") THEN [ok |-> TRUE, asked |-> <<>>] ELSE IF ~isWell THEN [ok |-> FALSE, asked |-> <<>>]
     ELSE [ok |-> TRUE, asked |-> WebUnique([i \in DOMAIN urls |-> [origin |-> WebWriteOrigin(urls[i].url), own |-> StorageSite(urls[i].url)]], 1, <<>>)]
TroveHandle(s, given) == WebAlloc(s, "FileSystemFileHandle", [key |-> <<WebWriteOrigin(WebOriginUrl(s)), -1>>, path |-> <<given.value>>, isDirectory |-> FALSE, trove |-> given])
TroveOpen(s, hash, options) ==
  LET names == {name \in TroveNames : CryptoText[name] = WebUpper(hash["algorithm"].value)}
      name == CHOOSE one \in names : TRUE
      value == hash["value"].value
      isWell == IF names = {} THEN FALSE ELSE Len(value) = 2 * TroveSize(name) /\ Range(value) \subseteq WebAsciiDigits \cup (97..102)
      asked == TroveAsked(options)
      isMade == options["create"] = True
      found == TroveLook(s, name, value)
      made == TroveHandle(IF isMade THEN s ELSE found.s, [name |-> name, value |-> value, isMade |-> isMade, isRead |-> ~isMade, asked |-> IF isMade THEN TroveUnder(s, asked.asked) ELSE <<>>])
  IN IF ~isWell \/ ~asked.ok THEN ThrowTypeError(s) ELSE IF ~isMade /\ ~found.isGiven THEN WebThrow(found.s, "NotFoundError") ELSE Ok(made.s, made.v)
TroveIsAsking(s) == TroveIsFit(WebOriginUrl(s)) /\ TroveIsFit(NavOriginAt(s, TroveTop(s, s.realmId)))
\* Verifies and stores the file that a stream wrote.
TroveSave(s, stream) ==
  LET slots == Slots(s, stream)
      given == Slots(s, slots.trove).trove
      bytes == slots.buffer
      origin == WebOriginUrl(s)
      self == TroveRecord(s, WebWriteOrigin(origin), StorageSite(origin))
      digest == TroveDigest(given.name, bytes)
      trove == WebState(s).trove
      at == TroveAt(s, given.name, given.value)
      isNew == at > Len(trove.entries)
      old == IF isNew THEN [name |-> given.name, value |-> given.value, bytes |-> bytes, readers |-> <<>>, holders |-> <<>>] ELSE trove.entries[at]
      IsHeld(entry) == \E i \in DOMAIN entry.holders : entry.holders[i].origin = self.origin
      isKept == \E i \in DOMAIN old.holders : old.holders[i].origin = self.origin /\ old.holders[i].site = self.site
      held == WebFold(LAMBDA sum, entry : IF IsHeld(entry) THEN sum + Len(entry.bytes) ELSE sum, 0, trove.entries)
      used == TroveUsed(s, trove.writes, self.site)
      isOver == (~IsHeld(old) /\ held > TroveRoom - Len(bytes)) \/ (~isKept /\ (used.count >= 4 * TroveMost \/ used.size > TroveRoom - Len(bytes)))
      entry == [old EXCEPT !.holders = TroveWith(@, self, Len(@) + 1), !.readers = WebFold(LAMBDA acc, one : TroveWith(acc, one @@ self, TroveMost), @, TroveUnder(s, given.asked))]
      entries == IF isNew THEN Append(trove.entries, entry) ELSE [trove.entries EXCEPT ![at] = entry]
      s1 == TrovePut(s, [entries |-> entries, writes |-> IF isKept THEN trove.writes ELSE (self.site :> [used EXCEPT !.count = @ + 1, !.size = @ + Len(bytes)]) @@ trove.writes])
  IN CASE ~TroveIsAsking(s) -> WebThrow(s, "SecurityError")
       [] ~TroveMay(s, s.realmId) -> WebThrow(s, "NotAllowedError")
       [] ConcatMap(digest, LAMBDA octet : <<HexDigits[(octet \div 16) + 1], HexDigits[(octet % 16) + 1]>>) # given.value -> WebThrow(s, "DataError")
       [] isOver -> WebThrowQuota(s, Null, Null)
       [] OTHER -> Ok(SetSlots(s1, slots.trove, [trove |-> [given EXCEPT !.isRead = TRUE]]), Undefined)
\* The steps of a manager, a handle and its stream, in place of the File System Standard's.
TroveDo(s, task) ==
  LET given == Slots(s, task.this).trove
      bytes == WebState(s).trove.entries[TroveAt(s, given.name, given.value)].bytes
      file == WebAlloc(s, "File", [bytes |-> bytes, mime |-> <<>>, name |-> Str(given.value), modified |-> Num(SystemTime(s))])
      stream == FsStream(s, 0, Slots(s, task.this).key, <<>>)
      other == WebSlotOr(s, task.other, "trove", Absent)
  IN CASE task.step = "open" -> IF ~TroveIsAsking(s) THEN WebThrow(s, "SecurityError") ELSE IF ~TroveMay(s, s.realmId) THEN WebThrow(s, "NotAllowedError") ELSE TroveOpen(s, task.hash, task.options)
       [] task.step = "close" -> TroveSave(s, task.this)
       [] task.step = "same" -> IF other = Absent THEN WebThrow(s, "NotAllowedError") ELSE Ok(s, Bool(given.name = other.name /\ given.value = other.value))
       [] task.step = "file" -> IF given.isRead THEN Ok(file.s, file.v) ELSE WebThrow(s, "NotAllowedError")
       [] task.step = "stream" -> IF given.isMade THEN Ok(SetSlots(stream.s, stream.v, [trove |-> task.this]), stream.v) ELSE WebThrow(s, "NotAllowedError")
       [] OTHER -> WebThrow(s, "InvalidStateError")
NavigatorCrossOriginStorage_get_crossOriginStorage(s, this) == WebSame(s, this, "crossOriginStorage", "CrossOriginStorageManager", [trove |-> Absent])
CrossOriginStorageManager_getFileHandle(s, this, a) ==
  IF WebPageAt(s, WebHomeOf(s, this)).isClosed THEN WebThrow(s, "NotAllowedError") ELSE FsAsk(s, this, [step |-> "open", hash |-> a[1], options |-> a[2]])
