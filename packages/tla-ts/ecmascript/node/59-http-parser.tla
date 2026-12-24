\* The states of llhttp 9.5.0 (src/llhttp/http.ts and url.ts), by their names there. A parser is a record of llhttp's properties and of the
\* binding's Parser: node is the state that comes next, word what a state has matched of a word, span the open span and from its start.
LlhLower(c) == IF c \in 65..90 THEN c + 32 ELSE c
LlhAlpha == 65..90 \cup 97..122
LlhAlphanum == LlhAlpha \cup 48..57
LlhUserinfo == LlhAlphanum \cup {45, 95, 46, 33, 126, 42, 39, 40, 41, 37, 59, 58, 38, 61, 43, 36, 44}
LlhUrlChars == (33..126) \ {35, 63}
LlhToken == LlhAlphanum \cup {33, 35, 36, 37, 38, 39, 42, 43, 45, 46, 94, 95, 96, 124, 126}
LlhHeaderChars == {9} \cup 32..126 \cup 128..255
LlhRelaxedChars == (1..255) \ {10, 13}
LlhConnectionChars == LlhHeaderChars \ {44}
LlhQuotedText == LlhHeaderChars \ {34, 92}
\* The methods in the order of their numbers, which start at 0.
LlhMethodNames ==
  <<N("DELETE"), N("GET"), N("HEAD"), N("POST"), N("PUT"), N("CONNECT"), N("OPTIONS"), N("TRACE"), N("COPY"), N("LOCK"), N("MKCOL"), N("MOVE"), N("PROPFIND"), N("PROPPATCH"), N("SEARCH"),
    N("UNLOCK"), N("BIND"), N("REBIND"), N("UNBIND"), N("ACL"), N("REPORT"), N("MKACTIVITY"), N("CHECKOUT"), N("MERGE"), N("M-SEARCH"), N("NOTIFY"), N("SUBSCRIBE"), N("UNSUBSCRIBE"),
    N("PATCH"), N("PURGE"), N("MKCALENDAR"), N("LINK"), N("UNLINK"), N("SOURCE"), N("PRI"), N("DESCRIBE"), N("ANNOUNCE"), N("SETUP"), N("PLAY"), N("PAUSE"), N("TEARDOWN"), N("GET_PARAMETER"),
    N("SET_PARAMETER"), N("REDIRECT"), N("RECORD"), N("FLUSH"), N("QUERY")>>
LlhMethodWords == Range(LlhMethodNames)
LlhMethodOf(word) == (CHOOSE i \in DOMAIN LlhMethodNames : LlhMethodNames[i] = word) - 1
LlhRtspMethods == {1, 3, 6} \cup 35..45
LlhHttpMethods == 0..34 \cup {46}
LlhSpecialHeaders ==
  {<<N("connection"), "connection">>, <<N("content-length"), "contentLength">>, <<N("proxy-connection"), "connection">>, <<N("transfer-encoding"), "transferEncoding">>, <<N("upgrade"), "upgrade">>}
LlhHeaderWords == {header[1] : header \in LlhSpecialHeaders}
LlhLargest == BNSub(BNPow2(64), <<1>>)
LlhNew(type, lenient) ==
  [node |-> "start", word |-> <<>>, span |-> "", from |-> 1, type |-> type, method |-> 0, major |-> 0, minor |-> 0, headerState |-> "", lenient |-> lenient, isUpgrade |-> FALSE, finish |-> "safe",
   flags |-> {}, status |-> 0, length |-> <<>>, error |-> "", reason |-> <<>>, errorAt |-> 0, after |-> "", run |-> 0, spanRun |-> 0]

\* What a state does: the parser after it, the next octet to read, and act, which is a callback, "end" for the end of the open span at last, or "".
LlhGo(h, i, node) == [h |-> [h EXCEPT !.node = node], i |-> i, act |-> "", last |-> i]
LlhFail(h, i, error, reason) == [h |-> [h EXCEPT !.node = "error", !.error = error, !.reason = reason, !.errorAt = i - 1], i |-> i, act |-> "", last |-> i]
LlhStart(h, i, span, node) == LlhGo([h EXCEPT !.span = span, !.from = i, !.spanRun = h.run], i, node)
LlhCall(h, i, act, node) == [h |-> [h EXCEPT !.node = node], i |-> i, act |-> act, last |-> i]
\* Ends the open span before the octets that a state skips.
LlhEnd(step, last) == [step EXCEPT !.act = "end", !.last = last]
LlhWait(h, i) == [h |-> h, i |-> i, act |-> "wait", last |-> i]
\* Follows words through the data as a trie: [kind, word, i], where i is the octet that no word goes on with.
LlhFollow(words, word, data, i, isFolded) ==
  LET more == {one \in words : Len(one) > Len(word) /\ SubSeq(one, 1, Len(word)) = word}
      next == Append(word, IF isFolded THEN LlhLower(data[i]) ELSE data[i])
  IN IF more = {} THEN [kind |-> "found", word |-> word, i |-> i] ELSE IF i > Len(data) THEN [kind |-> "wait", word |-> word, i |-> i]
     ELSE IF \E one \in more : SubSeq(one, 1, Len(word) + 1) = next THEN LlhFollow(words, next, data, i + 1, isFolded)
     ELSE [kind |-> IF word \in words THEN "found" ELSE "missed", word |-> word, i |-> i]
LlhMatch(words, word, data, i) == LlhFollow(words, word, data, i, FALSE)
LlhMatchFolded(words, word, data, i) == LlhFollow(words, word, data, i, TRUE)
LlhSetHeaderFlags(h) ==
  CASE h.headerState = "keepAlive" -> [h EXCEPT !.flags = @ \cup {"keepAlive"}, !.headerState = "connection"]
    [] h.headerState = "close" -> [h EXCEPT !.flags = @ \cup {"close"}, !.headerState = "connection"]
    [] h.headerState = "connectionUpgrade" -> [h EXCEPT !.flags = @ \cup {"connectionUpgrade"}, !.headerState = "connection"]
    [] h.headerState = "chunked" -> [h EXCEPT !.flags = @ \cup {"chunked"}]
    [] OTHER -> h
LlhIsVersion(h) == "version" \in h.lenient \/ <<h.major, h.minor>> \in {<<0, 9>>, <<1, 0>>, <<1, 1>>, <<2, 0>>}
\* llhttp__before_headers_complete, and then the callback of the headers.
LlhHeadersCompleted(h, i) ==
  LlhCall([h EXCEPT !.isUpgrade = IF {"upgrade", "connectionUpgrade"} \subseteq h.flags THEN h.type = 1 \/ h.status = 101 ELSE h.method = 5], i, "headersComplete", "headers_done")
LlhTrailed(h, i) == IF "trailing" \in h.flags THEN LlhCall(h, i, "chunkComplete", "message_done") ELSE LlhHeadersCompleted(h, i)
LlhNeedsEof(h) ==
  ~(h.type = 1 \/ h.status \div 100 = 1 \/ h.status \in {204, 304} \/ "skipBody" \in h.flags) /\ (("transferEncoding" \in h.flags /\ "chunked" \notin h.flags) \/ h.flags \cap {"chunked", "contentLength"} = {})
LlhKeepsAlive(h) == (IF h.major > 0 /\ h.minor > 0 THEN "close" \notin h.flags ELSE "keepAlive" \in h.flags) /\ ~LlhNeedsEof(h)
\* llhttp__after_headers_complete
LlhAfterHeaders(h, i) ==
  LET hasBody == "chunked" \in h.flags \/ h.length # <<>>
      Finish(node) == LlhCall(h, i, "messageComplete", node)
  IN IF (h.isUpgrade /\ (h.method = 5 \/ "skipBody" \in h.flags \/ ~hasBody)) \/ (h.type = 2 /\ h.status = 101) THEN Finish("upgrade_pause")
     ELSE IF h.type = 2 /\ h.status = 100 THEN Finish("cleanup") ELSE IF "skipBody" \in h.flags \/ (h.type = 2 /\ h.status \in {102, 103, 204, 304}) THEN Finish("cleanup")
     ELSE IF "chunked" \in h.flags THEN LlhGo(h, i, "chunk_size_start")
     ELSE IF "transferEncoding" \in h.flags THEN IF h.type = 1 /\ h.lenient \cap {"chunkedLength", "transferEncoding"} = {} THEN LlhFail(h, i, "HPE_INVALID_TRANSFER_ENCODING", N("Request has invalid `Transfer-Encoding`")) ELSE LlhGo([h EXCEPT !.finish = "safeWithCallback"], i, "body_identity_eof")
     ELSE IF "contentLength" \notin h.flags THEN IF LlhNeedsEof(h) THEN LlhGo([h EXCEPT !.finish = "safeWithCallback"], i, "body_identity_eof") ELSE Finish("cleanup")
     ELSE IF h.length = <<>> THEN Finish("cleanup") ELSE LlhGo(h, i, "body_identity")
LlhMulAdd(h, base, digit) == [h EXCEPT !.length = BNAdd(BNMulSmall(@, base), BNFromInt(digit))]
LlhHexValue(c) == IF c \in 48..57 THEN c - 48 ELSE IF c \in 65..70 THEN c - 55 ELSE IF c \in 97..102 THEN c - 87 ELSE 0 - 1
LlhBare(h) == "optionalCRBeforeLF" \in h.lenient
LlhNoLf(h) == "optionalLFAfterCR" \in h.lenient
LlhForbidChunked(h, i, node) ==
  IF h.type = 1 /\ "transferEncoding" \notin h.lenient THEN LlhEnd(LlhFail(h, i + 1, "HPE_INVALID_TRANSFER_ENCODING", N("Invalid `Transfer-Encoding` header value")), i) ELSE LlhGo(h, i, node)

\* The states that take no octet.
LlhEmptyStates == {"after_start", "headers_done", "chunk_size_start", "chunk_size_almost_done_lf", "chunk_complete", "message_done", "cleanup", "restart", "upgrade_pause", "body_length"}
LlhEmpty(h, data, i) ==
  CASE h.node = "after_start" -> LlhCall([h EXCEPT !.finish = "unsafe"], i, "messageBegin", IF h.type = 1 THEN "start_req" ELSE IF h.type = 2 THEN "start_res" ELSE "start_req_or_res")
    [] h.node = "headers_done" -> LlhAfterHeaders(h, i)
    [] h.node = "chunk_size_start" -> LlhGo([h EXCEPT !.length = <<>>], i, "chunk_size_digit")
    [] h.node = "chunk_size_almost_done_lf" -> IF h.length = <<>> THEN LlhCall([h EXCEPT !.flags = @ \cup {"trailing"}], i, "chunkHeader", "header_field_start") ELSE LlhCall(h, i, "chunkHeader", "chunk_data")
    [] h.node = "chunk_complete" -> LlhCall(h, i, "chunkComplete", "chunk_size_start")
    [] h.node = "message_done" -> LlhCall(h, i, "messageComplete", "after_message")
    [] h.node = "cleanup" ->
         LET ended == [h EXCEPT !.finish = "safe", !.flags = {}]
         IN IF LlhKeepsAlive(h) THEN LlhGo([ended EXCEPT !.length = <<>>], i, "restart") ELSE LlhGo(ended, i, IF "keepAlive" \in h.lenient THEN "restart" ELSE "closed")
    [] h.node = "restart" -> LlhGo([h EXCEPT !.finish = "safe"], i, "start")
    [] h.node = "upgrade_pause" -> LET step == LlhFail(h, i, "HPE_PAUSED_UPGRADE", N("Pause on CONNECT/Upgrade")) IN [step EXCEPT !.h.after = "cleanup"]
    [] h.node = "body_length" ->
         LET left == Len(data) - i + 1
         IN IF BNCompare(h.length, BNFromInt(left)) > 0 THEN LlhWait([h EXCEPT !.length = BNSub(@, BNFromInt(left))], Len(data) + 1)
            ELSE LET end == i + BNToInt(h.length) IN LlhEnd(LlhGo([h EXCEPT !.length = <<>>], end, IF "chunked" \in h.flags THEN "chunk_data_almost_done" ELSE "message_done"), end)

\* The states of the line that starts a message.
LlhLine(h, data, i) ==
  LET c == data[i]
      Digit(field, node) == IF c \in 48..57 THEN LlhGo([h EXCEPT ![field] = c - 48], i + 1, node) ELSE LlhFail(h, i, "HPE_INVALID_VERSION", IF field = "major" THEN N("Invalid major version") ELSE N("Invalid minor version"))
      Dot(node) == IF c = 46 THEN LlhGo(h, i + 1, node) ELSE LlhFail(h, i, "HPE_INVALID_VERSION", N("Expected dot"))
      Minor(node) == LET step == Digit("minor", node) IN IF step.h.node = "error" \/ LlhIsVersion(step.h) THEN step ELSE LlhFail(step.h, i + 1, "HPE_INVALID_VERSION", N("Invalid HTTP version"))
      Status(node) == IF c \in 48..57 THEN LlhGo([h EXCEPT !.status = @ * 10 + c - 48], i + 1, node) ELSE LlhFail(h, i, "HPE_INVALID_STATUS", N("Invalid status code"))
      expected == N("Expected HTTP/, RTSP/ or ICE/")
      protocol == LlhMatch({N("HTTP"), N("RTSP"), N("ICE")}, h.word, data, i)
      method == LlhMatch(LlhMethodWords, h.word, data, i)
      either == LlhMatch({N("HEAD"), N("HTTP/")}, h.word, data, i)
      preface == LlhMatch({<<13, 10, 13, 10, 83, 77, 13, 10, 13, 10>>}, h.word, data, i)
      clean == [h EXCEPT !.word = <<>>]
      Held(match) == LlhWait([h EXCEPT !.word = match.word], match.i)
  IN CASE h.node = "start" -> IF c \in {10, 13} THEN LlhGo(h, i + 1, "start") ELSE LlhGo(h, i, "after_start")
       [] h.node = "start_req_or_res" -> IF c = 72 THEN LlhGo(h, i, "req_or_res_method") ELSE LlhGo([h EXCEPT !.type = 1], i, "start_req")
       [] h.node = "req_or_res_method" ->
            IF either.kind = "wait" THEN Held(either) ELSE IF either.kind = "missed" THEN LlhFail(clean, either.i, "HPE_INVALID_CONSTANT", N("Invalid word encountered"))
            ELSE IF either.word = N("HEAD") THEN LlhGo([clean EXCEPT !.type = 1, !.method = 2], either.i, "req_first_space_before_url") ELSE LlhGo([clean EXCEPT !.type = 2], either.i, "res_http_major")
       [] h.node = "start_res" ->
            IF protocol.kind = "wait" THEN Held(protocol) ELSE IF protocol.kind = "missed" THEN LlhFail(clean, protocol.i, "HPE_INVALID_CONSTANT", expected) ELSE LlhGo(clean, protocol.i, "res_after_protocol")
       [] h.node = "res_after_protocol" -> IF c = 47 THEN LlhGo(h, i + 1, "res_http_major") ELSE LlhFail(h, i, "HPE_INVALID_CONSTANT", expected)
       [] h.node = "res_http_major" -> Digit("major", "res_http_dot")
       [] h.node = "res_http_dot" -> Dot("res_http_minor")
       [] h.node = "res_http_minor" -> Minor("res_after_version")
       [] h.node = "res_after_version" -> IF c = 32 THEN LlhGo([h EXCEPT !.status = 0], i + 1, "res_status_code_digit_1") ELSE LlhFail(h, i, "HPE_INVALID_VERSION", N("Expected space after version"))
       [] h.node = "res_status_code_digit_1" -> Status("res_status_code_digit_2")
       [] h.node = "res_status_code_digit_2" -> Status("res_status_code_digit_3")
       [] h.node = "res_status_code_digit_3" -> Status("res_status_code_otherwise")
       [] h.node = "res_status_code_otherwise" ->
            IF c = 32 THEN LlhGo(h, i + 1, "res_status_start") ELSE IF c = 13 THEN LlhGo(h, i + 1, "res_line_almost_done") ELSE IF c = 10 /\ LlhBare(h) THEN LlhGo(h, i + 1, "headers_start")
            ELSE LlhFail(h, IF c = 10 THEN i + 1 ELSE i, "HPE_INVALID_STATUS", N("Invalid response status"))
       [] h.node = "res_status_start" -> LlhStart(h, i, "status", "res_status")
       [] h.node = "res_status" ->
            LET end == WebFind(data, {10, 13}, i)
            IN IF end > Len(data) THEN LlhWait(h, end) ELSE IF data[end] = 13 THEN LlhEnd(LlhGo(h, end + 1, "res_line_almost_done"), end)
               ELSE LlhEnd(IF LlhBare(h) THEN LlhGo(h, end + 1, "headers_start") ELSE LlhFail(h, end + 1, "HPE_CR_EXPECTED", N("Missing expected CR after response line")), end)
       [] h.node = "res_line_almost_done" -> IF c = 10 THEN LlhGo(h, i + 1, "headers_start") ELSE IF LlhNoLf(h) THEN LlhGo(h, i, "headers_start") ELSE LlhFail(h, i, "HPE_STRICT", N("Expected LF after CR"))
       [] h.node = "start_req" ->
            IF method.kind = "wait" THEN Held(method) ELSE IF method.kind = "missed" THEN LlhFail(clean, method.i, "HPE_INVALID_METHOD", N("Invalid method encountered"))
            ELSE LlhGo([clean EXCEPT !.method = LlhMethodOf(method.word)], method.i, "req_first_space_before_url")
       [] h.node = "req_first_space_before_url" -> IF c = 32 THEN LlhGo(h, i + 1, "req_spaces_before_url") ELSE LlhFail(h, i, "HPE_INVALID_METHOD", N("Expected space after method"))
       [] h.node = "req_spaces_before_url" -> IF c = 32 THEN LlhGo(h, i + 1, "req_spaces_before_url") ELSE LlhGo(h, i, IF h.method = 5 THEN "url_entry_connect" ELSE "url_entry_normal")
       [] h.node = "req_http_start" -> IF c = 32 THEN LlhGo(h, i + 1, "req_http_start") ELSE LlhGo(h, i, "req_after_http_start")
       [] h.node = "req_after_http_start" ->
            IF protocol.kind = "wait" THEN Held(protocol) ELSE IF protocol.kind = "missed" THEN LlhFail(clean, protocol.i, "HPE_INVALID_CONSTANT", expected)
            ELSE IF protocol.word = N("HTTP") THEN IF h.method \in LlhHttpMethods THEN LlhGo(clean, protocol.i, "req_after_protocol") ELSE LlhFail(clean, protocol.i, "HPE_INVALID_CONSTANT", N("Invalid method for HTTP/x.x request"))
            ELSE IF protocol.word = N("RTSP") THEN IF h.method \in LlhRtspMethods THEN LlhGo(clean, protocol.i, "req_after_protocol") ELSE LlhFail(clean, protocol.i, "HPE_INVALID_CONSTANT", N("Invalid method for RTSP/x.x request"))
            ELSE IF h.method = 33 THEN LlhGo(clean, protocol.i, "req_after_protocol") ELSE LlhFail(clean, protocol.i, "HPE_INVALID_CONSTANT", N("Expected SOURCE method for ICE/x.x request"))
       [] h.node = "req_after_protocol" -> IF c = 47 THEN LlhGo(h, i + 1, "req_http_major") ELSE LlhFail(h, i, "HPE_INVALID_CONSTANT", expected)
       [] h.node = "req_http_major" -> Digit("major", "req_http_dot")
       [] h.node = "req_http_dot" -> Dot("req_http_minor")
       [] h.node = "req_http_minor" -> Minor(IF h.method = 34 THEN "req_pri_upgrade" ELSE "req_http_complete")
       [] h.node = "req_http_complete" ->
            IF c = 13 \/ (c = 10 /\ LlhBare(h)) THEN LlhGo(h, i + 1, "req_http_complete_crlf") ELSE LlhFail(h, IF c = 10 THEN i + 1 ELSE i, "HPE_INVALID_VERSION", N("Expected CRLF after version"))
       [] h.node = "req_http_complete_crlf" -> IF c = 10 THEN LlhGo(h, i + 1, "headers_start") ELSE IF LlhNoLf(h) THEN LlhGo(h, i, "headers_start") ELSE LlhFail(h, i, "HPE_STRICT", N("Expected CRLF after version"))
       [] h.node = "req_pri_upgrade" ->
            IF preface.kind = "wait" THEN Held(preface) ELSE IF preface.kind = "found" THEN LlhFail(clean, preface.i, "HPE_PAUSED_H2_UPGRADE", N("Pause on PRI/Upgrade"))
            ELSE LlhFail(clean, preface.i, "HPE_INVALID_VERSION", N("Expected HTTP/2 Connection Preface"))
LlhLineStates ==
  {"start", "start_req_or_res", "req_or_res_method", "start_res", "res_after_protocol", "res_http_major", "res_http_dot", "res_http_minor", "res_after_version", "res_status_code_digit_1", "res_status_code_digit_2",
   "res_status_code_digit_3", "res_status_code_otherwise", "res_status_start", "res_status", "res_line_almost_done", "start_req", "req_first_space_before_url", "req_spaces_before_url", "req_http_start",
   "req_after_http_start", "req_after_protocol", "req_http_major", "req_http_dot", "req_http_minor", "req_http_complete", "req_http_complete_crlf", "req_pri_upgrade"}

\* The states of a request's target.
LlhUrl(h, data, i) ==
  LET c == data[i]
      Bad(at, reason) == LlhFail(h, at, "HPE_INVALID_URL", reason)
      invalid == Bad(i + 1, N("Invalid characters in url"))
      Leave(at) == LlhEnd(LlhGo(h, at, IF data[at] = 32 THEN "url_skip_to_http" ELSE IF data[at] = 13 THEN "url_skip_lf_to_http09" ELSE "url_skip_to_http09"), at)
      end == WebSkip(data, i, LlhUrlChars)
      Old(at) == LlhGo([h EXCEPT !.major = 0, !.minor = 9], at, "headers_start")
  IN IF c \in {9, 12} /\ h.word = <<>> THEN invalid
     ELSE CASE h.node = "url_entry_normal" -> LlhStart(h, i, "url", "url_start")
            [] h.node = "url_entry_connect" -> LlhStart(h, i, "url", "url_server")
            [] h.node = "url_start" -> IF c \in {42, 47} THEN LlhGo(h, i + 1, "url_path") ELSE IF c \in LlhAlpha THEN LlhGo(h, i, "url_schema") ELSE IF c \in {10, 13, 32} THEN invalid ELSE Bad(i, N("Unexpected start char in url"))
            [] h.node = "url_schema" ->
                 IF c \in LlhAlpha THEN LlhGo(h, i + 1, "url_schema") ELSE IF c = 58 THEN LlhGo(h, i + 1, "url_schema_delim") ELSE IF c \in {10, 13, 32} THEN invalid ELSE Bad(i, N("Unexpected char in url schema"))
            [] h.node = "url_schema_delim" ->
                 LET match == LlhMatch({<<47, 47>>}, h.word, data, i)
                     clean == [h EXCEPT !.word = <<>>]
                 IN IF h.word = <<>> /\ c \in {10, 13, 32} THEN invalid ELSE IF match.kind = "wait" THEN LlhWait([h EXCEPT !.word = match.word], match.i)
                    ELSE IF match.kind = "found" THEN LlhGo(clean, match.i, "url_server") ELSE LlhFail(clean, match.i, "HPE_INVALID_URL", N("Unexpected char in url schema"))
            [] h.node \in {"url_server", "url_server_with_at"} ->
                 IF c = 47 THEN LlhGo(h, i + 1, "url_path") ELSE IF c = 63 THEN LlhGo(h, i + 1, "url_query") ELSE IF c \in LlhUserinfo \cup {91, 93} THEN LlhGo(h, i + 1, "url_server")
                 ELSE IF c = 64 THEN IF h.node = "url_server" THEN LlhGo(h, i + 1, "url_server_with_at") ELSE Bad(i + 1, N("Double @ in url"))
                 ELSE IF c \in {10, 13, 32} THEN Leave(i) ELSE Bad(i, N("Unexpected char in url server"))
            [] h.node = "url_path" -> IF end > Len(data) THEN LlhWait(h, end) ELSE LlhGo(h, end, "url_query_or_fragment")
            [] h.node = "url_query_or_fragment" ->
                 IF c = 63 THEN LlhGo(h, i + 1, "url_query") ELSE IF c = 35 THEN LlhGo(h, i + 1, "url_fragment") ELSE IF c \in {10, 13, 32} THEN Leave(i) ELSE Bad(i, N("Invalid char in url path"))
            [] h.node = "url_query" ->
                 IF end > Len(data) THEN LlhWait(h, end) ELSE IF data[end] = 63 THEN LlhGo(h, end + 1, "url_query") ELSE IF data[end] = 35 THEN LlhGo(h, end + 1, "url_fragment")
                 ELSE IF data[end] \in {10, 13, 32} THEN Leave(end) ELSE IF data[end] \in {9, 12} THEN Bad(end + 1, N("Invalid characters in url")) ELSE Bad(end, N("Invalid char in url query"))
            [] h.node = "url_fragment" ->
                 IF end > Len(data) THEN LlhWait(h, end) ELSE IF data[end] \in {35, 63} THEN LlhGo(h, end + 1, "url_fragment")
                 ELSE IF data[end] \in {10, 13, 32} THEN Leave(end) ELSE IF data[end] \in {9, 12} THEN Bad(end + 1, N("Invalid characters in url")) ELSE Bad(end, N("Invalid char in url fragment start"))
            [] h.node = "url_skip_to_http" -> LlhGo(h, i + 1, "url_to_http")
            [] h.node = "url_skip_to_http09" -> LlhGo(h, i + 1, "url_to_http_09_bare_lf")
            [] h.node = "url_skip_lf_to_http09" ->
                 LET match == LlhMatch({<<13, 10>>}, h.word, data, i)
                     clean == [h EXCEPT !.word = <<>>]
                 IN IF match.kind = "wait" THEN LlhWait([h EXCEPT !.word = match.word], match.i) ELSE IF match.kind = "found" THEN LlhGo(clean, match.i, "url_to_http_09") ELSE LlhFail(clean, match.i, "HPE_INVALID_URL", N("Expected CRLF"))
            [] h.node = "url_to_http" -> LlhGo(h, i, "req_http_start")
            [] h.node = "url_to_http_09" -> Old(i)
            [] h.node = "url_to_http_09_bare_lf" -> IF LlhBare(h) THEN Old(i) ELSE LlhFail(h, i, "HPE_CR_EXPECTED", N("Missing expected CR after request line"))
LlhUrlStates ==
  {"url_entry_normal", "url_entry_connect", "url_start", "url_schema", "url_schema_delim", "url_server", "url_server_with_at", "url_path", "url_query_or_fragment", "url_query", "url_fragment", "url_skip_to_http",
   "url_skip_to_http09", "url_skip_lf_to_http09", "url_to_http", "url_to_http_09", "url_to_http_09_bare_lf"}

\* The states of a header's name.
LlhField(h, data, i) ==
  LET c == data[i]
      Bad(at, reason) == LlhFail(h, at, "HPE_INVALID_HEADER_TOKEN", reason)
      general == [h EXCEPT !.headerState = "", !.word = <<>>]
      Complete ==
        IF h.headerState = "transferEncoding" /\ "contentLength" \in h.flags /\ "chunkedLength" \notin h.lenient THEN LlhFail(h, i + 1, "HPE_INVALID_TRANSFER_ENCODING", N("Transfer-Encoding can't be present with Content-Length"))
        ELSE IF h.headerState = "contentLength" /\ "transferEncoding" \in h.flags /\ "chunkedLength" \notin h.lenient THEN LlhFail(h, i + 1, "HPE_INVALID_CONTENT_LENGTH", N("Content-Length can't be present with Transfer-Encoding"))
        ELSE LlhGo(h, i + 1, "header_value_discard_ws")
  IN CASE h.node = "headers_start" -> IF c # 32 THEN LlhGo(h, i, "header_field_start") ELSE IF "headers" \in h.lenient THEN LlhGo(h, i + 1, "header_field_start") ELSE LlhFail(h, i + 1, "HPE_UNEXPECTED_SPACE", N("Unexpected space after start line"))
       [] h.node = "header_field_start" ->
            IF c = 13 THEN LlhGo(h, i + 1, "headers_almost_done") ELSE IF c = 10 THEN IF LlhBare(h) THEN LlhTrailed(h, i + 1) ELSE Bad(i + 1, N("Invalid header field char"))
            ELSE IF c = 58 THEN Bad(i, N("Invalid header token")) ELSE LlhStart(h, i, "field", "header_field")
       [] h.node = "header_field" ->
            LET match == LlhMatchFolded(LlhHeaderWords, h.word, data, i)
            IN IF match.kind = "wait" THEN LlhWait([h EXCEPT !.word = match.word], match.i) ELSE IF match.kind = "missed" THEN LlhGo(general, match.i, "header_field_general")
               ELSE LlhGo([general EXCEPT !.headerState = (CHOOSE header \in LlhSpecialHeaders : header[1] = match.word)[2]], match.i, "header_field_colon")
       [] h.node = "header_field_colon" ->
            IF c = 32 THEN IF "headers" \in h.lenient THEN LlhGo(h, i, "header_field_colon_discard_ws") ELSE LlhEnd(Bad(i + 1, N("Invalid header field char")), i)
            ELSE IF c = 58 THEN LlhEnd(Complete, i) ELSE LlhGo(general, i, "header_field_general")
       [] h.node = "header_field_colon_discard_ws" -> IF c = 32 THEN LlhGo(h, i + 1, "header_field_colon_discard_ws") ELSE LlhGo(h, i, "header_field_colon")
       [] h.node = "header_field_general" -> LET end == WebSkip(data, i, LlhToken) IN IF end > Len(data) THEN LlhWait(h, end) ELSE LlhGo(h, end, "header_field_general_otherwise")
       [] h.node = "header_field_general_otherwise" -> IF c = 58 THEN LlhEnd(Complete, i) ELSE Bad(i, N("Invalid header token"))
       [] h.node = "headers_almost_done" -> IF c = 10 THEN LlhTrailed(h, i + 1) ELSE IF LlhNoLf(h) THEN LlhTrailed(h, i) ELSE LlhFail(h, i, "HPE_STRICT", N("Expected LF after headers"))
LlhFieldStates == {"headers_start", "header_field_start", "header_field", "header_field_colon", "header_field_colon_discard_ws", "header_field_general", "header_field_general_otherwise", "headers_almost_done"}

\* The states of a header's value.
LlhValue(h, data, i) ==
  LET c == data[i]
      isBlank == c \in {9, 32}
      Bad(at, reason) == LlhFail(h, at, "HPE_INVALID_HEADER_TOKEN", reason)
      isLoose == "headers" \in h.lenient
      general == [h EXCEPT !.headerState = "", !.word = <<>>]
      Chunked(state) == LlhGo([state EXCEPT !.flags = (@ \cup {"transferEncoding"}) \ {"chunked"}], i, "header_value_te_chunked")
      Listed(ws, Otherwise(_)) ==
        IF c = 44 THEN LlhGo(LlhSetHeaderFlags(h), i + 1, "header_value_connection") ELSE IF isBlank THEN LlhGo(h, i + 1, ws) ELSE IF c \in {10, 13} THEN LlhGo(h, i, "header_value_otherwise")
        ELSE LlhGo(Otherwise(h), i, "header_value_connection_token")
      Number(at, reason) == LlhEnd(LlhFail(h, at, "HPE_INVALID_CONTENT_LENGTH", reason), at)
  IN CASE h.node = "header_value_discard_ws" ->
            IF isBlank THEN LlhGo(h, i + 1, "header_value_discard_ws") ELSE IF c = 13 THEN LlhGo(h, i + 1, "header_value_discard_ws_almost_done")
            ELSE IF c = 10 THEN IF LlhBare(h) THEN LlhGo(h, i + 1, "header_value_discard_lws") ELSE Bad(i + 1, N("Invalid header value char")) ELSE LlhStart(h, i, "value", "header_value_start")
       [] h.node = "header_value_discard_ws_almost_done" -> IF c = 10 THEN LlhGo(h, i + 1, "header_value_discard_lws") ELSE IF isLoose THEN LlhGo(h, i, "header_value_discard_lws") ELSE LlhFail(h, i, "HPE_STRICT", N("Expected LF after CR"))
       [] h.node = "header_value_discard_lws" ->
            IF isBlank THEN IF isLoose THEN LlhGo(h, i + 1, "header_value_discard_ws") ELSE Bad(i + 1, N("Invalid header value char"))
            ELSE IF h.headerState = "contentLength" THEN LlhFail(h, i, "HPE_INVALID_CONTENT_LENGTH", N("Empty Content-Length")) ELSE IF h.headerState = "transferEncoding" THEN LlhFail(h, i, "HPE_INVALID_TRANSFER_ENCODING", N("Empty Transfer-Encoding"))
            ELSE LlhEnd(LlhStart(LlhSetHeaderFlags(h), i, "value", "header_field_start"), i)
       [] h.node = "header_value_start" ->
            CASE h.headerState = "upgrade" -> LlhGo([general EXCEPT !.flags = @ \cup {"upgrade"}], i, "header_value")
              [] h.headerState = "transferEncoding" -> LET step == Chunked(h) IN IF "chunked" \in h.flags THEN LET forbidden == LlhForbidChunked(h, i, "") IN IF forbidden.h.node = "error" THEN forbidden ELSE step ELSE step
              [] h.headerState = "contentLength" -> IF "contentLength" \in h.flags THEN LlhFail(h, i, "HPE_UNEXPECTED_CONTENT_LENGTH", N("Duplicate Content-Length")) ELSE LlhGo(h, i, "header_value_content_length")
              [] h.headerState = "connection" -> LlhGo(h, i, "header_value_connection")
              [] OTHER -> LlhGo(h, i, "header_value")
       [] h.node = "header_value_te_chunked" ->
            LET match == LlhMatchFolded({N("chunked")}, h.word, data, i)
                clean == [h EXCEPT !.word = <<>>]
            IN IF match.kind = "wait" THEN LlhWait([h EXCEPT !.word = match.word], match.i) ELSE LlhGo(clean, match.i, IF match.kind = "found" THEN "header_value_te_chunked_last" ELSE "header_value_te_token")
       [] h.node = "header_value_te_chunked_last" ->
            IF isBlank THEN LlhGo(h, i + 1, "header_value_te_chunked_last") ELSE IF c \in {10, 13} THEN LlhGo([h EXCEPT !.headerState = "chunked"], i, "header_value_otherwise")
            ELSE IF c = 44 THEN LlhForbidChunked(h, i, "header_value_te_chunked") ELSE LlhGo(h, i, "header_value_te_token")
       [] h.node = "header_value_te_token" -> IF c = 44 THEN LlhGo(h, i + 1, "header_value_te_token_ows") ELSE IF c \in LlhConnectionChars THEN LlhGo(h, i + 1, "header_value_te_token") ELSE LlhGo(general, i, "header_value")
       [] h.node = "header_value_te_token_ows" -> IF isBlank THEN LlhGo(h, i + 1, "header_value_te_token_ows") ELSE LlhGo(h, i, "header_value_te_chunked")
       [] h.node = "header_value_content_length" ->
            LET added == LlhMulAdd(h, 10, c - 48)
            IN IF c \notin 48..57 THEN LlhGo(h, i, "header_value_content_length_ws") ELSE IF BNCompare(added.length, LlhLargest) > 0 THEN Number(i + 1, N("Content-Length overflow")) ELSE LlhGo(added, i + 1, "header_value_content_length")
       [] h.node = "header_value_content_length_ws" ->
            IF isBlank THEN LlhGo(h, i + 1, "header_value_content_length_ws") ELSE IF c \in {10, 13} THEN LlhGo([h EXCEPT !.flags = @ \cup {"contentLength"}], i, "header_value_otherwise") ELSE Number(i, N("Invalid character in Content-Length"))
       [] h.node = "header_value_connection" ->
            LET match == LlhMatchFolded({N("close"), N("upgrade"), N("keep-alive")}, h.word, data, i)
                clean == [h EXCEPT !.word = <<>>]
            IN IF h.word = <<>> /\ isBlank THEN LlhGo(h, i + 1, "header_value_connection") ELSE IF match.kind = "wait" THEN LlhWait([h EXCEPT !.word = match.word], match.i)
               ELSE IF match.kind = "missed" THEN LlhGo(clean, match.i, "header_value_connection_token") ELSE IF match.word = N("close") THEN LlhGo([clean EXCEPT !.headerState = "close"], match.i, "header_value_connection_close")
               ELSE LlhGo([clean EXCEPT !.headerState = IF match.word = N("upgrade") THEN "connectionUpgrade" ELSE "keepAlive"], match.i, "header_value_connection_ws")
       [] h.node = "header_value_connection_close" -> Listed("header_value_connection_close_ws", LAMBDA state : [state EXCEPT !.headerState = ""])
       [] h.node = "header_value_connection_close_ws" -> Listed("header_value_connection_close_ws", LlhSetHeaderFlags)
       [] h.node = "header_value_connection_ws" -> Listed("header_value_connection_ws", LAMBDA state : [state EXCEPT !.headerState = ""])
       [] h.node = "header_value_connection_token" ->
            LET end == WebSkip(data, i, LlhConnectionChars) IN IF end > Len(data) THEN LlhWait(h, end) ELSE IF data[end] = 44 THEN LlhGo(h, end + 1, "header_value_connection") ELSE LlhGo(h, end, "header_value_otherwise")
       [] h.node = "header_value" -> LET end == WebSkip(data, i, LlhHeaderChars) IN IF end > Len(data) THEN LlhWait(h, end) ELSE LlhGo(h, end, "header_value_otherwise")
       [] h.node = "header_value_otherwise" ->
            IF c = 13 THEN LlhEnd(LlhGo(h, i + 1, "header_value_almost_done"), i)
            ELSE IF c = 10 THEN LlhEnd(IF LlhBare(h) THEN LlhGo(h, i, "header_value_almost_done") ELSE LlhFail(h, i, "HPE_CR_EXPECTED", N("Missing expected CR after header value")), i)
            ELSE IF isLoose THEN LlhGo(h, i, "header_value_lenient") ELSE IF "headerValueRelaxed" \in h.lenient THEN LlhGo(h, i, "header_value_relaxed") ELSE LlhEnd(Bad(i, N("Invalid header value char")), i)
       [] h.node = "header_value_lenient" ->
            LET end == WebFind(data, {10, 13}, i) IN IF end > Len(data) THEN LlhWait(h, end) ELSE LlhEnd(LlhGo(h, IF data[end] = 13 THEN end + 1 ELSE end, "header_value_almost_done"), end)
       [] h.node = "header_value_relaxed" -> IF c \in LlhRelaxedChars THEN LlhGo(h, i + 1, "header_value") ELSE LlhEnd(Bad(i, N("Invalid header value char")), i)
       [] h.node = "header_value_almost_done" -> IF c = 10 THEN LlhGo(h, i + 1, "header_value_lws") ELSE LlhFail(h, i, "HPE_LF_EXPECTED", N("Missing expected LF after header value"))
       [] h.node = "header_value_lws" ->
            IF ~isBlank THEN LlhGo(LlhSetHeaderFlags(h), i, "header_field_start") ELSE IF ~isLoose THEN Bad(i, N("Unexpected whitespace after header value"))
            ELSE LlhStart(IF h.headerState = "chunked" THEN general ELSE h, i, "value", "header_value_start")
LlhValueStates ==
  {"header_value_discard_ws", "header_value_discard_ws_almost_done", "header_value_discard_lws", "header_value_start", "header_value_te_chunked", "header_value_te_chunked_last", "header_value_te_token",
   "header_value_te_token_ows", "header_value_content_length", "header_value_content_length_ws", "header_value_connection", "header_value_connection_close", "header_value_connection_close_ws",
   "header_value_connection_ws", "header_value_connection_token", "header_value", "header_value_otherwise", "header_value_lenient", "header_value_relaxed", "header_value_almost_done", "header_value_lws"}

\* The states of a body.
LlhBody(h, data, i) ==
  LET c == data[i]
      Strict(at, reason) == LlhFail(h, at, "HPE_STRICT", reason)
      Size(at) == LlhFail(h, at, "HPE_INVALID_CHUNK_SIZE", N("Invalid character in chunk size"))
      Bare(at, node, reason) == IF LlhBare(h) THEN LlhGo(h, at, node) ELSE LlhFail(h, at, "HPE_CR_EXPECTED", reason)
      \* The end of a chunk extension's name or value.
      Extended(end, bare, invalid) ==
        CASE data[end] = 59 -> LlhEnd(LlhGo(h, end + 1, "chunk_extensions"), end) [] data[end] = 13 -> LlhEnd(LlhGo(h, end + 1, "chunk_size_almost_done"), end)
          [] data[end] = 10 -> LlhEnd(Bare(end, "chunk_size_almost_done", bare), end) [] OTHER -> LlhEnd(Strict(end + 1, invalid), end)
  IN CASE h.node \in {"body_identity", "chunk_data"} -> LlhStart(h, i, "body", "body_length")
       [] h.node = "body_identity_eof" -> LlhStart(h, i, "body", "eof")
       [] h.node = "eof" -> LlhWait(h, Len(data) + 1)
       [] h.node \in {"chunk_size_digit", "chunk_size"} ->
            LET digit == LlhHexValue(c)
                added == LlhMulAdd(h, 16, digit)
            IN IF digit < 0 THEN IF h.node = "chunk_size" THEN LlhGo(h, i, "chunk_size_otherwise") ELSE Size(i)
               ELSE IF BNCompare(added.length, LlhLargest) > 0 THEN LlhFail(h, i + 1, "HPE_INVALID_CHUNK_SIZE", N("Chunk size overflow")) ELSE LlhGo(added, i + 1, "chunk_size")
       [] h.node = "chunk_size_otherwise" ->
            IF c \in {9, 32} THEN IF "spacesAfterChunkSize" \in h.lenient THEN LlhGo(h, i + 1, "chunk_size_otherwise") ELSE Size(i + 1)
            ELSE IF c = 13 THEN LlhGo(h, i + 1, "chunk_size_almost_done") ELSE IF c = 10 THEN Bare(i + 1, "chunk_size_almost_done", N("Missing expected CR after chunk size")) ELSE IF c = 59 THEN LlhGo(h, i + 1, "chunk_extensions") ELSE Size(i)
       [] h.node = "chunk_extensions" -> IF c \in {13, 32} THEN Strict(i + 1, N("Invalid character in chunk extensions")) ELSE LlhStart(h, i, "extension", "chunk_extension_name")
       [] h.node = "chunk_extension_name" ->
            LET end == WebSkip(data, i, LlhToken)
            IN IF end > Len(data) THEN LlhWait(h, end) ELSE IF data[end] = 61 THEN LlhEnd(LlhGo(h, end + 1, "chunk_extension_value_start"), end)
               ELSE Extended(end, N("Missing expected CR after chunk extension name"), N("Invalid character in chunk extensions name"))
       [] h.node = "chunk_extension_value_start" -> LlhStart(h, i, "extension", "chunk_extension_value")
       [] h.node = "chunk_extension_value" ->
            LET end == WebSkip(data, i, LlhToken)
            IN IF end > Len(data) THEN LlhWait(h, end) ELSE IF data[end] = 34 THEN LlhGo(h, end + 1, "chunk_extension_quoted_value")
               ELSE Extended(end, N("Missing expected CR after chunk extension value"), N("Invalid character in chunk extensions value"))
       [] h.node = "chunk_extension_quoted_value" ->
            LET end == WebSkip(data, i, LlhQuotedText)
            IN IF end > Len(data) THEN LlhWait(h, end) ELSE IF data[end] = 34 THEN LlhEnd(LlhGo(h, end + 1, "chunk_extension_quoted_value_done"), end + 1)
               ELSE IF data[end] = 92 THEN LlhGo(h, end + 1, "chunk_extension_quoted_value_quoted_pair") ELSE LlhEnd(Strict(end + 1, N("Invalid character in chunk extensions quoted value")), end)
       [] h.node = "chunk_extension_quoted_value_quoted_pair" ->
            IF c \in LlhHeaderChars THEN LlhGo(h, i + 1, "chunk_extension_quoted_value") ELSE LlhEnd(Strict(i + 1, N("Invalid quoted-pair in chunk extensions quoted value")), i)
       [] h.node = "chunk_extension_quoted_value_done" ->
            IF c = 59 THEN LlhGo(h, i + 1, "chunk_extensions") ELSE IF c = 13 THEN LlhGo(h, i + 1, "chunk_size_almost_done") ELSE IF c = 10 THEN Bare(i, "chunk_size_almost_done", N("Missing expected CR after chunk extension value"))
            ELSE Strict(i, N("Invalid character in chunk extensions quote value"))
       [] h.node = "chunk_size_almost_done" -> IF c = 10 THEN LlhGo(h, i + 1, "chunk_size_almost_done_lf") ELSE IF LlhNoLf(h) THEN LlhGo(h, i, "chunk_size_almost_done_lf") ELSE Strict(i, N("Expected LF after chunk size"))
       [] h.node = "chunk_data_almost_done" ->
            LET match == LlhMatch({<<13, 10>>, <<10>>}, h.word, data, i)
                clean == [h EXCEPT !.word = <<>>]
            IN IF match.kind = "wait" THEN LlhWait([h EXCEPT !.word = match.word], match.i) ELSE IF match.word = <<13, 10>> \/ (match.word = <<10>> /\ LlhBare(h)) THEN LlhGo(clean, match.i, "chunk_complete")
               ELSE IF match.word = <<10>> THEN LlhFail(clean, match.i, "HPE_CR_EXPECTED", N("Missing expected CR after chunk data")) ELSE IF "optionalCRLFAfterChunk" \in h.lenient THEN LlhGo(clean, match.i, "chunk_complete")
               ELSE LlhFail(clean, match.i, "HPE_STRICT", N("Expected LF after chunk data"))
       [] h.node = "closed" ->
            IF c \in {10, 13} THEN LlhGo(h, i + 1, "closed") ELSE IF "dataAfterClose" \in h.lenient THEN LlhGo(h, i + 1, "closed") ELSE LlhFail(h, i + 1, "HPE_CLOSED_CONNECTION", N("Data after `Connection: close`"))
LlhStep(h, data, i) ==
  IF h.node = "after_message" THEN LlhGo(h, i, IF h.isUpgrade THEN "upgrade_pause" ELSE "cleanup")
  ELSE IF h.node \in LlhEmptyStates THEN LlhEmpty(h, data, i)
  ELSE IF i > Len(data) THEN LlhWait(h, i)
  ELSE IF h.node \in LlhLineStates THEN LlhLine(h, data, i) ELSE IF h.node \in LlhUrlStates THEN LlhUrl(h, data, i) ELSE IF h.node \in LlhFieldStates THEN LlhField(h, data, i)
  ELSE IF h.node \in LlhValueStates THEN LlhValue(h, data, i) ELSE LlhBody(h, data, i)

\* The http_parser binding (node_http_parser.cc). The slot http has the record of llhttp with these fields: fields and values, the headers so far,
\* url, message, hasFlushed, isNested, which tells that the program's code called the parser, thrown, a list with the exception of a callback,
\* isFreed, nread, extended, limit, pairs, pairLimit, which is below 0 until it is read, isDone, hasData, startedAt, list, body and buffer.
LlhParserStart ==
  [fields |-> <<>>, values |-> <<>>, url |-> <<>>, message |-> <<>>, hasFlushed |-> FALSE, isNested |-> TRUE, thrown |-> <<>>, isFreed |-> FALSE, nread |-> 0, extended |-> 0, limit |-> 0, pairs |-> 0,
   pairLimit |-> 0 - 1, isDone |-> FALSE, hasData |-> FALSE, startedAt |-> Absent, list |-> Absent, body |-> <<>>, buffer |-> <<>>, stream |-> Absent] @@ LlhNew(0, {})
LlhOf(s, v) == Slots(s, v).http
LlhPut(s, v, fields) == SetSlots(s, v, [http |-> fields @@ LlhOf(s, v)])
\* Calls one of a parser's functions: [s, v, isFailed]. The ticks of a quiet call wait for the next one.
LlhCallBack(s, v, callback, args, isQuiet) ==
  LET slots == Slots(s, v)
      inner == NodeEnterCall(s, v, v, callback, args, slots.asyncId, slots.triggerId, slots.frame)
      nested == [NodeDeepen(NodePopAsync(inner.s, slots.asyncId), 0 - 1) EXCEPT !.contextFrame = s.contextFrame]
      told == NodeCallTold(IF isQuiet THEN NodeDeepen(s, 1) ELSE s, v, v, callback, args, slots.asyncId, slots.triggerId, slots.frame)
      after == IF isQuiet /\ ~IsExiting(told.s) THEN NodeDeepen(told.s, 0 - 1) ELSE told.s
  IN IF slots.http.isNested
     THEN IF IsExiting(inner.s) THEN [s |-> inner.s, v |-> Undefined, isFailed |-> TRUE]
          ELSE IF IsAbrupt(inner) THEN [s |-> LlhPut(nested, v, [thrown |-> <<inner.c.value>>]), v |-> Undefined, isFailed |-> TRUE] ELSE [s |-> nested, v |-> Val(inner), isFailed |-> FALSE]
     ELSE IF IsAbrupt(told) THEN [s |-> after, v |-> Undefined, isFailed |-> TRUE] ELSE [s |-> after, v |-> Val(told), isFailed |-> Val(told) = Empty]
LlhFunction(s, v, index) == Val(Get(s, v, Str(IntUnits(index))))
LlhTrim(units) == IF units = <<>> THEN units ELSE IF units[Len(units)] \in {9, 32} THEN LlhTrim(SubSeq(units, 1, Len(units) - 1)) ELSE units
LlhHeaders(s, h) == CreateArrayFromList(s, ConcatMap([i \in DOMAIN h.values |-> i], LAMBDA i : <<Str(h.fields[i]), Str(LlhTrim(h.values[i]))>>))
LlhFlush(s, v) ==
  LET callback == LlhFunction(s, v, 1)
      list == LlhHeaders(s, LlhOf(s, v))
      told == LlhCallBack(list.s, v, callback, <<Val(list), Str(LlhOf(s, v).url)>>, FALSE)
  IN IF ~IsCallable(s, callback) THEN s ELSE IF IsExiting(told.s) THEN told.s ELSE LlhPut(told.s, v, [url |-> <<>>, hasFlushed |-> TRUE])
LlhFlushBody(s, v) ==
  LET h == LlhOf(s, v)
      callback == LlhFunction(s, v, 3)
      s1 == LlhPut(s, v, [body |-> <<>>])
      buffer == NodeBuffer(s1, h.body)
      told == LlhCallBack(buffer.s, v, callback, <<buffer.v>>, FALSE)
  IN IF h.body = <<>> THEN [s |-> s, isFailed |-> FALSE] ELSE IF h.thrown # <<>> \/ ~IsCallable(s, callback) THEN [s |-> s1, isFailed |-> FALSE] ELSE [s |-> told.s, isFailed |-> told.isFailed]
LlhNoFault == [error |-> "", reason |-> <<>>]
LlhTold(s, fault) == [s |-> s, fault |-> fault]
LlhOverflow == [error |-> "HPE_HEADER_OVERFLOW", reason |-> N("Header overflow")]
LlhAnyFault == [error |-> "HPE_USER", reason |-> <<>>]
\* The binding's on_url, on_status, on_header_field, on_header_value, on_chunk_extension and on_body.
LlhTellSpan(s, v, span, units) ==
  LET h == LlhOf(s, v)
      nread == h.nread + Len(units)
      s1 == LlhPut(s, v, [nread |-> nread])
      isNew == Len(h.fields) = Len(h.values)
      given == IF span = "field" /\ isNew /\ h.type = 1 /\ h.pairLimit < 0 THEN Get(s1, v, SV("maxHeaderPairs")) ELSE Ok(s1, Undefined)
      asked == Val(given)
      pairLimit == IF h.pairLimit >= 0 THEN h.pairLimit ELSE IF asked.type = "number" THEN IF NumLess(PosZero, asked.value) THEN NumToSmallInt(asked.value) ELSE 0 ELSE 0
      counted == IF isNew /\ h.type = 1 THEN LlhPut(given.s, v, [pairs |-> h.pairs + 2, pairLimit |-> pairLimit]) ELSE s1
      room == IF Len(h.fields) = 31 THEN LET flushed == LlhFlush(counted, v) IN IF IsExiting(flushed) THEN flushed ELSE LlhPut(flushed, v, [fields |-> <<>>, values |-> <<>>]) ELSE counted
      Append1(list) == [list EXCEPT ![Len(list)] = @ \o units]
      extended == h.extended + Len(units)
      flushed == LlhFlushBody(s, v)
  IN CASE span = "body" ->
            IF units = <<>> THEN LlhTold(s, LlhNoFault) ELSE IF Len(h.body) + Len(units) <= 65536 THEN LlhTold(LlhPut(s, v, [body |-> h.body \o units]), LlhNoFault)
            ELSE IF flushed.isFailed THEN LlhTold(flushed.s, [error |-> "HPE_JS_EXCEPTION", reason |-> N("JS Exception")]) ELSE LlhTold(LlhPut(flushed.s, v, [body |-> units]), LlhNoFault)
       [] span = "extension" -> LlhTold(LlhPut(s, v, [extended |-> extended]), IF extended > 16384 THEN [error |-> "HPE_CHUNK_EXTENSIONS_OVERFLOW", reason |-> N("Chunk extensions overflow")] ELSE LlhNoFault)
       [] nread >= h.limit -> LlhTold(s1, LlhOverflow)
       [] span = "url" -> LlhTold(LlhPut(s1, v, [url |-> h.url \o units]), LlhNoFault)
       [] span = "status" -> LlhTold(LlhPut(s1, v, [message |-> h.message \o units]), LlhNoFault)
       [] span = "field" ->
            IF ~isNew THEN LlhTold(LlhPut(s1, v, [fields |-> Append1(h.fields)]), LlhNoFault) ELSE IF IsAbrupt(given) THEN LlhTold(LlhPut(given.s, v, [thrown |-> <<given.c.value>>]), LlhAnyFault) ELSE IF h.type = 1 /\ pairLimit > 0 /\ h.pairs + 2 > pairLimit THEN LlhTold(counted, LlhOverflow)
            ELSE IF IsExiting(room) THEN LlhTold(room, LlhAnyFault) ELSE LlhTold(LlhPut(room, v, [fields |-> Append(LlhOf(room, v).fields, units)]), LlhNoFault)
       [] span = "value" -> LlhTold(LlhPut(s1, v, [values |-> IF isNew THEN Append1(h.values) ELSE Append(h.values, units)]), LlhNoFault)
\* The binding's callbacks between the spans: [s, fault], and code, which on_headers_complete returns.
LlhTell(s, v, act) ==
  LET h == LlhOf(s, v)
      Fault(error, name) == [error |-> error, reason |-> N("`") \o name \o N("` callback error")]
      Listen(state, Change(_)) == IF h.list = Absent THEN state ELSE SetSlots(state, h.list, [active |-> Change(Slots(state, h.list).active)])
      Without(list) == SelectSeq(list, LAMBDA one : one # v)
      begun ==
        Listen(LlhPut(s, v, [fields |-> <<>>, values |-> <<>>, isDone |-> FALSE, extended |-> 0, hasData |-> TRUE, startedAt |-> NodeNow(s), url |-> <<>>, message |-> <<>>, pairLimit |-> 0 - 1]),
               LAMBDA list : Append(Without(list), v))
      onBegin == LlhFunction(begun, v, 0)
      sized == LlhPut(s, v, [isDone |-> TRUE, nread |-> 0])
      onHeaders == LlhFunction(sized, v, 2)
      list == LlhHeaders(sized, h)
      ready == IF h.hasFlushed THEN LlhFlush(sized, v) ELSE list.s
      cleared == LlhPut(ready, v, [fields |-> <<>>, values |-> <<>>, pairs |-> 0, pairLimit |-> 0 - 1])
      args ==
        <<IntV(h.major), IntV(h.minor), IF h.hasFlushed THEN Undefined ELSE Val(list), IF h.type = 1 THEN IntV(h.method) ELSE Undefined, IF h.type = 1 /\ ~h.hasFlushed THEN Str(h.url) ELSE Undefined,
          IF h.type = 2 THEN IntV(h.status) ELSE Undefined, IF h.type = 2 THEN Str(h.message) ELSE Undefined, Bool(h.isUpgrade), Bool(LlhKeepsAlive(h))>>
      told == LlhCallBack(cleared, v, onHeaders, args, TRUE)
      number == ToIntegerOrInfinity(told.s, told.v)
      code == IF IsAbrupt(number) THEN 0 - 1 ELSE NumToSmallInt(Val(number).value)
      flushed == LlhFlushBody(s, v)
      ended == LlhPut(Listen(flushed.s, Without), v, [startedAt |-> Absent])
      trailed == IF h.fields # <<>> THEN LlhFlush(ended, v) ELSE ended
      onComplete == LlhFunction(trailed, v, 4)
      completed == LlhCallBack(LlhPut(trailed, v, [pairs |-> 0]), v, onComplete, <<>>, TRUE)
      complete == Fault("HPE_CB_MESSAGE_COMPLETE", N("on_message_complete"))
  IN CASE h.isFreed -> [s |-> s, fault |-> LlhNoFault, code |-> 0]
       [] act = "messageBegin" -> [s |-> IF IsCallable(begun, onBegin) THEN LlhCallBack(begun, v, onBegin, <<>>, TRUE).s ELSE begun, fault |-> LlhNoFault, code |-> 0]
       [] act = "headersComplete" ->
            IF ~IsCallable(s, onHeaders) THEN [s |-> sized, fault |-> LlhNoFault, code |-> 0] ELSE IF IsExiting(cleared) THEN [s |-> cleared, fault |-> LlhAnyFault, code |-> 0]
            ELSE IF told.isFailed \/ code \notin 0..2 THEN [s |-> told.s, fault |-> [error |-> "HPE_CB_HEADERS_COMPLETE", reason |-> N("User callback error")], code |-> 0]
            ELSE [s |-> told.s, fault |-> LlhNoFault, code |-> code]
       [] act = "messageComplete" ->
            IF flushed.isFailed \/ IsExiting(flushed.s) THEN [s |-> flushed.s, fault |-> complete, code |-> 0] ELSE IF IsExiting(trailed) THEN [s |-> trailed, fault |-> complete, code |-> 0]
            ELSE IF ~IsCallable(trailed, onComplete) THEN [s |-> LlhPut(trailed, v, [pairs |-> 0]), fault |-> LlhNoFault, code |-> 0]
            ELSE [s |-> completed.s, fault |-> IF completed.isFailed THEN complete ELSE LlhNoFault, code |-> 0]
       [] act = "chunkHeader" -> [s |-> LlhPut(s, v, [nread |-> 0, extended |-> 0]), fault |-> LlhNoFault, code |-> 0]
       [] act = "chunkComplete" -> [s |-> LlhPut(s, v, [nread |-> 0]), fault |-> LlhNoFault, code |-> 0]
LlhSpan(s, v, span, units) ==
  LET h == LlhOf(s, v)
      told == LlhTellSpan(s, v, span, units)
  IN IF h.isFreed THEN LlhTold(s, LlhNoFault) ELSE IF h.spanRun # h.run THEN LlhTold(s, [error |-> "HPE_REENTRANT_EXECUTE", reason |-> N("Parser re-entered in the middle of data")]) ELSE told
\* llhttp__internal_execute: the state and the error that stopped it, or "".
LlhRun(s, v, h, data, i) ==
  LET step == LlhStep(h, data, i)
      Stop(state, fault, at) == [s |-> LlhPut(state, v, [node |-> "error", error |-> fault.error, reason |-> fault.reason, errorAt |-> at]), error |-> fault.error]
      held == LlhPut(s, v, step.h)
      left == LlhSpan(held, v, h.span, SubSeq(data, h.from, Len(data)))
      isEnd == step.act = "end"
      ready == LlhPut(s, v, IF isEnd THEN [step.h EXCEPT !.span = ""] ELSE step.h)
      told == IF isEnd THEN LlhSpan(ready, v, step.h.span, SubSeq(data, step.h.from, step.last - 1)) @@ [code |-> 0] ELSE LlhTell(ready, v, step.act)
      after == LlhOf(told.s, v)
      next == [after EXCEPT !.node = step.h.node, !.flags = IF told.code = 0 THEN @ ELSE @ \cup {"skipBody"}, !.isUpgrade = @ \/ told.code = 2]
  IN IF step.act = "" THEN IF step.h.node = "error" THEN [s |-> held, error |-> step.h.error] ELSE LlhRun(s, v, step.h, data, step.i)
     ELSE IF step.act = "wait" THEN IF h.span = "" THEN [s |-> held, error |-> ""] ELSE IF IsExiting(left.s) THEN [s |-> left.s, error |-> "HPE_USER"] ELSE IF left.fault.error = "" THEN [s |-> left.s, error |-> ""] ELSE Stop(left.s, left.fault, Len(data))
     ELSE IF IsExiting(told.s) THEN [s |-> told.s, error |-> "HPE_USER"] ELSE IF told.fault.error # "" THEN Stop(told.s, told.fault, step.i - 1)
     ELSE IF next.node = "error" THEN [s |-> LlhPut(told.s, v, next), error |-> next.error] ELSE LlhRun(told.s, v, next, data, step.i)
LlhFinish(s, v) ==
  LET h == LlhOf(s, v)
      told == LlhTell(s, v, "messageComplete")
  IN IF h.error # "" \/ h.finish = "safe" THEN [s |-> s, error |-> ""]
     ELSE IF h.finish = "unsafe" THEN [s |-> LlhPut(s, v, [reason |-> N("Invalid EOF state")]), error |-> "HPE_INVALID_EOF_STATE"] ELSE [s |-> told.s, error |-> told.fault.error]
\* Parser::Execute, as a completion that is Empty after an exception that the process's handlers took. The data of finish is Absent.
LlhExecute(s, v, data, isNested) ==
  LET outer == LlhOf(s, v)
      h == [outer EXCEPT !.isNested = isNested, !.thrown = <<>>, !.buffer = IF data = Absent THEN <<>> ELSE data, !.run = NodeState(s).parses + 1, !.from = 1, !.spanRun = NodeState(s).parses + 1]
      s1 == LlhPut(SetNode(s, [parses |-> NodeState(s).parses + 1]), v, h)
      run == IF data = Absent THEN LlhFinish(s1, v) ELSE IF h.error # "" THEN [s |-> s1, error |-> h.error] ELSE LlhRun(s1, v, h, data, 1)
      flushed == LlhFlushBody(run.s, v)
      ended == LlhOf(flushed.s, v)
      isPaused == run.error = "HPE_PAUSED_UPGRADE"
      error == IF isPaused THEN "" ELSE run.error
      back == [run |-> outer.run, isNested |-> outer.isNested, thrown |-> <<>>, buffer |-> outer.buffer]
      s2 == LlhPut(flushed.s, v, IF isPaused THEN back @@ [error |-> "", node |-> ended.after] ELSE back)
      count == IF run.error # "" THEN ended.errorAt ELSE Len(h.buffer)
      made == NodePlainError(s2, "Error", N("Parse Error"))
      told == NodeGive(made.s, made.v, <<<<N("bytesParsed"), IntV(count)>>, <<N("code"), Str(LlhErrorUnits(error))>>, <<N("reason"), Str(ended.reason)>>>>)
  IN IF IsExiting(run.s) THEN Ok(run.s, Empty) ELSE IF IsExiting(flushed.s) THEN Ok(flushed.s, Empty)
     ELSE IF ended.thrown # <<>> THEN ThrowValue(s2, ended.thrown[1]) ELSE IF flushed.isFailed \/ run.error \in {"HPE_CB_HEADERS_COMPLETE", "HPE_CB_MESSAGE_COMPLETE", "HPE_JS_EXCEPTION"} THEN Ok(s2, Empty)
     ELSE IF ~ended.isUpgrade /\ error # "" THEN Ok(told, made.v) ELSE Ok(s2, IF data = Absent THEN Undefined ELSE IntV(count))
LlhErrorUnits(error) ==
  CASE error = "HPE_CB_HEADERS_COMPLETE" -> N("HPE_CB_HEADERS_COMPLETE")
    [] error = "HPE_CB_MESSAGE_COMPLETE" -> N("HPE_CB_MESSAGE_COMPLETE")
    [] error = "HPE_CHUNK_EXTENSIONS_OVERFLOW" -> N("HPE_CHUNK_EXTENSIONS_OVERFLOW")
    [] error = "HPE_CLOSED_CONNECTION" -> N("HPE_CLOSED_CONNECTION")
    [] error = "HPE_CR_EXPECTED" -> N("HPE_CR_EXPECTED")
    [] error = "HPE_HEADER_OVERFLOW" -> N("HPE_HEADER_OVERFLOW")
    [] error = "HPE_INVALID_CHUNK_SIZE" -> N("HPE_INVALID_CHUNK_SIZE")
    [] error = "HPE_INVALID_CONSTANT" -> N("HPE_INVALID_CONSTANT")
    [] error = "HPE_INVALID_CONTENT_LENGTH" -> N("HPE_INVALID_CONTENT_LENGTH")
    [] error = "HPE_INVALID_EOF_STATE" -> N("HPE_INVALID_EOF_STATE")
    [] error = "HPE_INVALID_HEADER_TOKEN" -> N("HPE_INVALID_HEADER_TOKEN")
    [] error = "HPE_INVALID_METHOD" -> N("HPE_INVALID_METHOD")
    [] error = "HPE_INVALID_STATUS" -> N("HPE_INVALID_STATUS")
    [] error = "HPE_INVALID_TRANSFER_ENCODING" -> N("HPE_INVALID_TRANSFER_ENCODING")
    [] error = "HPE_INVALID_URL" -> N("HPE_INVALID_URL")
    [] error = "HPE_INVALID_VERSION" -> N("HPE_INVALID_VERSION")
    [] error = "HPE_JS_EXCEPTION" -> N("HPE_JS_EXCEPTION")
    [] error = "HPE_LF_EXPECTED" -> N("HPE_LF_EXPECTED")
    [] error = "HPE_PAUSED_H2_UPGRADE" -> N("HPE_PAUSED_H2_UPGRADE")
    [] error = "HPE_REENTRANT_EXECUTE" -> N("HPE_REENTRANT_EXECUTE")
    [] error = "HPE_STRICT" -> N("HPE_STRICT")
    [] error = "HPE_UNEXPECTED_CONTENT_LENGTH" -> N("HPE_UNEXPECTED_CONTENT_LENGTH")
    [] error = "HPE_UNEXPECTED_SPACE" -> N("HPE_UNEXPECTED_SPACE")
    [] error = "HPE_PAUSED" -> N("HPE_PAUSED")

NodeBases_http_parser_HTTPParser == <<"Async">>
Node_http_parser_HTTPParser_new(s, nt, a) ==
  LET made == NodeLazyWrap(s, nt) IN IF IsAbrupt(made) THEN made ELSE Ok(SetSlots(made.s, Val(made), [http |-> LlhParserStart]), Val(made))
Node_http_parser_HTTPParser_close(s, this, a) == Ok(s, Undefined)
Node_http_parser_HTTPParser_free(s, this, a) ==
  LET id == Slots(s, this).asyncId IN Ok(IF NumLess(id, PosZero) THEN s ELSE SetSlots(NodeEmitDestroy(s, id), this, [asyncId |-> NumNeg(OneNum)]), Undefined)
LlhForget(list, v) == SelectSeq(list, LAMBDA one : one # v)
Node_http_parser_HTTPParser_remove(s, this, a) ==
  LET list == LlhOf(s, this).list
      s1 == LlhPut(s, this, [isFreed |-> TRUE])
  IN Ok(IF list = Absent THEN s1 ELSE SetSlots(s1, list, [all |-> LlhForget(Slots(s, list).all, this), active |-> LlhForget(Slots(s, list).active, this)]), Undefined)
Node_http_parser_HTTPParser_execute(s, this, a) == LlhExecute(s, this, NodeBytesIn(s, a[1], 0, NodeLengthOf(s, a[1])), TRUE)
Node_http_parser_HTTPParser_finish(s, this, a) == LlhExecute(s, this, Absent, TRUE)
LlhLenient == <<"headers", "chunkedLength", "keepAlive", "transferEncoding", "version", "dataAfterClose", "optionalLFAfterCR", "optionalCRLFAfterChunk", "optionalCRBeforeLF", "spacesAfterChunkSize", "headerValueRelaxed">>
LlhHeaderLimit(s) == LET given == NodeFlag(s, N("--max-http-header-size")) IN IF given = Absent THEN 16384 ELSE NodeInt(given)
Node_http_parser_HTTPParser_initialize(s, this, a) ==
  LET type == NodeInt(a[1])
      bits == IF Len(a) > 3 THEN NodeInt(a[4]) ELSE 0
      lenient == {LlhLenient[i] : i \in {i \in DOMAIN LlhLenient : (bits \div 2 ^ (i - 1)) % 2 = 1}}
      given == IF Len(a) > 2 THEN NodeInt(a[3]) ELSE 0
      list == IF Arg(a, 5) \in {Undefined, Null} THEN Absent ELSE a[5]
      s1 == NodeAsync_asyncReset(SetSlots(s, this, [provider |-> IF type = 1 THEN N("HTTPINCOMINGMESSAGE") ELSE N("HTTPCLIENTREQUEST")]), this, <<a[2]>>).s
      old == LlhOf(s, this)
      fresh == LlhNew(type, lenient) @@ [limit |-> IF given = 0 THEN LlhHeaderLimit(s) ELSE given, list |-> list, startedAt |-> IF list = Absent THEN Absent ELSE NodeNow(s), run |-> old.run, isNested |-> old.isNested,
                                         buffer |-> old.buffer, stream |-> old.stream] @@ LlhParserStart
      s2 == SetSlots(s1, this, [http |-> fresh])
  IN Ok(IF list = Absent THEN s2 ELSE SetSlots(s2, list, [all |-> Append(LlhForget(Slots(s, list).all, this), this), active |-> Append(LlhForget(Slots(s, list).active, this), this)]), Undefined)
Node_http_parser_HTTPParser_pause(s, this, a) == Ok(IF LlhOf(s, this).error # "" THEN s ELSE LlhPut(s, this, [error |-> "HPE_PAUSED", reason |-> N("Paused")]), Undefined)
Node_http_parser_HTTPParser_resume(s, this, a) == Ok(IF LlhOf(s, this).error # "HPE_PAUSED" THEN s ELSE LlhPut(s, this, [error |-> ""]), Undefined)
Node_http_parser_HTTPParser_consume(s, this, a) == Ok(LlhPut(SetSlots(s, a[1], [listener |-> this]), this, [stream |-> a[1]]), Undefined)
Node_http_parser_HTTPParser_unconsume(s, this, a) ==
  LET stream == LlhOf(s, this).stream IN Ok(IF stream = Absent THEN s ELSE LlhPut(SetSlots(s, stream, [listener |-> Absent]), this, [stream |-> Absent]), Undefined)
Node_http_parser_HTTPParser_getCurrentBuffer(s, this, a) == LET made == NodeBuffer(s, LlhOf(s, this).buffer) IN Ok(made.s, made.v)
\* Parser::OnStreamRead, and an error, which goes to the stream's own function.
NodeListenerRead(s, listener, v, bytes) == IF NodeHasSlot(s, listener, "wrap") THEN NodeTlsRead(s, listener, bytes) ELSE IF NodeHasSlot(s, listener, "h2") THEN H2OnRead(s, listener, bytes) ELSE IF NodeHasSlot(s, listener, "pipe") THEN NodePipeRead(s, listener, bytes) ELSE NodeParserRead(s, listener, bytes)
NodeParserRead(s, listener, bytes) ==
  LET read == LlhExecute(s, listener, bytes, FALSE)
      callback == LlhFunction(read.s, listener, 5)
      outer == LlhOf(read.s, listener).buffer
      told == NodeCallWith(LlhPut(read.s, listener, [buffer |-> bytes]), listener, callback, <<Val(read)>>).s
  IN IF Val(read) = Empty \/ IsExiting(read.s) THEN read.s ELSE IF ~IsCallable(read.s, callback) THEN read.s ELSE IF IsExiting(told) THEN told ELSE LlhPut(told, listener, [buffer |-> outer])
NodeListenerError(s, listener, v, error) == IF NodeHasSlot(s, listener, "wrap") THEN NodeTlsReadError(s, listener, error) ELSE IF NodeHasSlot(s, listener, "h2") THEN H2OnReadError(s, listener, v, error) ELSE IF NodeHasSlot(s, listener, "pipe") THEN NodePipeError(s, listener, error) ELSE NodeTellFault(s, v, error)

Node_http_parser_ConnectionsList_new(s, nt, a) == OrdinaryCreateFromConstructor(s, nt, "ObjectPrototype", "ordinary", [all |-> <<>>, active |-> <<>>])
Node_http_parser_ConnectionsList_all(s, this, a) == CreateArrayFromList(s, Slots(s, this).all)
Node_http_parser_ConnectionsList_idle(s, this, a) == CreateArrayFromList(s, SelectSeq(Slots(s, this).all, LAMBDA one : LlhOf(s, one).startedAt = Absent \/ ~LlhOf(s, one).hasData))
Node_http_parser_ConnectionsList_active(s, this, a) == CreateArrayFromList(s, Slots(s, this).active)
Node_http_parser_ConnectionsList_expired(s, this, a) ==
  LET first == NodeInt(a[1])
      second == NodeInt(a[2])
      headers == IF second > 0 /\ first > second THEN second ELSE first
      request == IF second > 0 /\ first > second THEN first ELSE second
      IsPast(h, limit) == limit > 0 /\ (IF h.startedAt = Absent THEN TRUE ELSE NodeNow(s) - h.startedAt > limit)
      IsLate(one) == LET h == LlhOf(s, one) IN (~h.isDone /\ IsPast(h, headers)) \/ IsPast(h, request)
      active == Slots(s, this).active
  IN CreateArrayFromList(SetSlots(s, this, [active |-> SelectSeq(active, LAMBDA one : ~IsLate(one))]), SelectSeq(active, IsLate))
