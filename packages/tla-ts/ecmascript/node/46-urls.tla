\* The url and encoding_binding bindings (node_url.cc, encoding_binding.cc).
NodeInvalidUrl(s, input, base) ==
  LET made == NodeError(s, "TypeError", N("ERR_INVALID_URL"), N("Invalid URL"))
      s1 == NodeSet(made.s, made.v, N("input"), Str(input))
  IN ThrowValue(IF base = Absent THEN s1 ELSE NodeSet(s1, made.v, N("base"), Str(base)), made.v)
NodeUrlTypes == <<<<N("http"), 0>>, <<N("https"), 2>>, <<N("ws"), 3>>, <<N("ftp"), 4>>, <<N("wss"), 5>>, <<N("file"), 6>>>>
\* Where the parts of a URL's text start and end (ada::url_components), in the array that the library reads, and the text.
NodeGiveUrl(s, url) ==
  LET href == WebWriteUrl(url)
      protocol == Len(url.scheme) + 1
      hasHost == url.host # Empty
      credentials == url.username # <<>> \/ url.password # <<>>
      userEnd == IF ~hasHost THEN protocol ELSE protocol + 2 + Len(url.username)
      hostStart == IF url.password # <<>> THEN userEnd + 1 + Len(url.password) ELSE userEnd
      hostEnd == IF ~hasHost THEN hostStart ELSE hostStart + (IF credentials THEN 1 ELSE 0) + Len(url.host)
      port == IF url.port = Empty THEN <<>> ELSE url.port
      path == hostEnd + (IF port = <<>> THEN 0 ELSE 1 + Len(port))
      isDotted == ~hasHost /\ ~url.isOpaque /\ FetchStarts(WebWritePath(url), <<47, 47>>)
      pathStart == IF isDotted THEN path + 2 ELSE path
      search == IF url.query = Empty THEN 0 - 1 ELSE pathStart + Len(WebWritePath(url))
      hash == IF url.fragment = Empty THEN 0 - 1 ELSE Len(href) - Len(url.fragment) - 1
      types == SelectSeq(NodeUrlTypes, LAMBDA pair : pair[1] = url.scheme)
      list == <<protocol, userEnd, hostStart, hostEnd, IF port = <<>> THEN 0 - 1 ELSE NumToInt(StrToNum(port)), pathStart, search, hash, IF types = <<>> THEN 1 ELSE types[1][2]>>
  IN Ok(NodeFillWith(s, NodeField(s, "url", N("urlComponents")), list), Str(href))
Node_url_parse(s, this, a) ==
  LET hasBase == IsString(Arg(a, 2))
      base == IF hasBase THEN WebParseUrl(WebScalars(a[2].value), Empty) ELSE [ok |-> TRUE, url |-> Empty]
      parsed == WebParseUrl(WebScalars(a[1].value), base.url)
      isOk == IF base.ok THEN parsed.ok ELSE FALSE
  IN IF isOk THEN NodeGiveUrl(s, parsed.url) ELSE IF Arg(a, 3) = True THEN NodeInvalidUrl(s, a[1].value, IF hasBase THEN a[2].value ELSE Absent) ELSE Ok(s, Undefined)
Node_url_canParse(s, this, a) ==
  LET base == IF IsString(Arg(a, 2)) THEN WebParseUrl(WebScalars(a[2].value), Empty) ELSE [ok |-> TRUE, url |-> Empty]
  IN Ok(s, Bool(IF base.ok THEN WebParseUrl(WebScalars(a[1].value), base.url).ok ELSE FALSE))
Node_url_getOrigin(s, this, a) ==
  LET parsed == WebParseUrl(WebScalars(a[1].value), Empty) IN IF parsed.ok THEN Ok(s, Str(WebWriteOrigin(parsed.url))) ELSE NodeThrow(s, "TypeError", N("ERR_INVALID_URL"), N("Invalid URL"))
NodePathEscapes == {0, 9, 10, 13, 32, 34, 35, 37, 63, 91, 92, 93, 94, 124, 126}
Node_url_pathToFileURL(s, this, a) ==
  LET isWindows == a[2] = True
      Escaped(unit) == IF isWindows /\ unit = 92 THEN <<47>> ELSE IF unit \in NodePathEscapes THEN <<37, HexDigit(unit \div 16), HexDigit(unit % 16)>> ELSE <<unit>>
      parsed == WebParseUrl(N("file://") \o ConcatMap(WebScalars(a[1].value), Escaped), Empty)
      hosted == IF isWindows /\ NodeIsGiven(a, 3) THEN WebSetUrlPart(parsed.url, "hostname", a[3].value) ELSE parsed.url
  IN IF parsed.ok THEN NodeGiveUrl(s, hosted) ELSE NodeInvalidUrl(s, a[1].value, Absent)
NodeUrlParts == <<"protocol", "host", "hostname", "port", "username", "password", "pathname", "search", "hash">>
Node_url_update(s, this, a) ==
  LET parsed == WebParseUrl(a[1].value, Empty)
      action == NodeInt(a[2])
      value == WebScalars(a[3].value)
      whole == WebParseUrl(value, Empty)
      part == NodeUrlParts[action + 1]
      query == IF value # <<>> THEN (IF value[1] = 63 THEN Tail(value) ELSE value) ELSE <<>>
  IN IF ~parsed.ok THEN Ok(s, False)
     ELSE IF action = 9 THEN (IF whole.ok THEN NodeGiveUrl(s, whole.url) ELSE Ok(s, False))
     ELSE IF part = "search" /\ value = <<>> THEN NodeGiveUrl(s, [parsed.url EXCEPT !.query = Empty])
     ELSE NodeGiveUrl(s, WebSetUrlPart(parsed.url, part, IF part = "search" THEN query ELSE value))
NodeDomainToUnicode(domain) ==
  LET labels == WebSplitOn(domain, 46)
      Shown(label) == LET decoded == IF FetchStarts(label, N("xn--")) THEN WebPunycodeDecode(WebFrom(label, 5)) ELSE Absent IN IF decoded = Absent THEN label ELSE CodePointsToUnits(decoded)
  IN JoinUnits([i \in DOMAIN labels |-> Shown(labels[i])], <<46>>)
NodeDomain(units) == LET set == WebSetUrlPart(WebParseUrl(N("ws://x"), Empty).url, "hostname", units) IN IF units = <<>> \/ (set.host = N("x") /\ WebLower(units) # N("x")) THEN <<>> ELSE set.host
Node_url_domainToASCII(s, this, a) == Ok(s, Str(NodeDomain(WebScalars(a[1].value))))
Node_url_domainToUnicode(s, this, a) == Ok(s, Str(NodeDomainToUnicode(NodeDomain(WebScalars(a[1].value)))))
Node_url_format(s, this, a) ==
  LET parsed == WebParseUrl(a[1].value, Empty)
      url == parsed.url
      bare == [url EXCEPT !.fragment = IF a[2] = True THEN @ ELSE Empty, !.query = IF a[4] = True THEN @ ELSE Empty, !.username = IF a[5] = True THEN @ ELSE <<>>, !.password = IF a[5] = True THEN @ ELSE <<>>]
      shown == IF a[3] = True /\ url.host # Empty THEN [bare EXCEPT !.host = NodeDomainToUnicode(@)] ELSE bare
  IN Ok(s, IF parsed.ok THEN Str(WebWriteUrl(shown)) ELSE a[1])
Node_encoding_binding_toASCII(s, this, a) == LET made == WebDomainToAscii(WebScalars(a[1].value)) IN Ok(s, Str(IF made = Absent THEN <<>> ELSE made))
Node_encoding_binding_toUnicode(s, this, a) == Ok(s, Str(NodeDomainToUnicode(WebScalars(a[1].value))))
Node_encoding_binding_encodeUtf8String(s, this, a) == LET made == StreamBytes(s, NodeBytesOf(a[1].value, NodeUtf8)) IN Ok(made.s, made.v)
Node_encoding_binding_encodeInto(s, this, a) ==
  LET space == NodeLengthOf(s, a[2])
      bytes == NodeFit(NodeBytesOf(a[1].value, NodeUtf8), NodeUtf8, space)
      results == NodeField(s, "encoding_binding", N("encodeIntoResults"))
  IN Ok(NodeFillWith(NodePutBytes(s, a[2], 0, bytes), results, <<Len(WebUtf8Decode(bytes)), Len(bytes)>>), Undefined)
Node_encoding_binding_decodeUTF8(s, this, a) ==
  LET bytes == WebSourceBytes(s, a[1])
      units == WebUtf8Decode(bytes)
      isMarked == Len(bytes) >= 3 /\ (IF Len(bytes) >= 3 THEN SubSeq(bytes, 1, 3) = <<239, 187, 191>> ELSE FALSE)
  IN IF Arg(a, 3) = True /\ WebUtf8Encode(units) # bytes THEN NodeThrow(s, "TypeError", N("ERR_ENCODING_INVALID_ENCODED_DATA"), N("The encoded data was not valid for encoding utf-8"))
     ELSE Ok(s, Str(IF isMarked /\ Arg(a, 2) # True THEN Tail(units) ELSE units))
