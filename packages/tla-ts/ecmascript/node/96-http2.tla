\* The rules for the messages of HTTP/2 and the state of a connection, as nghttp2 has them (lib/nghttp2_http.c, lib/sfparse.c, lib/nghttp2_stream.c,
\* lib/nghttp2_submit.c and the part of lib/nghttp2_session.c that doesn't call the program).
\* A number of 32 bits is its four octets where only the peer or the program reads it. An error is a name of H2Faults, or "".
H2Wide(n) == <<n \div 16777216, (n \div 65536) % 256, (n \div 256) % 256, n % 256>>
H2Narrow(octets) == IF octets[1] >= 128 THEN H2Most ELSE ((octets[1] * 256 + octets[2]) * 256 + octets[3]) * 256 + octets[4]
H2IdAt(octets, i) == H2Narrow(<<octets[i] % 128, octets[i + 1], octets[i + 2], octets[i + 3]>>)
H2All == <<255, 255, 255, 255>>
H2Reasons ==
  [NO_ERROR |-> H2Wide(0), PROTOCOL_ERROR |-> H2Wide(1), INTERNAL_ERROR |-> H2Wide(2), FLOW_CONTROL_ERROR |-> H2Wide(3), STREAM_CLOSED |-> H2Wide(5), FRAME_SIZE_ERROR |-> H2Wide(6), REFUSED_STREAM |-> H2Wide(7),
   CANCEL |-> H2Wide(8), COMPRESSION_ERROR |-> H2Wide(9), ENHANCE_YOUR_CALM |-> H2Wide(11)]
H2Faults ==
  [INVALID_ARGUMENT |-> 501, PROTO |-> 505, STREAM_ID_NOT_AVAILABLE |-> 509, STREAM_CLOSED |-> 510, STREAM_CLOSING |-> 511, STREAM_SHUT_WR |-> 512, INVALID_STREAM_ID |-> 513, INVALID_STREAM_STATE |-> 514, START_STREAM_NOT_ALLOWED |-> 516, INVALID_STATE |-> 519, TEMPORAL_CALLBACK_FAILURE |-> 521, FRAME_SIZE_ERROR |-> 522, HEADER_COMP |-> 523, FLOW_CONTROL |-> 524, PUSH_DISABLED |-> 528, DATA_EXIST |-> 529, SESSION_CLOSING |-> 530, HTTP_HEADER |-> 531, HTTP_MESSAGING |-> 532, REFUSED_STREAM |-> 533, INTERNAL |-> 534, CANCEL |-> 535, DEFERRED |-> 508, SETTINGS_EXPECTED |-> 536, CALLBACK_FAILURE |-> 902, BAD_CLIENT_MAGIC |-> 903, FLOODED |-> 904, TOO_MANY_CONTINUATIONS |-> 905]
H2FaultNumber(error) == IF error = "" THEN 0 ELSE 0 - H2Faults[error]
H2Fatal == {"CALLBACK_FAILURE", "BAD_CLIENT_MAGIC", "FLOODED", "TOO_MANY_CONTINUATIONS"}
H2ReasonOf(error) ==
  H2Reasons[CASE error \in {"STREAM_CLOSED", "FRAME_SIZE_ERROR", "REFUSED_STREAM"} -> error
              [] error = "HEADER_COMP" -> "COMPRESSION_ERROR"
              [] error = "FLOW_CONTROL" -> "FLOW_CONTROL_ERROR"
              [] error \in {"PROTO", "HTTP_HEADER", "HTTP_MESSAGING"} -> "PROTOCOL_ERROR"
              [] error = "PUSH_CANCEL" -> "CANCEL"
              [] OTHER -> "INTERNAL_ERROR"]
H2ErrorTexts ==
  <<<<0, N("Success")>>,
    <<501, N("Invalid argument")>>,
    <<502, N("Out of buffer space")>>,
    <<503, N("Unsupported SPDY version")>>,
    <<504, N("Operation would block")>>,
    <<505, N("Protocol error")>>,
    <<506, N("Invalid frame octets")>>,
    <<507, N("EOF")>>,
    <<508, N("Data transfer deferred")>>,
    <<509, N("No more Stream ID available")>>,
    <<510, N("Stream was already closed or invalid")>>,
    <<511, N("Stream is closing")>>,
    <<512, N("The transmission is not allowed for this stream")>>,
    <<513, N("Stream ID is invalid")>>,
    <<514, N("Invalid stream state")>>,
    <<515, N("Another DATA frame has already been deferred")>>,
    <<516, N("request HEADERS is not allowed")>>,
    <<517, N("GOAWAY has already been sent")>>,
    <<518, N("Invalid header block")>>,
    <<519, N("Invalid state")>>,
    <<521, N("The user callback function failed due to the temporal error")>>,
    <<522, N("The length of the frame is invalid")>>,
    <<523, N("Header compression/decompression error")>>,
    <<524, N("Flow control error")>>,
    <<525, N("Insufficient buffer size given to function")>>,
    <<526, N("Callback was paused by the application")>>,
    <<527, N("Too many inflight SETTINGS")>>,
    <<528, N("Server push is disabled by peer")>>,
    <<529, N("DATA or HEADERS frame has already been submitted for the stream")>>,
    <<530, N("The current session is closing")>>,
    <<531, N("Invalid HTTP header field was received")>>,
    <<532, N("Violation in HTTP messaging rule")>>,
    <<533, N("Stream was refused")>>,
    <<534, N("Internal error")>>,
    <<535, N("Cancel")>>,
    <<536, N("When a local endpoint expects to receive SETTINGS frame, it receives an other type of frame")>>,
    <<901, N("Out of memory")>>,
    <<902, N("The user callback function failed")>>,
    <<903, N("Received bad client magic byte string")>>,
    <<904, N("Flooding was detected in this HTTP/2 session, and it must be closed")>>,
    <<537, N("SETTINGS frame contained more than the maximum allowed entries")>>,
    <<905, N("Too many CONTINUATION frames following a HEADER frame")>>>>
H2HasFlag(flags, bit) == (flags \div bit) % 2 = 1
H2FrameHead(size, type, flags, id) == <<size \div 65536, (size \div 256) % 256, size % 256, type, flags>> \o H2Wide(id)
H2Frame(type, flags, id, payload) == H2FrameHead(Len(payload), type, flags, id) \o payload
H2Magic == N("PRI * HTTP/2.0") \o <<13, 10, 13, 10>> \o N("SM") \o <<13, 10, 13, 10>>

H2NameOctets == 35..39 \cup 48..57 \cup 94..122 \cup {33, 42, 43, 45, 46, 124, 126}
H2ValueOctets == 32..126 \cup 128..255 \cup {9}
H2MethodOctets == 35..39 \cup 48..57 \cup 65..90 \cup 94..122 \cup {33, 42, 43, 45, 46, 124, 126}
H2PathOctets == 33..126 \cup 128..255
H2AuthorityOctets == 36..46 \cup 48..59 \cup 65..91 \cup 97..122 \cup {33, 61, 93, 95, 126}
H2Digits == 48..57
H2Has(text, set) == \A i \in DOMAIN text : text[i] \in set
H2IsBlank(octet) == octet = 32 \/ octet = 9
H2IsValue(text, keepsBlanks) ==
  IF text = <<>> THEN TRUE ELSE H2Has(text, H2ValueOctets) /\ (keepsBlanks \/ (~H2IsBlank(text[1]) /\ ~H2IsBlank(text[Len(text)])))
\* A number of octets, or -1 if the text isn't one below 2^63. H2Most stands for larger ones, since no body gets there.
H2ReadSize(text) ==
  LET start == WebSkip(text, 1, {48})
      digits == SubSeq(text, start, Len(text))
      Step(sum, digit) == IF sum > (H2Most - (digit - 48)) \div 10 THEN H2Most ELSE sum * 10 + digit - 48
  IN IF text = <<>> \/ ~H2Has(text, H2Digits) THEN 0 - 1 ELSE IF Len(digits) > 19 \/ (Len(digits) = 19 /\ LexLess(N("9223372036854775807"), digits)) THEN 0 - 1 ELSE WebFold(Step, 0, digits)
H2ReadStatus(text) == IF Len(text) # 3 THEN 0 - 1 ELSE IF ~H2Has(text, H2Digits) \/ text[1] = 48 THEN 0 - 1 ELSE (text[1] - 48) * 100 + (text[2] - 48) * 10 + text[3] - 48

\* The values of structured fields. Each reader gives the place after what it read, or 0 for bad text, as at.
SfAt(text, i) == IF i > Len(text) THEN 0 - 1 ELSE text[i]
SfBad == [at |-> 0, kind |-> "bad", v |-> 0]
SfLower == 97..122
SfAlpha == SfLower \cup 65..90
SfKeyOctets == SfLower \cup H2Digits \cup {42, 45, 46, 95}
SfTokenOctets == SfAlpha \cup H2Digits \cup {33, 35, 36, 37, 38, 39, 42, 43, 45, 46, 47, 58, 94, 95, 96, 124, 126}
SfKey(text, i) == IF SfAt(text, i) \in SfLower \cup {42} THEN WebSkip(text, i, SfKeyOctets) ELSE 0
SfNumber(text, i) ==
  LET start == IF SfAt(text, i) = 45 THEN i + 1 ELSE i
      dot == WebSkip(text, start, H2Digits)
      end == WebSkip(text, dot + 1, H2Digits)
      size == H2ReadSize(SubSeq(text, start, dot - 1))
  IN IF dot - start \notin 1..15 THEN SfBad ELSE IF SfAt(text, dot) # 46 THEN [at |-> dot, kind |-> "integer", v |-> IF start = i THEN size ELSE 0 - size]
     ELSE IF dot - start > 12 \/ end - dot - 1 \notin 1..3 THEN SfBad ELSE [at |-> end, kind |-> "decimal", v |-> 0]
SfString(text, i) ==
  LET octet == SfAt(text, i) IN
  CASE octet = 34 -> [at |-> i + 1, kind |-> "string", v |-> 0]
    [] octet = 92 -> IF SfAt(text, i + 1) \in {34, 92} THEN SfString(text, i + 2) ELSE SfBad
    [] octet \in 32..126 -> SfString(text, i + 1)
    [] OTHER -> SfBad
SfOctets(text, i) ==
  LET end == WebSkip(text, i, SfAlpha \cup H2Digits \cup {43, 47})
      rest == (end - i) % 4
      close == IF SfAt(text, end) # 61 THEN end ELSE IF rest = 2 /\ SfAt(text, end + 1) = 61 THEN end + 2 ELSE end + 1
  IN IF rest = 1 \/ (rest = 0 /\ close > end) \/ SfAt(text, close) # 58 THEN SfBad ELSE [at |-> close + 1, kind |-> "octets", v |-> 0]
SfHex(octet) == IF octet \in H2Digits THEN octet - 48 ELSE IF octet \in 97..102 THEN octet - 87 ELSE 0 - 1
\* The octets that a run of percent signs has, as [at, octets].
SfPercents(text, i, octets) ==
  LET high == SfHex(SfAt(text, i + 1))
      low == SfHex(SfAt(text, i + 2))
  IN IF SfAt(text, i) # 37 THEN [at |-> i, octets |-> octets] ELSE IF high < 0 \/ low < 0 THEN [at |-> 0, octets |-> octets] ELSE SfPercents(text, i + 3, Append(octets, 16 * high + low))
SfDisplay(text, i) ==
  LET octet == SfAt(text, i)
      run == SfPercents(text, i, <<>>)
  IN CASE octet = 34 -> [at |-> i + 1, kind |-> "display", v |-> 0]
       [] octet = 37 -> IF run.at = 0 THEN SfBad ELSE IF WebUtf8Encode(WebUtf8Decode(run.octets)) # run.octets THEN SfBad ELSE SfDisplay(text, run.at)
       [] octet \in 32..126 -> SfDisplay(text, i + 1)
       [] OTHER -> SfBad
SfBareItem(text, i) ==
  LET octet == SfAt(text, i)
      date == SfNumber(text, i + 1)
  IN CASE octet = 34 -> SfString(text, i + 1)
       [] octet = 45 \/ octet \in H2Digits -> SfNumber(text, i)
       [] octet = 64 -> IF date.kind = "integer" THEN [date EXCEPT !.kind = "date"] ELSE SfBad
       [] octet = 58 -> SfOctets(text, i + 1)
       [] octet = 63 -> IF SfAt(text, i + 1) \in {48, 49} THEN [at |-> i + 2, kind |-> "boolean", v |-> text[i + 1] - 48] ELSE SfBad
       [] octet = 42 \/ octet \in SfAlpha -> [at |-> WebSkip(text, i + 1, SfTokenOctets), kind |-> "token", v |-> 0]
       [] octet = 37 -> IF SfAt(text, i + 1) = 34 THEN SfDisplay(text, i + 2) ELSE SfBad
       [] OTHER -> SfBad
SfParams(text, i) ==
  LET key == SfKey(text, WebSkip(text, i + 1, {32}))
      item == SfBareItem(text, key + 1)
  IN IF SfAt(text, i) # 59 THEN i ELSE IF key = 0 THEN 0 ELSE IF SfAt(text, key) # 61 THEN SfParams(text, key) ELSE IF item.at = 0 THEN 0 ELSE SfParams(text, item.at)
SfInnerList(text, i, isFirst) ==
  LET start == WebSkip(text, i, {32})
      item == SfBareItem(text, start)
      after == SfParams(text, item.at)
  IN IF SfAt(text, start) = 41 THEN SfParams(text, start + 1) ELSE IF (start = i /\ ~isFirst) \/ item.at = 0 THEN 0 ELSE IF after = 0 THEN 0 ELSE SfInnerList(text, after, FALSE)
\* The urgency and the kind of a priority field, on top of a priority, or Empty for a bad one (nghttp2_http_parse_priority).
H2ReadPriority(text, priority) == SfReadPriority(text, WebSkip(text, 1, {32}), priority)
SfReadPriority(text, i, priority) ==
  LET key == SfKey(text, i)
      isBare == SfAt(text, key) # 61
      isList == SfAt(text, key + 1) = 40
      item == IF isBare THEN [at |-> key, kind |-> "boolean", v |-> 1] ELSE IF isList THEN [at |-> SfInnerList(text, key + 2, TRUE), kind |-> "list", v |-> 0] ELSE SfBareItem(text, key + 1)
      after == IF isList /\ ~isBare THEN item.at ELSE SfParams(text, item.at)
      comma == WebSkip(text, after, {32, 9})
      next == WebSkip(text, comma + 1, {32, 9})
      name == IF key = i + 1 THEN text[i] ELSE 0
      now == IF name = 105 THEN [priority EXCEPT !.isIncremental = item.v = 1] ELSE IF name = 117 THEN [priority EXCEPT !.urgency = item.v] ELSE priority
  IN CASE i > Len(text) -> priority
       [] key = 0 -> Empty
       [] item.at = 0 -> Empty
       [] (name = 105 /\ item.kind # "boolean") \/ (name = 117 /\ (item.kind # "integer" \/ item.v \notin 0..7)) -> Empty
       [] after = 0 -> Empty
       [] comma > Len(text) -> now
       [] text[comma] # 44 \/ next > Len(text) -> Empty
       [] OTHER -> SfReadPriority(text, next, now)

\* A stream's http has what its messages said so far. A header that breaks a rule gives an error: "IGN_HTTP_HEADER" for one that only gets lost.
H2Methods == {"connect", "head", "options"}
H2Pseudo(stream, value, name) == IF name \in stream.http \/ value = <<>> THEN [stream |-> stream, error |-> "HTTP_HEADER"] ELSE [stream |-> [stream EXCEPT !.http = @ \cup {name}], error |-> ""]
H2Connections == {N("connection"), N("keep-alive"), N("proxy-connection"), N("transfer-encoding"), N("upgrade")}
H2PlainHeader(stream, header, keepsBlanks) ==
  [stream |-> stream,
   error |-> IF header.name \in H2Connections \/ (header.name = N("te") /\ WebLower(header.value) # N("trailers")) THEN "HTTP_HEADER"
             ELSE IF header.name = N("te") THEN "" ELSE IF header.name[1] = 58 THEN "HTTP_HEADER" ELSE IF H2IsValue(header.value, keepsBlanks) THEN "" ELSE "IGN_HTTP_HEADER"]
H2ReadLength(stream, value) ==
  LET size == H2ReadSize(value) IN IF stream.length # 0 - 1 \/ size = 0 - 1 THEN [stream |-> stream, error |-> "HTTP_HEADER"] ELSE [stream |-> [stream EXCEPT !.length = size], error |-> ""]
H2RequestHeader(stream, header, isTrailer, allowsProtocol, keepsBlanks) ==
  LET name == header.name
      value == header.value
      bad == [stream |-> stream, error |-> "HTTP_HEADER"]
      Give(key, extra) == LET did == H2Pseudo(stream, value, key) IN IF did.error = "" THEN [did EXCEPT !.stream.http = @ \cup extra] ELSE did
      isScheme == value # <<>> /\ H2Has(value, SfAlpha \cup H2Digits \cup {43, 45, 46})
      priority == H2ReadPriority(value, stream.asked)
      Mark(added, dropped) == [stream |-> [stream EXCEPT !.http = (@ \ {dropped}) \cup {added}], error |-> ""]
  IN CASE name = N(":authority") -> (IF H2Has(value, H2AuthorityOctets) THEN Give("authority", {}) ELSE bad)
       [] name = N(":method") ->
            (IF value = <<>> \/ ~H2Has(value, H2MethodOctets) \/ (value = N("CONNECT") /\ stream.id % 2 = 0) THEN bad
             ELSE Give("method", IF value = N("HEAD") THEN {"head"} ELSE IF value = N("CONNECT") THEN {"connect"} ELSE IF value = N("OPTIONS") THEN {"options"} ELSE {}))
       [] name = N(":path") -> (IF value = <<>> \/ ~H2Has(value, H2PathOctets) THEN bad ELSE Give("path", IF value[1] = 47 THEN {"regular path"} ELSE IF value = <<42>> THEN {"asterisk path"} ELSE {}))
       [] name = N(":scheme") -> (IF ~isScheme THEN bad ELSE IF value[1] \notin SfAlpha THEN bad ELSE Give("scheme", IF WebLower(value) \in {N("http"), N("https")} THEN {"http scheme"} ELSE {}))
       [] name = N(":protocol") -> (IF ~allowsProtocol THEN bad ELSE IF ~H2IsValue(value, keepsBlanks) \/ \A i \in DOMAIN value : H2IsBlank(value[i]) THEN bad ELSE Give("protocol", {}))
       [] name = N("host") -> (IF H2Has(value, H2AuthorityOctets) THEN Give("host", {}) ELSE [bad EXCEPT !.error = "IGN_HTTP_HEADER"])
       [] name = N("content-length") -> H2ReadLength(stream, value)
       [] name = N("priority") ->
            (IF ~H2IsValue(value, keepsBlanks) THEN [Mark("bad priority", "priority") EXCEPT !.error = "IGN_HTTP_HEADER"]
             ELSE IF isTrailer \/ stream.id % 2 = 0 \/ "bad priority" \in stream.http THEN [stream |-> stream, error |-> ""]
             ELSE IF priority = Empty THEN Mark("bad priority", "priority") ELSE [Mark("priority", "priority") EXCEPT !.stream.asked = priority])
       [] OTHER -> H2PlainHeader(stream, header, keepsBlanks)
H2ResponseHeader(stream, header, keepsBlanks) ==
  LET value == header.value
      did == H2Pseudo(stream, value, "status")
      status == H2ReadStatus(value)
      Refuse(error) == [stream |-> stream, error |-> error]
  IN CASE header.name = N(":status") -> (IF did.error # "" \/ status \in {0 - 1, 101} THEN [did EXCEPT !.error = "HTTP_HEADER"] ELSE [did EXCEPT !.stream.status = status])
       [] header.name = N("content-length") ->
            (IF stream.status = 204 THEN (IF stream.length # 0 - 1 \/ value # <<48>> THEN Refuse("HTTP_HEADER") ELSE [stream |-> [stream EXCEPT !.length = 0], error |-> "REMOVE_HTTP_HEADER"])
             ELSE IF stream.status \in 100..199 THEN Refuse("HTTP_HEADER") ELSE IF stream.status \in 200..299 /\ "connect" \in stream.http THEN Refuse("REMOVE_HTTP_HEADER") ELSE H2ReadLength(stream, value))
       [] OTHER -> H2PlainHeader(stream, header, keepsBlanks)
H2CheckHeader(h, stream, header, isRequest, isTrailer) ==
  LET name == header.name
      closed == [stream EXCEPT !.http = @ \cup {"no pseudo"}]
      known == {N(":authority"), N(":method"), N(":path"), N(":scheme"), N(":status"), N(":protocol")}
      now == IF name[1] = 58 THEN stream ELSE closed
  IN IF name = <<>> THEN [stream |-> closed, error |-> "IGN_HTTP_HEADER"]
     ELSE IF name[1] = 58 /\ (name \notin known \/ isTrailer \/ "no pseudo" \in stream.http) THEN [stream |-> stream, error |-> "HTTP_HEADER"]
     ELSE IF name[1] # 58 /\ ~H2Has(name, H2NameOctets) THEN LET at == WebSkip(name, 1, H2NameOctets) IN [stream |-> closed, error |-> IF name[at] \in 65..90 THEN "HTTP_HEADER" ELSE "IGN_HTTP_HEADER"]
     ELSE IF isRequest THEN H2RequestHeader(now, header, isTrailer, h.isServer /\ h.pendingConnect, h.keepsBlanks) ELSE H2ResponseHeader(now, header, h.keepsBlanks)
\* What the end of a block of headers says of a stream, as [stream, isGood].
H2EndRequest(stream, isPush) ==
  LET http == stream.http
      isTunnel == "connect" \in http /\ "protocol" \notin http
      isGood == IF isTunnel THEN "authority" \in http /\ {"scheme", "path"} \cap http = {}
                ELSE {"method", "path", "scheme"} \subseteq http /\ {"authority", "host"} \cap http # {} /\ ("protocol" \in http => {"connect", "authority"} \subseteq http)
                       /\ ("http scheme" \in http => "regular path" \in http \/ {"options", "asterisk path"} \subseteq http)
      now == IF isTunnel /\ isGood THEN [stream EXCEPT !.length = 0 - 1] ELSE stream
  IN [isGood |-> isGood, stream |-> IF isGood /\ isPush THEN [now EXCEPT !.http = @ \cap H2Methods, !.length = 0 - 1] ELSE now]
H2EndResponse(stream) ==
  LET final == [stream EXCEPT !.http = @ \ {"expect final"}] IN
  IF "status" \notin stream.http THEN [isGood |-> FALSE, stream |-> stream]
  ELSE IF stream.status \in 100..199 THEN [isGood |-> TRUE, stream |-> [stream EXCEPT !.http = (@ \cap H2Methods) \cup {"expect final"}, !.length = 0 - 1, !.status = 0 - 1]]
  ELSE [isGood |-> TRUE, stream |-> IF "head" \in stream.http \/ stream.status \in {204, 304} THEN [final EXCEPT !.length = 0] ELSE IF "connect" \in stream.http THEN [final EXCEPT !.length = 0 - 1] ELSE final]
H2EndsWell(stream) == "expect final" \notin stream.http /\ (stream.length = 0 - 1 \/ stream.length = stream.gotten)
H2AskedMethod(headers) ==
  LET at == H2FindNamed(headers, N(":method"), 1) IN IF at = 0 THEN {} ELSE IF headers[at].value = N("CONNECT") THEN {"connect"} ELSE IF headers[at].value = N("HEAD") THEN {"head"} ELSE {}
H2FindNamed(headers, name, i) == IF i > Len(headers) THEN 0 ELSE IF headers[i].name = name THEN i ELSE H2FindNamed(headers, name, i + 1)

\* The limit of how often something may happen, which gets its room back with time.
H2NewLimit(burst, rate) == [burst |-> burst, rate |-> rate, left |-> burst, at |-> 0]
H2Drain(limit, now) ==
  LET passed == IF now > limit.at THEN now - limit.at ELSE 1
      left == IF now = limit.at \/ limit.rate = 0 THEN limit.left ELSE IF (limit.burst - limit.left) \div limit.rate < passed THEN limit.burst ELSE limit.left + limit.rate * passed
  IN [isOver |-> left < 1, limit |-> [limit EXCEPT !.at = now, !.left = IF left < 1 THEN left ELSE left - 1]]

\* The state of a connection. The settings are the values of the numbers 1 to 9, of which 7 has no meaning.
H2FirstSettings == <<H2Wide(4096), H2Wide(1), H2All, H2Wide(65535), H2Wide(16384), H2All, H2Wide(0), H2Wide(0), H2All>>
H2FreshInbound(state, mark) ==
  [state |-> state, type |-> 0, flags |-> 0, id |-> 0, size |-> 0, left |-> 0, pad |-> 0, short |-> <<>>, mark |-> mark, long |-> NoChunks, category |-> "", promised |-> 0, parent |-> 0, entries |-> <<>>, least |-> H2All]
H2NewSession(isServer, options) ==
  [isServer |-> isServer, streams |-> <<>>, bits |-> 0, seq |-> 0, rank |-> 0, next |-> IF isServer THEN 2 ELSE 1, lastSent |-> 0, lastReceived |-> 0, lastProcessed |-> 0, outgoing |-> 0, incoming |-> 0, reserved |-> 0,
   urgent |-> <<>>, regular |-> <<>>, requests |-> <<>>, isActive |-> FALSE, phase |-> IF isServer THEN "pop" ELSE "magic", remoteWindow |-> 65535, localWindow |-> 65535, received |-> 0, consumed |-> 0, reduction |-> 0,
   isUpdateQueued |-> FALSE, goaway |-> {}, localLast |-> H2Most, remoteLast |-> H2Most, encoder |-> H2NewEncoder(options.table), decoder |-> H2NewDecoder,
   remote |-> [H2FirstSettings EXCEPT ![3] = options.concurrent], local |-> H2FirstSettings, pendingConcurrent |-> H2Most, pendingPush |-> TRUE, pendingConnect |-> FALSE, pendingOrder |-> Empty, inflight |-> <<>>,
   isTold |-> FALSE, acks |-> 0, resets |-> H2NewLimit(options.burst, options.rate), glitches |-> H2NewLimit(10000, 330), now |-> 0, mostReserved |-> options.reserved, mostBlock |-> options.block,
   mostSettings |-> options.settings, keepsBlanks |-> options.keepsBlanks, padding |-> options.padding, continuations |-> 0, inbound |-> H2FreshInbound(IF isServer THEN "magic" ELSE "first settings", IF isServer THEN 24 ELSE 9)]
H2IsOurs(h, id) == id # 0 /\ (id % 2 = 0) = h.isServer
H2IsNewPeer(h, id) == id # 0 /\ ~H2IsOurs(h, id) /\ h.lastReceived < id
H2IsIdle(h, id) == IF H2IsOurs(h, id) THEN h.lastSent < id ELSE H2IsNewPeer(h, id)
H2HasStream(h, id) == id \in DOMAIN h.streams
H2IsLive(h, id) == IF H2HasStream(h, id) THEN h.streams[id].state # "closing" ELSE FALSE
H2SetStream(h, stream) == [h EXCEPT !.streams[stream.id] = stream]
H2Local(h, id) == H2Narrow(h.local[id])
H2Remote(h, id) == H2Narrow(h.remote[id])
H2IsSendFull(h) == h.outgoing >= H2Remote(h, 3)
H2HasData(h) == \E id \in DOMAIN h.streams : h.streams[id].isQueued
H2WantsRead(h) == "terminated" \notin h.goaway /\ (DOMAIN h.streams # {} \/ {"sent", "received"} \cap h.goaway = {})
H2WantsWrite(h) == "terminated" \notin h.goaway /\ (h.isActive \/ h.urgent # <<>> \/ h.regular # <<>> \/ (h.requests # <<>> /\ ~H2IsSendFull(h)) \/ (h.remoteWindow > 0 /\ H2HasData(h)))
H2IsClosing(h) == "terminating" \in h.goaway \/ (~H2WantsRead(h) /\ ~H2WantsWrite(h))
H2QueueSize(h) == Len(h.urgent) + Len(h.regular) + Len(h.requests)
H2TakesStreams(h) == {"terminating", "sent"} \cap h.goaway = {}

\* The places of the streams in nghttp2's hash table, which its walks over all of them follow.
H2TableIndex(id, bits) ==
  LET first == BNLowBits(BNMul(BNFromInt(id), BytesBigNat(<<205, 140, 85, 237, 215, 175, 81, 255>>)), 64)
      low == BNLowBits(first, 31)
      mixed == BNAdd(BNSub(first, low), BNFromInt(BitwiseInt("xor", BNToInt(low), BNToInt(BNShiftRight(first, 33)))))
      second == BNLowBits(BNMul(mixed, BytesBigNat(<<83, 236, 133, 26, 254, 185, 206, 196>>)), 64)
  IN BNToInt(BNShiftRight(second, 64 - bits))
H2TableInsert(table, at, entry) ==
  LET old == table[at + 1]
      next == (at + 1) % Len(table)
      Further(one) == [one EXCEPT !.away = @ + 1]
  IN IF old.id = 0 THEN [table EXCEPT ![at + 1] = entry] ELSE IF entry.away > old.away THEN H2TableInsert([table EXCEPT ![at + 1] = entry], next, Further(old)) ELSE H2TableInsert(table, next, Further(entry))
H2TableOrder(h) ==
  LET made == H2Oldest(h, DOMAIN h.streams, <<>>)
      Step(table, id) == H2TableInsert(table, H2TableIndex(id, h.bits), [id |-> id, away |-> 1])
      table == WebFold(Step, Repeat([id |-> 0, away |-> 0], PackPowers[h.bits]) \o <<>>, made)
  IN IF Len(made) < 2 THEN made ELSE SelectSeq([i \in DOMAIN table |-> table[i].id] \o <<>>, LAMBDA id : id # 0)
\* The streams as they came into the table. A larger table takes them in the order of the one before it.
H2Oldest(h, ids, acc) ==
  LET id == CHOOSE one \in ids : \A other \in ids : h.streams[one].rank <= h.streams[other].rank IN IF ids = {} THEN acc ELSE H2Oldest(h, ids \ {id}, Append(acc, id))

\* The streams with data to send. Of the most urgent ones the one with the least cycle goes first, and then the oldest.
H2Peers(h, urgency) == {id \in DOMAIN h.streams : h.streams[id].isQueued /\ h.streams[id].priority.urgency = urgency}
H2FirstOf(h, ids) ==
  CHOOSE id \in ids : \A other \in ids : LET one == h.streams[id] two == h.streams[other] IN one.cycle < two.cycle \/ (one.cycle = two.cycle /\ one.seq <= two.seq)
H2Queue(h, id) ==
  LET stream == h.streams[id]
      peers == H2Peers(h, stream.priority.urgency)
      first == IF peers = {} THEN 0 ELSE h.streams[H2FirstOf(h, peers)].cycle
  IN [h EXCEPT !.streams[id].isQueued = TRUE, !.streams[id].cycle = first + (IF stream.priority.isIncremental THEN stream.lastSize ELSE 0)]
H2Unqueue(h, id) == [h EXCEPT !.streams[id].isQueued = FALSE]
H2Attach(h, id) == H2Queue([h EXCEPT !.streams[id].hasData = TRUE], id)
H2Detach(h, id) == [h EXCEPT !.streams[id].hasData = FALSE, !.streams[id].waits = {}, !.streams[id].isQueued = FALSE]
H2Defer(h, id, cause) == [h EXCEPT !.streams[id].waits = @ \cup {cause}, !.streams[id].isQueued = FALSE]
H2Resume(h, id, cause) == LET now == [h EXCEPT !.streams[id].waits = @ \ {cause}] IN IF now.streams[id].waits # {} THEN now ELSE H2Queue(now, id)
H2IsWaiting(stream) == stream.hasData /\ stream.waits # {}
H2NextData(h) ==
  LET urgencies == {h.streams[id].priority.urgency : id \in {one \in DOMAIN h.streams : h.streams[one].isQueued}}
      urgency == CHOOSE one \in urgencies : \A other \in urgencies : one <= other
  IN IF urgencies = {} THEN 0 ELSE H2FirstOf(h, H2Peers(h, urgency))
H2Reschedule(h, id, size) ==
  LET now == [h EXCEPT !.streams[id].lastSize = size]
      stream == h.streams[id]
      peers == H2Peers(h, stream.priority.urgency)
      others == peers \ {id}
      first == IF others = {} THEN 0 ELSE h.streams[H2FirstOf(h, others)].cycle
  IN IF ~h.isServer \/ ~stream.priority.isIncremental \/ Cardinality(peers) = 1 THEN now ELSE [now EXCEPT !.streams[id].cycle = stream.cycle + size]
H2SetPriority(h, id, priority) ==
  LET stream == h.streams[id]
      now == [h EXCEPT !.streams[id].priority = priority]
  IN IF stream.priority = priority THEN h ELSE IF stream.isQueued THEN H2Queue(H2Unqueue(now, id), id) ELSE now

H2NewStream(h, id, state) ==
  [id |-> id, state |-> state, isPush |-> state = "reserved", isReadShut |-> state = "reserved" /\ H2IsOurs(h, id), isWriteShut |-> state = "reserved" /\ ~H2IsOurs(h, id), hasData |-> FALSE, waits |-> {}, isQueued |-> FALSE,
   cycle |-> 0, lastSize |-> 0, seq |-> h.seq, rank |-> h.rank, priority |-> [urgency |-> 3, isIncremental |-> FALSE], asked |-> [urgency |-> 3, isIncremental |-> FALSE], remoteWindow |-> H2Remote(h, 4), localWindow |-> H2Local(h, 4),
   received |-> 0, consumed |-> 0, reduction |-> 0, isUpdateQueued |-> FALSE, http |-> {}, length |-> 0 - 1, gotten |-> 0, status |-> 0 - 1]
H2OpenStream(h, id, state) ==
  LET size == IF h.bits = 0 THEN 0 ELSE PackPowers[h.bits]
      isOurs == H2IsOurs(h, id)
      isRoomy == Cardinality(DOMAIN h.streams) + 1 < size - size \div 8
      Step(one, other) == [one EXCEPT !.streams[other].rank = one.rank, !.rank = @ + 1]
      roomy == IF isRoomy THEN h ELSE [WebFold(Step, h, H2TableOrder(h)) EXCEPT !.bits = IF @ = 0 THEN 4 ELSE @ + 1]
      made == [roomy EXCEPT !.streams = (id :> H2NewStream(roomy, id, state)) @@ @, !.seq = @ + 1, !.rank = @ + 1]
  IN IF state = "reserved" THEN (IF isOurs THEN made ELSE [made EXCEPT !.reserved = @ + 1]) ELSE IF isOurs THEN [made EXCEPT !.outgoing = @ + 1] ELSE [made EXCEPT !.incoming = @ + 1]
\* A stream that is closed doesn't stay.
H2ForgetStream(h, id) ==
  LET isOurs == H2IsOurs(h, id)
      now == [h EXCEPT !.streams = [other \in DOMAIN @ \ {id} |-> @[other]] @@ <<>>]
  IN IF ~H2HasStream(h, id) THEN h ELSE IF h.streams[id].isPush THEN (IF isOurs THEN now ELSE [now EXCEPT !.reserved = @ - 1]) ELSE IF isOurs THEN [now EXCEPT !.outgoing = @ - 1] ELSE [now EXCEPT !.incoming = @ - 1]

\* What waits to be sent: the frames [type, flags, id], with what each type has besides.
H2AddItem(h, item) ==
  LET isKnown == H2HasStream(h, item.id)
      isReserved == IF isKnown THEN h.streams[item.id].state = "reserved" ELSE FALSE
      later == [h EXCEPT !.regular = Append(@, item)]
  IN CASE item.type = 1 -> (IF item.category = "request" \/ isReserved THEN [h EXCEPT !.requests = Append(@, item)] ELSE later)
       [] item.type \in {4, 6} -> [h EXCEPT !.urgent = Append(@, item)]
       [] item.type = 3 -> (IF isKnown THEN [later EXCEPT !.streams[item.id].state = "closing"] ELSE later)
       [] item.type = 5 -> H2OpenStream(later, item.promised, "reserved")
       [] item.type = 8 -> (IF item.id = 0 THEN [later EXCEPT !.isUpdateQueued = TRUE] ELSE IF isKnown THEN [later EXCEPT !.streams[item.id].isUpdateQueued = TRUE] ELSE later)
       [] OTHER -> later
H2AddRst(h, id, reason, needsNoStream) ==
  LET isKnown == H2HasStream(h, id)
      at == H2RequestAt(h.requests, id, 1)
      isUnknown == IF H2IsOurs(h, id) THEN h.next # 0 /\ id >= h.next ELSE h.lastReceived < id
  IN CASE isKnown /\ ~H2IsLive(h, id) -> h
       [] isUnknown -> h
       [] ~h.isServer /\ H2IsOurs(h, id) /\ at > 0 -> [h EXCEPT !.requests[at].isCanceled = TRUE, !.requests[at].reason = reason]
       [] ~needsNoStream /\ ~isKnown -> h
       [] OTHER -> H2AddItem(h, [type |-> 3, flags |-> 0, id |-> id, reason |-> reason, needsNoStream |-> needsNoStream])
H2RequestAt(requests, id, i) == IF i > Len(requests) THEN 0 ELSE IF requests[i].id = id THEN (IF requests[i].isCanceled THEN 0 ELSE i) ELSE H2RequestAt(requests, id, i + 1)
H2AddGoaway(h, last, reason, data, kind) ==
  LET item == [type |-> 7, flags |-> 0, id |-> 0, last |-> IF last < h.localLast THEN last ELSE h.localLast, reason |-> reason, data |-> data, kind |-> kind]
  IN IF H2IsOurs(h, last) \/ Len(data) + 8 > 16384 THEN h ELSE [H2AddItem(h, item) EXCEPT !.goaway = @ \cup {"submitted"}]
\* Ends the connection with a reason, after which nothing that comes counts.
H2Terminate(h, reason, text) ==
  IF "terminating" \in h.goaway THEN h ELSE [H2AddGoaway([h EXCEPT !.inbound.state = "ignore all"], h.lastProcessed, reason, text, "terminate") EXCEPT !.goaway = @ \cup {"terminating"}]
H2Break(h, name, text) == H2Terminate(h, H2Reasons[name], text)
H2AddUpdate(h, id, size) == H2AddItem(h, [type |-> 8, flags |-> 0, id |-> id, size |-> size])
H2AddPing(h, isAck, octets) == LET now == H2AddItem(h, [type |-> 6, flags |-> IF isAck THEN 1 ELSE 0, id |-> 0, octets |-> octets]) IN IF isAck THEN [now EXCEPT !.acks = @ + 1] ELSE now
\* A setting is [id, value].
H2AreSettings(entries) ==
  \A i \in DOMAIN entries : LET id == entries[i].id value == entries[i].value
                            IN (id \in {2, 8, 9} => value \in {H2Wide(0), H2Wide(1)}) /\ (id = 4 => value[1] < 128) /\ (id = 5 => H2Narrow(value) \in 16384..16777215)
H2LastOf(entries, id, i) == IF i = 0 THEN 0 ELSE IF entries[i].id = id THEN i ELSE H2LastOf(entries, id, i - 1)
\* Announces settings, or gives Empty for bad ones.
H2AddSettings(h, entries) ==
  LET At(id) == H2LastOf(entries, id, Len(entries))
      orders == {entries[i].value : i \in {one \in DOMAIN entries : entries[one].id = 9}} \cup (IF h.pendingOrder = Empty THEN {} ELSE {h.pendingOrder})
      now == H2AddItem(h, [type |-> 4, flags |-> 0, id |-> 0, entries |-> entries])
  IN IF ~H2AreSettings(entries) \/ Cardinality(orders) > 1 THEN Empty
     ELSE [now EXCEPT !.inflight = Append(@, entries), !.pendingConcurrent = IF At(3) = 0 THEN @ ELSE H2Narrow(entries[At(3)].value), !.pendingPush = IF At(2) = 0 THEN @ ELSE entries[At(2)].value = H2Wide(1),
             !.pendingConnect = IF At(8) = 0 THEN @ ELSE entries[At(8)].value = H2Wide(1), !.pendingOrder = IF orders = {} THEN H2Wide(0) ELSE CHOOSE order \in orders : TRUE]

\* What the program submits, as [h, v] with an id, 0, or the number of an error.
H2SubmitHeaders(h, isEnd, id, headers, hasData) ==
  LET item == [type |-> 1, flags |-> IF isEnd THEN 5 ELSE 4, id |-> IF id = 0 THEN h.next ELSE id, headers |-> headers, category |-> IF id = 0 THEN "request" ELSE "headers", hasData |-> hasData, isCanceled |-> FALSE,
               reason |-> H2Wide(0)]
  IN IF id = 0 /\ h.next = 0 THEN [h |-> h, v |-> H2FaultNumber("STREAM_ID_NOT_AVAILABLE")] ELSE [h |-> H2AddItem(IF id = 0 THEN H2TakeId(h) ELSE h, item), v |-> IF id = 0 THEN h.next ELSE 0]
H2TakeId(h) == [h EXCEPT !.next = IF @ >= H2Most - 1 THEN 0 ELSE @ + 2]
H2SubmitData(h, id) ==
  IF ~H2HasStream(h, id) THEN [h |-> h, v |-> H2FaultNumber("STREAM_CLOSED")] ELSE IF h.streams[id].hasData THEN [h |-> h, v |-> H2FaultNumber("DATA_EXIST")] ELSE [h |-> H2Attach(h, id), v |-> 0]
H2SubmitPromise(h, id, headers) ==
  LET item == [type |-> 5, flags |-> 4, id |-> id, promised |-> h.next, headers |-> headers] IN
  IF H2IsOurs(h, id) THEN [h |-> h, v |-> H2FaultNumber("INVALID_ARGUMENT")] ELSE IF ~h.isServer THEN [h |-> h, v |-> H2FaultNumber("PROTO")] ELSE IF h.next = 0 THEN [h |-> h, v |-> H2FaultNumber("STREAM_ID_NOT_AVAILABLE")]
  ELSE IF ~H2HasStream(h, id) THEN [h |-> H2TakeId(h), v |-> H2FaultNumber("STREAM_CLOSED")] ELSE [h |-> H2AddItem(H2TakeId(h), item), v |-> h.next]
H2SubmitGoaway(h, last, reason, data) == IF "terminating" \in h.goaway THEN h ELSE H2AddGoaway(h, last, reason, data, "")
H2SetWindow(h, size) ==
  LET more == size - h.localWindow
      paid == IF h.reduction < more THEN h.reduction ELSE more
      grown == [h EXCEPT !.localWindow = size, !.reduction = @ - paid, !.received = @ + paid]
  IN IF size < 0 THEN [h |-> h, v |-> H2FaultNumber("INVALID_ARGUMENT")] ELSE IF more = 0 THEN [h |-> h, v |-> 0] ELSE IF more < 0 THEN [h |-> [h EXCEPT !.localWindow = size, !.received = @ + more, !.reduction = @ - more], v |-> 0]
     ELSE [h |-> IF more > paid THEN H2AddUpdate(grown, 0, more - paid) ELSE H2Receive(grown, 0, 0), v |-> 0]
H2SetNextId(h, id) == IF id <= 0 \/ h.next = 0 \/ h.next > id \/ (id % 2 = 0) # h.isServer THEN Empty ELSE [h EXCEPT !.next = id]

\* Counts octets that came against a window, id 0 being the connection's.
H2Receive(h, id, size) ==
  LET one == IF id = 0 THEN h ELSE h.streams[id] IN
  IF one.received > one.localWindow - size \/ one.received > H2Most - size THEN H2Break(h, "FLOW_CONTROL_ERROR", <<>>) ELSE IF id = 0 THEN [h EXCEPT !.received = @ + size] ELSE [h EXCEPT !.streams[id].received = @ + size]
\* Counts octets that the program has read, and gives them back to the peer once they are half of the window.
H2ConsumeOf(h, id, size) ==
  LET one == IF id = 0 THEN h ELSE h.streams[id]
      consumed == one.consumed + size
      back == IF consumed < one.received THEN consumed ELSE one.received
      isTold == ~one.isUpdateQueued /\ back > 0 /\ one.localWindow > 0 /\ back >= one.localWindow \div 2
      given == IF isTold THEN back ELSE 0
      told == IF isTold THEN H2AddUpdate(h, id, back) ELSE h
  IN IF one.consumed > H2Most - size THEN H2Break(h, "FLOW_CONTROL_ERROR", <<>>)
     ELSE IF id = 0 THEN [told EXCEPT !.consumed = consumed - given, !.received = @ - given] ELSE [told EXCEPT !.streams[id].consumed = consumed - given, !.streams[id].received = @ - given]
H2ConsumeStream(h, id, size) == IF H2HasStream(h, id) THEN H2ConsumeOf(h, id, size) ELSE h
H2Consume(h, id, size) == H2ConsumeStream(H2ConsumeOf(h, 0, size), id, size)
H2ResumeData(h, id) == IF ~H2HasStream(h, id) THEN h ELSE IF H2IsWaiting(h.streams[id]) THEN H2Resume(h, id, "program") ELSE h
\* Changes a window by the difference of two sizes, or gives Empty when it gets too large.
H2MoveWindow(window, new, old) == IF new > old /\ window > H2Most - (new - old) THEN Empty ELSE IF new < old /\ window < (0 - H2Most) - 1 + (old - new) THEN Empty ELSE window + (new - old)
H2MoveRemote(h, new, order, i) ==
  LET id == order[i]
      window == H2MoveWindow(h.streams[id].remoteWindow, new, H2Remote(h, 4))
      now == [h EXCEPT !.streams[id].remoteWindow = window]
  IN IF i > Len(order) THEN [h |-> h, isGood |-> TRUE] ELSE IF window = Empty THEN [h |-> h, isGood |-> FALSE]
     ELSE H2MoveRemote(IF window > 0 /\ now.streams[id].hasData /\ "window" \in now.streams[id].waits THEN H2Resume(now, id, "window") ELSE now, new, order, i + 1)
H2MoveLocal(h, new, order, i) ==
  LET id == order[i]
      window == H2MoveWindow(h.streams[id].localWindow, new, H2Local(h, 4))
      now == [h EXCEPT !.streams[id].localWindow = window]
  IN IF i > Len(order) THEN [h |-> h, isGood |-> TRUE] ELSE IF window = Empty THEN [h |-> h, isGood |-> FALSE] ELSE IF h.streams[id].received < 0 /\ window > H2Most + h.streams[id].received THEN [h |-> now, isGood |-> FALSE]
     ELSE H2MoveLocal(IF now.streams[id].isUpdateQueued THEN now ELSE H2ConsumeOf(now, id, 0), new, order, i + 1)
\* Settings of ours count once the peer acknowledges them.
H2ApplyLocal(h, entries) ==
  LET tables == SelectSeq(entries, LAMBDA one : one.id = 1)
      Step(least, one) == IF H2Narrow(one.value) < least THEN H2Narrow(one.value) ELSE least
      least == WebFold(Step, H2Most, tables)
      last == H2Narrow(tables[Len(tables)].value)
      resized == IF tables = <<>> THEN h ELSE [h EXCEPT !.decoder = H2ResizeDecoder(IF least < last THEN H2ResizeDecoder(@, least) ELSE @, last)]
      at == H2LastOf(entries, 4, Len(entries))
      moved == IF at = 0 THEN [h |-> resized, isGood |-> TRUE] ELSE H2MoveLocal(resized, H2Narrow(entries[at].value), H2TableOrder(resized), 1)
      Put(settings, one) == IF one.id \in 1..9 THEN [settings EXCEPT ![one.id] = one.value] ELSE settings
  IN IF ~moved.isGood THEN moved ELSE [moved EXCEPT !.h.local = WebFold(Put, @, entries)]
\* The peer's settings count one after another, as [h, error, text].
H2ApplyRemote(h, entries, i) ==
  LET id == entries[i].id
      value == entries[i].value
      set == [h EXCEPT !.remote[id] = value]
      isBit == value \in {H2Wide(0), H2Wide(1)}
      moved == H2MoveRemote(h, H2Narrow(value), H2TableOrder(h), 1)
      Bad(error, text) == [h |-> h, error |-> error, text |-> text]
  IN CASE i > Len(entries) -> [h |-> h, error |-> "", text |-> <<>>]
       [] id = 1 -> H2ApplyRemote([set EXCEPT !.encoder = H2ResizeEncoder(@, H2Narrow(value))], entries, i + 1)
       [] id = 2 /\ ~isBit -> Bad("PROTO", N("SETTINGS: invalid SETTINGS_ENBLE_PUSH"))
       [] id = 2 /\ ~h.isServer /\ value # H2Wide(0) -> Bad("PROTO", N("SETTINGS: server attempted to enable push"))
       [] id = 4 /\ value[1] >= 128 -> Bad("FLOW_CONTROL", N("SETTINGS: too large SETTINGS_INITIAL_WINDOW_SIZE"))
       [] id = 4 -> (IF moved.isGood THEN H2ApplyRemote([moved.h EXCEPT !.remote[4] = value], entries, i + 1) ELSE [h |-> moved.h, error |-> "FLOW_CONTROL", text |-> <<>>])
       [] id = 5 /\ H2Narrow(value) \notin 16384..16777215 -> Bad("PROTO", N("SETTINGS: invalid SETTINGS_MAX_FRAME_SIZE"))
       [] id = 8 /\ ~isBit -> Bad("PROTO", N("SETTINGS: invalid SETTINGS_ENABLE_CONNECT_PROTOCOL"))
       [] id = 8 /\ ~h.isServer /\ h.remote[8] # H2Wide(0) /\ value = H2Wide(0) -> Bad("PROTO", N("SETTINGS: server attempted to disable SETTINGS_ENABLE_CONNECT_PROTOCOL"))
       [] id = 9 /\ ~isBit -> Bad("PROTO", N("SETTINGS: invalid SETTINGS_NO_RFC7540_PRIORITIES"))
       [] id = 9 /\ h.remote[9] \notin {H2All, value} -> Bad("PROTO", N("SETTINGS: SETTINGS_NO_RFC7540_PRIORITIES cannot be changed"))
       [] id \in {2, 3, 5, 6, 8, 9} -> H2ApplyRemote(set, entries, i + 1)
       [] OTHER -> H2ApplyRemote(h, entries, i + 1)
\* Counts something odd that the peer did.
H2Glitch(h) ==
  LET did == H2Drain(h.glitches, h.now)
      now == [h EXCEPT !.glitches = did.limit]
  IN IF "terminating" \in h.goaway THEN h ELSE IF did.isOver THEN H2Break(now, "ENHANCE_YOUR_CALM", <<>>) ELSE now
H2CountReset(h) ==
  LET did == H2Drain(h.resets, h.now)
      now == [h EXCEPT !.resets = did.limit]
  IN IF ~h.isServer \/ "submitted" \in h.goaway THEN h ELSE IF did.isOver THEN H2AddGoaway(now, h.lastReceived, H2Reasons["INTERNAL_ERROR"], <<>>, "") ELSE now
