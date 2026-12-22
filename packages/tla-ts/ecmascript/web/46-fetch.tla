\* Fetch, https://fetch.spec.whatwg.org, of the resources that the page's host has. Each is [type,
\* text, code], where a script has a number as its code and no text. WebResource gives Absent for a URL without one. A compiled page overrides it.
WebResource(url) == Absent
\* The host serves files, so a URL's query makes no difference.
WebResourceOf(url) == IF url.scheme = N("data") THEN WebDataResource(WebWriteUrlWithout(url)) ELSE WebResource(WebWriteUrlWithout([url EXCEPT !.query = Empty]))
\* A data: URL's resource (Fetch §6), whose code is 0 since the host didn't compile it.
WebDataResource(units) ==
  LET commas == {i \in DOMAIN units : units[i] = 44}
      comma == CHOOSE i \in commas : \A j \in commas : i <= j
      type == WebStrip(SubSeq(units, 6, comma - 1))
      ending == WebLower(WebStrip(SubSeq(type, Len(type) - 5, Len(type))))
      isBase64 == Len(type) >= 6 /\ ending = N("base64")
      bytes == WebPercentDecode(SubSeq(units, comma + 1, Len(units)))
      decoded == IF isBase64 THEN WebBase64Decode(bytes) ELSE bytes
      bare == IF isBase64 THEN WebStrip(SubSeq(type, 1, Len(type) - 6)) ELSE type
      mime == IF isBase64 /\ bare # <<>> THEN SubSeq(bare, 1, Len(bare) - 1) ELSE bare
  IN IF commas = {} THEN Absent ELSE IF decoded = Absent THEN Absent
     ELSE [type |-> WebLower(WebSplitOn(IF mime = <<>> \/ mime[1] = 59 THEN N("text/plain") \o mime ELSE mime, 59)[1]), status |-> 200, text |-> WebUtf8Decode(decoded), bytes |-> decoded, code |-> 0]
Window_fetch(s, this, a) ==
  LET cap == NewPromiseCapability(s, Intrinsic(s, "Promise"))
      url == WebEncodingParse(s, WebPage(s).document, a[1].value)
      task == [kind |-> "fetched", capability |-> Val(cap), url |-> url.url]
  IN IF "type" \notin DOMAIN a[1] \/ a[1].type # "string" \/ DOMAIN a[2] # {} THEN WebStopWhere("a fetch with a Request or options")
     ELSE IF ~url.ok \/ WebHasCredentials(url.url) THEN WebPromise(ThrowTypeError(s))
     ELSE IF url.url.scheme \notin {N("http"), N("https")} \/ WebWriteOrigin(url.url) # WebWriteOrigin(WebOriginUrl(s)) THEN WebStopWhere("a fetch from another origin")
     ELSE Ok(WebAddTimer(cap.s, NumFromInt(0), task).s, Val(cap).promise)
WebFetched(s, task) ==
  LET resource == WebResourceOf(task.url)
      response == WebAlloc(s, "Response", [url |-> WebWriteUrlWithout(task.url), status |-> resource.status, text |-> resource.text, isUsed |-> FALSE])
  IN IF resource = Absent THEN WebStopWhere("a fetch of a resource that the page's host doesn't have")
     ELSE IF resource.text = Absent THEN WebStopWhere("a fetch of a script's text")
     ELSE WebLeaveScript(Call(WebEnterScript(response.s), task.capability.resolve, Undefined, <<response.v>>)).s

Response_get_type(s, this) == Ok(s, SV("basic"))
Response_get_url(s, this) == Ok(s, Str(O(s, this).slots.url))
Response_get_redirected(s, this) == Ok(s, False)
Response_get_status(s, this) == Ok(s, IntV(O(s, this).slots.status))
Response_get_ok(s, this) == Ok(s, Bool(O(s, this).slots.status \in 200..299))
Response_get_statusText(s, this) == Ok(s, IF O(s, this).slots.status = 404 THEN SV("Not Found") ELSE SV("OK"))
Body_get_bodyUsed(s, this) == Ok(s, Bool(O(s, this).slots.isUsed))
WebConsumeBody(s, this) ==
  IF O(s, this).slots.isUsed THEN ThrowTypeError(s) ELSE Ok(SetSlots(s, this, [isUsed |-> TRUE]), Str(WebDropPrefix(O(s, this).slots.text, 65279)))
Body_text(s, this, a) == LET text == WebConsumeBody(s, this) IN IF IsAbrupt(text) THEN text ELSE WebResolved(text.s, Val(text))
Body_json(s, this, a) ==
  LET text == WebConsumeBody(s, this) IN IF IsAbrupt(text) THEN text ELSE
  LET value == JSONParse(text.s, Val(text), Undefined) IN IF IsAbrupt(value) THEN value ELSE WebResolved(value.s, Val(value))
