\* Web NFC, on a host without an adapter: messages and records, which one can make and read without a tag.
NfcTexts == [k |-> "union", ts |-> <<[k |-> "DOMString", isNullEmpty |-> FALSE], [k |-> "dictionary", name |-> "NDEFMessageInit"]>>]
NfcPrefixes ==
  <<N("http://www."), N("https://www."), N("http://"), N("https://"), N("tel:"), N("mailto:"), N("ftp://anonymous:anonymous@"), N("ftp://ftp."), N("ftps://"), N("sftp://"), N("smb://"), N("nfs://"),
    N("ftp://"), N("dav://"), N("news:"), N("telnet://"), N("imap:"), N("rtsp://"), N("urn:"), N("pop:"), N("sip:"), N("sips:"), N("tftp:"), N("btspp://"), N("btl2cap://"), N("btgoep://"),
    N("tcpobex://"), N("irdaobex://"), N("file://"), N("urn:epc:id:"), N("urn:epc:tag:"), N("urn:epc:pat:"), N("urn:epc:raw:"), N("urn:epc:"), N("urn:nfc:")>>
\* A domain and a type around the first colon of an external type, whose domain is in ASCII, or Absent.
NfcExternal(units) ==
  LET colon == WebFirstOf(units, {58}, 1)
      domain == WebDomainToAscii(SubSeq(units, 1, colon - 1))
      labels == WebSplitOn(domain, 46)
      type == WebFrom(units, colon + 1)
      letters == WebAsciiAlpha \cup WebAsciiDigits
      IsLabel(label) == label # <<>> /\ Len(label) <= 63 /\ label[1] # 45 /\ label[Len(label)] # 45 /\ \A i \in DOMAIN label : label[i] \in letters \cup {45}
  IN CASE colon > Len(units) -> Absent [] colon = 1 \/ type = <<>> -> Absent
       [] ~(\A i \in DOMAIN type : type[i] \in letters \cup Range(N("$'()*+,-.;=@_"))) -> Absent
       [] domain = Absent -> Absent
       [] Len(domain) > 253 \/ ~(\A i \in DOMAIN labels : IsLabel(labels[i])) -> Absent
       [] OTHER -> [domain |-> domain, type |-> type]
NfcIsLocal(name) == name # <<>> /\ (IF name = <<>> THEN FALSE ELSE name[1] \in 97..122 \cup WebAsciiDigits) /\ Len(WebUtf8Encode(name)) <= 255

\* A record's octets (NFC Data Exchange Format §3.2), from the fields tnf, type, id (Absent for none) and payload.
NfcLength(size) == <<size \div 16777216, (size \div 65536) % 256, (size \div 256) % 256, size % 256>>
NfcEncode(records) ==
  LET Octets(i) ==
        LET one == records[i]
            isShort == Len(one.payload) < 256
            header == one.tnf + (IF i = 1 THEN 128 ELSE 0) + (IF i = Len(records) THEN 64 ELSE 0) + (IF isShort THEN 16 ELSE 0) + (IF one.id = Absent THEN 0 ELSE 8)
        IN <<header, Len(one.type)>> \o (IF isShort THEN <<Len(one.payload)>> ELSE NfcLength(Len(one.payload))) \o (IF one.id = Absent THEN <<>> ELSE <<Len(one.id)>>)
           \o one.type \o (IF one.id = Absent THEN <<>> ELSE one.id) \o one.payload
  IN ConcatMap([i \in DOMAIN records |-> i], Octets)

\* Creates a message (Web NFC §10.4) of converted sources, as the list of its records.
NfcMessage(s, inits, context, depth) == IF inits = <<>> \/ depth >= 32 THEN ThrowTypeError(s) ELSE NfcMessageFrom(s, inits, context, depth + 1, 1, <<>>)
NfcMessageFrom(s, inits, context, depth, i, made) ==
  LET record == NfcRecord(s, inits[i], context, depth)
      Count(name) == Cardinality({k \in DOMAIN inits : inits[k]["recordType"].value = name})
      isPoster == Count(N("url")) = 1 /\ Count(N(":t")) <= 1 /\ Count(N(":s")) <= 1 /\ Count(N(":act")) <= 1
      first == CHOOSE k \in DOMAIN inits : inits[k]["recordType"].value = N("url")
  IN IF i <= Len(inits) THEN IF IsAbrupt(record) THEN record ELSE NfcMessageFrom(record.s, inits, context, depth, i + 1, Append(made, Val(record)))
     ELSE IF context # "smart-poster" THEN Ok(s, made) ELSE IF ~isPoster THEN ThrowTypeError(s)
     ELSE Ok(s, <<made[first]>> \o SubSeq(made, 1, first - 1) \o WebFrom(made, first + 1))
\* Creates one (§10.6), whose shown is the octets that an NDEFRecord has as its data, and whose kind is that of what it was given.
NfcRecord(s, init, context, depth) ==
  LET name == init["recordType"].value
      given == WebFieldOr(init, "data", Undefined)
      converted == IF name = N("empty") THEN Ok(s, EmptyStr) ELSE IF WebIsSource(s, given) THEN Ok(s, given) ELSE WebConvert(s, given, NfcTexts)
      data == Val(converted)
      kind == IF "records" \in DOMAIN data THEN "message" ELSE IF IsString(data) THEN "string" ELSE "source"
      bytes == IF kind = "string" THEN WebUtf8Encode(data.value) ELSE IF kind = "source" THEN WebSourceBytes(converted.s, data) ELSE <<>>
      isTyped == "mediaType" \in DOMAIN init
      id == IF "id" \in DOMAIN init THEN WebUtf8Encode(init["id"].value) ELSE Absent
      Made(tnf, type, payload, shown) == Ok(converted.s, [tnf |-> tnf, type |-> type, id |-> id, payload |-> payload, shown |-> shown])
      Nested(tnf, type, inner) ==
        LET list == NfcMessage(converted.s, data["records"], inner, depth)
            payload == NfcEncode(Val(list))
        IN IF kind = "source" THEN Made(tnf, type, bytes, bytes) ELSE IF IsAbrupt(list) THEN list ELSE Ok(list.s, [tnf |-> tnf, type |-> type, id |-> id, payload |-> payload, shown |-> payload])
      mime == IF isTyped THEN MimeParse(init["mediaType"].value) ELSE Absent
      url == WebParseUrl(data.value, Empty)
      written == WebWriteUrl(url.url)
      matching == {i \in DOMAIN NfcPrefixes : FetchStarts(written, NfcPrefixes[i])}
      prefix == IF matching = {} THEN 0 ELSE CHOOSE i \in matching : \A k \in matching : Len(NfcPrefixes[k]) <= Len(NfcPrefixes[i])
      local == WebFrom(name, 2)
      external == NfcExternal(name)
      isPoster == context = "smart-poster"
      fits == /\ (local = N("s") => kind = "source" /\ Len(bytes) <= 4)
              /\ (local = N("act") => kind = "source" /\ Len(bytes) = 1)
  IN CASE IsAbrupt(converted) -> converted
       [] (IF id = Absent THEN FALSE ELSE Len(id) > 255) \/ (isTyped /\ name # N("mime")) -> ThrowTypeError(converted.s)
       [] name = N("empty") -> IF id # Absent THEN ThrowTypeError(converted.s) ELSE Made(0, <<>>, <<>>, Absent)
       [] name = N("text") -> IF kind = "message" THEN ThrowTypeError(converted.s) ELSE NfcText(converted.s, init, kind, bytes, id)
       [] name = N("url") -> IF kind # "string" THEN ThrowTypeError(converted.s) ELSE IF ~url.ok THEN WebThrow(converted.s, "SyntaxError")
                             ELSE Made(1, <<85>>, <<prefix>> \o WebUtf8Encode(WebFrom(written, IF prefix = 0 THEN 1 ELSE Len(NfcPrefixes[prefix]) + 1)), bytes)
       [] name = N("mime") -> IF kind # "source" THEN ThrowTypeError(converted.s) ELSE Made(2, IF mime = Absent THEN N("application/octet-stream") ELSE MimeWrite(mime), bytes, bytes)
       [] name = N("smart-poster") -> IF kind # "message" THEN ThrowTypeError(converted.s) ELSE Nested(1, <<83, 112>>, "smart-poster")
       [] name = N("absolute-url") -> IF isPoster \/ kind # "string" THEN ThrowTypeError(converted.s) ELSE IF ~url.ok THEN WebThrow(converted.s, "SyntaxError") ELSE Made(3, bytes, <<>>, bytes)
       [] FetchStarts(name, <<58>>) -> IF context = "" \/ ~NfcIsLocal(local) \/ kind = "string" \/ (isPoster /\ ~fits) THEN ThrowTypeError(converted.s) ELSE Nested(1, WebUtf8Encode(local), "local")
       [] external # Absent -> IF Len(external.domain) + Len(external.type) >= 255 \/ kind = "string" THEN ThrowTypeError(converted.s) ELSE Nested(4, external.domain \o <<58>> \o external.type, "external")
       [] OTHER -> ThrowTypeError(converted.s)
NfcLanguage(s, init) ==
  LET root == WebDocumentElement(s, WebPage(s).document)
      lang == IF root = Null THEN <<>> ELSE WebAttrOr(s, root, N("lang"), <<>>)
  IN IF "lang" \in DOMAIN init THEN init["lang"].value ELSE IF lang = <<>> THEN N("en") ELSE lang
NfcText(s, init, kind, bytes, id) ==
  LET label == IF "encoding" \in DOMAIN init THEN init["encoding"].value ELSE N("utf-8")
      language == WebUtf8Encode(NfcLanguage(s, init))
  IN IF label \notin (IF kind = "string" THEN {N("utf-8")} ELSE {N("utf-8"), N("utf-16"), N("utf-16le"), N("utf-16be")}) THEN ThrowTypeError(s)
     ELSE IF Len(language) > 63 THEN WebThrow(s, "SyntaxError")
     ELSE Ok(s, [tnf |-> 1, type |-> <<84>>, id |-> id, payload |-> <<(IF label = N("utf-8") THEN 0 ELSE 128) + Len(language)>> \o language \o bytes, shown |-> bytes])

\* NDEFRecord objects, of the texts that records have, whose data is octets or Absent.
NfcObject(s, this, record) ==
  LET buffer == StreamBufferOf(s, record.data)
      view == StreamView(buffer.s, "DataView", buffer.v, 0, Len(record.data), 1)
      Text(units) == IF units = Absent THEN Null ELSE Str(units)
      s1 == IF record.data = Absent THEN s ELSE view.s
  IN SetSlots(s1, this, [recordType |-> Str(record.recordType), mediaType |-> Text(record.mediaType), id |-> Text(record.id), data |-> IF record.data = Absent THEN Null ELSE view.v,
                         encoding |-> Text(record.encoding), lang |-> Text(record.lang), octets |-> IF record.data = Absent THEN <<>> ELSE record.data])
NfcPut(s, this, init, made) ==
  LET name == init["recordType"].value
      isText == name = N("text")
  IN NfcObject(s, this, [recordType |-> name, mediaType |-> IF name = N("mime") THEN made.type ELSE Absent, id |-> IF "id" \in DOMAIN init THEN init["id"].value ELSE Absent, data |-> made.shown,
                         encoding |-> IF ~isText THEN Absent ELSE IF "encoding" \in DOMAIN init THEN init["encoding"].value ELSE N("utf-8"), lang |-> IF isText THEN NfcLanguage(s, init) ELSE Absent])
NfcObjects(s, records, Put(_, _, _)) ==
  WebFold(LAMBDA acc, i : LET one == WebAlloc(acc.s, "NDEFRecord", [none |-> TRUE]) IN [s |-> Put(one.s, one.v, i), list |-> Append(acc.list, one.v)], [s |-> s, list |-> <<>>], [i \in DOMAIN records |-> i])
WebSlots_NDEFRecord == {"recordType", "mediaType", "id", "data", "encoding", "lang"}
NDEFRecord_new(s, this, a) == LET made == NfcRecord(s, a[1], "", 0) IN IF IsAbrupt(made) THEN made ELSE Ok(NfcPut(made.s, this, a[1], Val(made)), this)
WebSlots_NDEFMessage == {"records"}
NDEFMessage_new(s, this, a) ==
  LET inits == a[1]["records"]
      made == NfcMessage(s, inits, "", 0)
      objects == NfcObjects(made.s, inits, LAMBDA t, record, i : NfcPut(t, record, inits[i], Val(made)[i]))
      list == WebFrozenArray(objects.s, objects.list)
  IN IF IsAbrupt(made) THEN made ELSE IF IsAbrupt(list) THEN list ELSE Ok(SetSlots(list.s, this, [records |-> Val(list)]), this)
NDEFReadingEvent_new(s, this, a) ==
  LET made == WebEventNew(s, this, a)
      message == WebAlloc(made.s, "NDEFMessage", [none |-> TRUE])
      filled == NDEFMessage_new(message.s, message.v, <<a[2]["message"]>>)
      serial == WebFieldOr(a[2], "serialNumber", Null)
  IN IF IsAbrupt(made) THEN made ELSE IF IsAbrupt(filled) THEN filled ELSE Ok(SetSlots(filled.s, this, [message |-> message.v, serialNumber |-> IF serial = Null THEN EmptyStr ELSE serial]), this)
NDEFReadingEvent_get_message(s, this) == Ok(s, O(s, this).slots.message)
NDEFReadingEvent_get_serialNumber(s, this) == Ok(s, O(s, this).slots.serialNumber)

\* Parses octets as records (§11), giving the list of them, or Absent where they are no message.
NDEFRecord_toRecords(s, this, a) ==
  LET slots == O(s, this).slots
      name == slots.recordType.value
      read == NfcRead(s, slots.octets, 1, IF name = N("smart-poster") THEN "smart-poster" ELSE "external", <<>>)
      objects == NfcObjects(s, Val(read), LAMBDA t, record, i : NfcObject(t, record, Val(read)[i]))
  IN IF name # N("smart-poster") /\ (FetchStarts(name, <<58>>) \/ NfcExternal(name) = Absent) THEN WebThrow(s, "NotSupportedError")
     ELSE IF IsAbrupt(read) THEN read ELSE IF Val(read) = Absent THEN Ok(s, Null) ELSE CreateArrayFromList(objects.s, objects.list)
NfcRead(s, bytes, at, context, list) ==
  LET header == bytes[at]
      Bit(value) == (header \div value) % 2 = 1
      sizeAt == at + 2
      idAt == sizeAt + (IF Bit(16) THEN 1 ELSE 4)
      typeAt == idAt + (IF Bit(8) THEN 1 ELSE 0)
      size == IF Bit(16) THEN bytes[sizeAt] ELSE bytes[sizeAt + 1] * 65536 + bytes[sizeAt + 2] * 256 + bytes[sizeAt + 3]
      idSize == IF Bit(8) THEN bytes[idAt] ELSE 0
      start == typeAt + bytes[at + 1] + idSize
      isHuge == ~Bit(16) /\ bytes[sizeAt] > 0
      ndef == [tnf |-> header % 8, type |-> SubSeq(bytes, typeAt, typeAt + bytes[at + 1] - 1), id |-> SubSeq(bytes, start - idSize, start - 1), payload |-> SubSeq(bytes, start, start + size - 1)]
      record == NfcReadOne(s, ndef, context)
      next == IF IsAbrupt(record) THEN <<>> ELSE IF Val(record) = Absent THEN list ELSE Append(list, Val(record))
      Count(name) == Cardinality({k \in DOMAIN next : next[k].recordType = name})
      isPoster == Count(N("url")) = 1 /\ Count(N(":t")) <= 1 /\ Count(N(":s")) <= 1 /\ Count(N(":act")) <= 1
      kept == IF Count(N("smart-poster")) = 0 THEN next ELSE SelectSeq(next, LAMBDA one : one.recordType \notin {N("url"), N("absolute-url")})
  IN CASE at > Len(bytes) -> Ok(s, IF list = <<>> THEN Absent ELSE list)
       [] Len(bytes) - at < 2 -> Ok(s, Absent)
       [] at = 1 /\ ~Bit(128) -> Ok(s, Absent)
       [] typeAt - 1 > Len(bytes) -> Ok(s, Absent)
       [] isHuge -> Ok(s, Absent)
       [] start + size - 1 > Len(bytes) -> Ok(s, Absent)
       [] IsAbrupt(record) -> record
       [] ~Bit(64) -> NfcRead(s, bytes, start + size, context, next)
       [] context = "smart-poster" /\ ~isPoster -> ThrowTypeError(s)
       [] OTHER -> Ok(s, kept)
NfcReadOne(s, ndef, context) ==
  LET type == WebUtf8Decode(ndef.type)
      Made(name, data) == Ok(s, [recordType |-> name, mediaType |-> Absent, id |-> WebUtf8Decode(ndef.id), data |-> data, encoding |-> Absent, lang |-> Absent])
      isPoster == context = "smart-poster"
      payload == ndef.payload
      length == payload[1] % 64
      external == NfcExternal(type)
      labels == WebSplitOn(external.domain, 46)
      domain == ConcatMap([i \in DOMAIN labels |-> i], LAMBDA i : (IF i = 1 THEN <<>> ELSE <<46>>) \o CodePointsToUnits(WebIdnaDecoded(labels[i])))
  IN CASE ndef.tnf = 0 -> Ok(s, [Made(N("empty"), Absent).c.value EXCEPT !.id = Absent])
       [] ndef.tnf = 1 /\ type = N("T") ->
            IF payload = <<>> THEN Made(N("text"), Absent)
            ELSE Ok(s, [Made(N("text"), WebFrom(payload, length + 2)).c.value EXCEPT !.lang = FetchAt(payload, 2, length), !.encoding = IF payload[1] < 128 THEN N("utf-8") ELSE N("utf-16be")])
       [] ndef.tnf = 1 /\ type = N("U") ->
            IF payload = <<>> THEN Made(N("url"), Absent) ELSE Made(N("url"), IF payload[1] \in DOMAIN NfcPrefixes THEN NfcPrefixes[payload[1]] \o Tail(payload) ELSE IF payload[1] = 0 THEN Tail(payload) ELSE payload)
       [] ndef.tnf = 1 /\ type = N("Sp") -> Made(N("smart-poster"), IF payload = <<>> THEN Absent ELSE payload)
       [] ndef.tnf = 1 /\ isPoster /\ ((type = N("s") /\ Len(payload) # 4) \/ (type = N("act") /\ Len(payload) # 1)) -> ThrowTypeError(s)
       [] ndef.tnf = 1 -> IF NfcIsLocal(type) /\ context \in {"external", "smart-poster"} THEN Made(<<58>> \o type, payload) ELSE ThrowTypeError(s)
       [] ndef.tnf = 2 -> Ok(s, [Made(N("mime"), payload).c.value EXCEPT !.mediaType = type])
       [] ndef.tnf = 3 -> Made(N("absolute-url"), ndef.type)
       [] ndef.tnf = 4 -> IF external = Absent THEN Ok(s, Absent) ELSE Made(domain \o <<58>> \o external.type, payload)
       [] ndef.tnf = 5 -> Made(N("unknown"), payload)
       [] OTHER -> ThrowTypeError(s)

\* Readers (§9). Without an adapter, each operation that may start is refused.
NDEFReader_new(s, this, a) == Ok(SetSlots(s, this, [realm |-> s.realmId]), this)
NfcRefused(s, this, options) ==
  LET id == WebHomeOf(s, this)
      signal == WebFieldOr(options, "signal", Null)
      aborted == StreamRejected(s, O(s, signal).slots.reason)
  IN CASE ~DeviceIsLive(s, id) \/ WebTopPage(s, id) # id -> LockRefused(s, "InvalidStateError")
       [] (IF signal = Null THEN FALSE ELSE WebIsAborted(s, signal)) -> Ok(aborted.s, aborted.v)
       [] ~PermissionIsGiven(s, id, N("nfc")) -> DeviceRefused(s, "NotAllowedError")
       [] OTHER -> DeviceRefused(s, "NotSupportedError")
NDEFReader_scan(s, this, a) == NfcRefused(s, this, a[1])
NDEFReader_write(s, this, a) == NfcRefused(s, this, a[2])
NDEFReader_makeReadOnly(s, this, a) == NfcRefused(s, this, a[1])
