\* Fetch, https://fetch.spec.whatwg.org, of the resources that the page's host has. Each is [type,
\* text, code], where a script has a number as its code and no text. WebResource gives Absent for a URL without one. A compiled page overrides it.
WebResource(url) == Absent
\* The page's origin, and the others whose server has the same files, which a compiled page overrides too.
WebServed == [origin |-> <<>>, others |-> {}]
\* What the page's server answers a request, as [response, store], with Absent for no response where it serves files alone.
WebAnswer(request, store) == [response |-> Absent, store |-> store]
\* The host serves files, so a URL's query makes no difference.
\* The page's file at a URL, or Absent for one that only the server can answer, as it may for a query.
WebResourceAt(url) ==
  LET file == WebResourceOf(url)
      isLong == IF file = Absent THEN FALSE ELSE file.text = Absent /\ file.bytes = Absent /\ FetchFind(url.query, N("pipe="), 1) = 0
  IN IF url.scheme = N("data") \/ url.query \in {Empty, <<>>} \/ isLong THEN file ELSE Absent
\* The page's file whose text the page has.
WebTextAt(url) == LET file == WebResourceAt(url) IN IF file = Absent THEN Absent ELSE IF file.text = Absent THEN Absent ELSE file
WebResourceOf(url) == IF url.scheme = N("data") THEN WebDataResource(WebWriteUrlWithout(url)) 
  ELSE LET own == WebResource(WebWriteUrlWithout([url EXCEPT !.query = Empty])) IN
       IF own = Absent /\ WebWriteOrigin(url) \in WebServed.others THEN WebResource(WebServed.origin \o WebWritePath(url)) ELSE own
\* What stands before the ";base64" at the end of a data: URL's type, or Absent.
WebDataCoded(type) ==
  LET bare == IF Len(type) < 7 THEN <<>> ELSE MimeTrimEnd(SubSeq(type, 1, Len(type) - 6))
      isMarked == IF bare = <<>> THEN FALSE ELSE bare[Len(bare)] = 59 /\ WebLower(SubSeq(type, Len(type) - 5, Len(type))) = N("base64")
  IN IF isMarked THEN SubSeq(bare, 1, Len(bare) - 1) ELSE Absent
\* A data: URL's resource (Fetch §6), whose code is 0 since the host didn't compile it.
WebDataResource(units) ==
  LET commas == {i \in DOMAIN units : units[i] = 44}
      comma == CHOOSE i \in commas : \A j \in commas : i <= j
      type == WebStrip(SubSeq(units, 6, comma - 1))
      coded == WebDataCoded(type)
      bytes == WebPercentDecode(SubSeq(units, comma + 1, Len(units)))
      decoded == IF coded = Absent THEN bytes ELSE WebBase64Decode(bytes)
      mime == IF coded = Absent THEN type ELSE coded
  IN IF commas = {} THEN Absent ELSE IF decoded = Absent THEN Absent
     ELSE [type |-> WebLower(WebSplitOn(IF mime = <<>> \/ mime[1] = 59 THEN N("text/plain") \o mime ELSE mime, 59)[1]), status |-> 200, statusText |-> Absent, list |-> <<>>, charset |-> N("utf-8"), text |-> WebUtf8Decode(decoded), bytes |-> decoded, size |-> Absent, code |-> 0]

\* Header lists (Fetch §2.2.2), each a list of <<name, value>>.
FetchGet(list, name) ==
  LET found == SelectSeq(list, LAMBDA x : WebLower(x[1]) = name) IN IF found = <<>> THEN Absent ELSE JoinUnits([i \in DOMAIN found |-> found[i][2]], <<44, 32>>)
FetchHas(list, name) == \E i \in DOMAIN list : WebLower(list[i][1]) = WebLower(name)
FetchAdd(list, name, value) ==
  LET known == SelectSeq(list, LAMBDA x : WebLower(x[1]) = WebLower(name)) IN Append(list, <<IF known = <<>> THEN name ELSE known[1][1], value>>)
FetchWithout(list, name) == SelectSeq(list, LAMBDA x : WebLower(x[1]) # WebLower(name))
FetchPut(list, name, value) ==
  LET at == {i \in DOMAIN list : WebLower(list[i][1]) = WebLower(name)}
      first == CHOOSE i \in at : \A j \in at : i <= j
  IN IF at = {} THEN Append(list, <<name, value>>) ELSE SubSeq(list, 1, first - 1) \o <<<<list[first][1], value>>>> \o FetchWithout(SubSeq(list, first + 1, Len(list)), name)
FetchSorted(list) ==
  LET names == SortCodeUnits({WebLower(list[i][1]) : i \in DOMAIN list})
      Each(name) == LET own == SelectSeq(list, LAMBDA x : WebLower(x[1]) = name) IN [i \in DOMAIN own |-> <<name, own[i][2]>>]
  IN ConcatMap(names, LAMBDA name : IF name = N("set-cookie") THEN Each(name) ELSE <<<<name, FetchGet(list, name)>>>>)
\* Splits a value at its commas outside quoted strings.
FetchSplit(units, i, start, acc) ==
  CASE i > Len(units) -> Append(acc, MimeTrim(SubSeq(units, start, Len(units))))
    [] units[i] = 34 -> FetchSplit(units, MimeQuoted(units, i + 1, <<>>).end, start, acc)
    [] units[i] = 44 -> FetchSplit(units, i + 1, i + 1, Append(acc, MimeTrim(SubSeq(units, start, i - 1))))
    [] OTHER -> FetchSplit(units, i + 1, start, acc)
FetchMime(list) ==
  LET text == FetchGet(list, N("content-type"))
      Step(acc, value) ==
        LET mime == MimeParse(value)
            charset == MimeParameter(mime, N("charset"))
            isSame == acc.mime # Absent /\ (IF acc.mime = Absent THEN FALSE ELSE MimeEssence(acc.mime) = MimeEssence(mime))
        IN IF mime = Absent THEN acc ELSE IF MimeEssence(mime) = N("*/*") THEN acc
           ELSE IF ~isSame THEN [mime |-> mime, charset |-> charset]
           ELSE IF charset = Absent /\ acc.charset # Absent THEN [acc EXCEPT !.mime = [mime EXCEPT !.parameters = Append(@, [name |-> N("charset"), value |-> acc.charset])]]
           ELSE [acc EXCEPT !.mime = mime]
  IN IF text = Absent THEN Absent ELSE WebFold(Step, [mime |-> Absent, charset |-> Absent], FetchSplit(text, 1, 1, <<>>)).mime
FetchForbiddenHeaders ==
  {N("accept-charset"), N("accept-encoding"), N("access-control-request-headers"), N("access-control-request-method"), N("connection"), N("content-length"), N("cookie"), N("cookie2"),
   N("date"), N("dnt"), N("expect"), N("host"), N("keep-alive"), N("origin"), N("referer"), N("set-cookie"), N("te"), N("trailer"), N("transfer-encoding"), N("upgrade"), N("via")}
FetchForbiddenMethods == {N("connect"), N("trace"), N("track")}
FetchStarts(units, prefix) == Len(units) >= Len(prefix) /\ SubSeq(units, 1, Len(prefix)) = prefix
FetchIsForbidden(name, value) ==
  LET lower == WebLower(name) IN
  \/ lower \in FetchForbiddenHeaders \/ FetchStarts(lower, N("proxy-")) \/ FetchStarts(lower, N("sec-"))
  \/ lower \in {N("x-http-method"), N("x-http-method-override"), N("x-method-override")} /\ \E method \in Range(FetchSplit(value, 1, 1, <<>>)) : WebLower(method) \in FetchForbiddenMethods
FetchHasUnsafe(value) == \E i \in DOMAIN value : (value[i] < 32 /\ value[i] # 9) \/ value[i] \in {34, 40, 41, 58, 60, 62, 63, 64, 91, 92, 93, 123, 125, 127}
FetchIsRange(value) ==
  LET dash == WebFirstOf(value, {45}, 7)
      from == SubSeq(value, 7, dash - 1)
      to == SubSeq(value, dash + 1, Len(value))
      IsDigits(units) == \A i \in DOMAIN units : units[i] \in 48..57
  IN FetchStarts(value, N("bytes=")) /\ dash <= Len(value) /\ from # <<>> /\ IsDigits(from) /\ IsDigits(to) /\ (to = <<>> \/ ~NumLess(StrToNum(to), StrToNum(from)))
FetchIsSafeHeader(name, value) ==
  LET lower == WebLower(name)
      mime == MimeParse(value)
      isPlain == \A i \in DOMAIN value : value[i] \in 48..57 \cup 65..90 \cup 97..122 \cup {32, 42, 44, 45, 46, 59, 61}
  IN Len(value) <= 128
     /\ CASE lower = N("accept") -> ~FetchHasUnsafe(value)
          [] lower \in {N("accept-language"), N("content-language")} -> isPlain
          [] lower = N("content-type") -> ~FetchHasUnsafe(value) /\ (IF mime = Absent THEN FALSE ELSE MimeEssence(mime) \in {N("application/x-www-form-urlencoded"), N("multipart/form-data"), N("text/plain")})
          [] lower = N("range") -> FetchIsRange(value)
          [] OTHER -> FALSE
FetchSafeNames == {N("accept"), N("accept-language"), N("content-language"), N("content-type")}
FetchIsSafeNoCors(name, value) == WebLower(name) \in FetchSafeNames /\ FetchIsSafeHeader(name, value)

\* The Headers class (§5.1), whose slots are list and guard.
FetchNewHeaders(s, list, guard) == WebAlloc(s, "Headers", [list |-> list, guard |-> guard])
FetchList(s, headers) == O(s, headers).slots.list
\* Whether a guard lets a header through, as a completion.
FetchValidate(s, headers, name, value) ==
  LET guard == O(s, headers).slots.guard
      isValue == \A i \in DOMAIN value : value[i] \notin {0, 10, 13}
  IN IF ~MimeIsToken(name) \/ ~isValue \/ guard = "immutable" THEN ThrowTypeError(s)
     ELSE Ok(s, ~(guard = "request" /\ FetchIsForbidden(name, value)) /\ ~(guard = "response" /\ WebLower(name) \in {N("set-cookie"), N("set-cookie2")}))
FetchSetList(s, headers, list) ==
  SetSlots(s, headers, [list |-> IF O(s, headers).slots.guard = "request-no-cors" THEN FetchWithout(list, N("range")) ELSE list])
FetchAppend(s, headers, name, given) ==
  LET value == MimeTrim(given)
      valid == FetchValidate(s, headers, name, value)
      list == FetchList(s, headers)
      known == FetchGet(list, WebLower(name))
      isSafe == O(s, headers).slots.guard # "request-no-cors" \/ FetchIsSafeNoCors(name, IF known = Absent THEN value ELSE known \o <<44, 32>> \o value)
  IN IF IsAbrupt(valid) THEN valid ELSE Ok(IF Val(valid) /\ isSafe THEN FetchSetList(s, headers, FetchAdd(list, name, value)) ELSE s, Undefined)
FetchFill(s, headers, items) ==
  LET Step(r, item) == IF IsAbrupt(r) THEN r ELSE IF Len(item) # 2 THEN ThrowTypeError(r.s) ELSE FetchAppend(r.s, headers, item[1].value, item[2].value) IN WebFold(Step, Ok(s, Undefined), items)
Headers_new(s, this, a) ==
  LET s1 == SetSlots(s, this, [list |-> <<>>, guard |-> "none"])
      r == IF a[1] = Absent THEN Ok(s1, Undefined) ELSE FetchFill(s1, this, a[1].items)
  IN IF IsAbrupt(r) THEN r ELSE Ok(r.s, this)
Headers_append(s, this, a) == FetchAppend(s, this, a[1].value, a[2].value)
Headers_delete(s, this, a) ==
  LET name == a[1].value
      valid == FetchValidate(s, this, name, <<>>)
      isKept == O(s, this).slots.guard = "request-no-cors" /\ WebLower(name) \notin FetchSafeNames \cup {N("range")}
  IN IF IsAbrupt(valid) THEN valid ELSE Ok(IF Val(valid) /\ ~isKept THEN FetchSetList(s, this, FetchWithout(FetchList(s, this), name)) ELSE s, Undefined)
Headers_get(s, this, a) ==
  LET found == FetchGet(FetchList(s, this), WebLower(a[1].value)) IN IF ~MimeIsToken(a[1].value) THEN ThrowTypeError(s) ELSE Ok(s, IF found = Absent THEN Null ELSE Str(found))
Headers_getSetCookie(s, this, a) ==
  LET found == SelectSeq(FetchList(s, this), LAMBDA x : WebLower(x[1]) = N("set-cookie")) IN CreateArrayFromList(s, [i \in DOMAIN found |-> Str(found[i][2])])
Headers_has(s, this, a) == IF ~MimeIsToken(a[1].value) THEN ThrowTypeError(s) ELSE Ok(s, Bool(FetchHas(FetchList(s, this), a[1].value)))
Headers_set(s, this, a) ==
  LET value == MimeTrim(a[2].value)
      valid == FetchValidate(s, this, a[1].value, value)
      isSafe == O(s, this).slots.guard # "request-no-cors" \/ FetchIsSafeNoCors(a[1].value, value)
  IN IF IsAbrupt(valid) THEN valid ELSE Ok(IF Val(valid) /\ isSafe THEN FetchSetList(s, this, FetchPut(FetchList(s, this), a[1].value, value)) ELSE s, Undefined)
Headers_pairs(s, this) == LET sorted == FetchSorted(FetchList(s, this)) IN [i \in DOMAIN sorted |-> <<Str(sorted[i][1]), Str(sorted[i][2])>>]

\* Bodies (§2.2.4 and §5.2), each [stream, source], where source holds the octets that a body was made from, or Absent. A
\* form's boundary is made of the page's next number.
FetchEscape(units) == ConcatMap(units, LAMBDA c : CASE c = 10 -> N("%0A") [] c = 13 -> N("%0D") [] c = 34 -> N("%22") [] OTHER -> <<c>>)
FetchNewlines(units, i, acc) ==
  IF i > Len(units) THEN acc
  ELSE IF units[i] = 13 THEN FetchNewlines(units, IF i < Len(units) /\ units[i + 1] = 10 THEN i + 2 ELSE i + 1, acc \o <<13, 10>>)
  ELSE FetchNewlines(units, i + 1, IF units[i] = 10 THEN acc \o <<13, 10>> ELSE Append(acc, units[i]))
FetchMultipart(s, entries, boundary, charset) ==
  LET Part(entry) ==
        LET file == O(s, entry.value).slots
            isText == entry.value.type = "string"
            name == N("Content-Disposition: form-data; name=\"") \o FetchEscape(EncodingHtml(charset, FetchNewlines(entry.name, 1, <<>>))) \o <<34>>
        IN N("--") \o boundary \o <<13, 10>> \o name
           \o (IF isText THEN <<13, 10, 13, 10>> \o EncodingHtml(charset, FetchNewlines(entry.value.value, 1, <<>>))
               ELSE N("; filename=\"") \o FetchEscape(EncodingHtml(charset, file.name.value)) \o <<34, 13, 10>> \o N("Content-Type: ")
                    \o (IF file.mime = <<>> THEN N("application/octet-stream") ELSE file.mime) \o <<13, 10, 13, 10>> \o file.bytes)
           \o <<13, 10>>
  IN ConcatMap(entries, Part) \o N("--") \o boundary \o N("--") \o <<13, 10>>
FetchOfBytes(s, bytes, type) == LET stream == ReadableOfBytes(s, bytes) IN Ok(stream.s, [body |-> [stream |-> stream.v, source |-> bytes], type |-> type])
FetchExtract(s, v, isKeptAlive) ==
  LET id == WebNextId(s)
      digits == IntUnits(id.v)
      boundary == N("----tla-ts-form-boundary-") \o Repeat(48, 16 - Len(digits)) \o digits
      slots == O(s, v).slots
  IN CASE ~IsObject(v) -> FetchOfBytes(s, WebUtf8Encode(v.value), N("text/plain;charset=UTF-8"))
       [] WebIs(s, v, "Blob") -> FetchOfBytes(s, slots.bytes, IF slots.mime = <<>> THEN Absent ELSE slots.mime)
       [] WebIs(s, v, "FormData") -> FetchOfBytes(id.s, FetchMultipart(s, slots.entries, boundary, "UTF-8"), N("multipart/form-data; boundary=") \o boundary)
       [] WebIs(s, v, "URLSearchParams") -> FetchOfBytes(s, WebWriteForm(slots.pairs), N("application/x-www-form-urlencoded;charset=UTF-8"))
       [] WebIs(s, v, "ReadableStream") ->
            IF isKeptAlive \/ slots.isDisturbed \/ ReadableIsLocked(s, v) THEN ThrowTypeError(s) ELSE Ok(s, [body |-> [stream |-> v, source |-> Absent], type |-> Absent])
       [] OTHER -> FetchOfBytes(s, WebSourceBytes(s, v), Absent)
FetchBody(s, this) == O(s, this).slots.body
FetchIsUnusable(s, this) ==
  LET body == FetchBody(s, this) IN IF body = Null THEN FALSE ELSE Slots(s, body.stream).isDisturbed \/ ReadableIsLocked(s, body.stream)
Body_get_body(s, this) == Ok(s, IF FetchBody(s, this) = Null THEN Null ELSE FetchBody(s, this).stream)
Body_get_bodyUsed(s, this) == Ok(s, Bool(IF FetchBody(s, this) = Null THEN FALSE ELSE Slots(s, FetchBody(s, this).stream).isDisturbed))
FetchConsume(s, this, as) == WebInPage(s, WebHomeOf(s, this), LAMBDA t : FetchConsumeIn(t, this, as))
FetchConsumeIn(s, this, as) ==
  LET body == FetchBody(s, this)
      reader == ReaderAcquire(s, body.stream, "ReadableStreamDefaultReader")
      all == StreamReadAll(reader.s, Val(reader), FALSE)
      read == StreamThen(all.s, all.v, "bodyRead", "", [this |-> this, as |-> as])
      empty == FetchPackage(s, this, as, <<>>)
  IN IF FetchIsUnusable(s, this) THEN WebPromise(ThrowTypeError(s)) ELSE IF body = Null THEN IF IsAbrupt(empty) THEN WebPromise(empty) ELSE WebResolved(empty.s, Val(empty)) ELSE Ok(read.s, read.v)
FetchPackage(s, this, as, bytes) ==
  LET mime == FetchMime(FetchList(s, O(s, this).slots.headers))
      Given(made) == Ok(made.s, made.v)
      form == FetchParseForm(s, mime, bytes)
  IN CASE as = "arrayBuffer" -> Given(BlobPackage(s, bytes, "buffer", <<>>, Absent))
       [] as = "bytes" -> Given(BlobPackage(s, bytes, "bytes", <<>>, Absent))
       [] as = "text" -> Given(BlobPackage(s, bytes, "utf-8", <<>>, Absent))
       [] as = "json" -> JSONParse(s, BlobPackage(s, bytes, "utf-8", <<>>, Absent).v, Undefined)
       [] as = "blob" -> Given(BlobMake(s, bytes, IF mime = Absent THEN <<>> ELSE MimeWrite(mime)))
       [] OTHER -> IF form.entries = Absent THEN ThrowTypeError(s) ELSE Given(WebAlloc(form.s, "FormData", [entries |-> form.entries]))
Body_arrayBuffer(s, this, a) == FetchConsume(s, this, "arrayBuffer")
Body_blob(s, this, a) == FetchConsume(s, this, "blob")
Body_bytes(s, this, a) == FetchConsume(s, this, "bytes")
Body_formData(s, this, a) == FetchConsume(s, this, "formData")
Body_json(s, this, a) == FetchConsume(s, this, "json")
Body_text(s, this, a) == FetchConsume(s, this, "text")
Body_textStream(s, this, a) ==
  LET empty == ReadableOfBytes(s, <<>>)
      stream == IF FetchBody(s, this) = Null THEN empty.v ELSE FetchBody(s, this).stream
      decoder == WebAlloc(IF FetchBody(s, this) = Null THEN empty.s ELSE s, "TextDecoderStream", <<>>)
      made == TextDecoderStream_new(decoder.s, decoder.v, <<SV("utf-8"), [fatal |-> False, ignoreBOM |-> False]>>)
      transform == Slots(made.s, Slots(made.s, decoder.v).transform)
      piped == ReadablePipe(made.s, stream, transform.writable, [close |-> FALSE, abort |-> FALSE, cancel |-> FALSE], Undefined)
  IN IF FetchIsUnusable(s, this) THEN ThrowTypeError(s) ELSE Ok(StreamHandled(piped.s, piped.v), transform.readable)
\* A body's form data as [s, entries], where entries is Absent for octets that aren't any.
FetchFind(units, sought, i) == IF i + Len(sought) - 1 > Len(units) THEN 0 ELSE IF SubSeq(units, i, i + Len(sought) - 1) = sought THEN i ELSE FetchFind(units, sought, i + 1)
FetchParseForm(s, mime, bytes) ==
  LET pairs == WebParseForm(WebEscapeOctets(bytes, {}))
      boundary == MimeParameter(mime, N("boundary"))
  IN CASE mime = Absent -> [s |-> s, entries |-> Absent]
       [] MimeEssence(mime) = N("application/x-www-form-urlencoded") -> [s |-> s, entries |-> [i \in DOMAIN pairs |-> [name |-> pairs[i][1], value |-> Str(pairs[i][2])]]]
       [] MimeEssence(mime) = N("multipart/form-data") /\ boundary # Absent -> FetchEntries(s, FetchParts(bytes, N("--") \o boundary, 1, <<>>))
       [] OTHER -> [s |-> s, entries |-> Absent]
\* The units of a text at i, up to a count of them.
FetchAt(units, i, count) == SubSeq(units, i, IF i + count - 1 > Len(units) THEN Len(units) ELSE i + count - 1)
\* The parts of a multipart body from i, each [name, filename, type, bytes], or Absent.
FetchParts(bytes, mark, i, acc) ==
  LET next == i + Len(mark)
      line == WebSkip(bytes, next, {9, 32})
      head == FetchFind(bytes, <<13, 10, 13, 10>>, line)
      end == IF head = 0 THEN 0 ELSE FetchFind(bytes, <<13, 10>> \o mark, head + 2)
      fields == FetchFields(WebSplitOn(SelectSeq(SubSeq(bytes, line + 2, head - 1), LAMBDA c : c # 13), 10))
      part == [name |-> fields.name, filename |-> fields.filename, type |-> fields.type, bytes |-> SubSeq(bytes, head + 4, end - 1)]
  IN CASE i + Len(mark) - 1 > Len(bytes) -> Absent
       [] FetchAt(bytes, i, Len(mark)) # mark -> Absent
       [] FetchAt(bytes, next, 2) = <<45, 45>> -> IF FetchAt(bytes, next + 2, 2) \in {<<>>, <<13, 10>>} THEN acc ELSE Absent
       [] FetchAt(bytes, line, 2) # <<13, 10>> \/ head = 0 -> Absent
       [] end = 0 \/ fields.name = Absent -> Absent
       [] OTHER -> FetchParts(bytes, mark, end + 2, Append(acc, part))
FetchEntries(s, parts) ==
  LET Step(acc, part) ==
        LET file == FileMake(Tick(acc.s), part.bytes, IF part.type = Absent THEN N("text/plain") ELSE part.type, Str(part.filename), Num(SystemTime(acc.s)))
            isText == part.filename = Absent
        IN [s |-> IF isText THEN acc.s ELSE file.s, entries |-> Append(acc.entries, [name |-> part.name, value |-> IF isText THEN Str(WebUtf8Decode(part.bytes)) ELSE file.v])]
  IN IF parts = Absent THEN [s |-> s, entries |-> Absent] ELSE WebFold(Step, [s |-> s, entries |-> <<>>], parts)
FetchFields(lines) ==
  LET Step(acc, line) ==
        LET colon == WebFirstOf(line, {58}, 1)
            name == WebLower(SubSeq(line, 1, colon - 1))
            value == MimeTrim(SubSeq(line, colon + 1, Len(line)))
        IN CASE name = N("content-disposition") -> FetchDisposition(value, WebFirstOf(value, {59}, 1), acc)
             [] name = N("content-type") -> [acc EXCEPT !.type = WebLower(value)]
             [] OTHER -> acc
  IN WebFold(Step, [name |-> Absent, filename |-> Absent, type |-> Absent], lines)
FetchDisposition(units, i, acc) ==
  LET start == WebSkip(units, i + 1, {9, 32})
      equals == WebFirstOf(units, {61}, start)
      key == WebLower(SubSeq(units, start, equals - 1))
      isQuoted == IF equals < Len(units) THEN units[equals + 1] = 34 ELSE FALSE
      end == IF isQuoted THEN WebFirstOf(units, {34}, equals + 2) ELSE WebFirstOf(units, {59}, equals + 1)
      plain == WebUtf8Decode(MimeTrim(SubSeq(units, equals + 1, end - 1)))
      value == IF isQuoted THEN FetchUnescape(WebUtf8Decode(SubSeq(units, equals + 2, end - 1)), 1, <<>>) ELSE plain
  IN IF equals > Len(units) \/ (isQuoted /\ end > Len(units)) \/ (~isQuoted /\ plain = <<>>) THEN acc
     ELSE FetchDisposition(units, WebFirstOf(units, {59}, end), IF key = N("name") THEN [acc EXCEPT !.name = value] ELSE IF key = N("filename") THEN [acc EXCEPT !.filename = value] ELSE acc)
FetchUnescape(units, i, acc) ==
  LET three == IF i + 2 <= Len(units) THEN SubSeq(units, i, i + 2) ELSE <<>>
      c == CASE three = N("%0A") -> 10 [] three = N("%0D") -> 13 [] three = N("%22") -> 34 [] OTHER -> 0
  IN IF i > Len(units) THEN acc ELSE IF c = 0 THEN FetchUnescape(units, i + 1, Append(acc, units[i])) ELSE FetchUnescape(units, i + 3, Append(acc, c))
\* Clones a body, whose first half replaces the original's, into [s, first, second].
FetchCloneBody(s, body) ==
  LET tee == ReadableTee(s, body.stream, TRUE) IN
  IF body = Null THEN [s |-> s, first |-> Null, second |-> Null] ELSE [s |-> tee.s, first |-> [body EXCEPT !.stream = Val(tee)[1]], second |-> [body EXCEPT !.stream = Val(tee)[2]]]

\* The Request class (§5.3).
FetchMethod(units) == LET upper == WebUpper(units) IN IF upper \in {N("DELETE"), N("GET"), N("HEAD"), N("OPTIONS"), N("POST"), N("PUT")} THEN upper ELSE units
FetchRequestStart ==
  [method |-> N("GET"), referrer |-> N("about:client"), referrerPolicy |-> EmptyStr, mode |-> SV("no-cors"), credentials |-> SV("same-origin"), cache |-> SV("default"), redirect |-> SV("follow"),
   integrity |-> EmptyStr, keepalive |-> FALSE, destination |-> EmptyStr, body |-> Null]
FetchReferrer(s, units) ==
  LET parsed == WebParseUrl(units, WebBaseUrl(s, WebPage(s).document)) IN
  CASE units = <<>> -> Ok(s, <<>>)
    [] ~parsed.ok -> ThrowTypeError(s)
    [] parsed.url.scheme = N("about") /\ WebWritePath(parsed.url) = N("client") -> Ok(s, N("about:client"))
    [] OTHER -> Ok(s, IF WebWriteOrigin(parsed.url) = WebWriteOrigin(WebOriginUrl(s)) THEN WebWriteUrl(parsed.url) ELSE N("about:client"))
Request_new(s, this, a) ==
  LET input == a[1]
      init == a[2]
      isText == ~IsObject(input)
      parsed == WebParseUrl(input.value, WebBaseUrl(s, WebPage(s).document))
      from == IF isText THEN FetchRequestStart @@ [url |-> parsed.url] ELSE O(s, input).slots
      HasInit(key) == key \in DOMAIN init
      isInit == DOMAIN init # {}
      Given(key, old) == IF HasInit(key) THEN init[key] ELSE old
      referrer == IF HasInit("referrer") THEN FetchReferrer(s, init["referrer"].value) ELSE Ok(s, IF isInit THEN N("about:client") ELSE from.referrer)
      mode == IF HasInit("mode") THEN init["mode"] ELSE IF isText THEN SV("cors") ELSE IF isInit /\ from.mode = SV("navigate") THEN SV("same-origin") ELSE from.mode
      cache == Given("cache", from.cache)
      method == IF HasInit("method") THEN FetchMethod(init["method"].value) ELSE from.method
      signals == IF HasInit("signal") THEN IF init["signal"] = Null THEN <<>> ELSE <<init["signal"]>> ELSE IF isText THEN <<>> ELSE <<from.signal>>
      signal == AbortSignal_any(s, Undefined, <<signals>>)
      list == IF isText THEN <<>> ELSE FetchList(s, from.headers)
      headers == FetchNewHeaders(signal.s, IF isInit THEN <<>> ELSE list, IF mode = SV("no-cors") THEN "request-no-cors" ELSE "request")
      Again(r, pair) == IF IsAbrupt(r) THEN r ELSE FetchAppend(r.s, headers.v, pair[1], pair[2])
      filled == IF HasInit("headers") THEN FetchFill(headers.s, headers.v, init["headers"].items) ELSE IF isInit THEN WebFold(Again, Ok(headers.s, Undefined), list) ELSE Ok(headers.s, Undefined)
      hasBody == IF HasInit("body") THEN init["body"] # Null ELSE FALSE
      old == IF isText THEN Null ELSE from.body
      keepalive == IF HasInit("keepalive") THEN init["keepalive"] = True ELSE from.keepalive
      extracted == FetchExtract(filled.s, init["body"], keepalive)
      typed == IF Val(extracted).type = Absent \/ FetchHas(FetchList(extracted.s, headers.v), N("Content-Type")) THEN Ok(extracted.s, Undefined)
               ELSE FetchAppend(extracted.s, headers.v, N("Content-Type"), Val(extracted).type)
      passed == FetchProxy(filled.s, old)
      isStream == IF hasBody THEN Val(extracted).body.source = Absent ELSE IF old = Null THEN FALSE ELSE old.source = Absent
      slots == [url |-> from.url, method |-> method, referrer |-> Val(referrer), referrerPolicy |-> Given("referrerPolicy", IF isInit THEN EmptyStr ELSE from.referrerPolicy), mode |-> mode,
                credentials |-> Given("credentials", from.credentials), cache |-> cache, redirect |-> Given("redirect", from.redirect), integrity |-> Given("integrity", from.integrity),
                keepalive |-> keepalive, destination |-> EmptyStr, signal |-> Val(signal), headers |-> headers.v, past |-> IF isText \/ isInit THEN Absent ELSE WebFieldOr(from, "past", Absent),
                blob |-> IF isText THEN BlobUrlEntry(s, parsed.url) ELSE WebFieldOr(from, "blob", Absent), token |-> Given("privateToken", WebFieldOr(from, "token", Absent)),
                space |-> IF HasInit("targetAddressSpace") THEN LanGiven(init["targetAddressSpace"]) ELSE WebFieldOr(from, "space", Absent)]
      fault == IF HasInit("privateToken") THEN VoucherFault(s, init["privateToken"]) ELSE Empty
      Finish(state, body) == Ok(SetSlots(state, this, slots @@ [body |-> body]), this)
  IN CASE (IF isText THEN ~parsed.ok ELSE FALSE) -> ThrowTypeError(s)
       [] isText /\ WebHasCredentials(from.url) -> ThrowTypeError(s)
       [] (IF HasInit("window") THEN init["window"] # Null ELSE FALSE) -> ThrowTypeError(s)
       [] IsAbrupt(referrer) -> referrer
       [] (HasInit("mode") /\ mode = SV("navigate")) \/ (cache = SV("only-if-cached") /\ mode # SV("same-origin")) -> ThrowTypeError(s)
       [] ~MimeIsToken(method) \/ WebLower(method) \in FetchForbiddenMethods -> ThrowTypeError(s)
       [] mode = SV("no-cors") /\ method \notin {N("GET"), N("HEAD"), N("POST")} -> ThrowTypeError(s)
       [] fault # Empty -> VoucherThrow(s, fault)
       [] IsAbrupt(filled) -> filled
       [] (hasBody \/ old # Null) /\ method \in {N("GET"), N("HEAD")} -> ThrowTypeError(filled.s)
       [] hasBody /\ (IF hasBody THEN IsAbrupt(extracted) ELSE FALSE) -> extracted
       [] isStream /\ ((hasBody /\ ~HasInit("duplex")) \/ mode \notin {SV("same-origin"), SV("cors")}) -> ThrowTypeError(filled.s)
       [] hasBody -> IF IsAbrupt(typed) THEN typed ELSE Finish(typed.s, Val(extracted).body)
       [] old = Null -> Finish(filled.s, Null)
       [] FetchIsUnusable(filled.s, input) -> ThrowTypeError(filled.s)
       [] OTHER -> Finish(passed.s, passed.v)
\* A body that takes over another's, which it locks.
FetchProxy(s, body) ==
  LET made == WebAlloc(s, "TransformStream", <<>>)
      identity == TransformStream_new(made.s, made.v, <<Absent, <<>>, <<>>>>)
      transform == Slots(identity.s, made.v)
      piped == ReadablePipe(identity.s, body.stream, transform.writable, [close |-> FALSE, abort |-> FALSE, cancel |-> FALSE], Undefined)
  IN [s |-> StreamHandled(piped.s, piped.v), v |-> [body EXCEPT !.stream = transform.readable]]
FetchSlot(s, this, name) == Ok(s, O(s, this).slots[name])
Request_get_method(s, this) == Ok(s, Str(O(s, this).slots.method))
Request_get_url(s, this) == Ok(s, Str(WebWriteUrl(O(s, this).slots.url)))
Request_get_headers(s, this) == FetchSlot(s, this, "headers")
Request_get_destination(s, this) == FetchSlot(s, this, "destination")
Request_get_referrer(s, this) == Ok(s, Str(O(s, this).slots.referrer))
Request_get_referrerPolicy(s, this) == FetchSlot(s, this, "referrerPolicy")
Request_get_mode(s, this) == FetchSlot(s, this, "mode")
Request_get_credentials(s, this) == FetchSlot(s, this, "credentials")
Request_get_cache(s, this) == FetchSlot(s, this, "cache")
Request_get_redirect(s, this) == FetchSlot(s, this, "redirect")
Request_get_integrity(s, this) == FetchSlot(s, this, "integrity")
Request_get_keepalive(s, this) == Ok(s, Bool(O(s, this).slots.keepalive))
Request_get_isReloadNavigation(s, this) == Ok(s, Bool(WebSlotOr(s, this, "isReload", FALSE)))
Request_get_isHistoryNavigation(s, this) == Ok(s, Bool(WebSlotOr(s, this, "isTraversal", FALSE)))
Request_get_signal(s, this) == FetchSlot(s, this, "signal")
Request_get_duplex(s, this) == Ok(s, SV("half"))
Request_clone(s, this, a) ==
  LET slots == O(s, this).slots
      body == FetchCloneBody(s, slots.body)
      signal == AbortSignal_any(body.s, Undefined, <<<<slots.signal>>>>)
      headers == FetchNewHeaders(signal.s, FetchList(s, slots.headers), O(s, slots.headers).slots.guard)
      made == WebAlloc(SetSlots(headers.s, this, [body |-> body.first]), "Request", [body |-> body.second, signal |-> Val(signal), headers |-> headers.v] @@ slots)
  IN IF FetchIsUnusable(s, this) THEN ThrowTypeError(s) ELSE Ok(made.s, made.v)

\* The Response class (§5.4).
FetchNewResponse(s, slots, list, guard) ==
  LET headers == FetchNewHeaders(s, list, guard)
      made == WebAlloc(headers.s, "Response", slots @@ [kind |-> SV("default"), url |-> Null, isRedirected |-> FALSE, status |-> 200, statusText |-> EmptyStr, body |-> Null, headers |-> headers.v])
  IN Ok(made.s, made.v)
FetchInitialize(s, response, init, body) ==
  LET status == NumToInt(init["status"].value)
      text == init["statusText"]
      headers == O(s, response).slots.headers
      s1 == SetSlots(s, response, [status |-> status, statusText |-> text])
      filled == IF "headers" \in DOMAIN init THEN FetchFill(s1, headers, init["headers"].items) ELSE Ok(s1, Undefined)
      s2 == SetSlots(filled.s, response, [body |-> body.body])
      isTyped == body.type = Absent \/ FetchHas(FetchList(s2, headers), N("Content-Type"))
  IN CASE status \notin 200..599 -> ThrowError(s, "RangeError")
       [] \E i \in DOMAIN text.value : text.value[i] \notin {9} \cup 32..126 \cup 128..255 -> ThrowTypeError(s)
       [] IsAbrupt(filled) -> filled
       [] body = Null -> Ok(filled.s, response)
       [] status \in {204, 205, 304} -> ThrowTypeError(filled.s)
       [] OTHER -> Ok(IF isTyped THEN s2 ELSE FetchSetList(s2, headers, Append(FetchList(s2, headers), <<N("Content-Type"), body.type>>)), response)
Response_new(s, this, a) ==
  LET headers == FetchNewHeaders(s, <<>>, "response")
      s1 == SetSlots(headers.s, this, [kind |-> SV("default"), url |-> Null, isRedirected |-> FALSE, status |-> 200, statusText |-> EmptyStr, body |-> Null, headers |-> headers.v])
      body == FetchExtract(s1, a[1], FALSE)
  IN IF a[1] = Null THEN FetchInitialize(s1, this, a[2], Null) ELSE IF IsAbrupt(body) THEN body ELSE FetchInitialize(body.s, this, a[2], Val(body))
Response_error(s, this, a) == FetchNewResponse(s, [kind |-> SV("error"), status |-> 0], <<>>, "immutable")
Response_redirect(s, this, a) ==
  LET parsed == WebParseUrl(a[1].value, WebBaseUrl(s, WebPage(s).document))
      status == NumToInt(a[2].value)
  IN IF ~parsed.ok THEN ThrowTypeError(s) ELSE IF status \notin {301, 302, 303, 307, 308} THEN ThrowError(s, "RangeError")
     ELSE FetchNewResponse(s, [status |-> status], <<<<N("Location"), WebWriteUrl(parsed.url)>>>>, "immutable")
Response_json(s, this, a) ==
  LET text == JSONStringify(s, a[1], Undefined, Undefined)
      body == FetchOfBytes(text.s, WebUtf8Encode(ToWellFormed(Val(text).value, 0, <<>>)), N("application/json"))
      made == FetchNewResponse(body.s, [status |-> 200], <<>>, "response")
  IN IF IsAbrupt(text) THEN text ELSE IF Val(text) = Undefined THEN ThrowTypeError(text.s) ELSE FetchInitialize(made.s, Val(made), a[2], Val(body))
Response_get_type(s, this) == FetchSlot(s, this, "kind")
Response_get_url(s, this) == LET url == O(s, this).slots.url IN Ok(s, IF url = Null THEN EmptyStr ELSE Str(WebWriteUrlWithout(url)))
Response_get_redirected(s, this) == Ok(s, Bool(O(s, this).slots.isRedirected))
Response_get_status(s, this) == Ok(s, IntV(O(s, this).slots.status))
Response_get_ok(s, this) == Ok(s, Bool(O(s, this).slots.status \in 200..299))
Response_get_statusText(s, this) == FetchSlot(s, this, "statusText")
Response_get_headers(s, this) == FetchSlot(s, this, "headers")
Response_clone(s, this, a) ==
  LET slots == O(s, this).slots
      body == FetchCloneBody(s, slots.body)
      headers == FetchNewHeaders(SetSlots(body.s, this, [body |-> body.first]), FetchList(s, slots.headers), O(s, slots.headers).slots.guard)
      made == WebAlloc(headers.s, "Response", [body |-> body.second, headers |-> headers.v] @@ slots)
  IN IF FetchIsUnusable(s, this) THEN ThrowTypeError(s) ELSE Ok(made.s, made.v)

\* The request that the network gets, which later changes to the object don't reach. One that a service worker passes on keeps its
\* past [origin, urls, isTainted, destination], whose URLs its response doesn't list, or no worker could pass on a redirected navigation.
FetchPlan(s, request, bytes) ==
  LET slots == O(s, request).slots
      past == WebFieldOr(slots, "past", Absent)
      plan == FetchPlanOf(s, slots, bytes)
  IN IF past = Absent THEN plan ELSE [plan EXCEPT !.origin = past.origin, !.isTainted = past.isTainted] @@ [past |-> past]
FetchPlanOf(s, slots, bytes) ==
  [urls |-> <<slots.url>>, blob |-> WebFieldOr(slots, "blob", Absent), space |-> WebFieldOr(slots, "space", Absent), method |-> slots.method, list |-> LET list == FetchList(s, slots.headers) IN list,
   body |-> bytes, hasSource |-> IF slots.body = Null THEN TRUE ELSE slots.body.source # Absent, mode |-> slots.mode.value, credentials |-> slots.credentials.value, cache |-> slots.cache.value,
   redirect |-> slots.redirect.value, referrer |-> slots.referrer, policy |-> IF slots.referrerPolicy.value = <<>> THEN WebPage(s).referring ELSE slots.referrerPolicy.value, destination |-> slots.destination.value, integrity |-> slots.integrity.value,
   keepalive |-> slots.keepalive, origin |-> WebOriginUrl(s), taint |-> "basic", isTainted |-> FALSE, isUntimed |-> FALSE, isPassword |-> FALSE, isUpload |-> FALSE, count |-> 0, inFlight |-> 0, mayHold |-> TRUE]
FetchStart(s, a) ==
  LET made == WebAlloc(s, "Request", <<>>) IN Request_new(made.s, made.v, a)
\* A fetch's cell is [promise, response, request, isDone].
Window_fetch(s, this, a) ==
  LET promise == StreamNewPromise(s)
      request == FetchStart(promise.s, a)
      signal == O(request.s, Val(request)).slots.signal
      cell == StreamCell(request.s, [promise |-> promise.v, response |-> Null, request |-> Val(request), isDone |-> FALSE])
      s1 == WebAddAbort(cell.s, signal, [kind |-> "fetch", cell |-> cell.v])
      body == FetchBody(request.s, Val(request))
      reader == ReaderAcquire(s1, body.stream, "ReadableStreamDefaultReader")
      all == StreamReadAll(reader.s, Val(reader), FALSE)
      isStream == IF body = Null THEN FALSE ELSE body.source = Absent
      serving == IF FetchIsServed(s) THEN WebState(s).serving.workers[WebPage(s).served.controller].page ELSE 0
      duct == DuctOpen(s1, body.stream, serving, cell.v)
  IN IF IsAbrupt(request) THEN Ok(StreamReject(request.s, promise.v, request.c.value), promise.v)
     ELSE IF WebIsAborted(request.s, signal) THEN Ok(FetchAborted(cell.s, cell.v, O(request.s, signal).slots.reason), promise.v)
     ELSE IF isStream /\ serving # 0 THEN Ok(FetchAsk(duct.s, cell.v, <<>>, [duct |-> duct.v]), promise.v)
     ELSE IF isStream THEN Ok(StreamUpon(all.s, all.v, "fetchSent", "fetchUnsent", cell.v), promise.v)
     ELSE Ok(FetchSend(s1, cell.v, IF body = Null THEN Absent ELSE body.source), promise.v)
FetchSend(s, cell, bytes) == FetchAsk(s, cell, bytes, <<>>)
FetchAsk(s, cell, bytes, fields) == LET plan == FetchPlan(s, Slots(s, cell).request, bytes) IN WebAddTimer(VoucherSent(s, O(s, Slots(s, cell).request).slots.token, plan.urls[1]), NumFromInt(0), [kind |-> "fetched", cell |-> cell, plan |-> IF fields = <<>> THEN plan ELSE fields @@ plan]).s
\* Whether a service worker's fetch event gets the current page's requests.
FetchIsServed(s) ==
  LET at == WebPage(s).served.controller IN IF at = 0 THEN FALSE ELSE LET it == WebState(s).serving.workers[at] IN N("fetch") \in it.types /\ it.rules = <<>>
\* A duct takes a body from one page to another a chunk at a time. Its cell is [from, to, reader, stream, kept, fetch, isDrained, isShut,
\* isAnswered, resource, count, isOpaque]: the pages, the reader of the first, the stream of the second, the octets so far, and, for the body of a request, its fetch,
\* whether the network gets it instead of the second page, whether that page canceled it, whether the request has an answer,
\* what the second page's timeline gets at the end of a response with its count of octets, and whether nothing there reads them.
DuctOpen(s, stream, to, fetch) ==
  LET reader == ReaderAcquire(s, stream, "ReadableStreamDefaultReader")
  IN StreamCell(reader.s, [from |-> s.realmId, to |-> to, reader |-> Val(reader), stream |-> Null, kept |-> <<>>, fetch |-> fetch, isDrained |-> FALSE, isShut |-> FALSE, isAnswered |-> FALSE, resource |-> Absent, count |-> 0, isOpaque |-> FALSE])
DuctBody(s, duct) ==
  LET Run(op) == [kind |-> "duct", op |-> op, cell |-> duct]
      made == ReadableCreateBytes(s, Run("pull"), Run("cancel"), OneNum)
  IN [s |-> SetSlots(made.s, duct, [stream |-> made.v]), v |-> made.v]
DuctTell(s, duct, side, task) ==
  LET slots == Slots(s, duct) IN EnterRealm(WebAddTimer(EnterRealm(s, IF side = "from" THEN slots.from ELSE slots.to), NumFromInt(0), [kind |-> "duct", duct |-> duct] @@ task).s, s.realmId)
DuctRead(s, duct) == ReaderRead(s, Slots(s, duct).reader, [kind |-> "duct", duct |-> duct])
DuctChunk(s, duct, chunk) ==
  LET slots == Slots(s, duct)
      isBytes == IF IsObject(chunk) THEN O(s, chunk).class = "typedArray" /\ O(s, chunk).slots.name = "Uint8Array" ELSE FALSE
      view == StreamViewOf(s, chunk)
      bytes == BufferBytes(s, view.buffer, view.offset, view.length)
      s1 == IF slots.fetch = Null THEN s ELSE SetSlots(s, duct, [kept |-> slots.kept \o bytes])
      s2 == IF slots.isShut THEN s1 ELSE DuctTell(s1, duct, "to", [step |-> "chunk", bytes |-> bytes])
  IN IF ~isBytes THEN DuctFailed(s, duct) ELSE IF slots.isDrained \/ bytes = <<>> THEN DuctRead(s2, duct) ELSE s2
DuctEnded(s, duct) ==
  LET slots == Slots(s, duct)
      told == DuctTell(s, duct, "to", [step |-> "end"])
  IN IF slots.isDrained THEN FetchAsk(told, slots.fetch, slots.kept, [isUnserved |-> TRUE]) ELSE told
DuctFailed(s, duct) ==
  LET slots == Slots(s, duct)
      told == DuctTell(s, duct, "to", [step |-> "fail"])
  IN IF slots.isDrained THEN FetchUnsent(told, slots.fetch) ELSE told
\* The other page cancels a request's body only once the request has its answer too.
DuctShut(s, duct, fields) ==
  LET s1 == SetSlots(s, duct, fields)
      slots == Slots(s1, duct)
      canceled == ReadableCancel(s1, Slots(s1, slots.reader).stream, Undefined)
  IN IF slots.isShut /\ ~slots.isDrained /\ (slots.fetch = Null \/ slots.isAnswered) /\ Slots(s1, Slots(s1, slots.reader).stream).state = "readable" THEN StreamHandled(canceled.s, canceled.v) ELSE s1
DuctTimed(s, duct) ==
  LET slots == Slots(s, duct) IN IF slots.resource = Absent THEN s ELSE PerfResource(s, [slots.resource EXCEPT !.timing.size = IF slots.isOpaque THEN 0 ELSE slots.count])
DuctPart(s, duct, bytes) ==
  LET s1 == SetSlots(s, duct, [count |-> Slots(s, duct).count + Len(bytes)]) IN
  IF Slots(s, duct).isOpaque THEN DuctTell(s1, duct, "from", [step |-> "read"]) ELSE IF bytes = <<>> THEN s ELSE FetchPart(s1, [cell |-> duct, bytes |-> bytes])
DuctStep(s, task) ==
  LET duct == task.duct IN
  CASE task.step = "read" -> DuctRead(s, duct)
    [] task.step = "drain" -> DuctRead(SetSlots(s, duct, [isDrained |-> TRUE]), duct)
    [] task.step = "shut" -> DuctShut(s, duct, [isShut |-> TRUE])
    [] task.step = "answered" -> DuctShut(s, duct, [isAnswered |-> TRUE])
    [] task.step = "chunk" -> DuctPart(s, duct, task.bytes)
    [] Slots(s, duct).isOpaque -> DuctTimed(s, duct)
    [] OTHER -> FetchBodyEnd(DuctTimed(s, duct), [cell |-> duct, isError |-> task.step = "fail"])
DuctRunTask(s, task) == WebLeaveScript(Ok(DuctStep(WebEnterScript(s), task), Undefined)).s
FetchUnsent(s, cell) == LET e == StreamTypeError(s) IN IF Slots(s, cell).isDone THEN s ELSE StreamReject(e.s, Slots(s, cell).promise, e.v)
FetchAborted(s, cell, reason) ==
  LET slots == Slots(s, cell)
      request == FetchBody(s, slots.request)
      response == IF slots.response = Null THEN Null ELSE FetchBody(s, slots.response)
      IsOpen(state, body) == IF body = Null THEN FALSE ELSE Slots(state, body.stream).state = "readable"
      s1 == StreamReject(SetSlots(s, cell, [isDone |-> TRUE]), slots.promise, reason)
      s2 == IF IsOpen(s1, request) THEN LET canceled == ReadableCancel(s1, request.stream, reason) IN StreamHandled(canceled.s, canceled.v) ELSE s1
      controller == Slots(s2, response.stream).controller
      cancel == Slots(s2, controller).cancel
      s3 == CASE cancel.kind = "parts" -> NetGone(s2, Slots(s2, cancel.cell).rest) [] cancel.kind = "duct" -> DuctTell(s2, cancel.cell, "from", [step |-> "shut"]) [] OTHER -> s2
      told == IF WebState(s2).serving = Absent THEN s2 ELSE WebServeAborted(s2, cell, reason)
  IN IF IsOpen(s2, response) THEN ControllerFail(s3, controller, reason) ELSE told
\* A body whose octets come in parts, as [s, v].
FetchBodyInParts(s, bytes, rest) == IF "duct" \in DOMAIN rest THEN DuctBody(s, rest.duct) ELSE FetchBodyOfParts(s, bytes, rest)
FetchBodyOfParts(s, bytes, rest) ==
  LET cell == StreamCell(s, [stream |-> Null, rest |-> rest])
      Run(op) == [kind |-> "parts", op |-> op, cell |-> cell.v]
      made == ReadableCreateBytes(cell.s, Run("pull"), Run("cancel"), PosZero)
      s1 == SetSlots(made.s, cell.v, [stream |-> made.v])
      s2 == IF bytes = <<>> THEN s1 ELSE FetchPart(s1, [cell |-> cell.v, bytes |-> bytes])
      s3 == WebFold(LAMBDA state, part : WebAddTimer(state, NumFromInt(part.at), [kind |-> "bodyPart", cell |-> cell.v, bytes |-> part.bytes]).s, s2, rest.parts)
  IN [s |-> IF rest.end.kind = "never" THEN s3 ELSE WebAddTimer(s3, NumFromInt(rest.end.at), [kind |-> "bodyEnd", cell |-> cell.v, isError |-> rest.end.kind = "error"]).s, v |-> made.v]
FetchPart(s, task) ==
  LET stream == Slots(s, Slots(s, task.cell).stream)
      view == StreamBytes(s, task.bytes)
  IN IF stream.state # "readable" THEN s ELSE ByteEnqueue(view.s, stream.controller, view.v).s
FetchBodyEnd(s, task) ==
  LET stream == Slots(s, Slots(s, task.cell).stream)
      c == stream.controller
      e == StreamTypeError(s)
      closed == ByteClose(s, c).s
  IN IF stream.state # "readable" THEN s ELSE IF task.isError THEN ControllerFail(e.s, c, e.v) ELSE IF Slots(closed, c).pulls = <<>> THEN closed ELSE ByteRespond(closed, c, 0).s
FetchResponse(s, r) ==
  LET body == IF r.rest = Absent THEN ReadableOfBytes(s, r.bytes) ELSE FetchBodyInParts(s, r.bytes, r.rest)
      kinds == [basic |-> SV("basic"), cors |-> SV("cors"), opaque |-> SV("opaque"), opaqueredirect |-> SV("opaqueredirect")]
      slots == [kind |-> kinds[r.kind], url |-> IF r.urls = <<>> THEN Null ELSE r.urls[Len(r.urls)], isRedirected |-> Len(r.urls) > 1, status |-> r.status, statusText |-> Str(r.text),
                body |-> IF r.bytes = Absent THEN Null ELSE [stream |-> body.v, source |-> Absent], inner |-> [r.inner EXCEPT !.bytes = IF r.rest = Absent \/ r.kind \notin {"opaque", "opaqueredirect"} THEN @ ELSE @ \o ConcatMap(r.rest.parts, LAMBDA part : part.bytes)]]
  IN FetchNewResponse(IF r.bytes = Absent THEN s ELSE body.s, slots, r.list, "immutable")
WebFetched(s, task) ==
  LET tasks == SelectSeq(WebState(s).tasks, LAMBDA x : x.task.kind = "fetchGot" /\ x.page = s.realmId)
      inFlight == WebFold(LAMBDA acc, x : acc + x.task.size, 0, tasks)
      got == NetFetch(SetWebState(s, [netDelay |-> 0, isHeld |-> FALSE]), [task.plan EXCEPT !.inFlight = inFlight])
      size == IF task.plan.keepalive /\ task.plan.body # Absent THEN Len(task.plan.body) ELSE 0
      later == [kind |-> "fetchGot", cell |-> task.cell, r |-> got.r, size |-> size, start |-> WebNowNumber(s), url |-> task.plan.urls[1], initiator |-> N("fetch")]
      delay == WebState(got.s).netDelay
  IN IF Slots(s, task.cell).isDone THEN s ELSE IF WebState(got.s).isHeld THEN NetHold(s, got.s, task) ELSE IF delay = 0 THEN WebFetchGot(got.s, later) ELSE WebAddTimer(got.s, NumFromInt(delay), later).s
WebFetchGot(s, got) ==
  LET response == FetchResponse(s, got.r)
      e == StreamTypeError(s)
      promise == Slots(s, got.cell).promise
      Settle(state) == WebLeaveScript(Ok(state, Undefined)).s
      s1 == WebEnterScript(PerfFetch(SetSlots(response.s, got.cell, [response |-> Val(response)]), got))
  IN IF Slots(s, got.cell).isDone THEN s ELSE IF got.r.kind = "error" THEN Settle(StreamReject(WebEnterScript(PerfFetch(e.s, got)), promise, e.v)) ELSE Settle(StreamResolve(s1, promise, Val(response)))
\* A deferred fetch (§4.12), which starts after activateAfter or when its page goes away.
Window_fetchLater(s, this, a) ==
  LET request == FetchStart(s, <<a[1], a[2]>>)
      slots == O(request.s, Val(request)).slots
      hasTime == "activateAfter" \in DOMAIN a[2]
      made == WebAlloc(request.s, "FetchLaterResult", [isActivated |-> FALSE])
      s1 == IF hasTime THEN WebAddTimer(made.s, NumFromInt(NumToInt(a[2]["activateAfter"].value)), [kind |-> "fetchLater", result |-> made.v, signal |-> slots.signal]).s ELSE made.s
      isLocal == slots.url.scheme = N("https") \/ slots.url.host \in {N("localhost"), N("127.0.0.1")}
  IN CASE IsAbrupt(request) -> request
       [] WebIsAborted(request.s, slots.signal) -> ThrowValue(request.s, O(request.s, slots.signal).slots.reason)
       [] slots.url.scheme \notin {N("http"), N("https")} \/ ~isLocal -> ThrowTypeError(request.s)
       [] slots.body # Null /\ (IF slots.body = Null THEN FALSE ELSE slots.body.source = Absent) -> ThrowTypeError(request.s)
       [] hasTime /\ (IF hasTime THEN NumLess(a[2]["activateAfter"].value, PosZero) ELSE FALSE) -> ThrowError(request.s, "RangeError")
       [] OTHER -> Ok(s1, made.v)
WebRunLater(s, task) == IF WebIsAborted(s, task.signal) THEN s ELSE SetSlots(s, task.result, [isActivated |-> TRUE])
FetchLaterResult_get_activated(s, this) == Ok(s, Bool(O(s, this).slots.isActivated))
