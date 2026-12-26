\* XMLHttpRequest (XHR §3), whose slot fetch is the number of the fetch that goes on, 0 for none, and whose response is one
\* of the network's.
XhrNoResponse == [kind |-> "error", status |-> 0, text |-> <<>>, list |-> <<>>, bytes |-> Absent, urls |-> <<>>, rest |-> Absent]
XhrStates == [unsent |-> 0, opened |-> 1, headers |-> 2, loading |-> 3, done |-> 4]
XMLHttpRequest_new(s, this, a) ==
  LET upload == WebAlloc(s, "XMLHttpRequestUpload", <<>>) IN
  Ok(SetSlots(upload.s, this, [upload |-> upload.v, state |-> 0, isSent |-> FALSE, timeout |-> 0, started |-> 0, isShared |-> FALSE, method |-> <<>>, url |-> Null, list |-> <<>>, isSync |-> FALSE,
                               isHeard |-> FALSE, isUploaded |-> TRUE, response |-> XhrNoResponse, bytes |-> <<>>, object |-> Null, told |-> -1, mime |-> Absent, type |-> EmptyStr, fetch |-> 0, token |-> Absent]), this)
Xhr(s, this) == O(s, this).slots
XMLHttpRequest_get_readyState(s, this) == Ok(s, IntV(Xhr(s, this).state))
XMLHttpRequest_get_upload(s, this) == Ok(s, Xhr(s, this).upload)
XhrChanged(s, this) == WebFire(s, this, N("readystatechange")).s
XMLHttpRequest_open(s, this, a) ==
  LET method == FetchMethod(a[1].value)
      parsed == WebEncodingParse(s, WebPage(s).document, a[2].value)
      Given(url, part, v) == IF v \in {Absent, Null} THEN url ELSE WebSetUrlPart(url, part, v.value)
      url == IF parsed.url.host = Empty THEN parsed.url ELSE IF Len(a) = 2 THEN parsed.url ELSE Given(Given(parsed.url, "username", a[4]), "password", a[5])
      slots == Xhr(s, this)
      isSync == Len(a) > 2 /\ a[3] = False
      s1 == SetSlots(s, this, [isSent |-> FALSE, method |-> method, url |-> url, blob |-> BlobUrlEntry(s, url), list |-> <<>>, isSync |-> isSync, isHeard |-> FALSE, response |-> XhrNoResponse, bytes |-> <<>>, object |-> Null, fetch |-> 0, state |-> 1])
  IN CASE ~WebIsActive(s, WebPage(s).document) -> WebThrow(s, "InvalidStateError")
       [] ~MimeIsToken(a[1].value) -> WebThrow(s, "SyntaxError")
       [] WebLower(method) \in FetchForbiddenMethods -> WebThrow(s, "SecurityError")
       [] ~parsed.ok -> WebThrow(s, "SyntaxError")
       [] isSync /\ WebPage(s).worker = Absent /\ (slots.timeout # 0 \/ slots.type # EmptyStr) -> WebThrow(s, "InvalidAccessError")
       [] OTHER -> Ok(IF slots.state = 1 THEN s1 ELSE XhrChanged(s1, this), Undefined)
XMLHttpRequest_setRequestHeader(s, this, a) ==
  LET slots == Xhr(s, this)
      name == a[1].value
      value == MimeTrim(a[2].value)
      known == FetchGet(slots.list, WebLower(name))
      list == IF known = Absent THEN Append(slots.list, <<name, value>>) ELSE FetchPut(slots.list, name, known \o <<44, 32>> \o value)
  IN CASE slots.state # 1 \/ slots.isSent -> WebThrow(s, "InvalidStateError")
       [] ~MimeIsToken(name) \/ (\E i \in DOMAIN value : value[i] \in {0, 10, 13}) -> WebThrow(s, "SyntaxError")
       [] FetchIsForbidden(name, value) -> Ok(s, Undefined)
       [] OTHER -> Ok(SetSlots(s, this, [list |-> list]), Undefined)
XMLHttpRequest_get_timeout(s, this) == Ok(s, IntV(Xhr(s, this).timeout))
\* A timeout counts from the start of the fetch, so a new one replaces the timer.
XMLHttpRequest_set_timeout(s, this, v) ==
  LET ms == NumToInt(v.value)
      slots == Xhr(s, this)
      s1 == SetSlots(s, this, [timeout |-> ms])
  IN IF slots.isSync /\ WebPage(s).worker = Absent THEN WebThrow(s, "InvalidAccessError") ELSE Ok(IF slots.fetch = 0 THEN s1 ELSE XhrTimer(s1, this), Undefined)
XhrTimer(s, this) ==
  LET slots == Xhr(s, this)
      left == slots.started + slots.timeout - WebState(s).time
  IN IF slots.timeout = 0 THEN s ELSE WebAddTimer(s, NumFromInt(IF left < 0 THEN 0 ELSE left), [kind |-> "xhrTimeout", xhr |-> this, fetch |-> slots.fetch, timeout |-> slots.timeout]).s
XhrTimedOut(s, task) ==
  LET slots == Xhr(s, task.xhr) IN IF slots.fetch # task.fetch \/ slots.timeout # task.timeout THEN s ELSE XhrFail(s, task.xhr, N("timeout"))
XMLHttpRequest_get_withCredentials(s, this) == Ok(s, Bool(Xhr(s, this).isShared))
XMLHttpRequest_set_withCredentials(s, this, v) ==
  LET slots == Xhr(s, this) IN IF slots.state > 1 \/ slots.isSent THEN WebThrow(s, "InvalidStateError") ELSE Ok(SetSlots(s, this, [isShared |-> v = True]), Undefined)

\* send() (§3.5.6). The network answers at once in the model, or after its server's delay.
XhrUtf8(units) ==
  LET mime == MimeParse(units)
      charset == MimeParameter(mime, N("charset"))
      isFine == IF mime = Absent \/ charset = Absent THEN TRUE ELSE WebLower(charset) = N("utf-8")
  IN IF isFine THEN units ELSE MimeWrite([mime EXCEPT !.parameters = [i \in DOMAIN @ |-> IF @[i].name = N("charset") THEN [@[i] EXCEPT !.value = N("UTF-8")] ELSE @[i]]])
XMLHttpRequest_send(s, this, a) ==
  LET slots == Xhr(s, this)
      body == IF slots.method \in {N("GET"), N("HEAD")} \/ a[1] = Absent THEN Null ELSE a[1]
      isDocument == IF body = Null THEN FALSE ELSE IF IsObject(body) THEN WebIs(s, body, "Document") ELSE FALSE
      isHtml == WebIsHtmlDocument(s, body)
      markup == IF isHtml THEN HtmlSerialize(s, body) ELSE XmlSerialize(s, body)
      extracted == IF isDocument THEN Ok(s, [body |-> [source |-> WebUtf8Encode(WebScalars(markup))], type |-> IF isHtml THEN N("text/html;charset=UTF-8") ELSE N("application/xml;charset=UTF-8")])
                   ELSE FetchExtract(s, body, FALSE)
      isText == IF body = Null THEN FALSE ELSE IF IsObject(body) THEN isDocument \/ WebIs(s, body, "URLSearchParams") ELSE TRUE
      own == FetchGet(slots.list, N("content-type"))
      list == IF body = Null THEN slots.list ELSE IF own # Absent THEN IF isText THEN FetchPut(slots.list, N("Content-Type"), XhrUtf8(own)) ELSE slots.list
              ELSE IF Val(extracted).type = Absent THEN slots.list ELSE Append(slots.list, <<N("Content-Type"), Val(extracted).type>>)
      bytes == IF body = Null THEN Absent ELSE Val(extracted).body.source
      isHeard == ~slots.isSync /\ body # Null /\ WebListeners(s, slots.upload) # <<>>
      fetch == WebNextId(IF body = Null THEN s ELSE extracted.s)
      fault == IF slots.token = Absent THEN Empty ELSE VoucherFault(s, slots.token)
      s1 == SetSlots(VoucherSent(fetch.s, slots.token, slots.url), this, [isHeard |-> isHeard, isUploaded |-> body = Null, isSent |-> TRUE, fetch |-> fetch.v, started |-> WebState(s).time])
      plan == [urls |-> <<slots.url>>, blob |-> WebFieldOr(slots, "blob", Absent), method |-> slots.method, body |-> bytes, hasSource |-> TRUE, mode |-> N("cors"), credentials |-> IF slots.isShared THEN N("include") ELSE N("same-origin"), cache |-> N("default"),
               list |-> list,
               redirect |-> N("follow"), referrer |-> N("about:client"), policy |-> <<>>, destination |-> <<>>, integrity |-> <<>>, keepalive |-> FALSE, origin |-> WebOriginUrl(s), taint |-> "basic", isTainted |-> FALSE, isUntimed |-> FALSE,
               isPassword |-> WebHasCredentials(slots.url), isUpload |-> isHeard, count |-> 0, inFlight |-> 0, mayHold |-> TRUE]
      s2 == WebFireProgress(s1, this, N("loadstart"), 0, 0)
      IsOn(state) == Xhr(state, this).fetch = fetch.v
      s3 == IF isHeard /\ IsOn(s2) /\ ~Xhr(s2, this).isUploaded THEN WebFireProgress(s2, slots.upload, N("loadstart"), 0, Len(bytes)) ELSE s2
  IN IF slots.state # 1 \/ slots.isSent THEN WebThrow(s, "InvalidStateError")
     ELSE IF fault # Empty THEN VoucherThrow(s, fault)
     ELSE IF slots.isSync THEN XhrWait(s1, this, plan)
     ELSE IF ~IsOn(s3) THEN Ok(s3, Undefined)
     ELSE Ok(XhrTimer(WebAddTimer(s3, NumFromInt(0), [kind |-> "xhr", xhr |-> this, fetch |-> fetch.v, plan |-> plan]).s, this), Undefined)
XhrWait(s, this, plan) ==
  LET got == NetFetch(SetWebState(s, [netDelay |-> 0]), [waited |-> 1000000, mayHold |-> FALSE] @@ plan)
      s1 == SetWebState(got.s, [time |-> WebState(got.s).time + WebState(got.s).netDelay + (IF got.r.kind = "error" THEN 0 ELSE IF got.r.rest = Absent THEN 0 ELSE got.r.rest.end.at)])
      whole == IF got.r.kind = "error" THEN got.r ELSE [got.r EXCEPT !.rest = Absent]
      told == PerfFetch(LoafPaused(s1, NumSubtract(WebClockNumber(s1), WebClockNumber(s))), [r |-> whole, url |-> plan.urls[1], start |-> WebNowNumber(s), initiator |-> N("xmlhttprequest")])
      failed == SetSlots(told, this, [state |-> 4, isSent |-> FALSE, response |-> XhrNoResponse, fetch |-> 0])
      rest == IF got.r.kind = "error" THEN Absent ELSE got.r.rest
      isBroken == rest # Absent /\ (IF rest = Absent THEN FALSE ELSE rest.end.kind = "error")
      bytes == (IF got.r.bytes = Absent THEN <<>> ELSE got.r.bytes) \o (IF rest = Absent THEN <<>> ELSE ConcatMap(rest.parts, LAMBDA part : part.bytes))
  IN IF got.r.kind = "error" \/ isBroken THEN WebThrow(failed, "NetworkError") ELSE Ok(XhrFinish(SetSlots(told, this, [response |-> got.r, bytes |-> bytes]), this), Undefined)
XhrRun(s, task) ==
  LET this == task.xhr
      got == NetFetch(SetWebState(s, [netDelay |-> 0, isHeld |-> FALSE]), task.plan)
      later == [kind |-> "xhrGot", xhr |-> this, fetch |-> task.fetch, r |-> got.r, sent |-> IF got.r.kind = "error" \/ task.plan.body = Absent \/ WebFieldOr(got.r, "isServed", FALSE) THEN Absent ELSE Len(task.plan.body),
                start |-> WebNowNumber(s), url |-> task.plan.urls[1], initiator |-> N("xmlhttprequest")]
      delay == WebState(got.s).netDelay
  IN IF Xhr(s, this).fetch # task.fetch THEN s ELSE IF WebState(got.s).isHeld THEN NetHold(s, got.s, task) ELSE IF delay = 0 THEN XhrGot(got.s, later) ELSE WebAddTimer(got.s, NumFromInt(delay), later).s
XhrLength(r) ==
  LET length == FetchGet(r.list, N("content-length"))
      values == FetchSplit(length, 1, 1, <<>>)
  IN IF length = Absent THEN 0 ELSE IF WebDigitsOf(values[1]) < 0 \/ (\E i \in DOMAIN values : values[i] # values[1]) THEN 0 ELSE WebDigitsOf(values[1])
\* The body counts as sent when the answer comes.
XhrSent(s, got) ==
  LET upload == Xhr(s, got.xhr).upload
      Tell(state, type) == IF Xhr(state, got.xhr).fetch # got.fetch THEN state ELSE WebFireProgress(state, upload, type, got.sent, got.sent)
      s1 == SetSlots(s, got.xhr, [isUploaded |-> TRUE])
  IN IF got.sent = Absent THEN s ELSE IF ~Xhr(s, got.xhr).isHeard THEN s1 ELSE Tell(Tell(Tell(s1, N("progress")), N("load")), N("loadend"))
XhrGot(s0, got) == IF Xhr(s0, got.xhr).fetch # got.fetch THEN s0 ELSE XhrAnswered(XhrSent(PerfFetch(s0, got), got), got)
XhrAnswered(s, got) ==
  LET this == got.xhr
      r == got.r
      s1 == XhrChanged(SetSlots(s, this, [response |-> r, state |-> 2, told |-> -1]), this)
      s2 == IF r.bytes \in {Absent, <<>>} THEN s1 ELSE XhrPart(s1, [xhr |-> this, fetch |-> got.fetch, bytes |-> r.bytes])
      parts == WebFold(LAMBDA state, part : WebAddTimer(state, NumFromInt(part.at), [kind |-> "xhrPart", xhr |-> this, fetch |-> got.fetch, bytes |-> part.bytes]).s, s2, r.rest.parts)
      ended == WebAddTimer(parts, NumFromInt(r.rest.end.at), [kind |-> "xhrEnd", xhr |-> this, fetch |-> got.fetch, isError |-> r.rest.end.kind = "error"]).s
  IN IF Xhr(s, this).fetch # got.fetch THEN s ELSE IF r.kind = "error" THEN XhrFail(s, this, N("error")) ELSE IF Xhr(s2, this).fetch # got.fetch THEN s2
     ELSE IF r.rest = Absent THEN XhrFinish(s2, this) ELSE IF r.rest.end.kind = "never" THEN parts ELSE ended
\* A part of a body, which tells the page at most each 50 ms.
XhrPart(s, part) ==
  LET this == part.xhr
      slots == Xhr(s, this)
      now == WebState(s).time
      bytes == slots.bytes \o part.bytes
      s1 == XhrChanged(SetSlots(s, this, [bytes |-> bytes, state |-> 3, told |-> now]), this)
  IN IF slots.fetch # part.fetch THEN s ELSE IF slots.told >= 0 /\ now - slots.told < 50 THEN SetSlots(s, this, [bytes |-> bytes])
     ELSE IF Xhr(s1, this).fetch # part.fetch THEN s1 ELSE WebFireProgress(s1, this, N("progress"), Len(bytes), XhrLength(slots.response))
XhrEnd(s, task) == IF Xhr(s, task.xhr).fetch # task.fetch THEN s ELSE IF task.isError THEN XhrFail(s, task.xhr, N("error")) ELSE XhrFinish(s, task.xhr)
\* Handles a response's end of body (§3.5.6).
XhrFinish(s, this) ==
  LET slots == Xhr(s, this)
      sent == Len(slots.bytes)
      total == XhrLength(slots.response)
      IsOn(state) == Xhr(state, this).response = slots.response
      s1 == IF slots.isSync THEN s ELSE WebFireProgress(s, this, N("progress"), sent, total)
      s2 == XhrChanged(SetSlots(s1, this, [state |-> 4, isSent |-> FALSE, fetch |-> 0]), this)
      s3 == IF Xhr(s2, this).state = 4 THEN WebFireProgress(s2, this, N("load"), sent, total) ELSE s2
  IN IF ~IsOn(s1) \/ Xhr(s1, this).fetch # slots.fetch THEN s1 ELSE IF Xhr(s3, this).state = 4 THEN WebFireProgress(s3, this, N("loadend"), sent, total) ELSE s3
\* The request error steps (§3.5.6) of an asynchronous request, for an event's type.
XhrFail(s, this, type) ==
  LET slots == Xhr(s, this)
      s1 == XhrChanged(SetSlots(s, this, [state |-> 4, isSent |-> FALSE, response |-> XhrNoResponse, bytes |-> <<>>, fetch |-> 0]), this)
      s2 == SetSlots(s1, this, [isUploaded |-> TRUE])
      s3 == IF slots.isUploaded \/ ~slots.isHeard THEN s2 ELSE WebFireProgress(WebFireProgress(s2, slots.upload, type, 0, 0), slots.upload, N("loadend"), 0, 0)
  IN WebFireProgress(WebFireProgress(s3, this, type, 0, 0), this, N("loadend"), 0, 0)
XMLHttpRequest_abort(s, this, a) ==
  LET slots == Xhr(s, this)
      s0 == IF slots.fetch = 0 THEN s ELSE NetGone(s, slots.response.rest)
      s1 == IF (slots.state = 1 /\ slots.isSent) \/ slots.state \in {2, 3} THEN XhrFail(s0, this, N("abort")) ELSE SetSlots(s, this, [fetch |-> 0])
  IN Ok(IF Xhr(s1, this).state = 4 THEN SetSlots(s1, this, [state |-> 0, response |-> XhrNoResponse]) ELSE s1, Undefined)

\* The response (§3.6).
XMLHttpRequest_get_responseURL(s, this) ==
  LET urls == Xhr(s, this).response.urls IN Ok(s, IF urls = <<>> THEN EmptyStr ELSE Str(WebWriteUrlWithout(urls[Len(urls)])))
XMLHttpRequest_get_status(s, this) == Ok(s, IntV(Xhr(s, this).response.status))
XMLHttpRequest_get_statusText(s, this) == Ok(s, Str(Xhr(s, this).response.text))
XMLHttpRequest_getResponseHeader(s, this, a) == LET value == FetchGet(Xhr(s, this).response.list, WebLower(a[1].value)) IN Ok(s, IF value = Absent THEN Null ELSE Str(value))
XMLHttpRequest_getAllResponseHeaders(s, this, a) ==
  LET list == Xhr(s, this).response.list
      names == SortCodeUnits({WebUpper(list[i][1]) : i \in DOMAIN list})
  IN Ok(s, Str(ConcatMap(names, LAMBDA name : WebLower(name) \o <<58, 32>> \o FetchGet(list, WebLower(name)) \o <<13, 10>>)))
XMLHttpRequest_overrideMimeType(s, this, a) ==
  LET mime == MimeParse(a[1].value) IN
  IF Xhr(s, this).state \in {3, 4} THEN WebThrow(s, "InvalidStateError") ELSE Ok(SetSlots(s, this, [mime |-> IF mime = Absent THEN MimeParse(N("application/octet-stream")) ELSE mime]), Undefined)
XMLHttpRequest_get_responseType(s, this) == Ok(s, Xhr(s, this).type)
XMLHttpRequest_set_responseType(s, this, v) ==
  LET slots == Xhr(s, this) IN
  IF slots.state \in {3, 4} THEN WebThrow(s, "InvalidStateError") ELSE IF slots.isSync /\ WebPage(s).worker = Absent THEN WebThrow(s, "InvalidAccessError") ELSE Ok(SetSlots(s, this, [type |-> v]), Undefined)
XhrOwnMime(slots) == LET mime == FetchMime(slots.response.list) IN IF mime = Absent THEN MimeParse(N("text/xml")) ELSE mime
XhrMime(slots) == IF slots.mime = Absent THEN XhrOwnMime(slots) ELSE slots.mime
XhrEncoding(slots) ==
  LET own == MimeParameter(XhrOwnMime(slots), N("charset"))
      label == IF slots.mime = Absent THEN own ELSE LET given == MimeParameter(slots.mime, N("charset")) IN IF given = Absent THEN own ELSE given
  IN IF label = Absent THEN Absent ELSE EncodingGet(label)
MimeIsXml(mime) == MimeEssence(mime) \in {N("text/xml"), N("application/xml")} \/ (Len(mime.subtype) > 4 /\ SubSeq(mime.subtype, Len(mime.subtype) - 3, Len(mime.subtype)) = N("+xml"))
\* The encoding that some octets of markup name, in an XML declaration or in a meta element, or Absent.
XhrDeclared(bytes, name) ==
  LET start == IF Len(bytes) > 1024 THEN SubSeq(bytes, 1, 1024) ELSE bytes
      at == FetchFind(WebLower(start), name, 1)
      equals == WebSkip(start, at + Len(name), MimeSpaces \cup {61})
      from == IF equals <= Len(start) THEN IF start[equals] \in {34, 39} THEN equals + 1 ELSE equals ELSE equals
      end == WebFirstOf(start, {34, 39, 59, 62, 32}, from)
  IN IF at = 0 THEN Absent ELSE EncodingGet(SubSeq(start, from, end - 1))
XhrText(s, this) ==
  LET slots == Xhr(s, this)
      isXml == slots.type = EmptyStr /\ MimeIsXml(XhrMime(slots)) /\ FetchStarts(slots.bytes, N("<?xml"))
      given == XhrEncoding(slots)
      charset == IF given = Absent /\ isXml THEN XhrDeclared(slots.bytes, N("encoding")) ELSE given
  IN IF slots.response.bytes = Absent THEN EmptyStr ELSE Str(EncodingText(slots.bytes, IF charset = Absent THEN "UTF-8" ELSE charset))
XhrIsText(slots) == slots.type \in {EmptyStr, SV("text")}
XMLHttpRequest_get_responseText(s, this) ==
  LET slots == Xhr(s, this) IN IF ~XhrIsText(slots) THEN WebThrow(s, "InvalidStateError") ELSE Ok(s, IF slots.state \notin {3, 4} THEN EmptyStr ELSE XhrText(s, this))
\* The document response, which the slot object keeps.
XhrDocument(s, this) ==
  LET slots == Xhr(s, this)
      mime == XhrMime(slots)
      isHtml == MimeEssence(mime) = N("text/html")
      given == XhrEncoding(slots)
      declared == IF given = Absent THEN XhrDeclared(slots.bytes, IF isHtml THEN N("charset") ELSE N("encoding")) ELSE given
      text == EncodingText(slots.bytes, IF declared = Absent THEN "UTF-8" ELSE declared)
      url == WebWriteUrl(slots.response.urls[Len(slots.response.urls)])
      doc == WebNewDocument(s, "Document", "html", N("text/html"), url)
      parsed == IF isHtml THEN [s |-> HtmlParse(HtmlNewParser(doc.s, doc.v, text)).s, v |-> doc.v] ELSE XmlDocument(s, text, MimeEssence(mime), url)
  IN IF slots.response.bytes = Absent \/ ~(isHtml \/ MimeIsXml(mime)) \/ (isHtml /\ slots.type = EmptyStr) THEN Ok(s, Null)
     ELSE Ok(SetSlots(parsed.s, this, [object |-> parsed.v]), parsed.v)
XMLHttpRequest_get_responseXML(s, this) ==
  LET slots == Xhr(s, this) IN
  IF slots.type \notin {EmptyStr, SV("document")} THEN WebThrow(s, "InvalidStateError") ELSE IF slots.state # 4 THEN Ok(s, Null) ELSE IF slots.object # Null THEN Ok(s, slots.object) ELSE XhrDocument(s, this)
XMLHttpRequest_get_response(s, this) ==
  LET slots == Xhr(s, this)
      parsed == JSONParse(s, BlobPackage(s, slots.bytes, "utf-8", <<>>, Absent).v, Undefined)
      made == CASE slots.type = SV("arraybuffer") -> BlobPackage(s, slots.bytes, "buffer", <<>>, Absent)
                [] slots.type = SV("blob") -> BlobMake(s, slots.bytes, MimeWrite(XhrMime(slots)))
                [] OTHER -> [s |-> parsed.s, v |-> IF IsAbrupt(parsed) THEN Null ELSE Val(parsed)]
  IN CASE XhrIsText(slots) -> Ok(s, IF slots.state \notin {3, 4} THEN EmptyStr ELSE XhrText(s, this))
       [] slots.state # 4 -> Ok(s, Null)
       [] slots.object # Null -> Ok(s, slots.object)
       [] slots.response.kind = "error" -> Ok(s, Null)
       [] slots.type = SV("document") -> XhrDocument(s, this)
       [] slots.type = SV("json") /\ slots.response.bytes = Absent -> Ok(s, Null)
       [] OTHER -> Ok(SetSlots(made.s, this, [object |-> made.v]), made.v)
