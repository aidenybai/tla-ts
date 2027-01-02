\* MIME types (MIME Sniffing §4), each [type, subtype, parameters], where parameters is a list of
\* [name, value], or Absent for text that isn't one.
MimeTokenUnits == {33, 35, 36, 37, 38, 39, 42, 43, 45, 46, 94, 95, 96, 124, 126} \cup 48..57 \cup 65..90 \cup 97..122
MimeIsToken(units) == units # <<>> /\ \A i \in DOMAIN units : units[i] \in MimeTokenUnits
MimeSpaces == {9, 10, 13, 32}
MimeTrimEnd(units) ==
  LET used == {i \in DOMAIN units : units[i] \notin MimeSpaces} IN IF used = {} THEN <<>> ELSE SubSeq(units, 1, CHOOSE i \in used : \A j \in used : i >= j)
MimeTrim(units) ==
  LET used == {i \in DOMAIN units : units[i] \notin MimeSpaces} IN IF used = {} THEN <<>> ELSE MimeTrimEnd(SubSeq(units, CHOOSE i \in used : \A j \in used : i <= j, Len(units)))
\* Collects an HTTP quoted string (Fetch §2.2) from the quotation mark at i, into [value, end].
MimeQuoted(units, i, acc) ==
  CASE i > Len(units) -> [value |-> acc, end |-> i]
    [] units[i] = 34 -> [value |-> acc, end |-> i + 1]
    [] units[i] = 92 /\ i < Len(units) -> MimeQuoted(units, i + 2, Append(acc, units[i + 1]))
    [] OTHER -> MimeQuoted(units, i + 1, Append(acc, units[i]))
MimeParameters(units, i, acc) ==
  IF i > Len(units) THEN acc ELSE
  LET start == WebSkip(units, i + 1, MimeSpaces)
      nameEnd == WebFind(units, {59, 61}, start)
      name == WebLower(SubSeq(units, start, nameEnd - 1))
      isQuoted == nameEnd < Len(units) /\ units[nameEnd + 1] = 34
      quoted == MimeQuoted(units, nameEnd + 2, <<>>)
      end == WebFind(units, {59}, IF isQuoted THEN quoted.end ELSE nameEnd + 1)
      value == IF isQuoted THEN quoted.value ELSE MimeTrimEnd(SubSeq(units, nameEnd + 1, end - 1))
      isKept == /\ MimeIsToken(name) /\ (isQuoted \/ value # <<>>) /\ \A j \in DOMAIN value : value[j] \in {9} \cup 32..126 \cup 128..255
                /\ \A j \in DOMAIN acc : acc[j].name # name
  IN IF nameEnd > Len(units) THEN acc ELSE IF units[nameEnd] = 59 THEN MimeParameters(units, nameEnd, acc)
     ELSE MimeParameters(units, end, IF isKept THEN Append(acc, [name |-> name, value |-> value]) ELSE acc)
WebSkip(units, i, set) == IF i > Len(units) THEN i ELSE IF units[i] \in set THEN WebSkip(units, i + 1, set) ELSE i
MimeParse(text) ==
  LET units == MimeTrim(text)
      slash == WebFind(units, {47}, 1)
      semicolon == WebFind(units, {59}, slash + 1)
      type == SubSeq(units, 1, slash - 1)
      subtype == MimeTrimEnd(SubSeq(units, slash + 1, semicolon - 1))
  IN IF ~MimeIsToken(type) \/ slash > Len(units) \/ ~MimeIsToken(subtype) THEN Absent
     ELSE [type |-> WebLower(type), subtype |-> WebLower(subtype), parameters |-> MimeParameters(units, semicolon, <<>>)]
\* Whether a text is a valid MIME type string, whose semicolons all come before a parameter.
MimeIsValid(text) ==
  LET mime == MimeParse(text)
      Count(units) == Len(SelectSeq(units, LAMBDA c : c = 59))
  IN IF mime = Absent THEN FALSE ELSE Count(text) = Len(mime.parameters) + Count(ConcatMap(mime.parameters, LAMBDA x : x.value))
MimeParameter(mime, name) ==
  LET found == SelectSeq(mime.parameters, LAMBDA x : x.name = name) IN IF mime = Absent \/ found = <<>> THEN Absent ELSE found[1].value
MimeWrite(mime) ==
  LET MimeEscape(value) == ConcatMap(value, LAMBDA c : IF c \in {34, 92} THEN <<92, c>> ELSE <<c>>)
  IN mime.type \o <<47>> \o mime.subtype
     \o ConcatMap(mime.parameters, LAMBDA x : <<59>> \o x.name \o <<61>> \o (IF MimeIsToken(x.value) THEN x.value ELSE <<34>> \o MimeEscape(x.value) \o <<34>>))
MimeEssence(mime) == mime.type \o <<47>> \o mime.subtype
\* The encoding that a MIME type's text names, or Absent.
MimeEncoding(text) == LET charset == MimeParameter(MimeParse(text), N("charset")) IN IF charset = Absent THEN Absent ELSE EncodingGet(charset)

\* Blobs and files (File API §3, §4), whose slots hold their octets and their type.
BlobType(units) == IF \E i \in DOMAIN units : units[i] \notin 32..126 THEN <<>> ELSE WebLower(units)
BlobNewlines(units, i, acc) ==
  IF i > Len(units) THEN acc
  ELSE IF units[i] = 13 THEN BlobNewlines(units, IF i < Len(units) /\ units[i + 1] = 10 THEN i + 2 ELSE i + 1, Append(acc, 10))
  ELSE BlobNewlines(units, i + 1, Append(acc, units[i]))
BlobPart(s, part, isNative) ==
  CASE part.type = "string" -> WebUtf8Encode(IF isNative THEN BlobNewlines(part.value, 1, <<>>) ELSE part.value)
    [] WebIs(s, part, "Blob") -> O(s, part).slots.bytes
    [] OTHER -> WebSourceBytes(s, part)
BlobParts(s, parts, options) == LET isNative == options["endings"].value = N("native") IN ConcatMap(parts, LAMBDA part : BlobPart(s, part, isNative))
Blob_new(s, this, a) ==
  Ok(SetSlots(s, this, [bytes |-> IF a[1] = Absent THEN <<>> ELSE BlobParts(s, a[1], a[2]), mime |-> BlobType(a[2]["type"].value)]), this)
Blob_get_size(s, this) == Ok(s, IntV(Len(Slots(s, this).bytes)))
Blob_get_type(s, this) == Ok(s, Str(Slots(s, this).mime))
\* A File from the file system has the slot disk, which its slices share.
BlobMake(s, bytes, mime) == WebAlloc(s, "Blob", [bytes |-> bytes, mime |-> mime])
BlobAt(v, size, default) ==
  LET n == NumToSmallInt(v.value) IN
  CASE v = Absent -> default
    [] NumLess(v.value, PosZero) -> IF NumLess(NumAdd(v.value, NumFromInt(size)), PosZero) THEN 0 ELSE size + n
    [] NumLess(NumFromInt(size), v.value) -> size
    [] OTHER -> n
Blob_slice(s, this, a) ==
  LET bytes == Slots(s, this).bytes
      from == BlobAt(a[1], Len(bytes), 0)
      to == BlobAt(a[2], Len(bytes), Len(bytes))
      made == WebInHome(s, this, LAMBDA t : BlobMake(t, IF to > from THEN SubSeq(bytes, from + 1, to) ELSE <<>>, IF a[3] = Absent THEN <<>> ELSE BlobType(a[3].value)))
      disk == WebSlotOr(s, this, "disk", Absent)
  IN Ok(IF disk = Absent THEN made.s ELSE SetSlots(made.s, made.v, [disk |-> disk]), made.v)
\* A byte stream of some octets, which its first pull gives as one chunk.
StreamOfBytes(s, bytes) ==
  LET cell == StreamCell(s, [bytes |-> bytes, stream |-> Null])
      Run(op) == [kind |-> "bytes", op |-> op, cell |-> cell.v]
      made == ReadableCreateBytes(cell.s, Run("pull"), Run("cancel"), PosZero)
  IN [s |-> SetSlots(made.s, cell.v, [stream |-> made.v]), v |-> made.v]
Blob_stream(s, this, a) == LET made == WebInPage(s, WebHomeOf(s, this), LAMBDA t : StreamOfBytes(t, Slots(s, this).bytes)) IN Ok(made.s, made.v)
Blob_textStream(s, this, a) ==
  LET stream == Blob_stream(s, this, a)
      decoder == WebAlloc(stream.s, "TextDecoderStream", <<>>)
      made == TextDecoderStream_new(decoder.s, decoder.v, <<SV("utf-8"), [fatal |-> False, ignoreBOM |-> False]>>)
      transform == Slots(made.s, Slots(made.s, decoder.v).transform)
      piped == ReadablePipe(made.s, Val(stream), transform.writable, [close |-> FALSE, abort |-> FALSE, cancel |-> FALSE], Undefined)
  IN Ok(StreamHandled(piped.s, piped.v), transform.readable)
\* A promise that a later task fulfills with what some octets package as.
BlobRead(s, this, kind) ==
  WebInHome(s, this, LAMBDA t :
    LET promise == StreamNewPromise(t)
        task == [kind |-> "blob", promise |-> promise.v, blob |-> this, as |-> kind, bytes |-> Slots(s, this).bytes]
    IN Ok(WebAddTimer(promise.s, PosZero, task).s, promise.v))
WebRunBlob(s, task) ==
  LET made == BlobPackage(s, task.bytes, task.as, <<>>, Absent)
      fault == FsFault(s, task.blob)
      e == WebException(s, fault, WebExceptionNames[fault])
  IN IF fault = "none" THEN StreamResolve(made.s, task.promise, made.v) ELSE StreamReject(e.s, task.promise, e.v)
Blob_text(s, this, a) == BlobRead(s, this, "utf-8")
Blob_arrayBuffer(s, this, a) == BlobRead(s, this, "buffer")
Blob_bytes(s, this, a) == BlobRead(s, this, "bytes")
\* The package data algorithm (§6.3), and a body's.
BlobPackage(s, bytes, kind, mime, label) ==
  LET labeled == IF label = Absent THEN Absent ELSE EncodingGet(label)
      named == MimeEncoding(mime)
      buffer == StreamBufferOf(s, bytes)
  IN CASE kind = "buffer" -> buffer
       [] kind = "bytes" -> StreamBytes(s, bytes)
       [] kind = "utf-8" -> [s |-> s, v |-> Str(EncodingUnits(EncodingDecode(EncodingStart("UTF-8"), IF EncodingSniff(bytes, "").name = "UTF-8" THEN WebFrom(bytes, 4) ELSE bytes, TRUE).points))]
       [] kind = "text" -> [s |-> s, v |-> Str(EncodingText(bytes, IF labeled # Absent THEN labeled ELSE IF named # Absent THEN named ELSE "UTF-8"))]
       [] kind = "binary" -> [s |-> s, v |-> Str(bytes)]
       [] kind = "url" ->
            [s |-> s, v |-> Str(N("data:") \o (IF mime = <<>> THEN N("application/octet-stream") ELSE mime) \o N(";base64,") \o EncodeBase64(bytes, 1, Base64Digits, FALSE))]

File_new(s, this, a) ==
  LET time == a[3]["lastModified"]
      isNow == "lastModified" \notin DOMAIN a[3]
  IN Ok(SetSlots(IF isNow THEN Tick(s) ELSE s, this, [bytes |-> BlobParts(s, a[1], a[3]), mime |-> BlobType(a[3]["type"].value), name |-> a[2], modified |-> IF isNow THEN Num(SystemTime(s)) ELSE time]), this)
FileMake(s, bytes, mime, name, modified) == WebAlloc(s, "File", [bytes |-> bytes, mime |-> mime, name |-> name, modified |-> modified])
File_get_name(s, this) == Ok(s, Slots(s, this).name)
File_get_lastModified(s, this) == Ok(s, Slots(s, this).modified)
FileList_count(s, this) == Len(Slots(s, this).files)
FileList_at(s, this, i) == Ok(s, Slots(s, this).files[i + 1])
FileList_get_length(s, this) == Ok(s, IntV(FileList_count(s, this)))
FileList_item(s, this, a) == WebItemOr(s, this, a[1])

\* FileReader (§6.2). Its slot read is the number of the read that goes on, or 0, which the tasks of
\* an older read don't match.
FileReader_new(s, this, a) == Ok(SetSlots(s, this, [state |-> 0, result |-> Null, error |-> Null, read |-> 0, listeners |-> <<>>, handlers |-> <<>>]), this)
FileReader_get_readyState(s, this) == Ok(s, IntV(Slots(s, this).state))
FileReader_get_result(s, this) == Ok(s, Slots(s, this).result)
FileReader_get_error(s, this) == Ok(s, Slots(s, this).error)
WebFireProgress(s, target, type, loaded, total) ==
  WebFireWith(s, target, "ProgressEvent", type, [loaded |-> IntV(loaded), total |-> IntV(total), lengthComputable |-> Bool(total # 0)]).s
FileReaderStart(s, this, blob, kind, label) ==
  LET id == WebNextId(s)
      slots == Slots(s, blob)
      s1 == SetSlots(id.s, this, [state |-> 1, result |-> Null, error |-> Null, read |-> id.v])
      Add(state, step) == WebAddTimer(state, PosZero, [kind |-> "read", step |-> step, blob |-> blob, read |-> id.v, reader |-> this, as |-> kind, label |-> label, bytes |-> slots.bytes, mime |-> slots.mime]).s
      s2 == Add(s1, "start")
      s3 == IF slots.bytes = <<>> THEN s2 ELSE Add(s2, "progress")
  IN IF Slots(s, this).state = 1 THEN WebThrow(s, "InvalidStateError") ELSE Ok(Add(s3, "end"), Undefined)
WebRunRead(s, task) ==
  LET size == Len(task.bytes)
      made == BlobPackage(s, task.bytes, task.as, task.mime, task.label)
      fault == FsFault(s, task.blob)
      e == WebException(s, fault, WebExceptionNames[fault])
      s1 == IF fault = "none" THEN WebFireProgress(SetSlots(made.s, task.reader, [state |-> 2, result |-> made.v]), task.reader, N("load"), size, size)
            ELSE WebFireProgress(SetSlots(e.s, task.reader, [state |-> 2, error |-> e.v]), task.reader, N("error"), 0, 0)
  IN CASE Slots(s, task.reader).read # task.read -> s
       [] task.step = "start" -> WebFireProgress(s, task.reader, N("loadstart"), 0, size)
       [] task.step = "progress" -> WebFireProgress(s, task.reader, N("progress"), size, size)
       [] OTHER -> IF Slots(s1, task.reader).state = 1 THEN s1 ELSE WebFireProgress(s1, task.reader, N("loadend"), size, size)
FileReader_readAsArrayBuffer(s, this, a) == FileReaderStart(s, this, a[1], "buffer", Absent)
FileReader_readAsBinaryString(s, this, a) == FileReaderStart(s, this, a[1], "binary", Absent)
FileReader_readAsText(s, this, a) == FileReaderStart(s, this, a[1], "text", IF a[2] = Absent THEN Absent ELSE a[2].value)
FileReader_readAsDataURL(s, this, a) == FileReaderStart(s, this, a[1], "url", Absent)
FileReader_abort(s, this, a) ==
  LET s1 == WebFireProgress(SetSlots(s, this, [state |-> 2, result |-> Null, read |-> 0]), this, N("abort"), 0, 0)
  IN Ok(IF Slots(s, this).state # 1 THEN SetSlots(s, this, [result |-> Null]) ELSE IF Slots(s1, this).state = 1 THEN s1 ELSE WebFireProgress(s1, this, N("loadend"), 0, 0), Undefined)

\* The blob URL store (§8), a function from URLs without a fragment to [object, page].
BlobPartition(s, this) == IF IF IsObject(this) THEN WebSlotOr(s, this, "isWhole", FALSE) ELSE FALSE THEN <<>> ELSE StoragePartition(s)
URL_createObjectURL(s, this, a) ==
  LET id == WebNextId(s)
      digits == IntUnits(id.v)
      url == N("blob:") \o WebWriteOrigin(WebOriginUrl(s)) \o N("/00000000-0000-4000-8000-") \o Repeat(48, 12 - Len(digits)) \o digits
  IN Ok(SetWebState(id.s, [blobs |-> (url :> [object |-> a[1], page |-> s.realmId, partition |-> BlobPartition(s, this)]) @@ WebState(s).blobs]), Str(url))
BlobUrlKey(url) == WebWriteUrlWithout(url)
\* The entry of a parsed blob URL, or Absent.
BlobUrlEntry(s, url) == LET key == BlobUrlKey(url) IN IF url.scheme = N("blob") /\ key \in DOMAIN WebState(s).blobs THEN WebState(s).blobs[key] ELSE Absent
\* Revokes the blob URLs of a page that goes away (File API §8.3.4).
BlobForsake(s, id) ==
  LET blobs == WebState(s).blobs
      kept == {key \in DOMAIN blobs : blobs[key].page # id}
  IN IF kept = DOMAIN blobs THEN s ELSE SetWebState(s, [blobs |-> [key \in kept |-> blobs[key]]])
URL_revokeObjectURL(s, this, a) ==
  LET parsed == WebParseUrl(a[1].value, Empty)
      blobs == WebState(s).blobs
      entry == BlobUrlEntry(s, parsed.url)
  IN IF ~parsed.ok THEN Ok(s, Undefined) ELSE IF entry = Absent \/ BlobUrlKey(parsed.url) # a[1].value THEN Ok(s, Undefined)
     ELSE IF entry.partition # BlobPartition(s, this) \/ ~NavSameOrigin(NavOriginAt(s, entry.page), WebOriginUrl(s)) THEN Ok(s, Undefined)
     ELSE Ok(SetWebState(s, [blobs |-> [key \in DOMAIN blobs \ {BlobUrlKey(parsed.url)} |-> blobs[key]]]), Undefined)

\* Form data (XHR §4), whose entries are [name, value], where a value is a string or a File.
FormEntry(s, name, value, filename) ==
  LET slots == Slots(s, value)
      isFile == IF value.type = "string" THEN FALSE ELSE WebIs(s, value, "File")
      clock == IF isFile THEN slots.modified ELSE Num(SystemTime(s))
      made == FileMake(IF isFile THEN s ELSE Tick(s), slots.bytes, slots.mime, IF filename = Absent THEN SV("blob") ELSE filename, clock)
  IN IF value.type = "string" \/ (isFile /\ filename = Absent) THEN [s |-> s, v |-> [name |-> name, value |-> value]]
     ELSE [s |-> made.s, v |-> [name |-> name, value |-> made.v]]
FormData_new(s, this, a) ==
  LET form == IF a[1] = Absent THEN Null ELSE a[1]
      submitter == a[2]
      isButton == submitter # Null /\ WebIsSubmitButton(s, submitter)
      list == FormEntries(s, form, submitter, "UTF-8")
  IN IF form = Null THEN Ok(SetSlots(s, this, [entries |-> <<>>]), this)
     ELSE IF submitter # Null /\ ~isButton THEN ThrowTypeError(s)
     ELSE IF submitter # Null /\ WebFormOwner(s, submitter) # form THEN WebThrow(s, "NotFoundError")
     ELSE IF list.v = Absent THEN WebThrow(s, "InvalidStateError") ELSE Ok(SetSlots(list.s, this, [entries |-> list.v]), this)
WebIsSubmitButton(s, node) ==
  \/ WebIsHtml(s, node, {N("button")}) /\ WebButtonType(s, node) = N("submit")
  \/ WebIsHtml(s, node, {N("input")}) /\ WebInputType(s, node) \in {N("submit"), N("image")}
FormDataEntry(s, a) == FormEntry(s, a[1].value, a[2], IF Len(a) > 2 THEN a[3] ELSE Absent)
FormData_append(s, this, a) ==
  LET made == FormDataEntry(s, a) IN Ok(SetSlots(made.s, this, [entries |-> Append(Slots(s, this).entries, made.v)]), Undefined)
FormData_set(s, this, a) ==
  LET made == FormDataEntry(s, a)
      entries == Slots(s, this).entries
      at == {i \in DOMAIN entries : entries[i].name = a[1].value}
      first == CHOOSE i \in at : \A j \in at : i <= j
      IsKept(x) == x.name # a[1].value
      next == IF at = {} THEN Append(entries, made.v) ELSE SubSeq(entries, 1, first - 1) \o <<made.v>> \o SelectSeq(WebFrom(entries, first + 1), IsKept)
  IN Ok(SetSlots(made.s, this, [entries |-> next]), Undefined)
FormData_delete(s, this, a) == Ok(SetSlots(s, this, [entries |-> SelectSeq(Slots(s, this).entries, LAMBDA x : x.name # a[1].value)]), Undefined)
FormDataFound(s, this, a) == SelectSeq(Slots(s, this).entries, LAMBDA x : x.name = a[1].value)
FormData_get(s, this, a) == LET found == FormDataFound(s, this, a) IN Ok(s, IF found = <<>> THEN Null ELSE found[1].value)
FormData_getAll(s, this, a) == LET found == FormDataFound(s, this, a) IN CreateArrayFromList(s, [i \in DOMAIN found |-> found[i].value])
FormData_has(s, this, a) == Ok(s, Bool(FormDataFound(s, this, a) # <<>>))
FormData_pairs(s, this) == LET entries == Slots(s, this).entries IN [i \in DOMAIN entries |-> <<Str(entries[i].name), entries[i].value>>]

\* Constructs the entry list (HTML §4.10.22.4) into [s, v], where v is Absent for a form that is at it already.
FormEntries(s, form, submitter, charset) ==
  LET controls == WebControls(s, form, {N("button"), N("fieldset"), N("input"), N("select"), N("textarea")})
      list == FormEntriesOf(SetSlots(s, form, [isListing |-> TRUE]), controls, submitter, charset, <<>>)
      data == WebAlloc(list.s, "FormData", [entries |-> list.v])
      fired == WebFireWith(data.s, form, "FormDataEvent", N("formdata"), [bubbles |-> True, formData |-> data.v])
  IN IF WebFlag(s, form, "isListing") THEN [s |-> s, v |-> Absent] ELSE [s |-> SetSlots(fired.s, form, [isListing |-> FALSE]), v |-> Slots(fired.s, data.v).entries]
\* A text area's value with the line breaks that its wrap attribute asks for (§4.10.11), after spaces where it can.
FormWrapped(s, area) ==
  LET value == Val(HTMLTextAreaElement_get_value(s, area)).value
      cols == WebParseInteger(WebAttrOf(s, area, N("cols")))
      most == IF cols = Absent THEN 20 ELSE IF cols.k # "int" \/ cols.i <= 0 THEN 20 ELSE cols.i
  IN IF WebLower(WebAttrOf(s, area, N("wrap"))) # N("hard") THEN value ELSE JoinUnits([i \in DOMAIN WebSplitOn(value, 10) |-> FormLine(WebSplitOn(value, 10)[i], most)] \o <<>>, <<10>>)
FormLine(line, most) ==
  LET spaces == {i \in 1..most : line[i] = 32}
      cut == IF spaces = {} THEN most ELSE CHOOSE i \in spaces : \A k \in spaces : k <= i
  IN IF Len(line) <= most THEN line ELSE SubSeq(line, 1, cut) \o <<10>> \o FormLine(SubSeq(line, cut + 1, Len(line)), most)
FormEntriesOf(s, controls, submitter, charset, acc) ==
  IF controls = <<>> THEN [s |-> s, v |-> acc] ELSE
  LET field == Head(controls)
      type == IF WebIsHtml(s, field, {N("input")}) THEN WebInputType(s, field) ELSE <<>>
      name == WebAttrOf(s, field, N("name"))
      Entry(key, v) == [name |-> WebScalar(key), value |-> Str(WebScalar(v))]
      point == IF type = N("image") THEN <<Entry((IF name = <<>> THEN <<>> ELSE Append(name, 46)) \o <<120>>, WebPointOf(s, field)[1]), Entry((IF name = <<>> THEN <<>> ELSE Append(name, 46)) \o <<121>>, WebPointOf(s, field)[2])>> ELSE <<>>
      isButton == WebIsHtml(s, field, {N("button")}) \/ type \in {N("submit"), N("image"), N("reset"), N("button")}
      isSkipped == \/ WebAncestor(s, field, {N("datalist")}) # Null \/ WebIsDisabled(s, field) \/ (isButton /\ field # submitter)
                   \/ (type \in {N("checkbox"), N("radio")} /\ ~WebFlag(s, field, "isChecked"))
      options == SelectSeq(WebSelected(s, field), LAMBDA x : ~WebIsOptionDisabled(s, x))
      value == WebAttrOrAbsent(s, field, N("value"))
      selected == WebSlotOr(s, field, "files", Null)
      files == IF selected = Null THEN <<>> ELSE Slots(s, selected).files
      empty == FileMake(s, <<>>, N("application/octet-stream"), EmptyStr, Num(PosZero))
      submission == WebSlotOr(s, field, "submission", [k |-> "value", v |-> Null])
      own == IF submission.k = "entries" THEN submission.entries ELSE IF submission.v = Null \/ name = <<>> THEN <<>>
             ELSE <<[name |-> WebScalar(name), value |-> IF submission.v.type = "string" THEN Str(WebScalar(submission.v.value)) ELSE submission.v]>>
      found == CASE WebIsAssociated(s, field) -> own [] WebIsHtml(s, field, {N("fieldset")}) -> <<>> [] WebIsHtml(s, field, {N("select")}) -> [i \in DOMAIN options |-> Entry(name, WebOptionValue(s, options[i]))]
                 [] type \in {N("checkbox"), N("radio")} -> <<Entry(name, IF value = Absent THEN N("on") ELSE value)>>
                 [] type = N("file") -> IF files = <<>> THEN <<[name |-> WebScalar(name), value |-> empty.v]>> ELSE [i \in DOMAIN files |-> [name |-> WebScalar(name), value |-> files[i]]]
                 [] type = N("hidden") /\ WebLower(name) = N("_charset_") -> <<Entry(name, EncodingNamed[charset].units)>>
                 [] WebIsHtml(s, field, {N("textarea")}) -> <<Entry(name, FormWrapped(s, field))>>
                 [] WebIsHtml(s, field, {N("button")}) -> <<Entry(name, IF value = Absent THEN <<>> ELSE value)>>
                 [] OTHER -> <<Entry(name, Val(HTMLInputElement_get_value(s, field)).value)>>
      dirname == WebAttrOf(s, field, N("dirname"))
      isAuto == WebIsHtml(s, field, {N("textarea")}) \/ type \in WebAutoDirTypes
      side == IF dirname = <<>> \/ ~isAuto THEN <<>> ELSE <<Entry(dirname, WebDirection(s, field))>>
      s1 == IF type = N("file") /\ files = <<>> /\ ~isSkipped /\ name # <<>> THEN empty.s ELSE s
  IN FormEntriesOf(s1, Tail(controls), submitter, charset, acc \o (CASE isSkipped -> <<>> [] type = N("image") -> point [] name = <<>> /\ ~WebIsAssociated(s, field) -> <<>> [] OTHER -> found \o side))
\* What a file input tells of the files that the user chose: the name of the first (https://html.spec.whatwg.org/multipage/input.html#fakepath-orly).
FilePathOf(s, input) ==
  LET chosen == WebSlotOr(s, input, "files", Null)
      files == IF chosen = Null THEN <<>> ELSE Slots(s, chosen).files
  IN IF files = <<>> THEN <<>> ELSE N("C:\\fakepath\\") \o Slots(s, files[1]).name.value
WebSlotOr(s, v, name, default) == LET slots == O(s, v).slots IN IF name \in DOMAIN slots THEN slots[name] ELSE default
WebScalar(units) == ToWellFormed(units, 0, <<>>)
WebIsOptionDisabled(s, option) ==
  LET parent == O(s, option).slots.parent
  IN WebHasAttr(s, option, N("disabled")) \/ (WebIsHtml(s, parent, {N("optgroup")}) /\ WebHasAttr(s, parent, N("disabled")))

\* An element's directionality (HTML §3.2.6.4), as the text "ltr" or "rtl".
WebAutoDirTypes ==
  {N("hidden"), N("text"), N("search"), N("tel"), N("url"), N("email"), N("password"), N("submit"), N("reset"), N("button")}
WebStrongSide(units) ==
  LET points == WebCodePoints(units)
      at == {i \in DOMAIN points : WebBidiClass(points[i]) \in {"L", "R", "AL"}}
      first == CHOOSE i \in at : \A j \in at : i <= j
  IN IF at = {} THEN Absent ELSE IF WebBidiClass(points[first]) = "L" THEN N("ltr") ELSE N("rtl")
WebTextSide(s, root, node) ==
  IF node = Null THEN Absent ELSE
  LET isText == WebIs(s, node, "Text")
      side == IF isText THEN WebStrongSide(O(s, node).slots.data) ELSE Absent
      isOut == ~isText /\ node # root /\ (WebIsHtml(s, node, {N("bdi"), N("script"), N("style"), N("textarea")}) \/ (WebIs(s, node, "Element") /\ WebDirState(s, node) # Absent))
  IN IF side # Absent THEN side ELSE WebTextSide(s, root, IF isOut THEN WebAfter(s, node, root) ELSE WebFollowing(s, node, root))
WebDirState(s, element) == LET dir == WebLower(WebAttrOf(s, element, N("dir"))) IN IF dir \in {N("ltr"), N("rtl"), N("auto")} THEN dir ELSE Absent
WebDirection(s, element) ==
  LET dir == WebDirState(s, element)
      isInput == WebIsHtml(s, element, {N("input")})
      isControl == WebIsHtml(s, element, {N("textarea")}) \/ (isInput /\ WebInputType(s, element) \in WebAutoDirTypes)
      auto == IF isControl THEN WebStrongSide(WebRawValue(s, element)) ELSE WebTextSide(s, element, element)
      parent == O(s, element).slots.parent
      host == IF parent = Null THEN Null ELSE IF WebIs(s, parent, "ShadowRoot") THEN O(s, parent).slots.host ELSE parent
  IN CASE dir \in {N("ltr"), N("rtl")} -> dir
       [] dir # Absent \/ WebIsHtml(s, element, {N("bdi")}) -> IF auto = Absent THEN N("ltr") ELSE auto
       [] isInput /\ WebInputType(s, element) = N("tel") -> N("ltr")
       [] host = Null -> N("ltr")
       [] WebIs(s, host, "Element") -> WebDirection(s, host)
       [] OTHER -> N("ltr")
HTMLInputElement_get_files(s, this) ==
  LET known == WebSlotOr(s, this, "files", Null)
      made == WebAlloc(s, "FileList", [files |-> <<>>])
  IN IF WebInputType(s, this) # N("file") THEN Ok(s, Null) ELSE IF known # Null THEN Ok(s, known) ELSE Ok(SetSlots(made.s, this, [files |-> made.v]), made.v)
HTMLInputElement_set_files(s, this, v) == Ok(IF v = Null \/ WebInputType(s, this) # N("file") THEN s ELSE SetSlots(s, this, [files |-> v]), Undefined)
